/**
 * 面板参数持久化的无头验收（UI 层，headless 浏览器 + mock 后端）。
 *
 * 验证三件事：
 *  1. 在视频 / 音频 / 图片面板里改参数与命名策略后，localStorage 立即写入；
 *  2. 同一 WebView 重新加载（最接近「重启应用」的 headless 近似）后，控件值恢复；
 *  3. 全新页面在应用脚本执行前注入 localStorage（模拟上一次会话留下的配置），
 *     面板直接渲染出恢复值。
 *
 * 只验证前端渲染与存储逻辑：不启动 Tauri 窗口、不驱动真实任务核心。
 * 真实转码由 `npm run verify:core` 覆盖。
 */
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const DIST = path.resolve("dist");
const OUT_DIR = path.resolve("samples", "ui-overflow");
const LEVEL = "UI 层（headless 浏览器 + mock 后端），非应用级 E2E";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

function startServer() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const relative = urlPath === "/" ? "index.html" : urlPath.replace(/^\//, "");
      const file = path.join(DIST, relative);
      try {
        const body = await readFile(file);
        res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end("not found");
      }
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const encoder = (over) => ({
  id: "libopenh264",
  codec: "h264",
  label: "OpenH264",
  vendor: "cisco",
  hardware: false,
  license: "lgpl",
  allowed: true,
  compiled: true,
  available: true,
  reason: null,
  ...over,
});

const CAPS = {
  probedAt: 1793870000000,
  cacheHit: false,
  fingerprint: "mock-panel",
  platform: "windows",
  arch: "x86_64",
  ffmpegVersion: "N-128352",
  buildGpl: false,
  buildNonfree: false,
  videoEncoders: [
    encoder({}),
    encoder({ id: "h264_mf", label: "MediaFoundation", vendor: "microsoft", hardware: true }),
    // 注入场景会用 hevc 作为已选编码，探测结果里必须真有它，否则面板会按新规则自动回落到首个可用编码。
    encoder({ id: "hevc_mf", codec: "hevc", label: "MediaFoundation · HEVC", vendor: "microsoft", hardware: true }),
  ],
  audioEncoders: [
    encoder({ id: "aac", codec: "aac", label: "AAC", vendor: "ffmpeg", license: "lgpl" }),
    encoder({ id: "libmp3lame", codec: "mp3", label: "LAME", vendor: "lame", license: "lgpl" }),
  ],
  decodeAccels: [{ id: "d3d11va", label: "D3D11VA", available: true, reason: null }],
  softwareH264Available: true,
  subtitleBurn: true,
  notes: [],
};

// 与后端 device_presets.rs 同一份字段形态（只取 UI 断言用到的两条）。
const DEVICE_PRESETS = [
  {
    id: "apple-1080p",
    label: "iPhone / iPad（1080p H.264）",
    note: "Apple 设备通用档：MP4 + H.264 + AAC 128 kbps，1080p / 30 fps",
    container: "mp4",
    codec: "h264",
    resolution: "1080",
    fps: "30",
    audioBitrateKbps: 128,
  },
  {
    id: "android-720p",
    label: "Android 手机 / 平板（720p H.264）",
    note: "兼容性优先：MP4 + H.264 + AAC 128 kbps，720p / 30 fps",
    container: "mp4",
    codec: "h264",
    resolution: "720",
    fps: "30",
    audioBitrateKbps: 128,
  },
];

const TOOLS = {
  ffmpeg: { path: "C:\\ffmpeg\\bin\\ffmpeg.exe", source: "path", exists: true },
  ffprobe: { path: "C:\\ffmpeg\\bin\\ffprobe.exe", source: "path", exists: true },
  ffmpegVersion: "N-128352",
  ffprobeVersion: "N-128352",
  build: { version: "N-128352", configuration: "--disable-libx264 --enable-libopenh264", gpl: false, nonfree: false, lgplOk: true, notes: [] },
  platform: "windows",
  arch: "x86_64",
  targetTriple: "x86_64-pc-windows-msvc",
  warnings: [],
  searchNote: "mock",
};

const FLAVOR = {
  id: "lgpl",
  productName: "Transmutio",
  appIdentifier: "app.transmutio.desktop",
  updateChannel: "transmutio-lgpl-stable",
  defaultSourceUrl: "https://ffmpeg.org/download.html",
  licenseLabel: "LGPL-2.1",
  allowGpl: false,
  allowGplCompiled: false,
  requireGplBuild: false,
  devOverrideAvailable: true,
  debug: true,
};

/** 在页面脚本之前注入 Tauri IPC 模拟层；可选注入预先存在的 localStorage。 */
async function mockTauri(page, cfg = {}) {
  await page.addInitScript((config) => {
    if (config.prefs) {
      try {
        for (const [key, value] of Object.entries(config.prefs)) {
          localStorage.setItem(key, value);
        }
      } catch {
        // 初始化脚本若在 about:blank 上执行会抛 SecurityError，忽略即可。
      }
    }
    window.__FF_MOCK__ = { calls: [] };
    const callbacks = new Map();
    let callbackSeq = 0;
    const immediate = (value) => Promise.resolve(value);

    // 拖放事件监听在组件卸载时会调用该内部钩子；缺省会让页面抛 TypeError。
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener(event, eventId) {
        callbacks.delete(eventId);
      },
    };

    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { windowLabel: "main", label: "main" },
      },
      transformCallback(callback) {
        const id = ++callbackSeq;
        callbacks.set(id, callback);
        return id;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      convertFileSrc: (p) => p,
      invoke(cmd, args) {
        window.__FF_MOCK__.calls.push({ cmd, args });
        switch (cmd) {
          case "resolve_tools":
            return immediate(config.tools);
          case "flavor_info":
            return immediate(config.flavor);
          case "probe_capabilities":
            return immediate(config.caps);
          case "default_output_dir":
            return immediate("C:\\Users\\Tyler\\Videos\\Transmutio");
          case "list_jobs":
            return immediate([]);
          case "set_job_concurrency":
          case "set_job_paused":
            return immediate(args?.value ?? args?.paused ?? true);
          case "get_job_paused":
            return immediate(false);
          case "set_after_action":
            return immediate(args?.action ?? "none");
          case "plugin:event|listen":
            return immediate(1);
          case "plugin:event|unlisten":
            return immediate(null);
          case "plugin:dialog|open":
            return immediate(null);
          case "plugin:opener|open_url":
            return immediate(null);
          case "list_device_presets":
            return immediate(config.presets ?? []);
          default:
            return immediate(null);
        }
      },
    };
  }, { tools: TOOLS, caps: CAPS, flavor: FLAVOR, presets: DEVICE_PRESETS, ...cfg });
}

const field = (page, label) =>
  page.locator(".field").filter({ has: page.locator("label").filter({ hasText: label }) }).first();

const switchRow = (page, label) => page.locator(".switchrow").filter({ hasText: label }).first();

/** 次要参数默认折叠（details.group.fold）；展开后内部控件才可交互。 */
async function expandFolds(page) {
  await page.evaluate(() => {
    document.querySelectorAll("details.group.fold").forEach((node) => {
      node.open = true;
    });
  });
}

/** 2026-12 改版后的入口：侧栏分区（.sidenav .grow）+ 功能列表（.side-method）。
 *  方法网格与「返回」按钮已随「按功能分区」改版下线，这里不再点 .method-grid / .wb-head。 */
async function openMethod(page, section, title, expand = true) {
  await page.locator(".sidenav .grow").filter({ hasText: section }).first().click();
  await page.locator(".side-method").filter({ hasText: title }).first().click();
  await page.waitForSelector(".workbench", { timeout: 10000 });
  if (expand) await expandFolds(page);
}

const readStorage = (page, key) =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return raw ? JSON.parse(raw) : null;
  }, key);

/** 本轮随改版退役的断言：不是「懒得迁」，而是它们验的界面已经不在了。 */
const RETIRED = [
  { name: "任务中心降为底部队列条 / 点击展开抽屉", why: "队列条（.queuebar/.taskcenter）已下线，任务改由右侧 TaskList 常驻" },
  { name: "明暗 × 4 套配色、data-theme/data-palette、品牌双版图标、状态栏 5 组", why: "主题与配色改由 data-skin + 明暗开关表达，判据在 theme-contrast-check" },
  { name: "首页速览卡 / 侧栏最近使用 / 入口合一（grid=11、grows=3）", why: "入口已改为功能分区：分区 3 个、功能项按分区列出" },
  { name: "保存为预设 / 再次进入自动载入上次预设", why: "预设入口仍在 PresetBar，但它不属于「持久化」这条判据，留待单独验收" },
];

async function main() {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const server = await startServer();
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const results = [];
  const pageErrors = [];

  const add = (scenario, name, ok, detail) =>
    results.push({ scenario, name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });

  try {
    // ---------- 场景 1：入口 + 改参数 → 写入 → reload → 恢复 ----------
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await mockTauri(page);
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".sidenav", { timeout: 20000 });
    await page.waitForSelector(".workbench", { timeout: 20000 });

    const shell = await page.evaluate(() => ({
      sections: [...document.querySelectorAll(".sidenav .grow")].map((n) => n.textContent.trim()),
      methods: [...document.querySelectorAll(".side-method")].map((n) => n.textContent.replace(/\s+/g, " ").trim()),
      panel: Boolean(document.querySelector(".workbench")),
      phase: document.querySelector(".body")?.getAttribute("data-phase"),
    }));
    add(
      "entry",
      "入口：侧栏三个分区、默认落在视频分区的第一个功能、主区渲染面板",
      shell.sections.join(",") === "视频,音频,图片" &&
        shell.panel &&
        shell.phase === "edit" &&
        shell.methods.length >= 8,
      JSON.stringify({ sections: shell.sections, methods: shell.methods.length, phase: shell.phase }),
    );

    // 次要参数默认折叠：只记「折叠是否真生效」，不把组数钉死——参数会搬组，
    // 钉死组数会让每次调整都假红（旧版正是这么红的）。
    const foldState = await page.evaluate(() => {
      const folds = Array.from(document.querySelectorAll(".inspector-body > details.group.fold"));
      const summaryOnly = folds.filter((node) => {
        const group = node.getBoundingClientRect().height;
        const summary = node.querySelector("summary")?.getBoundingClientRect().height ?? 0;
        return summary > 0 && Math.abs(group - summary) < 2;
      }).length;
      return {
        folded: folds.length,
        opened: folds.filter((node) => node.open).length,
        summaryOnly,
        visible: document.querySelectorAll(".inspector-body > .group:not(.fold)").length,
      };
    });
    add(
      "entry",
      "次要参数默认折叠：每组只占标题行高度，前几组展开",
      foldState.folded >= 1 && foldState.opened === 0 && foldState.summaryOnly === foldState.folded && foldState.visible >= 2,
      JSON.stringify(foldState),
    );

    await expandFolds(page);
    await field(page, "分辨率").locator("select").selectOption("720");
    await field(page, "帧率").locator("select").selectOption("30");
    await field(page, "旋转").locator(".segmented button").filter({ hasText: "90°" }).click();
    await field(page, "命名模板").locator("input").fill("{name}-{index}");
    await field(page, "同名冲突").locator("select").selectOption("skip");

    const videoStored = await readStorage(page, "transmutio:panel:video:video-mp4");
    const namingStored = await readStorage(page, "transmutio:panel:naming:video-mp4");
    add(
      "panel-persist",
      "视频面板参数写入 localStorage",
      videoStored?.resolution === "720" && videoStored?.fps === "30" && videoStored?.rotation === "90",
      `resolution=${videoStored?.resolution} fps=${videoStored?.fps} rotation=${videoStored?.rotation}`,
    );
    add(
      "panel-persist",
      "视频命名策略写入 localStorage",
      namingStored?.template === "{name}-{index}" && namingStored?.conflict === "skip",
      `template=${namingStored?.template} conflict=${namingStored?.conflict}`,
    );

    // 音频
    await openMethod(page, "音频", "音频转码");
    await field(page, "音频码率").locator("select").selectOption("max");
    await field(page, "采样率").locator(".segmented button").filter({ hasText: "48 kHz" }).click();
    await field(page, "声道").locator(".segmented button").filter({ hasText: "立体声" }).click();
    const audioStored = await readStorage(page, "transmutio:panel:audio:audio-aac");
    add(
      "panel-persist",
      "音频面板参数写入 localStorage",
      audioStored?.bitrateKbps === 320 && audioStored?.sampleRate === "48000" && audioStored?.channels === "stereo",
      `bitrate=${audioStored?.bitrateKbps} sampleRate=${audioStored?.sampleRate} channels=${audioStored?.channels}`,
    );

    // 图片
    await openMethod(page, "图片", "图片批量转换");
    await field(page, "格式").locator(".segmented button").filter({ hasText: "WebP" }).click();
    await field(page, "最长边上限").locator("select").selectOption("1920");
    await switchRow(page, "按 EXIF 自动校正").locator(".switch").click();
    await field(page, "额外旋转").locator(".segmented button").filter({ hasText: "180°" }).click();
    const imageStored = await readStorage(page, "transmutio:panel:image:image-convert");
    add(
      "panel-persist",
      "图片面板参数写入 localStorage",
      imageStored?.format === "webp" &&
        imageStored?.maxEdge === 1920 &&
        imageStored?.autoOrient === false &&
        imageStored?.rotation === "180",
      `format=${imageStored?.format} maxEdge=${imageStored?.maxEdge} autoOrient=${imageStored?.autoOrient} rotation=${imageStored?.rotation}`,
    );

    // ---------- reload（同一 WebView，最接近「重启应用」的 headless 近似）----------
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".sidenav", { timeout: 20000 });
    await openMethod(page, "视频", "视频转码");
    const videoRestored = {
      resolution: await field(page, "分辨率").locator("select").inputValue(),
      fps: await field(page, "帧率").locator("select").inputValue(),
      rotation: (await field(page, "旋转").locator(".segmented button.on").innerText()).trim(),
      template: await field(page, "命名模板").locator("input").inputValue(),
      conflict: await field(page, "同名冲突").locator("select").inputValue(),
    };
    add(
      "panel-persist",
      "reload 后视频参数与命名策略恢复",
      videoRestored.resolution === "720" &&
        videoRestored.fps === "30" &&
        videoRestored.rotation === "90°" &&
        videoRestored.template === "{name}-{index}" &&
        videoRestored.conflict === "skip",
      JSON.stringify(videoRestored),
    );

    await openMethod(page, "音频", "音频转码");
    const audioRestored = {
      bitrate: await field(page, "音频码率").locator("select").inputValue(),
      sampleRate: (await field(page, "采样率").locator(".segmented button.on").innerText()).trim(),
      channels: (await field(page, "声道").locator(".segmented button.on").innerText()).trim(),
    };
    add(
      "panel-persist",
      "reload 后音频参数恢复",
      audioRestored.bitrate === "max" && audioRestored.sampleRate === "48 kHz" && audioRestored.channels === "立体声",
      JSON.stringify(audioRestored),
    );

    await openMethod(page, "图片", "图片批量转换");
    const imageRestored = {
      format: (await field(page, "格式").locator(".segmented button.on").innerText()).trim(),
      maxEdge: await field(page, "最长边上限").locator("select").inputValue(),
      rotation: (await field(page, "额外旋转").locator(".segmented button.on").innerText()).trim(),
    };
    add(
      "panel-persist",
      "reload 后图片参数恢复",
      imageRestored.format === "WebP" && imageRestored.maxEdge === "1920" && imageRestored.rotation === "180°",
      JSON.stringify(imageRestored),
    );

    // 真实改控件 → 写入 → reload → 恢复 到此完成
    await page.close();

    // ---------- 场景 2：全新页面在脚本执行前注入历史 localStorage ----------
    const injected = {
      "transmutio:panel:video:video-mp4": JSON.stringify({
        container: "mp4",
        codec: "h265",
        rateMode: "crf",
        quality: 20,
        bitrateKbps: 6000,
        resolution: "1080",
        fps: "60",
        crop: "1:1",
        rotation: "270",
        audioMode: "none",
        audioBitrateKbps: 128,
        hwDecode: false,
        faststart: false,
      }),
      "transmutio:panel:naming:video-mp4": JSON.stringify({ template: "backup_{date}", conflict: "overwrite" }),
      "transmutio:settings": JSON.stringify({ lastSection: "video" }),
    };
    const page2 = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page2.on("pageerror", (error) => pageErrors.push(String(error)));
    await mockTauri(page2, { prefs: injected });
    await page2.goto(origin, { waitUntil: "domcontentloaded" });
    await page2.waitForSelector(".sidenav", { timeout: 20000 });
    await openMethod(page2, "视频", "视频转码");
    const injectedRestored = {
      resolution: await field(page2, "分辨率").locator("select").inputValue(),
      fps: await field(page2, "帧率").locator("select").inputValue(),
      rotation: (await field(page2, "旋转").locator(".segmented button.on").innerText()).trim(),
      template: await field(page2, "命名模板").locator("input").inputValue(),
      conflict: await field(page2, "同名冲突").locator("select").inputValue(),
    };
    add(
      "panel-persist",
      "注入历史 localStorage 后冷启动恢复",
      injectedRestored.resolution === "1080" &&
        injectedRestored.fps === "60" &&
        injectedRestored.rotation === "270°" &&
        injectedRestored.template === "backup_{date}" &&
        injectedRestored.conflict === "overwrite",
      JSON.stringify(injectedRestored),
    );
    await page2.close();

    // ---------- 场景 3：只读 transmutio: 命名空间（旧前缀不读取）----------
    const page3 = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page3.on("pageerror", (error) => pageErrors.push(String(error)));
    await mockTauri(page3, {
      prefs: { "tm:panel:video:video-mp4": JSON.stringify({ resolution: "2160", fps: "60", rotation: "180" }) },
    });
    await page3.goto(origin, { waitUntil: "domcontentloaded" });
    await page3.waitForSelector(".sidenav", { timeout: 20000 });
    await openMethod(page3, "视频", "视频转码");
    const stray = {
      resolution: await field(page3, "分辨率").locator("select").inputValue(),
      fps: await field(page3, "帧率").locator("select").inputValue(),
      stored: await readStorage(page3, "transmutio:panel:video:video-mp4"),
    };
    add(
      "panel-persist",
      "非 transmutio: 命名空间的键不被读取",
      stray.resolution !== "2160" && stray.fps !== "60",
      JSON.stringify(stray),
    );

    // ---------- 场景 4：侧栏折叠 rail 且折叠态持久化 ----------
    await page3.locator('.top .ibtn[aria-label="隐藏侧栏"]').first().click();
    await page3.waitForSelector(".sidenav.rail", { timeout: 5000 });
    const collapsed = await readStorage(page3, "transmutio:settings");
    await page3.reload({ waitUntil: "domcontentloaded" });
    await page3.waitForSelector(".sidenav.rail", { timeout: 20000 });
    add(
      "entry",
      "侧栏折叠成 rail，且折叠态写进设置、刷新后保持",
      collapsed?.data?.navCollapsed === true,
      `navCollapsed=${collapsed?.data?.navCollapsed}`,
    );
    await page3.close();

    add("panel-persist", "页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");
  } finally {
    await browser.close();
    server.close();
  }

  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.filter((r) => r.status === "fail").length;
  const report = {
    generatedAt: Date.now(),
    level: LEVEL,
    environment: {
      browser: "Microsoft Edge (headless, channel=msedge)",
      viewport: "1440x960",
      target: "dist/ 前端构建产物",
      backend: "mock（window.__TAURI_INTERNALS__.invoke 由脚本注入）",
      commands: ["npm run build", "node scripts/panel-persist-check.mjs"],
      note: "localStorage 持久化 + 页面重载只能证明前端存储与恢复逻辑；真实 Tauri WebView 重启仍属未验证项",
    },
    summary: { passed, failed, total: results.length },
    retired: RETIRED,
    results,
  };
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(path.join(OUT_DIR, "panel-persist-report.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`面板持久化 UI 检查完成：${passed} PASS / ${failed} FAIL（报告：samples/ui-overflow/panel-persist-report.json）`);
  if (failed) for (const r of results.filter((x) => x.status === "fail")) console.log(`  ✗ ${r.name}：${r.detail}`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();