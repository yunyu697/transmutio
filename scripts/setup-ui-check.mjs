/**
 * 首次启动引导页的无头验收（UI 层，headless 浏览器 + mock 后端）。
 *
 * 只验证前端渲染与交互：不启动 Tauri 窗口，不驱动真实任务核心。
 * 真实落位与转码由 `npm run verify:setup`（Rust，真实 ffmpeg + 真实文件系统）覆盖。
 * 因此本报告不能称作应用级 E2E。
 */
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const DIST = path.resolve("dist");
const SAMPLE_DIR = path.resolve("samples");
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

const baseTools = (over = {}) => ({
  ffmpeg: null,
  ffprobe: null,
  ffmpegVersion: null,
  ffprobeVersion: null,
  build: { configuration: "", gpl: false, nonfree: false, lgplOk: true, notes: [] },
  platform: "windows",
  arch: "x86_64",
  targetTriple: "x86_64-pc-windows-msvc",
  warnings: [],
  searchNote: "",
  ...over,
});

const baseCaps = (over = {}) => ({
  probedAt: 1793797000000,
  cacheHit: false,
  fingerprint: "mock",
  platform: "windows",
  arch: "x86_64",
  ffmpegVersion: "",
  buildGpl: false,
  buildNonfree: false,
  videoEncoders: [],
  audioEncoders: [],
  decodeAccels: [],
  softwareH264Available: false,
  subtitleBurn: false,
  notes: [],
  ...over,
});

/* U-98 的场景素材：硬件编码不可用 + 硬解不可用，后端把原始试编日志放在 detail 里，
   界面只该读 reason 的人话短语。 */
const RAW_TRIAL_LOG =
  "[vost#0:0/h264_nvenc @ 000001205a89da00] Terminating thread with error: Invalid argument · [out#0/null @ 000001205a89dd40] Nothing was written into output file";

const capsWithTrialFailures = () =>
  baseCaps({
    fingerprint: "mock|v2",
    videoEncoders: [
      {
        id: "libx264",
        codec: "h264",
        label: "x264",
        vendor: "software",
        hardware: false,
        license: "gpl",
        allowed: true,
        compiled: true,
        available: true,
        reason: null,
        detail: null,
      },
      {
        id: "h264_nvenc",
        codec: "h264",
        label: "NVIDIA NVENC",
        vendor: "nvidia",
        hardware: true,
        license: "lgpl",
        allowed: true,
        compiled: true,
        available: false,
        reason: "本机没有可用的硬件编码设备",
        detail: RAW_TRIAL_LOG,
      },
      /* U-99：设备在、但被别人占着——这档必须和「没有权限」分开说。 */
      /* U-116（P-09）：家族名里带厂商/平台（VAAPI · Linux），条目文字里没有。
         搜索「linux」只能靠家族名命中——这是那条判据的唯一可分辨样本。 */
      {
        id: "h264_vaapi",
        codec: "h264",
        label: "VAAPI H.264",
        vendor: "intel",
        hardware: true,
        license: "lgpl",
        allowed: true,
        compiled: true,
        available: true,
        reason: null,
        detail: null,
      },
      {
        id: "hevc_nvenc",
        codec: "hevc",
        label: "NVIDIA NVENC",
        vendor: "nvidia",
        hardware: true,
        license: "lgpl",
        allowed: true,
        compiled: true,
        available: false,
        reason: "硬件设备正被其它程序占用",
        detail: RAW_TRIAL_LOG,
      },
    ],
    audioEncoders: [
      {
        id: "aac",
        codec: "aac",
        label: "AAC",
        vendor: "software",
        hardware: false,
        license: "lgpl",
        allowed: true,
        compiled: true,
        available: true,
        reason: null,
        detail: null,
      },
    ],
    decodeAccels: [
      {
        id: "d3d11va",
        label: "D3D11VA",
        available: false,
        reason: "本机没有可用的硬件解码设备",
        detail: RAW_TRIAL_LOG,
      },
    ],
  });

const LGPL_PATH = "C:\\Users\\Tyler\\Downloads\\ffmpeg-lgpl\\bin\\ffmpeg.exe";
const NONFREE_PATH = "C:\\Users\\Tyler\\Downloads\\ffmpeg-nonfree\\bin\\ffmpeg.exe";
const GPL_PATH = "C:\\Users\\Tyler\\Downloads\\ffmpeg-gpl\\bin\\ffmpeg.exe";
const INSTALLED_DIR = "C:\\Users\\Tyler\\AppData\\Roaming\\app.transmutio.desktop\\tools\\ffmpeg-N-128352-lgpl";

const FLAVOR_LGPL = {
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

const FLAVOR_GPL = {
  id: "gpl",
  productName: "Transmutio GPL",
  appIdentifier: "app.transmutio.desktop.gpl",
  updateChannel: "transmutio-gpl-stable",
  defaultSourceUrl: "https://www.gyan.dev/ffmpeg/builds/",
  licenseLabel: "GPL-2.0-or-later（以所选 FFmpeg 构建为准）",
  allowGpl: true,
  allowGplCompiled: true,
  requireGplBuild: true,
  devOverrideAvailable: false,
  debug: true,
};

const lgplInspection = {
  path: LGPL_PATH,
  exists: true,
  size: 142336000,
  sha256: "a".repeat(64),
  configuration: "--disable-libx264 --disable-libx265 --enable-libopenh264 --enable-libmp3lame",
  gpl: false,
  nonfree: false,
  lgplOk: true,
  hasH264Encoder: true,
  hasAacEncoder: true,
  notes: [],
};

const nonfreeInspection = {
  ...lgplInspection,
  path: NONFREE_PATH,
  configuration: "--enable-gpl --enable-nonfree",
  gpl: true,
  nonfree: true,
  lgplOk: false,
  notes: ["包含 nonfree 组件：默认路线禁止使用"],
};

const nonfreeTools = baseTools({
  ffmpeg: { path: NONFREE_PATH, source: "path", exists: true },
  ffmpegVersion: "9.0.2-full_build",
  build: {
    configuration: "--enable-gpl --enable-nonfree",
    gpl: true,
    nonfree: true,
    lgplOk: false,
    notes: ["包含 nonfree 组件：默认路线禁止使用"],
  },
});

const installedTools = baseTools({
  ffmpeg: { path: `${INSTALLED_DIR}\\ffmpeg.exe`, source: "app-data", exists: true },
  ffprobe: { path: `${INSTALLED_DIR}\\ffprobe.exe`, source: "app-data", exists: true },
  ffmpegVersion: "N-128352-gec887b13a8-20261103",
  build: {
    configuration: "--disable-libx264 --enable-libopenh264",
    gpl: false,
    nonfree: false,
    lgplOk: true,
    notes: [],
  },
});

const gplInspection = {
  ...lgplInspection,
  path: GPL_PATH,
  configuration: "--enable-gpl --enable-version3 --enable-libx264 --enable-libx265",
  gpl: true,
  nonfree: false,
  lgplOk: false,
  notes: ["GPL 构建：符合 GPL 版（Transmutio GPL）的许可要求"],
};

const installedGplTools = baseTools({
  ffmpeg: { path: `${INSTALLED_DIR}-gpl\\ffmpeg.exe`, source: "app-data", exists: true },
  ffprobe: { path: `${INSTALLED_DIR}-gpl\\ffprobe.exe`, source: "app-data", exists: true },
  ffmpegVersion: "9.0.2-full_build",
  build: {
    configuration: "--enable-gpl --enable-version3 --enable-libx264",
    gpl: true,
    nonfree: false,
    lgplOk: false,
    notes: [],
  },
});

/** 在页面脚本之前注入 Tauri IPC 模拟层。 */
async function mockTauri(page, cfg) {
  // 变体对象在页面里不可见，必须先序列化进 config。
  const withDefaults = { flavor: FLAVOR_LGPL, ...cfg };
  await page.addInitScript((config) => {
    const calls = [];
    window.__FF_MOCK__ = { calls };
    const callbacks = new Map();
    const state = { installed: false };
    let callbackSeq = 0;
    const immediate = (value) => Promise.resolve(value);

    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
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
        calls.push({ cmd, args });
        switch (cmd) {
          case "resolve_tools":
            return immediate(state.installed && config.toolsAfterInstall ? config.toolsAfterInstall : config.tools);
          case "flavor_info":
            return immediate(config.flavor);
          case "probe_capabilities":
            return immediate(config.caps);
          case "default_output_dir":
            return immediate("C:\\\\Users\\\\Tyler\\\\Videos\\\\Transmutio");
          case "list_jobs":
            // 只有 task-rows 场景注入了现场；其它场景仍是空队列（入队断言不伪造转换）。
            return immediate(config.jobs ?? []);
          case "set_job_concurrency":
            return immediate(args?.value ?? 4);
          case "plugin:dialog|open":
            return immediate(config.dialogReturn ?? null);
          case "expand_dirs":
            // 1.9.4 起 addPaths 先把文件夹展开再探测；这个探针只喂文件，原样返回。
            return immediate({ files: args?.paths ?? [], directories: 0, truncated: false });
          case "probe_files":
            // 图片加水印场景要真把文件放进清单，否则「缺素材」这类原因根本没机会出现在底栏。
            return immediate(
              (args?.paths ?? []).map((p) => {
                const known = (config.probes ?? []).find((x) => x.path === p);
                if (known) return known;
                return {
                  path: p,
                  name: p.split(/[\\/]/).pop(),
                  ext: "png",
                  sizeBytes: 1204000,
                  kind: "image",
                  durationSec: null,
                  width: 1600,
                  height: 900,
                  videoCodec: null,
                  audioCodec: null,
                  pixFmt: null,
                  bitrate: null,
                  fps: null,
                  sampleRate: null,
                  channels: null,
                  error: null,
                };
              }),
            );
          case "inspect_ffmpeg_file": {
            const list = config.inspections ?? [config.inspection];
            const idx = calls.filter((c) => c.cmd === "inspect_ffmpeg_file").length - 1;
            return immediate(list[Math.min(idx, list.length - 1)]);
          }
          case "install_ffmpeg_files":
            state.installed = true;
            return immediate(config.installReturn);
          case "plugin:event|listen":
            return immediate(1);
          case "plugin:event|unlisten":
            return immediate(null);
          case "plugin:opener|open_url":
            return immediate(null);
          case "update_info":
            /* P-16：诊断页要有可核对的事实行，更新信息按「公钥已配」的常态给。 */
            return immediate({
              currentVersion: "1.8.6",
              channel: "github",
              platform: "windows",
              arch: "x86_64",
              homepage: "https://github.com/yunyu697/transmutio",
              mirrors: [],
              installMode: "install",
              installModeLabel: "下载并安装",
              signatureConfigured: true,
              signatureNote: "",
            });
          case "update_pending":
            return immediate(null);
          case "list_device_presets":
            return immediate([]);
          default:
            return immediate(null);
        }
      },
    };
  }, withDefaults);
}

async function newPage(browser, origin, cfg) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  /* 排障用：断言里拿到一次超时时，能顺带把页面自己报的错打出来（否则脚本一崩就只剩一行超时）。 */
  page.__errs = pageErrors;
  await mockTauri(page, cfg);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  return { page, pageErrors };
}

const text = async (page, selector) => (await page.locator(selector).first().innerText()).trim();
const count = (page, selector) => page.locator(selector).count();

/**
 * 结构性断言：引导页「整页塌成左侧一条窄栏」这类事故必须在门禁里红，而不是等用户截图。
 *
 * 事故形态（v1.4.0 实机）：`.body` 带着主界面的相位类、被主界面那条更高权重的
 * `grid-template-columns: 64px …` 规则压住，引导页唯一子元素被塞进 64px 第一列，文字逐字换行；
 * `.app` 写死三行 grid 而引导页不渲染顶栏，状态栏掉进 `1fr` 行只剩 1px。
 *
 * 因此判据不看「某个元素存在」，只看四个几何事实：
 *   1. 内容区单列且铺满视口宽（塌陷时列数是 2、首列 64px）；
 *   2. 状态栏贴底且高度正常（塌陷时高 1px）；
 *   3. 引导卡片不是窄栏（塌陷时卡片被压到委托给 64px 列）；
 *   4. 全文没有「宽 < 120px 且自身文本 > 40 字」的块——这是逐字竖排的可观测特征。
 */
async function assertSetupLayout(page, add) {
  const layout = await page.evaluate(() => {
    const body = document.querySelector(".body");
    const statusbar = document.querySelector(".statusbar");
    const card = document.querySelector(".setup-card");
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const box = (el) => (el ? el.getBoundingClientRect() : null);
    const style = body ? getComputedStyle(body) : null;
    const isGrid = Boolean(style && style.display.includes("grid"));
    const cols = isGrid
      ? style.gridTemplateColumns.split(/\s+/).filter((t) => t && t !== "none").length
      : 1;
    const stacked = [];
    for (const el of document.querySelectorAll(".body *")) {
      if (el.getClientRects().length === 0) continue;
      if (["INPUT", "TEXTAREA", "SELECT", "OPTION"].includes(el.tagName)) continue;
      const own = [...el.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent || "")
        .join("")
        .replace(/\s+/g, "");
      if (own.length <= 40) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.width < 120) {
        stacked.push({ tag: el.tagName, cls: String(el.className).slice(0, 40), width: Math.round(r.width), chars: own.length });
      }
      if (stacked.length >= 4) break;
    }
    return {
      viewport: { vw, vh },
      display: style ? style.display : "missing",
      body: { width: Math.round(box(body)?.width ?? 0), height: Math.round(box(body)?.height ?? 0), cols },
      statusbar: statusbar ? { y: Math.round(box(statusbar).y), h: Math.round(box(statusbar).height) } : null,
      card: card ? { w: Math.round(box(card).width), x: Math.round(box(card).x) } : null,
      stackedCount: stacked.length,
      stacked,
      // 引导页只留出口，不留说明书（U-95）：常驻段落至多一条短句，其余都该收进问号。
      prose: [...document.querySelectorAll(".setup-head p, .setup-steps p")].map((el) => ({
        where: el.closest("li") ? "step" : "head",
        chars: (el.textContent || "").trim().length,
      })),
    };
  });

  add(
    "内容区单列且铺满视口",
    layout.body.cols === 1 && Math.abs(layout.body.width - layout.viewport.vw) <= 1,
    `body ${layout.body.width}x${layout.body.height} / 视口 ${layout.viewport.vw}x${layout.viewport.vh}，display=${layout.display}，列数=${layout.body.cols}`,
  );
  add(
    "状态栏贴底且高度正常",
    Boolean(layout.statusbar) &&
      layout.statusbar.h >= 24 &&
      Math.abs(layout.statusbar.y + layout.statusbar.h - layout.viewport.vh) <= 2,
    layout.statusbar
      ? `状态栏 y=${layout.statusbar.y} h=${layout.statusbar.h} / 视口高 ${layout.viewport.vh}`
      : "没有渲染 .statusbar",
  );
  add(
    "引导卡片不是窄栏",
    Boolean(layout.card) && layout.card.w > 500,
    layout.card ? `卡片宽 ${layout.card.w} x=${layout.card.x}` : "没有渲染 .setup-card",
  );
  add(
    "没有逐字竖排的文字块",
    layout.stackedCount === 0,
    layout.stackedCount ? `发现 ${layout.stackedCount} 处：${JSON.stringify(layout.stacked)}` : "0 处",
  );
  add(
    "引导页只留出口不留说明书",
    layout.prose.length <= 1 && layout.prose.every((p) => p.chars <= 60),
    layout.prose.length ? `常驻段落 ${JSON.stringify(layout.prose)}` : "0 段常驻说明",
  );
}

async function scenarioMissing(browser, origin, results) {
  const cfg = {
    tools: baseTools(),
    caps: baseCaps(),
    inspection: lgplInspection,
    installReturn: installedTools,
    toolsAfterInstall: installedTools,
    dialogReturn: LGPL_PATH,
  };
  const { page, pageErrors } = await newPage(browser, origin, cfg);
  const add = (name, ok, detail) =>
    results.push({ scenario: "missing-ffmpeg", name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });

  await page.waitForSelector(".setup", { timeout: 10000 });
  const setupBox = await page.locator(".setup").boundingBox();
  add(
    "引导页全屏接管内容区",
    Boolean(setupBox && setupBox.width > 900 && setupBox.height > 400) &&
      (await count(page, ".sidenav")) === 0 &&
      (await count(page, ".main")) === 0 &&
      (await count(page, ".taskcenter, .queuebar")) === 0,
    `setup 尺寸 ${setupBox?.width}x${setupBox?.height}，侧栏/方法网格/任务队列均未渲染`,
  );
  await assertSetupLayout(page, add);

  const title = await text(page, ".setup-head h1");
  add("缺失标题文案", title === "第一次使用：先准备 FFmpeg", title);
  const note = await text(page, ".setup-head + .note");
  add("缺失原因文案", note.includes("未找到可用的 ffmpeg / ffprobe"), note);

  const sourceInput = page.locator(".setup-steps > li:nth-child(2) .setup-row input");
  const placeholder = await sourceInput.getAttribute("placeholder");
  add("下载源输入可配置（默认值）", placeholder === "https://ffmpeg.org/download.html", `placeholder=${placeholder}`);

  const customUrl = "https://example.org/ffmpeg-lgpl-builds";
  await sourceInput.fill(customUrl);
  const stored = await page.evaluate(() => globalThis.localStorage.getItem("transmutio:settings") || "");
  add("下载源修改后持久化", stored.includes(customUrl), `localStorage 已写入自定义地址=${stored.includes(customUrl)}`);

  await page.locator(".setup-steps > li:nth-child(2) .setup-row button").click();
  const openerCall = await page
    .waitForFunction(
      () => window.__FF_MOCK__.calls.filter((call) => call.cmd === "plugin:opener|open_url").pop(),
      undefined,
      { timeout: 5000 },
    )
    .then((handle) => handle.jsonValue())
    .catch(() => null);
  add(
    "打开下载页走系统浏览器（IPC）",
    openerCall?.args?.url === customUrl,
    JSON.stringify(openerCall?.args ?? null) +
      (await page.evaluate(() => document.querySelector(".setup-card > .note.danger")?.textContent ?? "")),
  );

  await page.locator(".setup-steps > li:nth-child(3) .setup-row button").click();
  await page.waitForSelector(".setup-inspect", { timeout: 10000 });
  const inspectBox = await text(page, ".setup-inspect");
  add("选文件后展示校验结果", inspectBox.includes("LGPL") && inspectBox.includes("SHA-256"), inspectBox.split("\n").slice(0, 6).join(" / "));
  add("展示真实 SHA-256 值", inspectBox.includes("a".repeat(64)), "64 位哈希已渲染");

  const installButton = page.locator(".setup-inspect button").filter({ hasText: /落位/ });
  add("LGPL 构建安装按钮可用", await installButton.isEnabled(), "enabled=true");

  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-missing-before-install.png"), fullPage: true });

  await installButton.click();
  await page.waitForSelector(".setup", { state: "detached", timeout: 10000 });
  const installCall = await page.evaluate(() =>
    window.__FF_MOCK__.calls.filter((call) => call.cmd === "install_ffmpeg_files").pop(),
  );
  add(
    "安装调用携带路径且默认不允许 GPL",
    installCall?.args?.ffmpegPath === LGPL_PATH && installCall?.args?.allowGpl === false,
    JSON.stringify(installCall?.args ?? null),
  );

  add("安装后离开引导页进入主界面", (await count(page, ".sidenav")) === 1, "侧栏已渲染");
  // v14 起任务列表并入主区（按全部/视频/音频/图片分类），旧底部队列条组件已无引用，
  // 这里断言的是「它没有回来」，而不是「它还在」——旧断言在 v14 结构下会永久红。
  add(
    "安装后不残留已废弃的底部队列条",
    (await count(page, ".queuebar")) === 0,
    "底部队列条未渲染（任务列表在主区，QueueBar 已无调用方）",
  );
  const status = await text(page, ".statusbar");
  add("状态栏显示 FFmpeg 就绪", status.includes("FFmpeg"), status.replace(/\s+/g, " ").slice(0, 80));
  add(
    "状态栏标出当前变体与构建配置",
    // U-08 之后常驻只留「有没有 x264/x265」，完整构建串在 title 里。
    status.includes("Transmutio · x264/x265 缺失"),
    status.replace(/\s+/g, " ").slice(0, 120),
  );
  /* U-136：`软编 {n || "—"}` 会让「0 个软编码器」印成破折号，而同一行硬编 0 印的是 `0`。
     判据：这一段只许是「软编 数字 · 硬编 数字」，不许出现破折号。 */
  const encSeg = (await text(page, ".stat-enc")).replace(/\s+/g, " ").trim();
  add(
    "状态栏编码数不把 0 画成破折号",
    /^软编 \d+ · 硬编 \d+$/.test(encSeg),
    `实测「${encSeg}」`,
  );

  const enqueued = await page.evaluate(() => window.__FF_MOCK__.calls.filter((c) => c.cmd === "enqueue_jobs").length);
  add("不伪造转换（未调用入队）", enqueued === 0, `enqueue_jobs 调用次数=${enqueued}`);
  add("页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");

  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-missing-after-install.png"), fullPage: true });
  await page.close();
  return ["setup-ui-missing-before-install.png", "setup-ui-missing-after-install.png"];
}

async function scenarioNonfree(browser, origin, results) {
  const cfg = {
    tools: nonfreeTools,
    caps: baseCaps({ buildGpl: true, buildNonfree: true }),
    inspection: nonfreeInspection,
    installReturn: installedTools,
    dialogReturn: NONFREE_PATH,
  };
  const { page, pageErrors } = await newPage(browser, origin, cfg);
  const add = (name, ok, detail) =>
    results.push({ scenario: "nonfree-present", name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });

  await page.waitForSelector(".setup", { timeout: 10000 });
  const title = await text(page, ".setup-head h1");
  add("已有不合规构建时标题", title === "当前 FFmpeg 不符合 LGPL 许可路线", title);
  await assertSetupLayout(page, add);
  const note = await text(page, ".setup-head + .note");
  add("说明为何被接管", note.includes("nonfree") && note.includes(NONFREE_PATH), note);

  await page.locator(".setup-steps > li:nth-child(3) .setup-row button").click();
  await page.waitForSelector(".setup-inspect", { timeout: 10000 });
  const inspectBox = await text(page, ".setup-inspect");
  add("nonfree 校验结果标红拒绝", inspectBox.includes("nonfree"), inspectBox.split("\n").slice(0, 5).join(" / "));

  const installButton = page.locator(".setup-inspect button").filter({ hasText: /落位/ });
  add("nonfree 时安装按钮禁用", await installButton.isDisabled(), "disabled=true");
  // U-125：禁点还不够，按钮文案不许自称「校验通过」。
  const installLabel = (await installButton.innerText()).trim();
  add("nonfree 时按钮不自称校验通过", installLabel === "不可落位", `label=${installLabel}`);
  // U-124：原因必须挂在「选择 ffmpeg」那一步里，卡片底部那行在长页里根本看不到。
  const errorNote = await text(page, ".setup-steps > li:nth-child(3) .note.danger");
  add("nonfree 拒绝原因就地显示在选文件步骤", errorNote.includes("nonfree"), errorNote);
  add(
    "卡片底部不再堆错误行",
    (await count(page, ".setup-card > .note.danger")) === 0,
    "setup-card 直挂 .note.danger = 0",
  );

  add("提供仅本机开发的显式开关", (await count(page, ".setup-steps li:has-text('仅本机开发：允许 GPL')")) === 1, "开发覆盖入口存在");
  // 引导页接管时状态栏只留 ffmpeg 状态与版本（U-95）：nonfree 的结论由引导页黄条给出，
  // 状态栏不再印「Transmutio · nonfree」和空的编码/队列读数。
  const status = await text(page, ".statusbar");
  const reason = await text(page, ".setup-card > .note");
  add("nonfree 结论有明确出口", reason.includes("nonfree"), reason.replace(/\s+/g, " ").slice(0, 90));
  add(
    "引导页状态栏不印空的编码与队列",
    !status.includes("软编") && !status.includes("排队") && !status.includes("Transmutio ·"),
    `状态栏 ${status.replace(/\s+/g, " ").slice(0, 80)}`,
  );

  const installed = await page.evaluate(() =>
    window.__FF_MOCK__.calls.filter((call) => call.cmd === "install_ffmpeg_files").length,
  );
  add("未发生任何落位", installed === 0, `install_ffmpeg_files 调用次数=${installed}`);
  const enqueued = await page.evaluate(() => window.__FF_MOCK__.calls.filter((c) => c.cmd === "enqueue_jobs").length);
  add("不伪造转换（未调用入队）", enqueued === 0, `enqueue_jobs 调用次数=${enqueued}`);
  add("页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");

  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-nonfree.png"), fullPage: true });
  await page.close();
  return "setup-ui-nonfree.png";
}

async function scenarioGplVariant(browser, origin, results) {
  const cfg = {
    flavor: FLAVOR_GPL,
    tools: baseTools(),
    caps: capsWithTrialFailures(),
    inspections: [lgplInspection, gplInspection],
    installReturn: installedGplTools,
    toolsAfterInstall: installedGplTools,
    dialogReturn: GPL_PATH,
  };
  const { page, pageErrors } = await newPage(browser, origin, cfg);
  const add = (name, ok, detail) =>
    results.push({ scenario: "gpl-variant", name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });

  await page.waitForSelector(".setup", { timeout: 10000 });
  const title = await text(page, ".setup-head h1");
  add("GPL 版标题文案", title === "第一次使用：先准备 GPL 构建的 FFmpeg", title);
  await assertSetupLayout(page, add);
  // 卡头那段说明收进了问号（U-95）：文本仍在 DOM 里，探针读气泡内容而不是常驻段落。
  const intro = await text(page, ".setup-head .help-body");
  add("GPL 版说明文案", intro.includes("GPL 版") && intro.includes("libx264"), intro.replace(/\s+/g, " ").slice(0, 100));
  const placeholder = await page.locator(".setup-steps > li:nth-child(2) .setup-row input").getAttribute("placeholder");
  add("GPL 版默认下载源指向 gyan.dev", placeholder === "https://www.gyan.dev/ffmpeg/builds/", `placeholder=${placeholder}`);
  add(
    "GPL 版步骤标题区分",
    (await text(page, ".setup-steps > li:nth-child(1) > b")).includes("GPL 构建"),
    await text(page, ".setup-steps > li:nth-child(1) > b"),
  );
  add(
    "GPL 版合规文案区分",
    (await page.locator(".setup-card").innerText()).includes("THIRD-PARTY-NOTICES-GPL.txt"),
    "提及 GPL 专属 notices",
  );
  add(
    "GPL 版不展示 LGPL 开发开关",
    !(await page.locator(".setup-card").innerText()).includes("仅本机开发"),
    "无开发覆盖入口",
  );

  // 第一次选 LGPL 构建：应拒绝并禁用安装
  await page.locator(".setup-steps > li:nth-child(3) .setup-row button").click();
  await page.waitForSelector(".setup-inspect", { timeout: 10000 });
  const installButton = page.locator(".setup-inspect button").filter({ hasText: /落位/ });
  const rejectNote = await text(page, ".setup-steps > li:nth-child(3) .note.danger");
  add(
    "GPL 版拒绝 LGPL 构建",
    (await installButton.isDisabled()) && rejectNote.includes("GPL 构建"),
    `disabled=${await installButton.isDisabled()} note=${rejectNote}`,
  );
  add(
    "GPL 版拒绝时按钮不自称校验通过",
    (await installButton.innerText()).trim() === "不可落位",
    `label=${(await installButton.innerText()).trim()}`,
  );
  // U-126：红条已经给了结论，后端那几条灰 note 不再堆一遍（读数仍在 kv 行里）。
  add(
    "拒绝时不再叠一遍灰色 note",
    (await page.locator(".setup-steps > li:nth-child(3) .note.warn").count()) === 0,
    `.note.warn = ${await page.locator(".setup-steps > li:nth-child(3) .note.warn").count()}`,
  );

  // 第二次选 GPL 构建：应放行，且安装调用固定 allowGpl=true
  await page.locator(".setup-steps > li:nth-child(3) .setup-row button").click();
  await page.waitForFunction(
    () => document.querySelector(".setup-inspect .setup-kv b")?.textContent?.includes("GPL"),
    undefined,
    { timeout: 10000 },
  );
  add("GPL 版接受 GPL 构建", await installButton.isEnabled(), "安装按钮可用");

  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-gpl.png"), fullPage: true });

  await installButton.click();
  await page.waitForSelector(".setup", { state: "detached", timeout: 10000 });
  const installCall = await page.evaluate(() =>
    window.__FF_MOCK__.calls.filter((call) => call.cmd === "install_ffmpeg_files").pop(),
  );
  add(
    "GPL 版安装调用固定 allowGpl=true",
    installCall?.args?.allowGpl === true,
    JSON.stringify(installCall?.args ?? null),
  );
  const status = await text(page, ".statusbar");
  add(
    "GPL 版状态栏标出变体与 GPL 构建",
    status.includes("Transmutio GPL") && status.includes("x264/x265 可用"),
    status.replace(/\s+/g, " ").slice(0, 120),
  );
  add(
    "GPL 版安装后不残留已废弃的底部队列条",
    (await count(page, ".queuebar")) === 0,
    "底部队列条未渲染（任务列表在主区，QueueBar 已无调用方）",
  );
  await assertSettingsModal(page, add);
  await assertButtonCentering(page, add);
  add("页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");
  await page.close();
  return "setup-ui-gpl.png";
}

/**
 * 「已经选了图，但还缺一样东西」时，底栏那一行必须说缺什么（U-110 / 计划 P-05）。
 *
 * 事故形态（1.8.2）：`need`（水印没选素材 / 裁剪窗越界 / GIF 不足 2 张）只写进按钮 title，
 * 底栏 `.fh` 只认 `blocker`，于是选了图却起不来的时刻，用户看得见的那一行还在报
 * 「共 1 张 · 源文件 1.2 MB」，原因要悬停才知道——这正是「就别让人猜」的反面。
 * 修法是把 `blocker ?? need` 收成一句 `attention`，按钮 title 与底栏读同一个值；
 * 这里断的就是「同一句话」而不是「两处各有一句话」。
 */
async function scenarioImageNeed(browser, origin, results) {
  const IMG = "C:\\Users\\Tyler\\Pictures\\in\\封面.png";
  const cfg = { flavor: FLAVOR_GPL, tools: installedGplTools, caps: baseCaps({ buildGpl: true }), dialogReturn: [IMG] };
  const { page, pageErrors } = await newPage(browser, origin, cfg);
  const add = (name, ok, detail) =>
    results.push({ scenario: "image-need", name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim();

  await page.waitForSelector(".sidenav", { timeout: 10000 });
  await page.locator(".grow").filter({ hasText: "图片" }).first().click();
  await page.waitForTimeout(150);
  await page.locator(".side-method").filter({ hasText: "加水印" }).first().click();
  await page.waitForSelector(".bottombar button.main", { timeout: 8000 });

  const empty = norm(await text(page, ".bottombar .fh"));
  // 口径（U-147）：空清单时出口只说一次——主区 .wb-tip 已经说了「加入文件」，底栏不再重复。
  const tip = norm(await text(page, ".wb-tip"));
  add(
    "加水印空清单时出口只说一次（主区有、底栏不重复）",
    tip.includes("加入文件") && !empty.includes("加入文件"),
    `主区=${tip} 底栏=${empty || "（空）"}`
  );

  await page.locator(".bottombar button.main").click();
  await page.waitForTimeout(400);
  const footer = norm(await text(page, ".bottombar .fh"));
  const title = norm(await page.locator(".bottombar button.main").getAttribute("title"));
  const btn = norm(await text(page, ".bottombar button.main"));

  add("选了图但缺水印素材：底栏说出原因", footer.includes("水印素材没选"), footer);
  add(
    "底栏原因与按钮 title 是同一句（单一真源）",
    Boolean(title) && title === footer,
    `title=「${title}」底栏=「${footer}」`,
  );
  add("此时按钮回到「加入文件」而不是灰着的「开始加水印」", btn.includes("加入文件"), `按钮=「${btn}」`);

  // U-112：开关的说明收进问号——右栏不再铺「为每张图片叠加同一张水印图；关闭时不向 ffmpeg 传
  // 任何水印参数」这类常驻灰字；卡片里那段「水印现在是关闭的……」也一并删了（状态只留「未启用」词）。
  const explain = await page.evaluate(() => {
    const visibleHints = [...document.querySelectorAll(".switchrow .hint")].filter((el) => el.getClientRects().length > 0).length;
    const rows = document.querySelectorAll(".switchrow").length;
    const qs = [...document.querySelectorAll(".switchrow .help-q")].filter((el) => el.getClientRects().length > 0).length;
    const offBlocks = document.querySelectorAll(".iw-off").length;
    const helpText = document.querySelector(".pv-stage.iw .help-body")?.textContent || "";
    return { visibleHints, rows, qs, offBlocks, helpKept: helpText.includes("短边百分比") };
  });
  add(
    "开关说明常驻灰字归零（改由问号承载）",
    explain.visibleHints === 0 && explain.qs >= 2,
    `${explain.rows} 个开关行：常驻 .hint 可见 ${explain.visibleHints} 个、问号 ${explain.qs} 个`,
  );
  add(
    "水印卡去掉说明墙，状态只留词（未启用）",
    explain.offBlocks === 0 && (await text(page, ".pv-stage.iw .cb-sum")).includes("未启用"),
    `.iw-off=${explain.offBlocks} · 卡头=「${norm(await text(page, ".pv-stage.iw .cb-sum"))}」`,
  );
  add("推算口径仍在问号里（内容没丢，只是不占版面）", explain.helpKept, explain.helpKept ? "help-body 含「短边百分比」" : "问号内容缺失");
  /* 卡头只留一行状态：以前 `.cb-sum` 里还有一层 `<br>` + 「基准是输出画面（裁 → 旋 → 缩放之后）」，
     而问号里已经写着「先 裁 → 旋 → 缩到最长边，再以输出画面为基准」—— 同一件事说三遍。
     判据量结构（cb-sum 里的 <br> 数）而不是文案，别再靠人眼抓。 */
  const headLine = await page.evaluate(() => {
    const sum = document.querySelector(".pv-stage.iw .cb-sum");
    return {
      breaks: sum ? sum.querySelectorAll("br").length : -1,
      text: sum ? (sum.textContent || "").replace(/\s+/g, " ").trim() : "",
    };
  });
  add(
    "水印卡头只有一行状态（没有第二行说明）",
    headLine.breaks === 0 && !headLine.text.includes("基准是"),
    `br=${headLine.breaks} · 卡头=「${headLine.text}」`,
  );

  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-image-need.png") });
  add("页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");
  await page.close();
  return "setup-ui-image-need.png";
}

/**
 * 任务行：配置只用「色标 + 字母 + 短名」，参数不进列表（U-111 / 计划 P-06）。
 *
 * 口径来自用户反复强调的那条：任务行不显示配置内容，只有色标 + 字母；参数改了哪一步
 * 靠字母对照，不靠在行里摊「码率 6 Mbps · H.264 · medium」。
 *
 * 事故形态：`list_jobs` mock 恒返回 `[]`，门禁现场**根本没有任务行**，
 * 于是「列表里只显示色标 + 字母」这条从来没有判据守着——1.8.x 的每一次界面改动
 * 都可以往行里塞参数而全绿。这里注入三条真实形态的 job（视频完成 / 图片在跑 / 音频排队），
 * 断在结构与文本上，并自带一次反证（往行里注入「码率 6 Mbps」必须被抓到）。
 */
const TASK_FIXTURES = [
  {
    id: "gate-t1",
    kind: "video-compress",
    input: "C:\\Users\\Tyler\\Videos\\in\\假期 剪辑.mp4",
    inputName: "假期 剪辑.mp4",
    output: "C:\\Users\\Tyler\\Videos\\Transmutio\\假期 剪辑.mp4",
    params: { __cfg: { letter: "A", name: "压缩", method: "video-compress" }, __meta: { w: 1920, h: 1080, size: 65432100 } },
    status: "done",
    progress: 1,
    speed: null,
    etaSec: null,
    message: null,
    errorKind: null,
    encoderUsed: "h264_nvenc",
    fallbackNote: null,
    attempts: 1,
    conflict: "suffix",
    logPath: "C:\\Users\\Tyler\\AppData\\Roaming\\app.transmutio.desktop.gpl\\logs\\job-ff-t1.log",
    durationSec: 62.4,
    outputSize: 21500000,
    createdAt: 1,
    startedAt: 2,
    finishedAt: 3,
  },
  {
    id: "gate-t2",
    kind: "image",
    input: "C:\\Users\\Tyler\\Pictures\\in\\封面.png",
    inputName: "封面.png",
    output: "C:\\Users\\Tyler\\Pictures\\Transmutio\\封面.png",
    params: { __cfg: { letter: "C", name: "水印", method: "image-watermark" }, __meta: { w: 1600, h: 900, size: 1204000 } },
    status: "running",
    progress: 0.42,
    speed: "1.8×",
    etaSec: 4,
    message: null,
    errorKind: null,
    encoderUsed: "h264_nvenc",
    fallbackNote: null,
    attempts: 1,
    conflict: "suffix",
    logPath: null,
    durationSec: null,
    outputSize: null,
    createdAt: 4,
    startedAt: 5,
    finishedAt: null,
  },
  {
    id: "gate-t3",
    kind: "audio-normalize",
    input: "C:\\Users\\Tyler\\Music\\in\\口播.wav",
    inputName: "口播.wav",
    output: "C:\\Users\\Tyler\\Music\\Transmutio\\口播.wav",
    params: { __cfg: { letter: "B", name: "标准化", method: "audio-normalize" }, __meta: { size: 8200000 } },
    status: "queued",
    progress: 0,
    speed: null,
    etaSec: null,
    message: null,
    errorKind: null,
    encoderUsed: null,
    fallbackNote: null,
    attempts: 1,
    conflict: "suffix",
    logPath: null,
    durationSec: 192,
    outputSize: null,
    createdAt: 6,
    startedAt: null,
    finishedAt: null,
  },
];

async function scenarioTaskRows(browser, origin, results) {
  // 与 gpl-variant 场景同一套已落位工具：主界面（含任务列）要求 ffmpeg 已就绪，`baseTools()` 的空路径会把人挡在引导页。
  const cfg = {
    flavor: FLAVOR_GPL,
    tools: installedGplTools,
    caps: baseCaps({ buildGpl: true }),
    dialogReturn: null,
    jobs: TASK_FIXTURES,
  };
  const { page, pageErrors } = await newPage(browser, origin, cfg);
  const add = (name, ok, detail) =>
    results.push({ scenario: "task-rows", name, status: ok ? "pass" : "fail", detail, evidence: { source: "DOM", observed: detail } });

  await page.waitForSelector(".sidenav", { timeout: 10000 });
  await page.locator(".qpill").first().click();
  await page.waitForSelector(".trow", { timeout: 8000 });
  await page.waitForTimeout(150);

  const scan = () =>
    page.evaluate((src) => {
      // 用户口径里的「配置内容」：编码器、码率、CRF/CQ、preset、帧率、分辨率以外的参数名。
      const banned = new RegExp(src);
      const rows = [...document.querySelectorAll(".trow")];
      return rows.map((row) => {
        const mark = row.querySelector(".tcfg");
        const cd = mark ? mark.querySelector("i.cd") : null;
        const em = mark ? mark.querySelector("em") : null;
        const letter = (cd?.textContent || "").trim();
        const kids = mark ? [...mark.children].map((el) => el.tagName.toLowerCase()) : [];
        // 只看行内可见文本，不看 title：路径与配置全名本来就在 title 里。
        const visible = (row.innerText || "").replace(/\s+/g, " ").trim();
        return {
          st: row.getAttribute("data-st") || "",
          name: (row.querySelector(".tfl b")?.textContent || "").trim(),
          hasMark: Boolean(mark && cd && em),
          kids,
          letter,
          tone: (cd?.className || "").split(/\s+/).find((c) => /^c\d$/.test(c)) || "",
          short: (em?.textContent || "").trim(),
          markTitle: mark?.getAttribute("title") || "",
          markAria: mark?.getAttribute("aria-label") || "",
          rowTitle: row.getAttribute("title") || "",
          banned: (visible.match(new RegExp(src, "g")) || []).slice(0, 3),
        };
      });
    }, "码率|kbps|Mbps|CRF|crf|preset|预设|帧率|fps|参数|cq=");

  const rows = await scan();
  add(
    "队列里能渲染注入的任务行（判据有现场）",
    rows.length === TASK_FIXTURES.length,
    `行数=${rows.length}（fixture ${TASK_FIXTURES.length} 条）`,
  );

  const markBad = rows.filter((r) => !r.hasMark || r.kids.join(",") !== "i,em" || !/^[A-Z]$/.test(r.letter) || !r.short || r.short.length > 4);
  add(
    "每行配置标记 = 色标 + 单字母 + 短名（无第三个节点）",
    rows.length > 0 && markBad.length === 0,
    markBad.length
      ? `${markBad.length} 行不合格：${markBad.map((r) => `${r.name} 子节点[${r.kids.join(",")}] 字母「${r.letter}」短名「${r.short}」`).join(" | ")}`
      : `${rows.length} 行均为 i.cd + em：${rows.map((r) => `${r.letter}/${r.short}`).join(" ")}`,
  );

  const toneBad = rows.filter((r) => r.tone !== `c${(r.letter.charCodeAt(0) - 65) % 4}`);
  add(
    "色标档位由字母推导（同字母同色）",
    rows.length > 0 && toneBad.length === 0,
    toneBad.length ? toneBad.map((r) => `${r.letter}→${r.tone || "无色标类"}`).join(" | ") : rows.map((r) => `${r.letter}=${r.tone}`).join(" "),
  );

  const titleBad = rows.filter((r) => r.markTitle !== `配置 ${r.letter} · ${r.short}` || r.markAria !== r.markTitle);
  add(
    "配置全名只在 title（配置 X · 名称）",
    rows.length > 0 && titleBad.length === 0,
    titleBad.length ? titleBad.map((r) => `${r.letter} title=「${r.markTitle}」aria=「${r.markAria}」`).join(" | ") : rows.map((r) => `「${r.markTitle}」`).join(" "),
  );

  const bannedRows = rows.filter((r) => r.banned.length);
  add(
    "行内不出现配置内容（参数只在参数栏）",
    rows.length > 0 && bannedRows.length === 0,
    bannedRows.length ? bannedRows.map((r) => `${r.name} 命中「${r.banned.join("/")}」`).join(" | ") : "三条行可见文本里没有码率/CRF/preset/帧率/参数",
  );

  const missing = TASK_FIXTURES.filter((f) => !rows.some((r) => r.name === f.inputName));
  add(
    "每条注入任务都有自己的行（名字对得上）",
    rows.length > 0 && missing.length === 0,
    missing.length ? `缺 ${missing.map((f) => f.inputName).join(" / ")}` : rows.map((r) => `${r.name}（${r.st}）`).join(" | "),
  );

  add(
    "行 title 承载输入 → 输出两条路径",
    rows.length > 0 && rows.every((r) => r.rowTitle.includes("\n→ ")),
    rows.map((r) => r.rowTitle.replace(/\n/g, " ⏎ ").slice(0, 80)).join(" | ") || "无行",
  );

  // U-113：列表列宽到 420 时，底部「并发」这颗标签曾被挤成「并」上「发」下。
  // 折行的唯一可测特征就是同一个文本节点出现多段矩形，所以这里量文本节点的行数，不看盒子高度
  // （flex 居中会把盒子高度掩盖掉，这正是上一轮没发现它的原因）。
  const concurrency = await page.evaluate(() => {
    const label = document.querySelector(".tfoot-inline");
    if (!label) return null;
    const node = [...label.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (!node) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()];
    return { text: node.textContent.trim(), lines: rects.length, tops: rects.map((r) => Math.round(r.top)) };
  });
  add(
    "任务列底部「并发」标签单行不折行",
    Boolean(concurrency) && concurrency.lines === 1,
    concurrency ? `「${concurrency.text}」文本矩形 ${concurrency.lines} 段 top=${concurrency.tops.join("/")}` : "找不到并发标签",
  );

  // 反证：判据不能是空转。往第一行塞一句参数，必须被抓到。
  await page.evaluate(() => {
    const row = document.querySelector(".trow");
    const span = document.createElement("span");
    span.textContent = "码率 6 Mbps";
    row.appendChild(span);
  });
  const mutated = await scan();
  add(
    "判据自反证（注入参数词必红）",
    mutated.some((r) => r.banned.length > 0),
    mutated.find((r) => r.banned.length)?.banned.join("/") || "注入后仍未命中——判据是空转的",
  );
  await page.evaluate(() => {
    const row = document.querySelector(".trow");
    row.removeChild(row.lastElementChild);
  });

  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "setup-ui-taskrows.png") });
  add("页面无未捕获异常", pageErrors.length === 0, pageErrors.join("; ") || "无");
  await page.close();
  return "setup-ui-taskrows.png";
}

/**
 * 按钮内容居中：全站扫一遍，不只验当前这一屏。
 *
 * 事故形态（v1.5.0）：26 个方法面板上的 24×24 图标按钮（`.sibtn`、`.collapse`、`.addps`）
 * 只写了宽高，没清 UA 的 `padding: 1px 6px`，16px 图标被挤出内容区并整体右移 3px；
 * 20px 的「＋」同理会偏。上一轮只把 `.iconbtn`（设置关闭按钮）修好就以为没事了，
 * 因为自检只看了设置弹窗——这是典型「判据覆盖没跟上对象族」。
 *
 * 口径：紧凑按钮（宽≤40 且高≤40，或类名在固定尺寸集合里）逐个量
 * 「内容包围盒中心」对「按钮盒中心」，水平与垂直都不得超过 1px；
 * 文字按钮（`.tab`、`.segmented button`）只判水平。覆盖 26 个方法面板 + 设置弹窗 8 组。
 */
async function assertButtonCentering(page, add) {
  const COMPACT = "^(iconbtn|sibtn|collapse|addps|fl-row-remove|ibn)$";
  const scan = () =>
    page.evaluate((compactSrc) => {
      const compact = new RegExp(compactSrc);
      const bad = [];
      let total = 0;
      for (const el of document.querySelectorAll("button")) {
        if (!el.getClientRects().length) continue;
        const r = el.getBoundingClientRect();
        const cls = String(el.className || "");
        const isCompact = (r.width <= 40 && r.height <= 40) || compact.test(cls.split(/\s+/)[0] || "");
        const isText = Boolean(el.closest(".segmented")) || /\btab\b/.test(cls);
        if (!isCompact && !isText) continue;
        total += 1;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        const grow = (b) => {
          if (!b || b.width <= 0 || b.height <= 0) return;
          minX = Math.min(minX, b.left); minY = Math.min(minY, b.top);
          maxX = Math.max(maxX, b.right); maxY = Math.max(maxY, b.bottom);
        };
        for (const child of el.children) {
          if (getComputedStyle(child).display === "none") continue;
          grow(child.getBoundingClientRect());
        }
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          grow(range.getBoundingClientRect());
        }
        if (!isFinite(minX)) continue;
        const dx = (minX + maxX) / 2 - (r.left + r.width / 2);
        const dy = (minY + maxY) / 2 - (r.top + r.height / 2);
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          bad.push(`${cls || "(无类名)"}「${(el.textContent || "").trim().slice(0, 12)}」 dx=${dx.toFixed(1)} dy=${dy.toFixed(1)} ${Math.round(r.width)}×${Math.round(r.height)}`);
        }
      }
      return { total, bad };
    }, COMPACT);

  const groupTabs = page.locator(".grow");
  const groupCount = await groupTabs.count();
  let panels = 0;
  let total = 0;
  const bad = [];
  for (let g = 0; g < groupCount; g += 1) {
    await groupTabs.nth(g).click();
    await page.waitForTimeout(120);
    const items = await page.locator(".side-method").count();
    for (let i = 0; i < items; i += 1) {
      await page.locator(".side-method").nth(i).click();
      await page.waitForTimeout(80);
      const result = await scan();
      total += result.total;
      bad.push(...result.bad.map((row) => `[${g}/${i}] ${row}`));
      panels += 1;
    }
  }
  add(
    `${panels} 个方法面板的按钮内容居中（≤1 px）`,
    panels >= 20 && bad.length === 0,
    bad.length ? `偏移 ${bad.length} 处：${bad.slice(0, 5).join(" | ")}` : `${panels} 屏共 ${total} 个按钮样本，最大偏移 ≤1 px`,
  );

  await page.locator('button[title="设置"]').first().click();
  await page.waitForSelector(".settings-modal", { timeout: 8000 });
  await page.waitForTimeout(250);
  const tabs = await page.locator(".settings-nav button").count();
  let settingsTotal = 0;
  const settingsBad = [];
  for (let i = 0; i < tabs; i += 1) {
    await page.locator(".settings-nav button").nth(i).click();
    await page.waitForTimeout(100);
    const result = await scan();
    settingsTotal += result.total;
    settingsBad.push(...result.bad);
  }
  add(
    `设置弹窗 ${tabs} 组按钮内容居中（≤1 px）`,
    tabs === 8 && settingsBad.length === 0,
    settingsBad.length ? `偏移 ${settingsBad.length} 处：${settingsBad.slice(0, 5).join(" | ")}` : `8 组共 ${settingsTotal} 个按钮样本，最大偏移 ≤1 px`,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await mkdir(SAMPLE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SAMPLE_DIR, "btn-center-main.png") });
}

/**
 * 设置弹窗（居中 modal + 左侧分组导航）的几何与交互判据。
 *
 * 事故形态（v1.5.0）：八组竖排在一条 460px 抽屉里，改「并发数」要滚过 FFmpeg 与 35 项能力明细；
 * 改成左导航后要守的四件事：弹窗真居中、导航不压内容、一次只渲染当前组、切换与关闭即时生效。
 * 另外逐配色 × 明暗量一遍选中/未选中的对比度与底色差——只看默认配色会把暖色板下的失效漏掉。
 */
async function assertSettingsModal(page, add) {
  /* 切组统一入口：点不到就把「弹窗还在不在 + 页面报的错」一起打出来，别让一条超时
     把后面几十条判据连带吞掉（DT-2123 就是这么出现的）。 */
  const clickTab = async (label) => {
    const tab = page.locator(`.settings-nav [role="tab"]`).filter({ hasText: label });
    try {
      await tab.click({ timeout: 5000 });
    } catch (err) {
      let diag = { modals: -1, navs: -1, tabs: ["evaluate 失败"] };
      try {
        diag = await page.evaluate(() => ({
          modals: document.querySelectorAll(".settings-modal, [role='dialog']").length,
          navs: document.querySelectorAll(".settings-nav").length,
          tabs: [...document.querySelectorAll(".settings-nav [role='tab']")].map((el) => el.textContent.trim()),
        }));
        const where = await page.evaluate(() => ({
          href: location.href,
          title: document.title,
          bodyLen: document.body.innerHTML.length,
          head: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 120),
        }));
        console.log(`[where] ${where.href} | ${where.title} | len=${where.bodyLen} | ${where.head}`);
      } catch (inner) {
        diag.tabs = [`evaluate 也失败：${String(inner).split("\n")[0]}`];
      }
      const errs = (page.__errs || []).slice(-3).join(" || ") || "页面未报错";
      console.log(`[tab-fail] ${label} | ${String(err).split("\n")[0]} | 弹窗=${diag.modals} 导航=${diag.navs} 标签=${diag.tabs.join("/")} | 页面错误=${errs}`);
      add(
        `切到「${label}」能点到`,
        false,
        `${String(err).split("\n")[0]} | 弹窗=${diag.modals} 导航=${diag.navs} 标签=${diag.tabs.join("/") || "无"}`,
      );
      return false;
    }
    await page.waitForTimeout(120);
    return true;
  };
  const FEATURE = {
    "外观与语言": "配色方案",
    "任务与输出": "同时运行的任务数",
    "FFmpeg": "可执行文件路径",
    "硬件能力": "视频编码可用",
    "许可策略": "软件编码",
    "预设": "导出预设",
    "诊断与更新": "导出诊断日志",
    "关于": "技术栈",
  };
  const LABELS = Object.keys(FEATURE);

  await page.locator('button[title="设置"]').first().click();
  await page.waitForSelector(".settings-modal", { timeout: 8000 });
  await page.waitForTimeout(250); // ff-slide-up 落定再量

  const geo = await page.evaluate(() => {
    const modal = document.querySelector(".settings-modal");
    const nav = document.querySelector(".settings-nav");
    const pane = document.querySelector(".settings-pane");
    const body = document.querySelector(".settings-pane-body");
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const r = modal.getBoundingClientRect();
    const nr = nav.getBoundingClientRect();
    const pr = pane.getBoundingClientRect();
    const tabs = [...document.querySelectorAll('.settings-nav [role="tab"]')];
    const closeBtn = modal.querySelector(".settings-head .iconbtn");
    const cs = closeBtn ? getComputedStyle(closeBtn) : null;
    const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
    const active = document.activeElement;
    return {
      vw,
      vh,
      modal: { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 },
      nav: { w: nr.width, h: nr.height, x: nr.x, right: nr.right, padLeft: 0 },
      pane: { x: pr.x, w: pr.width },
      tabCount: tabs.length,
      selected: tabs.filter((t) => t.getAttribute("aria-selected") === "true").length,
      tabHeights: tabs.map((t) => Math.round(t.getBoundingClientRect().height)),
      tabClip: tabs.map((t) => Math.round(t.scrollWidth - t.clientWidth)),
      tabPadLeft: tabs.length ? getComputedStyle(tabs[0]).paddingLeft : "—",
      navItems: tabs.map((t) => {
        const tr = t.getBoundingClientRect();
        const svg = t.querySelector("svg");
        return {
          label: (t.textContent || "").trim(),
          x: tr.x,
          cx: tr.x + tr.width / 2,
          w: tr.width,
          svgCx: svg ? svg.getBoundingClientRect().x + svg.getBoundingClientRect().width / 2 : null,
        };
      }),
      bodyScroll: body.scrollHeight - body.clientHeight,
      close: cs
        ? {
            bg: cs.backgroundColor,
            color: cs.color,
            outline: cs.outlineStyle + " " + cs.outlineWidth + " " + cs.outlineColor,
            shadow: cs.boxShadow,
            border: cs.borderTopWidth + " " + cs.borderTopStyle + " " + cs.borderTopColor,
            rect: cr ? { x: cr.x, y: cr.y, w: cr.width, h: cr.height } : null,
          }
        : null,
      activeInPane: Boolean(document.activeElement && document.querySelector(".settings-pane").contains(document.activeElement)),
      activeTag: active ? `${active.tagName}.${String(active.className).slice(0, 24)}` : "none",
    };
  });

  add(
    "弹窗居中（内容中心 ↔ 视口中心）",
    Math.abs(geo.modal.cx - geo.vw / 2) <= 0.75 && Math.abs(geo.modal.cy - geo.vh / 2) <= 0.75,
    `modal.cx=${geo.modal.cx.toFixed(2)} vw/2=${(geo.vw / 2).toFixed(2)}；modal.cy=${geo.modal.cy.toFixed(2)} vh/2=${(geo.vh / 2).toFixed(2)}`,
  );
  add("弹窗宽度 880 / 高度随内容（400～86vh）", Math.abs(geo.modal.w - 880) <= 1 && geo.modal.h >= 400 && geo.modal.h <= geo.vh * 0.87, `实测 ${geo.modal.w}×${geo.modal.h}，86vh=${(geo.vh * 0.86).toFixed(1)}`);
  add("弹窗不溢出视口", geo.modal.x >= 0 && geo.modal.y >= 0 && geo.modal.x + geo.modal.w <= geo.vw && geo.modal.y + geo.modal.h <= geo.vh, `x=${geo.modal.x} y=${geo.modal.y}`);
  add("左导航 8 组", geo.tabCount === 8, `实测 ${geo.tabCount} 项`);
  add("导航恰有一项选中", geo.selected === 1, `aria-selected=true 共 ${geo.selected} 项`);
  add("导航与内容不重叠", geo.pane.x >= geo.nav.right - 1, `nav.right=${geo.nav.right.toFixed(2)} pane.x=${geo.pane.x.toFixed(2)}`);
  add("导航宽 208（含 1px 分隔线由边框计）", Math.abs(geo.nav.w - 208) <= 1, `实测 ${geo.nav.w}`);
  add("导航项高度 ≥ 24", geo.tabHeights.every((h) => h >= 24), `高度序列 ${geo.tabHeights.join("/")}`);
  add("导航项文字不裁切", geo.tabClip.every((d) => d <= 0), `scrollWidth-clientWidth=%${geo.tabClip.join("/")}`);
  // 窄带成对量：容器宽 + 内容相对位置（图标与文字的起点在同一列）
  add(
    "导航项图标与文字同列（同一基线）",
    geo.navItems.every((item) => Math.abs(item.svgCx - item.x - 14) <= 6),
    geo.navItems.map((item) => `${item.label}:svg.cx-x=${item.svgCx === null ? "—" : (item.svgCx - item.x).toFixed(1)}`).join("；"),
  );
  add("打开后焦点在内容区", geo.activeInPane, `焦点落在 ${geo.activeTag}`);
  add(
    "关闭按钮不出现非设计的白底/白环",
    Boolean(geo.close) &&
      geo.close.bg !== "rgb(255, 255, 255)" &&
      geo.close.border.startsWith("0") &&
      !/rgb\(255, 255, 255\)/.test(geo.close.outline),
    geo.close ? `bg=${geo.close.bg} color=${geo.close.color} outline=${geo.close.outline} shadow=${geo.close.shadow} border=${geo.close.border}` : "找不到关闭按钮",
  );

  /* 八组逐一切换：标题同步、本组内容在、其它组内容不在（证明一次只渲染一组）。 */
  for (const label of LABELS) {
    if (!(await clickTab(label))) break;
    const navs = await page.evaluate(() => document.querySelectorAll(".settings-nav").length);
    if (navs === 0) {
      add(`组「${label}」切过去后弹窗仍在`, false, "点击后设置弹窗被卸载");
      break;
    }
    const info = await page.evaluate(({ feature, labels }) => {
      const h2 = (document.querySelector(".settings-pane-head h2")?.textContent || "").trim();
      const body = document.querySelector(".settings-pane-body");
      const txt = (body?.innerText || "").replace(/\s+/g, "");
      const others = labels.filter((item) => item !== feature.key).map((item) => ({
        label: item,
        hit: (body?.innerText || "").includes(feature.words[item]),
      }));
      const norm = (value) => String(value).replace(/\s+/g, "");
      return {
        h2,
        chars: txt.length,
        featureHit: txt.includes(norm(feature.words[feature.key])),
        othersHit: others.filter((o) => o.hit).map((o) => o.label),
        overflowX: body.scrollWidth - body.clientWidth,
        scroll: body.scrollHeight - body.clientHeight,
        clientH: body.clientHeight,
        scrollH: body.scrollHeight,
        /* 控件数：判据不能拿「正文字数」当「本组有内容」的代理。
           预设组只剩两颗按钮（说明已收进问号）时正文只有 8 字，但组是有内容的。 */
        controls: body.querySelectorAll("button, input, select, textarea, .switch, .palette, .kv").length,
      };
    }, { feature: { key: label, words: FEATURE }, labels: LABELS });
    add(`组「${label}」标题同步`, info.h2 === label, `pane 标题=${info.h2}`);
    add(
      `组「${label}」本组内容在默认面`,
      info.featureHit && (info.chars > 20 || info.controls >= 1),
      `命中「${FEATURE[label]}」=${info.featureHit}，正文 ${info.chars} 字，控件 ${info.controls} 个`,
    );
    add(`组「${label}」未混入其它组内容`, info.othersHit.length === 0, info.othersHit.length ? `混入：${info.othersHit.join(" / ")}` : "无");
    add(`组「${label}」无横向溢出`, info.overflowX <= 2, `scrollWidth-clientWidth=${info.overflowX}`);
  }

  /* P-16 / U-134：事实行不能只判「不空」——每页要有可核对的事实行，且**值不能是占位符**。
     U-132 就是这么溜过去的：关于页那行读的是一个后端从没填过的字段，屏幕上永远是
     「FFmpeg 构建配置 — · gpl」，「不空」判据一路绿。现在 `—` 与 `— · …` 直接判红。 */
  const FACT_PAGES = [
    { label: "外观与语言", minKv: 1, must: ["当前生效"] },
    { label: "FFmpeg", minKv: 3, must: ["来源", "路径", "版本"] },
    { label: "硬件能力", minKv: 3, must: ["硬件编码", "解码加速", "当前 FFmpeg"] },
    { label: "许可策略", minKv: 4, must: ["当前 FFmpeg"] },
    { label: "预设", minKv: 3, must: ["面板参数", "输出命名"] },
    { label: "诊断与更新", minKv: 4, must: ["当前版本", "更新通道", "平台", "签名校验"] },
    { label: "关于", minKv: 6, must: ["版本", "发行变体", "FFmpeg"] },
  ];
  for (const spec of FACT_PAGES) {
    if (!(await clickTab(spec.label))) break;
    const facts = await page.evaluate(() => {
      const body = document.querySelector(".settings-pane-body");
      /* 缺 pane 要判红，不许抛错把后面所有判据一起带走（DT 里那句「探针自己炸了比判据红更难查」）。 */
      if (!body) return { list: [], squeezed: [], missingPane: true };
      const rows = [...body.querySelectorAll(".kv")];
      const kLines = (row) => {
        const span = row.querySelector("span");
        const lh = parseFloat(getComputedStyle(row).lineHeight) || 1;
        return Math.round((span?.getBoundingClientRect().height || 0) / lh);
      };
      const list = rows.map((row) => ({
        k: (row.querySelector("span")?.textContent || "").trim(),
        v: (row.querySelector("b")?.textContent || "").replace(/\s+/g, " ").trim(),
        kLines: kLines(row),
      }));
      /* U-130/U-134 压力位：真实键名只在「值很长」（本机 6 家厂商全列出）时才被挤折。
         mock 数据下值很短，光看静态读数测不出来 —— 所以每行塞一次最长值再量。
         第一版只量了第一行，等于给「其它行会被挤折」留了后门（DT-2121）。
         ⚠ 但绝不能改真实节点：直接写 val.textContent 会顶掉 React 记着的 child 引用，
         下一次重渲染就 removeChild 报错、整棵树进 ErrorBoundary（本轮就是这么把弹窗测没的）。
         这里改成克隆到屏幕外、同宽的空壳容器里量，真实 DOM 只读不写。 */
      const long = "NVENC · NVIDIA 0/3 · AMF · AMD 2/3 · QSV · Intel 0/3 · VideoToolbox · Apple 0/2 · D3D12VA · Windows 2/2 · VAAPI · Linux 0/3";
      const squeezed = [];
      const template = rows[0]?.parentElement;
      if (template) {
        const host = document.createElement("div");
        host.style.cssText = `position:fixed;left:-9999px;top:0;width:${template.clientWidth}px;pointer-events:none;`;
        const shell = template.cloneNode(false);
        host.appendChild(shell);
        document.body.appendChild(host);
        try {
          for (const row of rows) {
            if (!row.querySelector("b")) continue;
            const clone = row.cloneNode(true);
            shell.appendChild(clone);
            clone.querySelector("b").textContent = long;
            const lh = parseFloat(getComputedStyle(clone).lineHeight) || 1;
            const lines = Math.round((clone.querySelector("span").getBoundingClientRect().height || 0) / lh);
            if (lines > 1) squeezed.push(clone.querySelector("span").textContent.trim());
            clone.remove();
          }
        } finally {
          host.remove();
        }
      }
      return { list, squeezed, missingPane: false };
    });
    add(
      `${spec.label}：设置内容区在渲染`,
      !facts.missingPane,
      facts.missingPane ? "点了导航却没有 .settings-pane-body（弹窗已卸载或崩溃）" : "pane 在位",
    );
    const missing = spec.must.filter((key) => !facts.list.some((row) => row.k === key && row.v.length > 0));
    add(
      `${spec.label}：事实行 ≥${spec.minKv} 且含 ${spec.must.join(" / ")}`,
      facts.list.length >= spec.minKv && missing.length === 0,
      `${facts.list.length} 行${missing.length ? `；缺 ${missing.join("、")}` : ""}`,
    );
    /* 占位符当读数：整值就是 `—`、或以 `— ·` 开头（后面还跟着别的东西最像真读数）。 */
    const placeholders = facts.list.filter((row) => row.v === "" || row.v === "—" || /^—\s*·/.test(row.v)).map((row) => row.k);
    add(
      `${spec.label}：事实行不是占位符`,
      placeholders.length === 0,
      placeholders.length ? `占位符当读数：${placeholders.join("、")}` : `${facts.list.length} 行都有真值`,
    );
    const wrapped = facts.list.filter((row) => row.kLines > 1).map((row) => row.k);
    for (const key of facts.squeezed) wrapped.push(`${key}（长值压力位）`);
    add(
      `${spec.label}：键名不折行`,
      wrapped.length === 0,
      wrapped.length ? `折成多行：${wrapped.join("、")}` : `${facts.list.length} 行键名均单行（含长值压力位）`,
    );
    /* 上了长值压力位之后弹窗还在不在：不在说明这页渲染把整棵弹窗带崩了，后面的 click 会一路超时。 */
    const alive = await page.evaluate(() => document.querySelectorAll(".settings-pane-body").length > 0);
    if (!alive) {
      add(`${spec.label}：压力位后弹窗仍在`, false, "本组量完长值后弹窗被卸载（渲染异常）");
      break;
    }
  }

  /* U-135：上一条只逐页覆盖了 4 组，剩下的「任务与输出 / FFmpeg / 许可策略 / 预设」里
     同样有 `—` 当读数（FFmpeg 页路径与版本、许可策略页更新通道）。这里按组全扫一遍，
     条件与逐页那条一致：整值 `—`、或以 `— ·` 开头即红。 */
  const ALL_SECTIONS = ["外观与语言", "任务与输出", "FFmpeg", "硬件能力", "许可策略", "预设", "诊断与更新", "关于"];
  const placeholderHits = [];
  for (const label of ALL_SECTIONS) {
    if (!(await clickTab(label))) {
      placeholderHits.push(`切不过去/${label}`);
      break;
    }
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll(".settings-pane-body .kv")].map((row) => ({
        k: (row.querySelector("span")?.textContent || "").trim(),
        v: (row.querySelector("b")?.textContent || "").replace(/\s+/g, " ").trim(),
      })),
    );
    for (const row of rows) {
      if (row.v === "" || row.v === "—" || /^—\s*·/.test(row.v)) placeholderHits.push(`${label}/${row.k}`);
    }
  }
  add(
    "设置八组：没有一处占位符当读数",
    placeholderHits.length === 0,
    placeholderHits.length ? `占位符当读数：${placeholderHits.join("、")}` : `${ALL_SECTIONS.length} 组全扫，0 处`,
  );

  /* U-131：诊断页的动作原来分两处（「检查更新 / 打开主页」在卡里，「导出诊断日志」孤零零挂在卡外一行）。
     判据：三个动作按钮的父容器是同一个元素，且在同一行（offsetTop 差 ≤1）。 */
  await clickTab("诊断与更新");
  const acts = await page.evaluate(() => {
    const btn = (text) =>
      [...document.querySelectorAll(".settings-pane-body button")].find((el) => (el.textContent || "").trim() === text);
    const names = ["检查更新", "打开主页", "导出诊断日志"];
    const hits = names.map((n) => btn(n));
    if (hits.some((el) => !el)) return { missing: names.filter((_, i) => !hits[i]) };
    const parents = hits.map((el) => el.parentElement);
    return {
      sameParent: parents.every((p) => p === parents[0]),
      sameRow: Math.max(...hits.map((el) => el.offsetTop)) - Math.min(...hits.map((el) => el.offsetTop)) <= 1,
      tops: hits.map((el) => el.offsetTop),
    };
  });
  add(
    "诊断与更新：三个动作同卡同一行",
    !acts.missing && acts.sameParent && acts.sameRow,
    acts.missing ? `缺按钮：${acts.missing.join("、")}` : `同父=${acts.sameParent} 同行=${acts.sameRow} tops=${acts.tops.join("/")}`,
  );

  /* FFmpeg 组的状态诚实性：许可结论只出现一次，且不把「已经能用的构建」说成「仅本地开发验证」。
     事故形态（1.7.3）：GPL 版里 kv 写着「GPL · 可用 libx264 / libx265」，同一屏下面又挂一条
     101 字红条「仅可用于本地开发验证，不得随默认安装包分发」——后端 warning 与前端判定各说了一遍，
     变体语境还错了（GPL 版本来就为此准备）。 */
  await clickTab("FFmpeg");
  await page.waitForTimeout(20);
  const lic = await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const visible = (el) => el.getClientRects().length > 0;
    const blocks = [...body.querySelectorAll(".kv, .note")].filter(visible).map((el) => ({
      cls: String(el.className).trim(),
      /* kv 的「路径」会带 `…-gpl\ffmpeg.exe`，按词面匹配 GPL 会把它当成许可结论；
         许可结论只认 kv 的标签（「构建许可」）与 note 的正文。 */
      label: el.classList.contains("kv") ? (el.querySelector("span")?.textContent || "").trim() : "",
      text: (el.textContent || "").replace(/\s+/g, " ").trim(),
    }));
    return {
      verdict: blocks.filter(
        (b) => b.cls.includes("note") ? /GPL|nonfree|LGPL/i.test(b.text) : /许可/.test(b.label),
      ),
      text: (body.innerText || "").replace(/\s+/g, " "),
    };
  });
  add(
    "FFmpeg 组许可结论只说一遍",
    lic.verdict.length <= 1,
    lic.verdict.length ? lic.verdict.map((b) => `[${b.cls}] ${b.text.slice(0, 40)}`).join(" | ") : "本场景无构建许可结论",
  );
  add(
    "FFmpeg 组不把可用构建说成仅本地开发验证",
    !/本地开发验证|不得随默认安装包分发/.test(lic.text),
    (lic.text.match(/[^。]*?(本地开发验证|不得随默认安装包分发)[^。]*。?/) || ["无"])[0].slice(0, 80),
  );
  /* 「未生效」标只在「存的值 ≠ 生效的值」时出现：路径留空（自动查找）时不该亮，否则每屏都挂一个假警告。 */
  add("FFmpeg 路径留空时不亮「未生效」标", !/未生效/.test(lic.text), /未生效/.test(lic.text) ? "默认状态出现了未生效标" : "无");

  /* 「同一个结论只说一遍」推广到其余组（U-97）。
     事故形态（1.7.4）：关机的规则同时出现在下拉项文字、选中后的 88 字常驻黄条、以及组问号里三处；
     硬件能力摘要行报了指纹，展开明细里又挂一条「指纹」kv；FFmpeg 填了用不上的路径，「未生效」标
     与后端「指定的 ffmpeg 路径不存在」warning 同屏各说一遍。 */
  const noteCount = async () =>
    await page.evaluate(() => {
      const body = document.querySelector(".settings-pane-body");
      const visible = (el) => el.getClientRects().length > 0;
      return [...body.querySelectorAll(".note")].filter(visible).length;
    });
  await clickTab("任务与输出");
  await page.waitForTimeout(20);
  const taskNotesIdle = await noteCount();
  const helpText = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .help-body")].map((el) => (el.textContent || "").replace(/\s+/g, " ")).join(" | "),
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator('.field').filter({ hasText: "批次完成后" }).locator("select").selectOption("shutdown");
  await page.waitForTimeout(220);
  const taskNotesShutdown = await noteCount();
  add(
    "任务与输出：选中「关机」不新增常驻说明段",
    taskNotesShutdown <= taskNotesIdle && taskNotesShutdown === 0,
    `默认 ${taskNotesIdle} 条 → 选中后 ${taskNotesShutdown} 条`,
  );
  add("任务与输出：关机规则收在问号里", /ALLOW_SHUTDOWN/.test(helpText), helpText.slice(0, 100));
  /* 改回去，别把「关机」留在后续用例的场景里。 */
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator('.field').filter({ hasText: "批次完成后" }).locator("select").selectOption("none");
  await page.waitForTimeout(160);

  await clickTab("硬件能力");
  await page.waitForTimeout(40);
  /* U-103：展开明细不许再把高度冻在展开前（一屏只剩 3 行多），改成钉顶边往下长。 */
  const sheetBox = () =>
    page.evaluate(() => {
      const modal = document.querySelector(".settings-modal");
      if (!modal) return null;
      const r = modal.getBoundingClientRect();
      const pane = document.querySelector(".settings-pane-body");
      const pr = pane ? pane.getBoundingClientRect() : null;
      const visible = [...document.querySelectorAll(".settings-pane-body .cap-row")].filter((el) => {
        const rr = el.getBoundingClientRect();
        return pr && rr.top >= pr.top - 1 && rr.bottom <= pr.bottom + 1;
      }).length;
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        h: Math.round(r.height),
        pinned: document.querySelector(".settings-backdrop")?.getAttribute("data-pinned") ?? "",
        detail: modal.getAttribute("data-detail-open") ?? "",
        visible,
        vh: window.innerHeight,
      };
    });
  const capBefore = await sheetBox();
  const detailBtn = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
  let capPrints = null;
  let capRawPrint = null;
  let capMore = null;
  let capReadyRows = [];
  let capBlockedRows = [];
  let capRows = [];
  if (await detailBtn.count()) {
    await detailBtn.click();
    await page.waitForTimeout(260);
    const capAfter = await sheetBox();
    add(
      "硬件能力：展开后钉住顶边，按钮不被顶跑",
      capAfter?.pinned === "1" && capBefore && Math.abs(capAfter.top - capBefore.top) <= 2,
      capBefore && capAfter ? `top ${capBefore.top} → ${capAfter.top}，pinned=${capAfter.pinned}` : "没读到弹窗",
    );
    add(
      "硬件能力：展开后高度不缩水、也不越过视口底",
      capAfter !== null && capBefore !== null && capAfter.h >= capBefore.h - 2 && capAfter.bottom <= capAfter.vh - 4,
      capAfter && capBefore ? `h ${capBefore.h} → ${capAfter.h}，bottom=${capAfter.bottom} vh=${capAfter.vh}` : "没读到弹窗",
    );
    /* U-102：明细默认只给能用的；原始缓存指纹收进本组问号，界面正文里一条不留。 */
    const view = await page.evaluate(() => {
      const body = document.querySelector(".settings-pane-body");
      const text = (body.innerText || "").replace(/\s+/g, " ");
      const more = body.querySelector(".cap-more");
      return {
        prints: (text.match(/指纹/g) || []).length,
        raw: (text.match(/mock\|v2|v5\|9\.1-full_build/) || []).length,
        more: more ? (more.textContent || "").replace(/\s+/g, " ").trim() : "",
        ready: [...body.querySelectorAll(".cap-row")].map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
        helpFull: (() => {
          const h = document.querySelector(".settings-pane-title .help-body");
          return h ? (h.textContent || "").replace(/\s+/g, " ") : "";
        })(),
      };
    });
    capPrints = view.prints;
    capRawPrint = view.raw;
    capMore = view.more;
    capReadyRows = view.ready;
    add("硬件能力：明细默认只列能用的", view.ready.every((row) => !/用不了|不可用|没有可用/.test(row)), view.ready.join(" | ").slice(0, 140) || "无可用项");
    add("硬件能力：用不了的折成一行入口", /另有 \d+ 项目前用不了/.test(view.more), view.more || "没有折叠入口");
    add("硬件能力：原始缓存指纹不进界面正文", view.raw === 0 && capPrints === 0, `正文去掉指纹 0 次、原始串 ${view.raw} 次`);
    add("硬件能力：指纹收在组问号里", /缓存指纹：mock/.test(view.helpFull), view.helpFull.slice(-60) || "问号里没有指纹");
    /* U-105：明细一行搜索 + 三档状态（全部 / 可用 / 用不了），不写说明句。 */
    const capProbe = () =>
      page.evaluate(() => {
        const body = document.querySelector(".settings-pane-body");
        const modal = document.querySelector(".settings-modal");
        const rows = [...body.querySelectorAll(".cap-row")];
        return {
          rows: rows.map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
          bad: rows.filter((el) => el.querySelector(".enc-dot.bad")).length,
          ok: rows.filter((el) => el.querySelector(".enc-dot.ok")).length,
          small: rows.filter((el) => el.querySelector("small")).length,
          more: (body.querySelector(".cap-more")?.textContent ?? "").replace(/\s+/g, " ").trim(),
          empty: (body.querySelector(".cap-empty")?.textContent ?? "").replace(/\s+/g, " ").trim(),
          bottom: modal ? Math.round(modal.getBoundingClientRect().bottom) : 0,
          vh: window.innerHeight,
          seg: [...body.querySelectorAll(".cap-filter .segmented button")].map((el) => el.textContent.trim()),
          filterText: (body.querySelector(".cap-filter")?.textContent ?? "").replace(/\s+/g, ""),
          query: body.querySelector(".cap-search input")?.value ?? null,
          heads: [...body.querySelectorAll(".cap-group")].map((el) => (el.textContent ?? "").trim()),
        };
      });
    const capFilterBtn = (label) => page.locator(".settings-pane-body .cap-filter .segmented button").filter({ hasText: label }).first();
    const capSearch = page.locator(".settings-pane-body .cap-search input").first();
    const capBase = await capProbe();
    add(
      "硬件能力：明细有搜索框和三档状态，且不带说明句",
      capBase.query !== null && capBase.seg.join("/") === "全部/可用/用不了" && capBase.filterText === "全部可用用不了",
      `query=${JSON.stringify(capBase.query)} 档位=${capBase.seg.join("/")}`,
    );
    let capSearched = capBase;
    let capBlockedOnly = capBase;
    let capReadyOnly = capBase;
    let capNoHit = capBase;
    let capRestored = capBase;
    if (capBase.query !== null && (await capSearch.count())) {
      await capSearch.fill("nvenc");
      await page.waitForTimeout(140);
      capSearched = await capProbe();
      add(
        "硬件能力：搜索只剩命中的行",
        /* 命中集合跨可用与不可用两组，不能拿「默认视图只列可用」的行数当基线比大小。 */
        capSearched.rows.length > 0 && capSearched.rows.every((row) => /nvenc/i.test(row)) && capSearched.more === "",
        `默认 ${capBase.rows.length} 行 + 折起 ${capBase.more} → 搜索 ${capSearched.rows.length} 行：${capSearched.rows.join(" | ").slice(0, 100)}`,
      );
      /* U-116（P-09）：搜索认家族名。「linux」只出现在组头「VAAPI · Linux」里，
         条目文字里没有——命中只能来自家族名，且组头必须一起补出来。 */
      await capSearch.fill("linux");
      await page.waitForTimeout(160);
      const capFamily = await capProbe();
      add(
        "硬件能力：搜索厂商名命中整族条目",
        capFamily.rows.length === 1 && /VAAPI H\.264/.test(capFamily.rows[0]),
        `${capFamily.rows.length} 行：${capFamily.rows.join(" | ").slice(0, 100)}`,
      );
      add(
        "硬件能力：搜索厂商名时组头一并补出（且只补命中族）",
        capFamily.heads.length === 1 && capFamily.heads[0] === "VAAPI · Linux",
        `组头 ${JSON.stringify(capFamily.heads)}`,
      );
      await capSearch.fill("");
      await page.waitForTimeout(120);
      if (await capFilterBtn("用不了").count()) {
        await capFilterBtn("用不了").click();
        await page.waitForTimeout(160);
        capBlockedOnly = await capProbe();
        add(
          "硬件能力：切到「用不了」只留不可用项，且每项带原因",
          capBlockedOnly.rows.length > 0 && capBlockedOnly.ok === 0 && capBlockedOnly.bad === capBlockedOnly.rows.length && capBlockedOnly.small === capBlockedOnly.rows.length && capBlockedOnly.more === "",
          `${capBlockedOnly.rows.length} 行、bad=${capBlockedOnly.bad}、带原因 ${capBlockedOnly.small}、折叠入口「${capBlockedOnly.more}」`,
        );
        await capFilterBtn("可用").click();
        await page.waitForTimeout(160);
        capReadyOnly = await capProbe();
        add(
          "硬件能力：切到「可用」只留可用项",
          capReadyOnly.rows.length === capBase.rows.length && capReadyOnly.bad === 0 && capReadyOnly.ok === capReadyOnly.rows.length,
          `${capReadyOnly.rows.length} 行、ok=${capReadyOnly.ok}、bad=${capReadyOnly.bad}`,
        );
        await capSearch.fill("zzzz");
        await page.waitForTimeout(160);
        capNoHit = await capProbe();
        add(
          "硬件能力：查不到只给一行话，不留空白也不越视口底",
          capNoHit.rows.length === 0 && capNoHit.empty === "没有匹配的项" && capNoHit.bottom <= capNoHit.vh - 4,
          `行 ${capNoHit.rows.length}、提示「${capNoHit.empty}」、bottom=${capNoHit.bottom} vh=${capNoHit.vh}`,
        );
        await capSearch.fill("");
        await capFilterBtn("全部").click();
        await page.waitForTimeout(160);
        capRestored = await capProbe();
        add(
          "硬件能力：清掉搜索与筛选后回到默认视图",
          capRestored.rows.length === capBase.rows.length && /另有 \d+ 项目前用不了/.test(capRestored.more),
          `${capRestored.rows.length} 行（默认 ${capBase.rows.length}）、折叠入口「${capRestored.more}」`,
        );
      }
    }
    /* 展开「用不了」那一组，原因仍要读得到。 */
    const moreBtn = page.locator(".settings-pane-body .cap-more").first();
    if (await moreBtn.count()) {
      await moreBtn.click();
      await page.waitForTimeout(220);
      /* 整行取文本：解码行的人话在 small 里、名字在 .nm 里，分开取会少认一半。 */
      capBlockedRows = await page.evaluate(() =>
        [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) =>
          (el.innerText || "").replace(/\s+/g, " ").trim(),
        ),
      );
      const moreText = await page.evaluate(() =>
        ((document.querySelector(".settings-pane-body .cap-more") || {}).textContent || "").replace(/\s+/g, " ").trim(),
      );
      add("硬件能力：展开后用不了的项带原因", /收起用不了的项/.test(moreText), moreText || "折叠入口没变成收起");
      /* U-103：明细是紧凑属性表，靠分隔线分条；行与行之间不许再吃一段 16 的段间距。 */
      const rowGap = await page.evaluate(() => {
        const rows = [...document.querySelectorAll(".cap-detail > *")];
        let max = 0;
        for (let i = 1; i < rows.length; i += 1) {
          const a = rows[i - 1].getBoundingClientRect();
          const b = rows[i].getBoundingClientRect();
          max = Math.max(max, Math.round(b.top - a.bottom));
        }
        return max;
      });
      add("硬件能力：明细行之间不吃段间距（≤2）", rowGap <= 2, `相邻行最大间距 ${rowGap}px`);
      /* U-106：能用的项压成一行（id · 类型跟在名字后面），带原因的不可用行才占两行。
         只断结构（行高与两行的相对位置），不断「一屏能看几行」——那是数据规模的读数。 */
      const rowShape = await page.evaluate(() => {
        const rows = [...document.querySelectorAll(".settings-pane-body .cap-row")];
        const pick = (blocked) => rows.filter((el) => el.classList.contains("cap-row-blocked") === blocked);
        const shapeOf = (el) => {
          const nm = el.querySelector(".nm");
          const small = el.querySelector("small");
          const nmTop = nm ? nm.getBoundingClientRect().top : 0;
          const smallTop = small ? small.getBoundingClientRect().top : null;
          return {
            h: Math.round(el.getBoundingClientRect().height),
            delta: smallTop === null ? null : Math.round(smallTop - nmTop),
            text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40),
          };
        };
        return { ready: pick(false).map(shapeOf), blocked: pick(true).map(shapeOf) };
      });
      const readyTallest = Math.max(0, ...rowShape.ready.map((r) => r.h));
      const readyShortest = Math.min(999, ...rowShape.ready.map((r) => r.h));
      add(
        "硬件能力：能用的项是单行（名字 + id · 类型 同行）",
        rowShape.ready.length > 0 &&
          readyTallest <= 32 &&
          rowShape.ready.every((r) => r.delta === null || r.delta < 6),
        `${rowShape.ready.length} 行，最高 ${readyTallest}px，副行偏移 ${rowShape.ready.map((r) => r.delta ?? "无副行").join("/")}`,
      );
      add("硬件能力：单行明细仍不低于 24 高", readyShortest >= 24, `最矮 ${readyShortest}px`);
      add(
        "硬件能力：不可用项的原因另起一行，不挤成半句",
        rowShape.blocked.length > 0 && rowShape.blocked.every((r) => r.delta !== null && r.delta >= 10 && r.h >= 36),
        `${rowShape.blocked.length} 行，原因偏移 ${rowShape.blocked.map((r) => r.delta).join("/")}、行高 ${rowShape.blocked.map((r) => r.h).join("/")}`,
      );
      /* U-107：能用的项按家族分组（NVENC / AMF / QSV / …）。只断结构：组头 ≤24 高、
         每个组头后面至少跟着一行、且第一行就是组头（不然组头会掉到列表尾巴上）。 */
      const groupShape = await page.evaluate(() => {
        const detail = document.querySelector(".cap-detail");
        if (!detail) return null;
        const kids = [...detail.children];
        const heads = kids.filter((el) => el.classList.contains("cap-group"));
        const runs = heads.map((head) => {
          let n = 0;
          let el = head.nextElementSibling;
          while (el && el.classList.contains("cap-row")) {
            n += 1;
            el = el.nextElementSibling;
          }
          return n;
        });
        return {
          heads: heads.map((el) => ({ text: (el.textContent || "").trim(), h: Math.round(el.getBoundingClientRect().height) })),
          runs,
          /* 明细的第一块内容（跳过搜索/筛选那条控件行）必须是组头，不然组头会掉到列表尾巴上。 */
          firstIsHead: (() => {
            const first = kids.find((el) => el.classList.contains("cap-group") || el.classList.contains("cap-row"));
            return first ? first.classList.contains("cap-group") : false;
          })(),
        };
      });
      add(
        "硬件能力：明细按家族分组，组头 ≤24 高且每组后面跟着行",
        groupShape !== null &&
          groupShape.heads.length >= 2 &&
          groupShape.heads.every((h) => h.h <= 24 && h.text.length > 0) &&
          groupShape.runs.every((n) => n >= 1) &&
          groupShape.firstIsHead,
        groupShape
          ? `${groupShape.heads.map((h) => `${h.text}=${h.h}px`).join(" / ")}；每组行数 ${groupShape.runs.join("/")}`
          : "没读到明细",
      );
      /* U-109：能用的项里 `id · 类型` 是 nowrap + ellipsis，窄窗截断时必须给 title。 */
      const subTitles = await page.evaluate(() =>
        [...document.querySelectorAll(".settings-pane-body .cap-row:not(.cap-row-blocked) small")].map((el) => ({
          trunc: el.scrollWidth > el.clientWidth + 1,
          title: el.getAttribute("title") || "",
          text: (el.textContent || "").trim().slice(0, 24),
        })),
      );
      add(
        "硬件能力：被截断的 id · 类型 悬停能读到全文",
        subTitles.length > 0 && subTitles.every((s) => s.title.length > 0),
        subTitles.length
          ? `${subTitles.length} 条副标，截断 ${subTitles.filter((s) => s.trunc).length} 条，缺 title ${subTitles.filter((s) => !s.title).length} 条`
          : "没读到副标",
      );
    }
    capRows = capBlockedRows;
    if (await moreBtn.count()) {
      await moreBtn.click();
      await page.waitForTimeout(160);
    }
    await detailBtn.click();
    await page.waitForTimeout(200);
    const capClosed = await sheetBox();
    add(
      "硬件能力：收起后解除钉住、回到收起前高度",
      capClosed?.pinned === "0" && capBefore && Math.abs(capClosed.h - capBefore.h) <= 8,
      capClosed && capBefore ? `h=${capClosed.h}（收起前 ${capBefore.h}）` : "没读到弹窗",
    );
  }

  /* U-98：试编失败的原因只报人话分类，原始 FFmpeg 日志不进界面（它在 detail 里，随能力缓存落盘）。 */
  const nvencRow = capRows.find((row) => row.includes("h264_nvenc")) ?? "";
  const d3dRow = capRows.find((row) => row.includes("D3D11VA")) ?? "";
  add(
    "硬件能力：编码器不可用只报人话分类",
    /本机没有可用的硬件编码设备/.test(nvencRow),
    nvencRow.slice(0, 140) || "未读到 NVENC 行",
  );
  add(
    "硬件能力：解码不可用只报人话分类",
    /本机没有可用的硬件解码设备/.test(d3dRow),
    d3dRow.slice(0, 140) || "未读到 D3D11VA 行",
  );
  add(
    "硬件能力：原始试编日志不进明细",
    !/Terminating|Nothing was written|Invalid argument|000001205a89/.test(capRows.join(" ")),
    capRows.join(" | ").slice(0, 140) || "明细里没有原始日志",
  );
  /* U-99：占用和没权限是两件不同的事，用户要做的动作也不同，不能合成一句。 */
  const busyRow = capRows.find((row) => row.includes("hevc_nvenc")) ?? "";
  add(
    "硬件能力：设备被占用与没有权限分档说",
    /正被其它程序占用/.test(busyRow) && !/被占用或没有权限/.test(capRows.join(" ")),
    busyRow.slice(0, 140) || "未读到 hevc_nvenc 行",
  );

  await clickTab("FFmpeg");
  await page.waitForTimeout(20);
  const ffNotes = await noteCount();
  add("FFmpeg：常驻说明段不超过 1 条", ffNotes <= 1, `实测 ${ffNotes} 条`);

  /* 八组通用防线：每组常驻说明段不超过 1 条（诊断组的通道/版本状态行算 1 条）。 */
  const perSection = [];
  for (const label of LABELS) {
    await page.locator(`.settings-nav [role="tab"]`).filter({ hasText: label }).click();
    await page.waitForTimeout(110);
    perSection.push(`${label}:${await noteCount()}`);
  }
  add(
    "八组常驻说明段都不超过 1 条",
    perSection.every((entry) => Number(entry.split(":")[1]) <= 1),
    perSection.join(" "),
  );

  /* 关于页的版本号必须是运行时值，不能再是写死的 0.1.0（1.5.0 的包里读到 0.1.0 是展示不符）。 */
  await page.locator(`.settings-nav [role="tab"]`).filter({ hasText: "关于" }).click();
  await page.waitForTimeout(120);
  const verText = (await page.locator(".settings-pane-body .kv").first().innerText()).replace(/\s+/g, " ");
  add("关于页版本不是写死 0.1.0", !/0\.1\.0/.test(verText), verText);

  /* U-121~U-123：设置剩下几页逐页收口——配色卡等宽、并发档位只标一次默认、许可/预设页给事实行。 */
  const openPane = async (label) => {
    await page.locator(`.settings-nav [role="tab"]`).filter({ hasText: label }).click();
    await page.waitForTimeout(120);
  };

  await openPane("外观与语言");
  const paletteW = await page.$$eval(".settings-pane-body .palette", (els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width)),
  );
  add("外观页五张配色卡等宽（HIG 不跨两列）", new Set(paletteW).size === 1, paletteW.join(" / "));

  await openPane("任务与输出");
  const concurrencyOptions = await page.$$eval(".settings-pane-body select option", (els) =>
    els.map((el) => (el.textContent || "").trim()),
  );
  add(
    "并发档位只标一次默认值",
    concurrencyOptions.filter((label) => /默认/.test(label)).length === 1 && concurrencyOptions.includes("4（默认）"),
    concurrencyOptions.join(" "),
  );

  await openPane("许可策略");
  const licRows = await page.$$eval(".settings-pane-body .kv", (els) =>
    els.map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
  );
  add(
    "许可策略页给出编码器范围与当前构建",
    licRows.length >= 4 && licRows.some((row) => /当前 FFmpeg/.test(row)) && licRows.some((row) => /nonfree/.test(row)),
    licRows.join(" | ").slice(0, 180),
  );

  await openPane("预设");
  const presetRows = await page.$$eval(".settings-pane-body .kv", (els) =>
    els.map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
  );
  add(
    "预设页说清一份预设包含什么",
    presetRows.length >= 3 && presetRows.some((row) => /面板参数/.test(row)),
    presetRows.join(" | ").slice(0, 180),
  );

  /* 空页防线：一页要么有 120px 以上的事实内容，要么有 ≥2 个可操作控件。
     只挂一行状态的那种页（1.8.4 的「许可策略」只有两行、正文 45 字）在弹窗里就是一大片白（U-121~U-123）。 */
  const fill = [];
  for (const label of LABELS) {
    await openPane(label);
    fill.push(
      await page.evaluate(() => {
        const body = document.querySelector(".settings-pane-body");
        const kids = [...body.children];
        const last = kids[kids.length - 1] || body;
        return {
          px: Math.round(last.getBoundingClientRect().bottom - body.getBoundingClientRect().top),
          controls: body.querySelectorAll("button, input, select, textarea, .switch, .palette").length,
        };
      }),
    );
  }
  add(
    "设置每页不空：事实内容 ≥120px 或 ≥2 个可操作控件",
    fill.every((page) => page.px >= 120 || page.controls >= 2),
    LABELS.map((label, index) => `${label}:${fill[index].px}px/${fill[index].controls}件`).join(" "),
  );

  /* 配色 × 明暗：选中/未选中的对比度与底色差，逐项实测。 */
  await page.locator(`.settings-nav [role="tab"]`).filter({ hasText: "外观与语言" }).click();
  const paletteCount = await page.locator(".palette").count();
  const samples = [];
  for (const mode of ["浅色", "深色"]) {
    await page.locator(".segmented button").filter({ hasText: mode }).click();
    for (let index = 0; index < paletteCount; index++) {
      await page.locator(".palette").nth(index).click();
      await page.waitForTimeout(90);
      const sample = await page.evaluate(() => {
        const parse = (value) => {
          const nums = (value.match(/[\d.]+/g) || []).map(Number);
          return { r: nums[0] || 0, g: nums[1] || 0, b: nums[2] || 0, a: nums.length > 3 ? nums[3] : 1 };
        };
        const lum = (c) => {
          const f = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        };
        const ratio = (a, b) => {
          const la = lum(a);
          const lb = lum(b);
          return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
        };
        const tabs = [...document.querySelectorAll('.settings-nav [role="tab"]')];
        const nav = document.querySelector(".settings-nav");
        const on = tabs.find((t) => t.getAttribute("aria-selected") === "true");
        const off = tabs.find((t) => t.getAttribute("aria-selected") !== "true");
        const navBg = parse(getComputedStyle(nav).backgroundColor);
        const onBg = parse(getComputedStyle(on).backgroundColor);
        const onColor = parse(getComputedStyle(on).color);
        const offColor = parse(getComputedStyle(off).color);
        const icon = parse(getComputedStyle(on.querySelector("svg")).color);
        const probe = document.createElement("span");
        probe.style.color = "var(--ds-color-accent)";
        document.body.appendChild(probe);
        const accent = parse(getComputedStyle(probe).color);
        probe.remove();
        const sameColor = (a, b) => a.r === b.r && a.g === b.g && a.b === b.b;
        return {
          onText: ratio(onColor, onBg),
          offText: ratio(offColor, navBg),
          iconOn: ratio(icon, onBg),
          bgLumOn: lum(onBg),
          bgLumNav: lum(navBg),
          insetBar: /inset/.test(getComputedStyle(on).boxShadow),
          weightOn: Number(getComputedStyle(on).fontWeight) || 400,
          weightOff: Number(getComputedStyle(off).fontWeight) || 400,
          iconIsAccent: sameColor(icon, accent),
          accent: getComputedStyle(document.documentElement).getPropertyValue("--ds-color-accent").trim(),
        };
      });
      samples.push({ mode, index, ...sample });
    }
  }
  const worst = samples.reduce((a, b) => (a.onText < b.onText ? a : b));
  const worstOff = samples.reduce((a, b) => (a.offText < b.offText ? a : b));
  /* 层级线索预算：选中/常态至少要两条独立线索。底明度差在深色配色里只到 ΔL≈0.02，
     单靠它不成立。按 DPP §7.9 ED3 允许的编码计数：抬一档底色 / accent 图标实色 / 文字加重。
     贴边指示条（insetBar）是 ED 明令禁止的编码，只记录不计数。 */
  const clues = (s) =>
    (Math.abs(s.bgLumOn - s.bgLumNav) >= 0.05 ? 1 : 0) +
    (s.iconIsAccent ? 1 : 0) +
    (s.weightOn >= 600 && s.weightOn > s.weightOff ? 1 : 0);
  const thinSamples = samples.filter((s) => clues(s) < 2);
  add(
    "导航选中文字对比度 ≥ 4.5（逐配色逐明暗）",
    samples.every((s) => s.onText >= 4.5),
    `最差 ${worst.mode}#${worst.index} = ${worst.onText.toFixed(2)}（共 ${samples.length} 组）`,
  );
  add(
    "导航未选中文字对比度 ≥ 4.5（逐配色逐明暗）",
    samples.every((s) => s.offText >= 4.5),
    `最差 ${worstOff.mode}#${worstOff.index} = ${worstOff.offText.toFixed(2)}`,
  );
  add(
    "导航选中态 ≥ 两条独立线索",
    thinSamples.length === 0,
    thinSamples.length
      ? `线索不足：${thinSamples.map((s) => `${s.mode}#${s.index}`).join(" / ")}`
      : `线索数 ${Math.min(...samples.map(clues))}~${Math.max(...samples.map(clues))}；底色 ΔL 最小 ${Math.min(...samples.map((s) => Math.abs(s.bgLumOn - s.bgLumNav))).toFixed(3)}`,
  );

  /* 明暗/跟随系统切换不许改动设置弹窗几何（P-112）：
     「跟随系统」的解析结果只能写在标签行右侧，不许新增一行把下面的字段顶下去。 */
  await openPane("外观与语言");
  const layoutSnapshot = () =>
    page.evaluate(() => {
      const r = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
      };
      const modal = document.querySelector(".settings-modal");
      const body = document.querySelector(".settings-pane-body");
      return {
        modal: r(modal),
        body: r(body),
        scroll: body ? [body.scrollHeight, body.clientHeight, body.scrollWidth, body.clientWidth] : null,
        secs: body ? [...body.querySelectorAll(".settings-sec")].map(r) : [],
        fields: body
          ? [...body.querySelectorAll(".settings-sec .field")].map((el) => [
              el.querySelector("label")?.firstChild?.textContent?.trim() || "",
              ...r(el),
            ])
          : [],
      };
    });
  const layouts = {};
  for (const label of ["浅色", "深色", "跟随系统"]) {
    await page.locator(".settings-pane-body .segmented button").filter({ hasText: new RegExp(`^${label}$`) }).first().click();
    await page.waitForTimeout(150);
    layouts[label] = await layoutSnapshot();
  }
  const baseLayout = JSON.stringify(layouts["浅色"]);
  add(
    "切换浅色/深色/跟随系统不改变设置弹窗与字段几何",
    JSON.stringify(layouts["深色"]) === baseLayout && JSON.stringify(layouts["跟随系统"]) === baseLayout,
    `浅色 ${JSON.stringify(layouts["浅色"])}；深色 ${JSON.stringify(layouts["深色"])}；跟随系统 ${JSON.stringify(layouts["跟随系统"])}`,
  );
  const asideInfo = await page.evaluate(() => {
    const els = [...document.querySelectorAll(".settings-pane-body .field-aside")];
    return { count: els.length, text: els[0]?.textContent?.trim() || "" };
  });
  add(
    "跟随系统的解析结果显示在字段标签行内",
    asideInfo.count === 1 && /^当前解析：(浅色|深色)（系统偏好）$/.test(asideInfo.text),
    `count=${asideInfo.count} text=${asideInfo.text}`,
  );

  /* 键盘：ArrowDown 从当前项移到下一项；Esc 关闭。 */
  await page.locator('.settings-nav [role="tab"]').first().click();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(80);
  const afterArrow = await page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.settings-nav [role="tab"]')];
    return tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  });
  add("ArrowDown 切到下一组", afterArrow === 1, `选中索引=${afterArrow}`);

  await mkdir(SAMPLE_DIR, { recursive: true });
  /* 两张对照：浅色石墨 / 深色森林，都停在「任务与输出」组，方便并排看层级与留白。 */
  const goTab = async (label) => {
    await page.locator('.settings-nav [role="tab"]').filter({ hasText: label }).click();
    await page.waitForTimeout(120);
  };
  await goTab("外观与语言");
  await page.locator(".segmented button").filter({ hasText: "浅色" }).click();
  await page.locator(".palette").nth(0).click();
  await goTab("任务与输出");
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal-light.png") });
  await goTab("外观与语言");
  await page.locator(".segmented button").filter({ hasText: "深色" }).click();
  await page.locator(".palette").nth(3).click();
  await goTab("任务与输出");
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal.png") });
  await goTab("硬件能力");
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal-caps.png") });
  /* 其余组各留一张：配色网格双列、kv 长表、更新面板（内含长文，看它是否被压扁）。 */
  await goTab("外观与语言");
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal-appearance.png") });
  await goTab("关于");
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal-about.png") });
  await goTab("诊断与更新");
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(SAMPLE_DIR, "settings-modal-update.png") });
  if (geo.close?.rect) {
    await page.screenshot({
      path: path.join(SAMPLE_DIR, "settings-modal-close.png"),
      clip: { x: geo.close.rect.x - 24, y: geo.close.rect.y - 10, width: geo.close.rect.w + 48, height: geo.close.rect.h + 20 },
    });
  }
  const navBox = await page.locator(".settings-nav").boundingBox();
  const modalBox = await page.locator(".settings-modal").boundingBox();
  if (navBox && modalBox) {
    await page.screenshot({
      path: path.join(SAMPLE_DIR, "settings-modal-nav.png"),
      clip: { x: modalBox.x, y: modalBox.y, width: Math.min(navBox.width + 40, modalBox.width), height: modalBox.height },
    });
  }

  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  add("Esc 关闭弹窗", (await page.locator(".settings-modal").count()) === 0, `关闭后残留 ${await page.locator(".settings-modal").count()} 个`);

  await page.locator('button[title="设置"]').first().click();
  await page.waitForSelector(".settings-modal", { timeout: 8000 });
  await page.waitForTimeout(200);
  const insideClick = await page.locator(".settings-pane").click({ position: { x: 40, y: 40 } }).then(() => true).catch(() => false);
  add("点弹窗内部不关闭", insideClick && (await page.locator(".settings-modal").count()) === 1, `内部点击后仍有 ${await page.locator(".settings-modal").count()} 个`);
  await page.mouse.click(4, 4);
  await page.waitForTimeout(150);
  add("点遮罩关闭弹窗", (await page.locator(".settings-modal").count()) === 0, `遮罩点击后残留 ${await page.locator(".settings-modal").count()} 个`);

  const leftover = await page.evaluate(() => ({
    modal: document.querySelectorAll(".settings-modal").length,
    backdrop: document.querySelectorAll(".settings-backdrop").length,
    drawer: document.querySelectorAll(".drawer").length,
  }));
  add("关闭后无残留 DOM", leftover.modal === 0 && leftover.backdrop === 0 && leftover.drawer === 0, JSON.stringify(leftover));
}

// 浏览器通道：本机（Windows）用系统自带的 Edge，Linux CI 用 playwright 下载的 chromium
// （SETUP_UI_CHANNEL=chromium 时走无 channel 的裸 chromium）。不写死，避免 CI 上找不到 msedge。
const CHANNEL = process.env.SETUP_UI_CHANNEL || (process.platform === "win32" ? "msedge" : "");
let browser;
try {
  browser = await chromium.launch({ ...(CHANNEL ? { channel: CHANNEL } : {}), headless: true });
} catch (err) {
  // 报错不能只丢 playwright 的原话：本仓库固定用 playwright-core，npx 现拉的那版装出来的
  // 浏览器目录它认不到，原话「Please run npx playwright install」会把人引到错的方向（DT-570）。
  const first = String(err?.message || err).split("\n")[0];
  let ver = "未知";
  try {
    ver = JSON.parse(await readFile(path.resolve("node_modules/playwright-core/package.json"), "utf8")).version;
  } catch {}
  console.error(`[setup-ui] 启动浏览器失败（channel=${CHANNEL || "裸 chromium"}，playwright-core=${ver}）：${first}`);
  console.error("[setup-ui] 修法：用仓库里锁定的那份 cli 装浏览器，不要用 npx playwright install（它现拉最新包，装的目录对不上）");
  console.error(`[setup-ui]   node node_modules/playwright-core/cli.js install chromium${process.platform === "linux" ? " --with-deps" : ""}`);
  process.exit(1);
}
const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}/`;
const results = [];
const screenshots = [];

try {
  screenshots.push(...(await scenarioMissing(browser, origin, results)));
  screenshots.push(await scenarioNonfree(browser, origin, results));
  screenshots.push(await scenarioGplVariant(browser, origin, results));
  screenshots.push(await scenarioTaskRows(browser, origin, results));
  screenshots.push(await scenarioImageNeed(browser, origin, results));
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
    commands: ["npm run build", "node scripts/setup-ui-check.mjs"],
    note: "本报告只证明引导页的渲染与交互逻辑；不证明真实落位/转码，不代表应用级 E2E",
  },
  summary: { passed, failed, total: results.length },
  screenshots,
  results,
};

await mkdir(SAMPLE_DIR, { recursive: true });
await writeFile(path.join(SAMPLE_DIR, "setup-ui-report.json"), JSON.stringify(report, null, 2), "utf8");
console.log(`引导页 UI 检查完成：${passed} PASS / ${failed} FAIL（报告：samples/setup-ui-report.json）`);
process.exit(failed === 0 ? 0 : 1);
