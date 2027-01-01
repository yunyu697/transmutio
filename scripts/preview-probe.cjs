/**
 * 预览探针：headless Chrome + mock IPC，只验前端（真帧由 mock 的 preview_frame 顶掉，ffmpeg 不参与）。
 * 覆盖九张预览卡（压缩预算 / 画幅对比 / 水印落点 / 裁剪窗口 / 格式去向 / GIF 帧序 / 拼图版式 /
 * AVIF 去向 / 序列成片）、抽帧样张、按需预检浮层，以及 hig / brand 两套皮肤的关键数值。
 *
 * 每条结果都是「名字 + 一行 JSON」，写进 samples/preview-probe.json，跨轮直接 diff。
 *
 * 用法：
 *   npm run build && npm run verify:preview     # 默认一遍：采集 + 与基线比对（不一致即退出 1）
 *   npm run verify:preview:skins                  # 两套皮肤段（等价 SKIN=1；两段报告分文件，互不覆盖）
 *   npm run verify:preview:update               # 有意改动后重跑一遍并刷当前模式的基线
 *   npm run verify:preview:accept               # 刚看过漂移清单：直接拿上一份报告刷基线（不启浏览器）
 *   npm run verify:preview:diff                 # 不启浏览器，拿上一份报告秒级复核
 *   npm run verify:preview:gate                 # 提交前门禁：报告比源码新 + 基线一致 + 无页面报错
 *   node scripts/preview-probe.cjs --structure   # 跨机器只比结构：行名逐项相同即过，不写报告、不碰基线
 *   PROBE_SHOTS=<dir> npm run verify:preview    # 额外落截图（默认不落，免得往仓库塞图）
 *   PROBE_CHROME=<path>                         # 指定 Chrome，默认系统安装路径
 *
 * 基线是 scripts/preview-probe.expect.json：每条采集行归一化成「去掉路径类字段的 JSON」，按行名索引。
 * 退出码 = 页面报错数 + 基线漂移处数（0 才算过）。
 * --gate 的退出码单独定义（见 gateExit 常量）：0 过 / 1 漂移或报错 / 2 没有报告或没有基线 / 3 报告早于源码。
 * --structure 的退出码：0 结构一致 / 8 行名集合不等 / 1 结构没变但有页面报错或注册表问题。
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
// playwright-core 只在真的开浏览器时才加载：--exit-codes 这类纯静态出口
// 必须能在没 npm ci 的干净克隆里跑（release.yml 的 guard 作业就靠这个）。

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const SHOTS = process.env.PROBE_SHOTS ? path.resolve(process.env.PROBE_SHOTS) : "";
const ARGS = new Set(process.argv.slice(2));
// 两段各存一份报告：skin 段跑完不再把默认段那份覆盖掉，钩子才能把两段都判一遍。
const SKINS = process.env.SKIN === "1" || ARGS.has("--skins");
const MODE = SKINS ? "skins" : "default";
// --structure：跨机器只比「结构」，不比「数值」。
// 几何与颜色依赖字体与浏览器版本，换台机器必然不等；但「哪一行采到了、哪一行丢了」是可比的事实。
// CI 用它回答一个问题：这张卡在当前构建里还渲染得出来吗。
const STRUCTURE = ARGS.has("--structure");
const REPORT = path.join(ROOT, "samples", `preview-probe.${MODE}.json`);
const CHROME_CANDIDATES = [
  process.env.PROBE_CHROME,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
].filter(Boolean);
// 找到哪个用哪个：默认取第一个存在的，PROBE_CHROME 指定时只认它（指错了要立刻报，不能悄悄换别的）
const CHROME = process.env.PROBE_CHROME ? process.env.PROBE_CHROME : CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || "";

// --exit-codes 是「不启浏览器、秒回」的机器可读出口（文档对账、入口表都靠它），
// 它不该依赖 dist：新克隆的仓库、CI 的第一步都还没有 dist，一依赖就是整条链起不来。
if (!ARGS.has("--exit-codes") && !fs.existsSync(path.join(DIST, "index.html"))) {
  console.error(`dist 不存在：${DIST}\n先跑 npm run build（它包含 tsc 与色源自检）。`);
  process.exit(1);
}
// 显式指了就必须在：指错时不能悄悄换成别的浏览器，否则数就不是你以为的那台机器产的
if (process.env.PROBE_CHROME && !fs.existsSync(process.env.PROBE_CHROME)) {
  console.error(`PROBE_CHROME 指的文件不存在：${process.env.PROBE_CHROME}`);
  process.exit(1);
}
const chromeProblem = () =>
  [
    `找不到 Chromium 内核的浏览器（试过：${CHROME_CANDIDATES.join("、")}）`,
    "指一个：PROBE_CHROME=/path/to/chrome npm run verify:preview",
    "或装上：npx playwright install chromium（playwright-core 不自带浏览器）",
  ].join("\n");

// 每行 console.log 都进报告，stdout 照旧打印（既给人看，也给跨轮 diff 用）
const lines = [];
const say = console.log.bind(console);
console.log = (...args) => {
  const line = args.map(String).join(" ");
  lines.push(line);
  say(line);
};

/** 截图默认关掉：只有显式给 PROBE_SHOTS 才落盘，避免仓库里堆一次性图。 */
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
};

// —— 预览卡注册表 ——
// 每张预览卡的根节点带 data-pv，用 MutationObserver 记下「这一整轮里渲染过得」的 id。
// 目的是堵一个盲区：新加一张卡却不写采集，基线里没有这个键，两段照样全绿。
// 之所以用观察器而不是最后扫一遍 DOM：卡只在对应面板打开时存在，跑完时大半已经不在了。
const CARD_SEEN = new Set();
const armCards = async (page) => {
  await page.evaluate(() => {
    window.__cardSeen = new Set();
    const scan = () => document.querySelectorAll("[data-pv]").forEach((el) => window.__cardSeen.add(el.dataset.pv));
    new MutationObserver(scan).observe(document.documentElement, { subtree: true, childList: true });
    scan();
  });
};
const harvestCards = async (page) => {
  for (const id of await page.evaluate(() => Array.from(window.__cardSeen ?? []))) CARD_SEEN.add(id);
};

/** 单元素截图（同样只在给了 PROBE_SHOTS 时落盘）。 */
const shotEl = async (locator, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await locator.screenshot({ path: path.join(SHOTS, name) });
};

// —— 期望基线：脚本只负责采集，判定交给 scripts/preview-probe.expect.json ——
// 采集行是「名字 + JSON」，归一化后按 name 索引；路径类字段（mock 出来的 C:\mock\…）丢掉，
// 因为它们跟测量无关、还会让 diff 满屏。
const EXPECT = path.join(ROOT, "scripts", "preview-probe.expect.json");
// 结构戳的「尺子指纹」：探针、注册表模块、清单、基线。任一改动都让旧结构戳过期。
const YARDSTICK = () =>
  require("./preview-registry.cjs").yardstickHash([
    path.join(ROOT, "scripts", "preview-probe.cjs"),
    path.join(ROOT, "scripts", "preview-registry.cjs"),
    path.join(ROOT, "scripts", "preview-cards.json"),
    EXPECT,
  ]);
const PATH_KEY = /^(input|inputs|output|outputDir|outputStem|path|paths|cwd|dir|target)$/;

function isPathLike(value) {
  return typeof value === "string" && (/^[A-Za-z]:[\\/]/.test(value) || value.includes("\\\\") || value.startsWith("\\\\"));
}

function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (PATH_KEY.test(k) || isPathLike(v)) continue;
      out[k] = clean(v);
    }
    return out;
  }
  return value;
}

function capturesOf(captureLines) {
  const out = {};
  const used = new Set();
  for (const line of captureLines) {
    const at = line.indexOf(" {");
    if (at < 0) continue;
    const name = line.slice(0, at).trim();
    let payload;
    try {
      payload = JSON.parse(line.slice(at + 1));
    } catch {
      continue;
    }
    if (!payload || typeof payload !== "object") continue;
    let key = name;
    for (let n = 2; used.has(key); n += 1) key = `${name}#${n}`;
    used.add(key);
    out[key] = clean(payload);
  }
  return out;
}

/** 逐字段比对，drift 每条是「路径  期望 → 实际」。 */
function walkDiff(expected, actual, at, out) {
  if (actual === undefined) {
    out.push(`${at}  缺失（基线有、这次没采到）`);
    return;
  }
  if (expected === undefined) {
    out.push(`${at}  新增（基线没有、这次多出来）`);
    return;
  }
  if (expected === null || typeof expected !== "object") {
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      out.push(`${at}  ${JSON.stringify(expected)} → ${JSON.stringify(actual)}`);
    }
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      out.push(`${at}  基线是数组，实际是 ${typeof actual}`);
      return;
    }
    if (expected.length !== actual.length) {
      out.push(`${at}  长度 ${expected.length} → ${actual.length}`);
      return;
    }
    expected.forEach((v, i) => walkDiff(v, actual[i], `${at}[${i}]`, out));
    return;
  }
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const k of keys) walkDiff(expected[k], actual[k], at ? `${at}.${k}` : k, out);
}

/** 当前提交（写进基线 history，方便回查「这次接受发生在哪个版本之后」）。拿不到就 null，不阻断。 */
function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/** 收尾：写报告、（可选）更新基线、与基线比对、定退出码。 */
// 本轮实际用的浏览器/平台：写进报告，门禁据此判断「这份数能不能跟那份基线比」
let RUN_ENV = null;
// 颜色角色断言：跨皮肤 rgb 不同，角色名必须一致（写在探针里而不是清单里，因为它跨模式）
const roleIssues = [];
function finish(captureLines, errs, env = RUN_ENV) {
  const captures = capturesOf(captureLines);
  if (STRUCTURE) return finishStructure(captures, captureLines.length, errs, env);
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  // 判据时间有两层意思：这把尺子的出厂时间，以及这份报告被这把尺子判过。
  // 只记 scripts 的 mtime 会和门禁的口径对不上：gate 用 sourceStamps().all = max(UI 输入, 判据)，
  // 于是「改了 src、随即重新采集」会被判成「按旧报告判的」，非要人再跑一次 --judge 才放行——
  // 明明刚量过。这里取此刻（采集本来就跑在当下这份 UI + 判据上），两边口径合一。
  const judge = new Date(Math.max(Date.now(), judgeStamp(path.join(ROOT, "scripts")))).toISOString();

  const baseline = fs.existsSync(EXPECT) ? JSON.parse(fs.readFileSync(EXPECT, "utf8")) : { version: 1, modes: {} };
  baseline.version ??= 1;
  baseline.modes ??= {};

  // 「强制忽略环境戳」和 --accept 是同一类出口：一个环境变量就能把「不同机器不可比」变成可比。
  // 所以它也要留痕——报告里标明这次是不是被强制放过的、放过了哪些差异。
  const forcedDiff = process.env.PROBE_ALLOW_ENV_MISMATCH && env ? envMismatch({ env }, baseline) : null;
  const report = {
    generatedAt: new Date().toISOString(),
    judgeStamp: judge,
    mode: MODE,
    env: env ?? null,
    envForced: !!forcedDiff,
    envAllowedDiff: forcedDiff,
    shots: SHOTS || null,
    lineCount: captureLines.length,
    errors: errs,
    lines: captureLines,
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + "\n", "utf8");
  say(`report: ${REPORT}  mode=${MODE}  lines=${captureLines.length}  captures=${Object.keys(captures).length}  errors=${errs.length}`);
  if (forcedDiff) {
    say(`环境戳被强制忽略（PROBE_ALLOW_ENV_MISMATCH=1）：${forcedDiff.join("；")}`);
    say("这份报告已标 envForced：提交前 --gate 会要求你再明确按一次同一个开关，不会悄悄当合格。");
  }

  let drift = 0;
  if (ARGS.has("--update") || ARGS.has("--accept")) {
    // 「我接受了这次漂移」必须留痕：否则任何红灯都能一条 accept 变绿，而且没人看得出刚才漂了什么。
    // 记录写进基线本身（基线是入库文件），随 PR 一起被看到。
    const prev = baseline.modes[MODE];
    const diffs = [];
    if (prev) walkDiff(prev, captures, "", diffs);
    const at = new Date().toISOString();
    baseline.version = Math.max(2, baseline.version ?? 1);
    baseline.modes[MODE] = captures;
    baseline.updatedAt = at;
    if (env) { baseline.env ??= {}; baseline.env[MODE] = env; }
    baseline.history ??= [];
    baseline.history.push({
      at,
      mode: MODE,
      via: ARGS.has("--accept") ? "accept" : "update",
      head: gitHead(),
      env: env ? { platform: env.platform, chromeMajor: env.chromeMajor, node: env.node } : null,
      changeCount: diffs.length,
      changes: diffs.length > 200 ? [...diffs.slice(0, 200), `…还有 ${diffs.length - 200} 处`] : diffs,
      envForced: !!forcedDiff,
      envDiff: forcedDiff,
      note: diffs.length ? null : "无字段变化（初始化 history 或重定环境）",
    });
    baseline.history = baseline.history.slice(-20);
    fs.writeFileSync(EXPECT, JSON.stringify(baseline, null, 2) + "\n", "utf8");
    say(`基线已更新：${EXPECT}  mode=${MODE}  captures=${Object.keys(captures).length}`);
    say(`本次接受 ${diffs.length} 处漂移，已记进基线 history（保留最近 20 次）；这一条会随提交被 review 看到。`);
  } else if (!baseline.modes[MODE]) {
    say(`基线缺失：mode=${MODE} 还没有基线，跑 npm run verify:preview -- --update 生成（本次只采集、不判定）。`);
  } else {
    const diffs = [];
    walkDiff(baseline.modes[MODE], captures, "", diffs);
    drift = diffs.length;
    if (!drift) {
      say(`基线一致：mode=${MODE}  captures=${Object.keys(captures).length}`);
    } else {
      say(`基线漂移：${drift} 处（mode=${MODE}）`);
      for (const d of diffs.slice(0, 60)) say(`  ${d}`);
      if (drift > 60) say(`  …还有 ${drift - 60} 处`);
      say("确认是有意的改动后跑 npm run verify:preview:accept（用这份报告直接刷基线，免再跑一遍），或 verify:preview:update 重跑后刷。");
    }
  }

  const regIssues = registryIssues(captures);
  if (regIssues.length) {
    say(`预览卡注册表不通过 ${regIssues.length} 处：`);
    for (const s of regIssues.slice(0, 20)) say(`  ${s}`);
    say("新卡要同时写上三样：根节点 data-pv、scripts/preview-cards.json 登记、至少一条采集行。");
  }

  if (roleIssues.length) {
    say(`颜色角色不通过 ${roleIssues.length} 处：`);
    for (const s of roleIssues) say(`  ${s}`);
    say("状态色必须取自 token（--pv-ok-dot / --ds-color-warn / --pv-danger-ink），自己写个近似的 hex 会被这条拦下。");
  }
  process.exitCode = errs.length || drift || regIssues.length || roleIssues.length ? 1 : 0;
  // 一次干净的全量采集（逐字段都一致、无报错）本身就证明了结构：13 张卡都渲染了、行一行不少。
  // 所以顺手落戳，npm run ship 之后钩子不必再等一遍 --structure；--update / --accept 不落，
  // 那两条是「认了漂移」，结构对不对没被独立验证。
  if (!process.exitCode && !ARGS.has("--update") && !ARGS.has("--accept")) {
    stampStructure(captureLines.length, Object.keys(captures).length, env);
  }
}

/**
 * --structure 的收尾：只比行名集合，不比值，也不写报告、不碰基线。
 * 能落地的判断就三条：页面没报错、注册表齐全、该采到的行一行不少也不多。
 */
/**
 * 落「这一版 dist 的结构比对过了」的戳，钩子靠它 0 ms 判断。
 * 记 dist 的内容指纹（dh）而不只记 mtime：出包会重跑 vite build，内容没变 mtime 却全新，
 * 只看 mtime 会把同一份前端判成作废。mtime 仍然记着（dist），只用于给人看时间。
 * 两段各写一个文件（samples/preview-structure.<mode>.json）：两段并行跑时不会互相覆盖。
 * 两条路都会调它：--structure（只比结构）与一次干净的全量采集（逐字段一致，结构自然成立）。
 */
function stampStructure(lineCount, objectCount, env) {
  const stampPath = path.join(ROOT, "samples", `preview-structure.${MODE}.json`);
  const distMs = fs.existsSync(path.join(DIST, "index.html"))
    ? Math.floor(fs.statSync(path.join(DIST, "index.html")).mtimeMs)
    : 0;
  const dh = require("./preview-registry.cjs").distFingerprint(DIST);
  const prev = (() => {
    try { return JSON.parse(fs.readFileSync(stampPath, "utf8")); } catch { return null; }
  })();
  if (prev && prev.dh && dh && prev.dh !== dh) say("[structure] 前端内容变了（dist 指纹不同），旧的结构记录作废。");
  const rec = { version: 3, mode: MODE, dist: distMs, dh, at: new Date().toISOString(), lines: lineCount, objects: objectCount, chrome: env?.chrome ?? null, than: YARDSTICK() };
  fs.mkdirSync(path.dirname(stampPath), { recursive: true });
  fs.writeFileSync(stampPath, JSON.stringify(rec, null, 2) + "\n", "utf8");
  say(`[structure] 已记录：${stampPath}`);
}

function finishStructure(captures, lineCount, errs, env) {
  const names = Object.keys(captures);
  console.log(`[structure] mode=${MODE}  行 ${lineCount}  采集 ${names.length} 对象  报错 ${errs.length}`);
  if (env) console.log(`[structure] 环境 ${env.platform} / Chrome ${env.chrome} / node ${env.node} / dpr ${env.dpr} / ${env.viewport}`);

  const regIssues = registryIssues(captures);
  const problems = [];
  if (errs.length) for (const e of errs.slice(0, 20)) problems.push(`页面报错：${e}`);
  if (regIssues.length) for (const s of regIssues.slice(0, 20)) problems.push(`注册表：${s}`);
  if (roleIssues.length) for (const s of roleIssues) problems.push(`颜色角色：${s}`);

  let structural = 0;
  const baseline = fs.existsSync(EXPECT) ? JSON.parse(fs.readFileSync(EXPECT, "utf8")) : { modes: {} };
  const expected = Object.keys(baseline.modes?.[MODE] ?? {});
  if (!expected.length) {
    problems.push(`基线里没有 mode=${MODE} 的行名清单：${EXPECT}`);
  } else {
    const had = new Set(expected);
    const got = new Set(names);
    const missing = expected.filter((k) => !got.has(k));
    const extra = names.filter((k) => !had.has(k));
    structural = missing.length + extra.length;
    for (const k of missing) problems.push(`少了一行：${k}（基线有、这次没采到）`);
    for (const k of extra) problems.push(`多了一行：${k}（基线里没有、这次采到了）`);
    if (!structural) console.log(`[structure] 结构一致：${expected.length} 行，名字逐项相同（数值不参与比对）`);
  }

  if (problems.length) {
    console.log(`[structure] 不通过 ${problems.length} 处：`);
    for (const p of problems) console.log(`  ${p}`);
    // 8 = 行名集合不等（结构变了）；1 = 结构没变但有页面报错 / 注册表 / 颜色角色问题
    process.exit(structural ? STRUCTURE_EXIT.structural : STRUCTURE_EXIT.other);
  }
  // 卡数从注册表现读：写死「13 张卡」会随着补卡变成一句假话（补到 16 卡时它还在报 13）。
  let cardCount = null;
  try {
    const cards = loadRegistry(REGISTRY)?.cards;
    cardCount = Array.isArray(cards) ? cards.length : cards && typeof cards === "object" ? Object.keys(cards).length : null;
  } catch {
    // 注册表读不出时 registryIssues 已经报过问题，这里只影响这句文案。
  }
  console.log(`[structure] 通过：${expected.length} 行在、${cardCount ? `${cardCount} 张卡` : "卡"}齐全、无页面报错。换机器只证结构，不证几何。`);
  stampStructure(lineCount, names.length, env);
  process.exit(STRUCTURE_EXIT.pass);
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

const FRAME = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f4a58"/><stop offset="1" stop-color="#161c22"/></linearGradient></defs>
<rect width="1280" height="720" fill="url(#s)"/>
<circle cx="960" cy="200" r="118" fill="#6d6a5c" opacity=".55"/>
<circle cx="960" cy="200" r="184" fill="#6d6a5c" opacity=".18"/>
<path d="M0 520 L270 330 L470 470 L700 300 L980 500 L1280 360 V720 H0Z" fill="#1d252c"/>
<path d="M0 620 L220 500 L470 590 L760 470 L1120 600 L1280 540 V720 H0Z" fill="#131a1f"/>
</svg>`);

const MEDIA = {
  path: "C:\\mock\\发布会主片.mp4",
  name: "发布会主片.mp4",
  ext: "mp4",
  sizeBytes: 248000000,
  kind: "video",
  durationSec: 192,
  width: 3840,
  height: 2160,
  videoCodec: "h264",
  audioCodec: "aac",
  pixFmt: "yuv420p",
  bitrate: 10300000,
  // 预检要能比「源 vs 目标」：视频/音频分开给，免得只能拿总码率凑
  videoBitrate: 8600000,
  audioBitrate: 192000,
  fps: 60,
  sampleRate: 48000,
  channels: 2,
  error: null,
};

const CAPS = {
  probedAt: 1793870000000,
  cacheHit: false,
  fingerprint: "mock-stage",
  platform: "windows",
  arch: "x86_64",
  ffmpegVersion: "N-128352",
  buildGpl: false,
  buildNonfree: false,
  videoEncoders: [
    // compiled 缺了会让 codecAvailable 恒假，预检就会把每个文件都判成「容器里没有编码器」
    { id: "h264", codec: "h264", label: "H.264", vendor: "ffmpeg", license: "lgpl", hardware: false, available: true, allowed: true, compiled: true, reason: null },
    { id: "h264_mf", codec: "h264", label: "MediaFoundation", vendor: "microsoft", license: "platform", hardware: true, available: true, allowed: true, compiled: true, reason: null },
    { id: "hevc", codec: "hevc", label: "HEVC", vendor: "ffmpeg", license: "lgpl", hardware: false, available: true, allowed: true, compiled: true, reason: null },
    { id: "libvpx-vp9", codec: "vp9", label: "VP9", vendor: "ffmpeg", license: "lgpl", hardware: false, available: true, allowed: true, compiled: true, reason: null },
    { id: "aom", codec: "av1", label: "AV1", vendor: "ffmpeg", license: "lgpl", hardware: false, available: true, allowed: true, compiled: true, reason: null },
  ],
  audioEncoders: [
    { id: "aac", codec: "aac", label: "AAC", vendor: "ffmpeg", license: "lgpl", available: true, allowed: true, reason: null },
    // 音量标准化/转码默认输出 MP3，编码器列表里少了它 start() 会早退，两步入队就验不到
    { id: "libmp3lame", codec: "mp3", label: "MP3", vendor: "ffmpeg", license: "lgpl", available: true, allowed: true, compiled: true, reason: null },
  ],
  decodeAccels: [{ id: "d3d11va", label: "D3D11VA", available: true, reason: null }],
  softwareH264Available: true,
  subtitleBurn: true,
  notes: [],
};

const TOOLS = {
  ffmpeg: { path: "C:\\ffmpeg\\bin\\ffmpeg.exe", source: "path", exists: true },
  ffprobe: { path: "C:\\ffmpeg\\bin\\ffprobe.exe", source: "path", exists: true },
  ffmpegVersion: "N-128352",
  ffprobeVersion: "N-128352",
  build: { version: "N-128352", configuration: "--enable-libass", gpl: false, nonfree: false, lgplOk: true, notes: [] },
  platform: "windows",
  arch: "x86_64",
  targetTriple: "x86_64-pc-windows-msvc",
  warnings: [],
  searchNote: "mock",
};

const FLAVOR = { id: "lgpl", productName: "Transmutio", appIdentifier: "app.transmutio.desktop", requireGplBuild: false };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent((req.url || "/").split("?")[0]);
      const file = path.join(DIST, url === "/" ? "index.html" : url.replace(/^\//, ""));
      try {
        const body = fs.readFileSync(file);
        res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end("nf");
      }
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

/**
 * 门禁用的时间戳：报告必须晚于「会影响采集结果的东西」，否则拿旧报告判合格就是假绿。
 * - ui：会进 dist 的输入——清单由 scripts/preview-inputs.cjs 按「怎么进 dist」派生
 *   （src/**、public/**、index.html、package.json、package-lock.json、根目录构建配置），
 *   不再手写枚举：漏掉 public/** 会让「改了图但 dist 过期」静默通过。
 * - all：再加上探针脚本自身（改了采集逻辑就必须重跑，不能沿用旧报告）。
 */
function sourceStamps() {
  const { uiInputs } = require("./preview-inputs.cjs");
  let uiMax = 0;
  for (const p of uiInputs(ROOT)) {
    uiMax = Math.max(uiMax, Math.floor(fs.statSync(p).mtimeMs));
  }
  const allMax = Math.max(uiMax, Math.floor(fs.statSync(path.join(ROOT, "scripts", "preview-probe.cjs")).mtimeMs));
  // 判据来源不止探针本体：注册表模块、清单、色源自检脚本改了，旧报告也不能再替新判据背书
  const judgeDir = path.join(ROOT, "scripts");
  let judgeMax = allMax;
  for (const e of fs.readdirSync(judgeDir, { withFileTypes: true })) {
    if (!e.isFile() || !/^preview-.*\.(cjs|mjs|json)$/.test(e.name)) continue;
    // 基线与判据分开：基线由 --update / --accept 写，算进判据会让「刚刷完基线」自己顶旧
    if (e.name === "preview-probe.expect.json") continue;
    judgeMax = Math.max(judgeMax, Math.floor(fs.statSync(path.join(judgeDir, e.name)).mtimeMs));
  }
  return { ui: uiMax, all: judgeMax };
}

// —— 预览卡注册表校验 ——
// 基线只能发现「量到的数变了」，发现不了「新加一张卡却根本没量」。所以另立一张清单：
// 卡片 id（根节点 data-pv）↔ 必须存在的采集行 ↔ 关键档位，双向对齐，缺一头都算失败。
// 校验逻辑单独放 scripts/preview-registry.cjs：能脱离浏览器单测，不必跑整轮。
const { loadRegistry, registryIssues: checkRegistry, judgeStamp } = require("./preview-registry.cjs");
const REGISTRY = path.join(ROOT, "scripts", "preview-cards.json");
function registryIssues(captures) {
  let reg;
  try {
    reg = loadRegistry(REGISTRY);
  } catch (e) {
    return [e.message];
  }
  // skins 段只切皮肤、不走全部方法：卡覆盖与关键档位由 default 段判，这里只查「渲染过却没登记」。
  return checkRegistry(captures, reg, MODE === "skins" ? { coverage: false } : undefined);
}

const GATE_EXIT = {
  pass: 0,
  drift: 1,
  missing: 2,
  staleReport: 3,
  staleDist: 4,
  mode: 5,
  registry: 6,
  env: 7,
};

// 退出码的机器可读出口：scripts/check-preview-docs.mjs 拿它校对 scripts/preview-README.md，
// 免得「文档里的码」和「代码里的码」各说各话（这类对照表三个月必漂）。不启浏览器，秒回。
const STRUCTURE_EXIT = { pass: 0, other: 1, structural: 8 };

// 「这个脚本到底能干几件事」也要有账。前面的门证明每条路都合格，证明不了「路被数齐了」：
// 新增一个 --force / --rebuild 之类的开关，它可能写报告、写基线、写结构戳，而没人记得登记。
// 这张表就是「入口 × 会不会改文件」，check-preview-docs 会拿它跟源码里的 ARGS.has 双向对：
// 源码里有而表里没有 → 红；表里有而源码没有 → 红（删了开关要一起删）。
// writes 只能是这三样（或空）：report=报告、baseline=基线、structure=结构戳。
const MODES = [
  { flag: null, name: "采集", does: "启浏览器跑一遍，写报告；干净通过时顺带落结构戳", writes: ["report", "structure"] },
  { flag: "--update", name: "重采并重建基线", does: "跑一遍，然后把结果直接写成新基线（并在 history 留痕）", writes: ["report", "baseline"] },
  { flag: "--accept", name: "接受上一份报告的漂移", does: "不重测，把现有报告升成新基线（并在 history 留痕）", writes: ["baseline"] },
  { flag: "--compare-only", name: "只比不判", does: "拿现有报告跟基线比，打印漂移，不改任何文件", writes: [] },
  { flag: "--gate", name: "提交前门禁", does: "只看上一份报告还作不作数，不改文件", writes: [] },
  { flag: "--judge", name: "按当前判据重判", does: "同一份报告换把尺子重判，重写报告里的 judgeStamp", writes: ["report"] },
  { flag: "--structure", name: "结构比对", does: "只比行名集合，落结构戳，不写报告、不碰基线", writes: ["structure"] },
  { flag: "--skins", name: "切皮肤段", does: "改跑 skins 段（配合上面任一个用），本身不改文件", writes: [] },
  { flag: "--exit-codes", name: "打印退出码与入口表", does: "不启浏览器，秒回，给文档对账用", writes: [] },
];

if (ARGS.has("--exit-codes")) {
  console.log(JSON.stringify({ gate: GATE_EXIT, structure: STRUCTURE_EXIT, modes: MODES }, null, 2));
  process.exit(0);
}

/** 报告与基线的运行环境能不能比：平台不同、Chrome 大版本不同，几何与颜色都不保证一致。 */
function envMismatch(report, baseline) {
  const a = report.env;
  const b = baseline.env?.[MODE];
  if (!a || !b) return null; // 老报告/老基线没有环境记录：不拦，只提示
  const out = [];
  if (a.platform !== b.platform) out.push(`平台 ${b.platform} → ${a.platform}`);
  if (a.chromeMajor !== b.chromeMajor) out.push(`Chrome ${b.chromeMajor} → ${a.chromeMajor}`);
  if (a.dpr !== b.dpr) out.push(`dpr ${b.dpr} → ${a.dpr}`);
  if (a.viewport !== b.viewport) out.push(`视口 ${b.viewport} → ${a.viewport}`);
  // 字体变了，文字撑出来的高度也会变；宽度差超过 0.5px 就当换了字体
  const fa = a.font;
  const fb = b.font;
  if (fa && fb) {
    for (const k of ["sansW", "monoW"]) {
      if (typeof fa[k] === "number" && typeof fb[k] === "number" && Math.abs(fa[k] - fb[k]) > 0.5) {
        out.push(`字体度量 ${k} ${fb[k]} → ${fa[k]}`);
      }
    }
  }
  return out.length ? out : null;
}


const SEC_TIMES = [];
let __secName = "";
let __secAt = 0;
const __SEC_T = (name) => {
  __secName = name;
  __secAt = Date.now();
};
const __SEC_LAP = () => {
  if (!__secName) return;
  SEC_TIMES.push([__secName, Date.now() - __secAt]);
  __secName = "";
};
(async () => {
  // --judge：只重判、不重测。改了判据（探针 / 校验模块 / 清单）而界面没动时，
  // 同一份报告换把尺子再判一遍就够，不必再花 7 分钟跑两段浏览器。
  // 判过之后把 judgeStamp 盖成当前判据时间，gate 才放行。
  if (ARGS.has("--judge")) {
    if (!fs.existsSync(REPORT)) {
      console.error(`[judge] 没有报告：${REPORT}`);
      console.error(`[judge] 先跑 npm run build && ${MODE === "skins" ? "npm run verify:preview:skins" : "npm run verify:preview"} 采集一次。`);
      process.exit(GATE_EXIT.missing);
    }
    const saved = JSON.parse(fs.readFileSync(REPORT, "utf8"));
    if (saved.mode && saved.mode !== MODE) {
      console.error(`[judge] 报告是 mode=${saved.mode}，本次是 mode=${MODE}；两份报告不能混判。`);
      process.exit(GATE_EXIT.mode);
    }
    const stamp = sourceStamps();
    const generated = Date.parse(saved.generatedAt || 0);
    if (!(generated >= stamp.ui)) {
      console.error(`[judge] 报告比源码旧（${saved.generatedAt} < ${new Date(stamp.ui).toISOString()}）：重判没有意义，必须重测。`);
      process.exit(GATE_EXIT.staleReport);
    }
    const distStamp = Math.floor(fs.statSync(path.join(DIST, "index.html")).mtimeMs);
    if (distStamp < stamp.ui) {
      console.error(`[judge] dist 早于源码：量的不是当前界面，重判没有意义。先 npm run build 再采集。`);
      process.exit(GATE_EXIT.staleDist);
    }
    const baseline = fs.existsSync(EXPECT) ? JSON.parse(fs.readFileSync(EXPECT, "utf8")) : { modes: {} };
    if (!baseline.modes?.[MODE]) {
      console.error(`[judge] 基线缺失：mode=${MODE}。`);
      process.exit(GATE_EXIT.missing);
    }
    const envJudge = process.env.PROBE_ALLOW_ENV_MISMATCH ? null : envMismatch(saved, baseline);
    if (envJudge) {
      console.error(`[judge] 报告与基线不是同一个环境产的：${envJudge.join("；")}，不重判、也不放行。`);
      console.error("[judge] 在本机重建基线：npm run verify:preview:update（或 :accept:skins）；确实要比：PROBE_ALLOW_ENV_MISMATCH=1");
      process.exit(GATE_EXIT.env);
    }
    // 报告标了 envForced（采集时强行忽略了环境戳）：重判不能洗白这次绕过，除非这里也明确再按一次
    if (saved.envForced && !process.env.PROBE_ALLOW_ENV_MISMATCH) {
      console.error(`[judge] 这份报告是「强制忽略环境戳」产出的：${(saved.envAllowedDiff || []).join("；") || "（未记录差异）"}`);
      console.error("[judge] 不重判：那样的数换了尺子也还是跨机的数。要在同环境重测，或这次也明确再按一次：");
      console.error("[judge]   PROBE_ALLOW_ENV_MISMATCH=1 npm run verify:preview:judge" + (MODE === "skins" ? ":skins" : ""));
      process.exit(GATE_EXIT.env);
    }

    const captures = capturesOf(saved.lines ?? []);
    const errs = saved.errors ?? [];
    const diffs = [];
    walkDiff(baseline.modes[MODE], captures, "", diffs);
    const regIssues = registryIssues(captures);
    say(`[judge] 报告 ${saved.generatedAt}  mode=${MODE}  采集 ${Object.keys(captures).length} 对象  页面报错 ${errs.length}`);
    for (const e of errs) say(`  报错 ${e}`);
    if (regIssues.length) {
      say(`[judge] 预览卡注册表不通过 ${regIssues.length} 处：`);
      for (const s of regIssues.slice(0, 20)) say(`  ${s}`);
      process.exit(GATE_EXIT.registry);
    }
    if (diffs.length) {
      say(`[judge] 基线漂移 ${diffs.length} 处（mode=${MODE}）：`);
      for (const d of diffs.slice(0, 60)) say(`  ${d}`);
      process.exit(GATE_EXIT.drift);
    }
    saved.judgeStamp = new Date().toISOString();
    fs.writeFileSync(REPORT, JSON.stringify(saved, null, 2) + "\n", "utf8");
    say(`[judge] 通过：同一份报告按当前判据重判合格，judgeStamp 已盖为 ${saved.judgeStamp}。可以提交。`);
    process.exit(GATE_EXIT.pass);
  }

  // --gate：提交前门禁。不启浏览器，只看「上一份报告」还作不作数：报告要比源码新、dist 要比源码新、
  // 基线一致、无页面报错。它不负责「改完到哪一步」，所以四条路各自给一句下一步。
  // --gate：提交前门禁。不启浏览器，只看「上一份报告」还作不作数。
  // 判定本身在 scripts/lib/gate-rules.cjs（纯函数，带 --self-test）：11 个出口与它们的先后
  // 顺序是承诺的一部分，放在纯函数里才能对「两条同时成立时报前者」做顺序反证。
  if (ARGS.has("--gate")) {
    const { judgeGate } = require("./lib/gate-rules.cjs");
    const hasReport = fs.existsSync(REPORT);
    const saved = hasReport ? JSON.parse(fs.readFileSync(REPORT, "utf8")) : {};
    const baseline = fs.existsSync(EXPECT) ? JSON.parse(fs.readFileSync(EXPECT, "utf8")) : { modes: {} };
    const envAllowed = !!process.env.PROBE_ALLOW_ENV_MISMATCH;
    const hasBaseline = !!baseline.modes?.[MODE];
    const state = {
      mode: MODE,
      reportPath: REPORT,
      hasReport,
      savedMode: saved.mode,
      hasBaseline,
      envAllowed,
      envDiff: hasReport && hasBaseline && !envAllowed ? envMismatch(saved, baseline) : null,
      envForced: !!saved.envForced,
      envAllowedDiff: saved.envAllowedDiff || [],
      savedGeneratedAt: saved.generatedAt,
      reportGeneratedAt: Date.parse(saved.generatedAt || 0),
      savedJudgeStamp: saved.judgeStamp,
      judgeStampAt: Date.parse(saved.judgeStamp || 0),
      stampUi: null,
      stampAll: null,
      distStamp: null,
      errs: null,
      diffs: null,
      registryIssues: null,
    };
    // 纯函数不自己 stat：走到需要时间戳 / 漂移读数的关卡时回一个 deferred，这里补齐再来。
    for (;;) {
      const v = judgeGate(state);
      if (v.deferred === "stamps") {
        const st = sourceStamps();
        state.stampUi = st.ui;
        state.stampAll = st.all;
        continue;
      }
      if (v.deferred === "dist") {
        state.distStamp = Math.floor(fs.statSync(path.join(DIST, "index.html")).mtimeMs);
        continue;
      }
      if (v.deferred === "diff") {
        const captures = capturesOf(saved.lines ?? []);
        const errs = saved.errors ?? [];
        const diffs = [];
        walkDiff(baseline.modes[MODE], captures, "", diffs);
        state.errs = errs;
        state.diffs = diffs;
        state.registryIssues = registryIssues(captures);
        say(`[gate] 报告 ${saved.generatedAt}  mode=${MODE}  采集 ${Object.keys(captures).length} 对象  页面报错 ${errs.length}`);
        for (const e of errs) say(`  报错 ${e}`);
        continue;
      }
      for (const l of v.lines) {
        if (l.stream === "out") say(l.text);
        else console.error(l.text);
      }
      process.exit(v.code);
    }
  }

  // --compare-only：不启浏览器，直接拿上一份 samples/preview-probe.json 跟基线比
  // --accept：同样不启浏览器，把上一份报告直接升为新基线（前提是刚看过它的漂移清单）
  if (ARGS.has("--compare-only") || ARGS.has("--accept")) {
    if (!fs.existsSync(REPORT)) {
      console.error(`没有可比的报告：${REPORT}\n先跑一次 npm run verify:preview。`);
      process.exit(1);
    }
    const saved = JSON.parse(fs.readFileSync(REPORT, "utf8"));
    if (saved.mode && saved.mode !== MODE) {
      console.error(`报告是 mode=${saved.mode}，本次是 mode=${MODE}；两份报告不能混判（default 用 npm run verify:preview，skins 用 :skins）。`);
      process.exit(1);
    }
    finish(saved.lines ?? [], saved.errors ?? [], saved.env ?? null);
    return;
  }

  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  if (!CHROME) {
    console.error(chromeProblem());
    process.exit(1);
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    // 让颜色与滚动条不随机器变：sRGB 避免色彩配置把 rgb 算偏，隐藏滚动条避免平台差异撑宽 15px
    args: ["--force-color-profile=srgb", "--hide-scrollbars"],
  });
  const browserVersion = browser.version();
  const ENV = {
    platform: `${process.platform}-${process.arch}`,
    chrome: browserVersion,
    chromeMajor: String(browserVersion).split(".")[0],
    node: process.versions.node,
    dpr: 2,
    viewport: "1440x900",
  };
  RUN_ENV = ENV;
  say(`环境 ${JSON.stringify(ENV)}  可执行 ${CHROME}`);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message)));

  // 颜色角色：把算出来的颜色认回「它取自哪个 token」。跨皮肤时 rgb 必然不同，
  // 但角色名不变——于是「手写一个像橙的 hex」会被抓出来，而不是等基线漂移再 accept。
  await page.addInitScript(() => {
    const ROLES = {
      ok: "--pv-ok-dot",
      warn: "--ds-color-warn",
      danger: "--ds-color-danger",
      success: "--ds-color-success",
      dangerInk: "--pv-danger-ink",
      warnInk: "--pv-warn-ink",
    };
    const parse = (s) => {
      if (!s) return null;
      const m = s.match(/^rgba?\(([^)]+)\)$/) || s.match(/^color\(srgb\s+([^)]+)\)$/);
      if (!m) return null;
      const k = s.startsWith("color(") ? 255 : 1;
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.slice(0, 3).some((v) => !Number.isFinite(v))) return null;
      return parts.slice(0, 3).map((v) => v * k);
    };
    const near = (a, b) => Math.abs(a[0] - b[0]) <= 2.5 && Math.abs(a[1] - b[1]) <= 2.5 && Math.abs(a[2] - b[2]) <= 2.5;
    window.__roleOf = (color) => {
      const target = parse(color);
      if (!target) return color ? "unparsed" : null;
      const root = getComputedStyle(document.documentElement);
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden";
      document.body.appendChild(probe);
      let found = "other";
      for (const [name, token] of Object.entries(ROLES)) {
        const raw = root.getPropertyValue(token).trim();
        if (!raw) continue;
        probe.style.color = raw;
        const rgb = parse(getComputedStyle(probe).color);
        if (rgb && near(rgb, target)) { found = name; break; }
      }
      probe.remove();
      return found;
    };
    // 同一元素上「色 + 角色」一起取，免得调用处两次 getComputedStyle
    window.__paint = (el) => {
      if (!el) return null;
      const c = getComputedStyle(el).color;
      const bg = getComputedStyle(el).backgroundColor;
      return { color: c, bg, colorRole: window.__roleOf(c), bgRole: window.__roleOf(bg) };
    };
  });

  await page.addInitScript(
    ({ tools, caps, flavor, media, frame }) => {
      const calls = [];
      window.__FF_MOCK__ = { calls };
      let seq = 0;
      const imm = (v) => Promise.resolve(v);
      const cbStore = {};
      window.__emitTauri = (event, payload) => {
        const list = (window.__evt && window.__evt[event]) || [];
        list.forEach((fn) => {
          if (typeof fn === "function") fn({ event, id: 0, payload });
        });
        return list.length;
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
        transformCallback: (fn) => { const id = ++seq; if (typeof fn === "function") cbStore[id] = fn; return id; },
        unregisterCallback() {},
        convertFileSrc: (p) => p,
        invoke(cmd, args) {
          calls.push({ cmd, args });
          window.__calls = calls;
          switch (cmd) {
            case "resolve_tools":
              return imm(tools);
            case "flavor_info":
              return imm(flavor);
            case "probe_capabilities":
              return imm(caps);
            case "expand_dirs": {
              // 探针里没有真文件系统：拖进来的都是文件，原样回显（目录数为 0）。
              return imm({ files: (args && args.paths) || [], directories: 0, truncated: false });
            }
            case "probe_files": {
              // 按请求路径回显，免得「加入文件」再选同一路径被去重，走不到入队
              const asked = (args && args.paths) || [];
              return imm(asked.map((p) => {
                const name = String(p).split("\\").pop();
                // 合并要看「块宽=占比」，所以给不同时长；音频单独标 kind 与更短的时长
                if (/\.mp3$|\.wav$|\.m4a$|\.flac$/i.test(String(p))) {
                  // 合并要看出「块宽=时长占比」、混音要看不出同长，所以按名字给不同时长
                  const dur = /人声/.test(name) ? 42 : /伴奏/.test(name) ? 68 : /环境声/.test(name) ? 25 : 42;
                  return { ...media, kind: "audio", path: p, name, durationSec: dur, width: 0, height: 0, videoCodec: null };
                }
                if (/\.(jpg|jpeg|png|webp|bmp|tiff?|gif|avif|heic)$/i.test(String(p))) {
                  // 三张图刻意差开：大图 5.6 MB / 竖图 2.4 MB / 小图 320 KB（小于 500 KB 目标，应触发「反而变大」提醒）
                  const spec = window.__seqMix && /_0002$/.test(name.replace(/\.\w+$/, ""))
                    ? { w: 1080, h: 1920, bytes: 2 * 1024 * 1024 + 419430 }
                    : /竖/.test(name)
                    ? { w: 1080, h: 1920, bytes: 2 * 1024 * 1024 + 419430 }
                    : /小图/.test(name)
                      ? { w: 800, h: 600, bytes: 320 * 1024 }
                      : /动图/.test(name)
                        ? { w: 640, h: 480, bytes: 900 * 1024 }
                        : /已有/.test(name)
                          ? { w: 1000, h: 1000, bytes: 420 * 1024 }
                          : { w: 3840, h: 2160, bytes: 5 * 1024 * 1024 + 662914 };
                  return {
                    ...media,
                    kind: "image",
                    path: p,
                    name,
                    durationSec: 0,
                    width: spec.w,
                    height: spec.h,
                    sizeBytes: spec.bytes,
                    videoCodec: null,
                    audioCodec: null,
                    fps: null,
                    sampleRate: null,
                  };
                }
                const dur = /片A/.test(name) ? 60 : /片B/.test(name) ? 120 : /片C/.test(name) ? 48 : media.durationSec;
                // 无声片：只给画面不给音轨，验预检的「源没有音轨」提醒
                if (/无声/.test(name)) {
                  return { ...media, path: p, name, durationSec: dur, audioCodec: null, audioBitrate: null, channels: 0 };
                }
                return { ...media, path: p, name, durationSec: dur };
              }));
            }
            case "preview_frame":
              return imm(frame);
            case "audio_peaks": {
              // 结构可认的假波形：开头/结尾安静，中段多峰，用来验证「画得出来 + 选区能拖」
              const n = 900;
              const buckets = Array.from({ length: n }, (_, i) => {
                const t = i / (n - 1);
                if (t < 0.12 || t > 0.86) return 0.02;
                const env = Math.sin(Math.PI * ((t - 0.12) / 0.74));
                return Math.max(0.03, Math.abs(Math.sin(t * 90) * 0.55 + Math.sin(t * 13) * 0.3) * env);
              });
              return imm({ durationSec: 42, buckets, cached: false });
            }
            case "default_output_dir":
              return imm("C:\\mock\\out");
            case "list_jobs":
              return imm([]);
            case "enqueue_jobs":
              return imm([]);
            case "read_exif": {
              // 三张图各演一种「原来有什么」：有标签 / 空 / 读失败
              const files = (args && args.files) || [];
              const blank = {
                description: null, artist: null, copyright: null, software: null,
                dateTimeOriginal: null, make: null, model: null, lensModel: null, orientation: null,
              };
              return imm(files.map((p) => {
                const name = String(p).split(/[\\/]/).pop();
                if (/小图/.test(name)) return { src: p, snapshot: null, error: "EXIF 块解析失败（mock）" };
                if (/竖版海报/.test(name)) return { src: p, snapshot: blank, error: null };
                return {
                  src: p,
                  snapshot: { ...blank, description: "旧描述", make: "SONY", orientation: 6 },
                  error: null,
                };
              }));
            }
            case "write_exif": {
              const files = (args && args.files) || [];
              return imm(files.map((p) => ({
                src: p,
                output: String(p).replace(/(\.\w+)$/, " (1)$1"),
                ok: true,
                message: null,
              })));
            }
            case "encode_avif": {
              const files = (args && args.files) || [];
              return imm(files.map((p) => ({
                src: p,
                output: String(p).replace(/\.\w+$/, ".avif"),
                width: 3840,
                height: 2160,
                bytes: 1228800,
                ok: true,
                message: null,
              })));
            }
            case "encode_heic": {
              const files = (args && args.files) || [];
              return imm(files.map((p) => ({
                src: p,
                output: String(p).replace(/\.\w+$/, ".heic"),
                width: 3840,
                height: 2160,
                bytes: 1024000,
                ok: true,
                message: null,
              })));
            }
            case "preview_command": {
              // 预检浮层要展示「同一组 build_* 会跑什么」，这里按参数拼一条能看出差异的命令
              const spec = (args && args.spec) || {};
              const p = spec.params || {};
              const inName = String(spec.input || "输入.mp4").split(/[\\/]/).pop();
              // 留一个必失败的文件名，验「命令生不出来」不被吞成空白
              if (/坏片/.test(inName)) return Promise.reject(new Error("ffprobe 读不到时长"));
              const rate =
                p.rateMode === "bitrate"
                  ? `-b:v ${p.bitrateKbps}k`
                  : p.rateMode === "source"
                    ? "-b:v 8600k"
                    : `-crf ${p.quality}`;
              const vf = p.resolution && p.resolution !== "source" ? ` -vf scale=-2:${p.resolution}` : "";
              const r = p.fps && p.fps !== "source" ? ` -r ${p.fps}` : "";
              const a =
                p.audioMode === "none"
                  ? " -an"
                  : p.audioMode === "copy"
                    ? " -c:a copy"
                    : ` -c:a aac -b:a ${p.audioBitrateKbps || 192}k`;
              return imm(
                `ffmpeg -hide_banner -y -i "${inName}" -c:v libx264${vf} ${rate}${r}${a} "<输出目录>/${inName.replace(/\.[^.]+$/, "")}.${p.container || "mp4"}"`,
              );
            }
            case "plugin:dialog|open": {
              // 按对话框的扩展名过滤，返回对得上号的文件；视频每次给个新名字，避免被去重
              const want = JSON.stringify(args || {});
              let out;
              if (/srt|ass|ssa|vtt/.test(want)) out = ["C:\\mock\\发布会字幕.srt"];
              else if (/jpg|jpeg|png|webp|bmp|tiff?|heic|jxl/i.test(want))
                // AVIF 面板的对话框已只列 jpg/png/webp/bmp/tif/tiff；这里故意把 gif / avif 也回出来，
                // 测的是「拖进来之后」的守卫（真实路径靠拖放绕过对话框过滤）。开关默认关，不影响前段图片用例。
                // __pictureBad：给 EXIF 段回一张 bmp，验「格式不在白名单」的拦截。
                out = window.__seq
                  ? (() => {
                      // 序列卡要验「编号连续 / 前缀一致 / 扩展名一致」：给出 frame_0001 起的定长编号
                      const nums = window.__seqGap ? [1, 2, 4] : Array.from({ length: window.__seq }, (_, i) => i + 1);
                      return nums.map((n) => `C:\\mock\\frame_${String(n).padStart(4, "0")}.png`);
                    })()
                  : window.__pictureBad
                    ? ["C:\\mock\\发布会大图.jpg", "C:\\mock\\图标.bmp"]
                    : window.__heicBad
                      ? ["C:\\mock\\发布会大图.jpg", "C:\\mock\\动图.gif", "C:\\mock\\已有.heic"]
                      : window.__avifBad
                        ? ["C:\\mock\\发布会大图.jpg", "C:\\mock\\动图.gif", "C:\\mock\\已有.avif"]
                        : ["C:\\mock\\发布会大图.jpg", "C:\\mock\\竖版海报.png", "C:\\mock\\小图.png"];
              else if (/mp3|wav|flac|m4a|aac/.test(want)) {
                // 合并/混音要多路：打开开关后一次给三路不同时长，别的不受影响
                out = window.__audioMulti
                  ? ["C:\\mock\\人声.wav", "C:\\mock\\伴奏.wav", "C:\\mock\\环境声.wav"]
                  : ["C:\\mock\\背景音乐.mp3"];
              }
              else if (window.__multi) out = ["C:\\mock\\片A.mp4", "C:\\mock\\片B.mp4", "C:\\mock\\片C.mp4"];
              else {
                window.__pickN = (window.__pickN || 0) + 1;
                const tail = window.__pickN > 1 ? `-${window.__pickN}` : "";
                const stem = window.__videoMute ? "无声片" : "发布会主片";
                out = [`C:\\mock\\${stem}${tail}.mp4`];
              }
              calls.push({ cmd: "dialog>", args: { filters: (args && args.options && args.options.filters) || null, multiple: (args && args.options && args.options.multiple) ?? null }, out });
              // 单选取的是 string，多选取数组——水印图 / 字体这类 multiple:false 的对话框必须回字符串
              const single = !!(args && args.options && args.options.multiple === false);
              return imm(single ? out[0] : out);
            }
            case "plugin:dialog|save":
              return imm(null);
            case "plugin:event|listen": {
              // 真事件总线：注册时把 handler 记下来，供 window.__emitTauri 回放。
              // 整窗拖入（DPP RL27）没有投放区可点，只能靠回放 tauri://drag-drop 来测。
              const reg = (window.__evt = window.__evt || {});
              (reg[args.event] = reg[args.event] || []).push(cbStore[args.handler]);
              return imm(1);
            }
            case "plugin:event|unlisten":
              return imm(null);
            case "take_open_paths":
              // 页面挂载就会取一次外部文件；默认没有，别掉进 default 回 null
              return imm([]);
            case "list_device_presets":
              return imm([]);
            case "app_info":
              return imm({ version: "1.4.0", flavor: "lgpl" });
            default:
              return imm(null);
          }
        },
      };
    },
    { tools: TOOLS, caps: CAPS, flavor: FLAVOR, media: MEDIA, frame: FRAME },
  );

  await page.goto(base);
  await page.waitForTimeout(900);
  await armCards(page);

  /**
   * 回放一次窗口级拖入（第十八轮起没有常驻投放区，DPP RL27）。
   * 「再加一个文件」这类动作在界面上只能靠拖，所以门禁也走拖：回放 tauri://drag-drop，
   * 路径换新名字避免被去重。kind 取 video / audio / image。
   */
  let dropSeq = 0;
  const dropIn = async (kind = "video") => {
    dropSeq += 1;
    const path =
      kind === "audio"
        ? `C:\\mock\\背景音乐-${dropSeq}.mp3`
        : kind === "image"
          ? `C:\\mock\\发布会大图-${dropSeq}.jpg`
          : `C:\\mock\\发布会主片-${dropSeq}.mp4`;
    const hit = await page.evaluate(
      (paths) => window.__emitTauri("tauri://drag-drop", { type: "drop", paths, position: { x: 500, y: 400 } }),
      [path],
    );
    await page.waitForTimeout(1200);
    return { path, hit };
  };

  // 字体现状：预览卡的很多高度是文字撑出来的（卡 327、格 87×49、strip 63），
  // 字体一换行高与换行点就变。这里量三样东西当指纹——字体族串、拉丁宽度、等宽宽度。
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const fontPrint = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    // 取 token 原值，别取某个元素的 computed：元素可能只继承了一半，量出来会「等宽 = 非等宽」
    const sans = root.getPropertyValue("--ds-font-sans").trim() || body.fontFamily;
    const mono = root.getPropertyValue("--ds-font-mono").trim() || "monospace";
    const w = (font, text) => {
      ctx.font = font;
      return Math.round(ctx.measureText(text).width * 10) / 10;
    };
    return {
      sans,
      mono,
      sansW: w(`16px ${sans}`, "3840x2160 WWWWiiii frame_0001 -6.0 dB"),
      monoW: w(`12px ${mono}`, "0001 00:00 1.0x"),
    };
  });
  ENV.font = fontPrint;
  say(`字体 ${JSON.stringify(fontPrint)}`);

  // 进「添加字幕」
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(200);
  await page.getByText("添加字幕", { exact: true }).first().click();
  await page.waitForTimeout(300);

  // 第十八轮起没有常驻投放区（DPP RL27）：加文件统一走底栏「加入文件」，mock 对话框返回一个文件
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(700);

  const geo = async (tag) => {
    const info = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
      const stage = q(".pv-stage");
      return {
        phase: q(".body") ? q(".body").getAttribute("data-phase") : null,
        bodyGrid: q(".body") ? getComputedStyle(q(".body")).gridTemplateColumns : null,
        mid: box(q(".mid")),
        view: box(q(".mid > .view")),
        wb: box(q(".workbench")),
        wbMain: box(q(".wb-main")),
        wbStage: box(q(".wb-stage")),
        insp: box(q(".inspector")),
        viewDisp: q(".mid > .view") ? getComputedStyle(q(".mid > .view")).display : null,
        workbench: getComputedStyle(q(".workbench")).gridTemplateColumns,
        stage: box(stage),
        pview: box(q(".pv-view")),
        canvas: box(q(".pv-canvas")),
        tl: box(q(".pv-tl2")),
        tracks: document.querySelectorAll(".pv-trow").length,
        note: q(".pv-tnote") ? q(".pv-tnote").textContent : null,
        frame: Boolean(q(".pv-frame")),
        tc: q(".pv-tc") ? q(".pv-tc").textContent : null,
      };
    });
    console.log(tag, JSON.stringify(info));
    return info;
  };

  await shot(page, "01-empty-sub.png");
  await geo("初始");

  // 打开字幕（开关）→ 画面上应出现示例字幕
  const sw = page.locator('button.switch[aria-label="启用字幕"]').first();
  if (await sw.count()) {
    await sw.click();
    await page.waitForTimeout(400);
  } else {
    console.log("没找到「启用字幕」开关");
  }
  await shot(page, "02-sub-on.png");

  // 选字幕文件（mock 对话框按扩展名返回 srt）→ 字幕轨应有内容
  const pickSub = page.getByRole("button", { name: /选择字幕文件/ }).first();
  if (await pickSub.count()) {
    await pickSub.click();
    await page.waitForTimeout(600);
    console.log("字幕轨", await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".pv-trow")];
      const sub = rows.find((r) => r.textContent.includes("字幕"));
      return sub ? sub.textContent.replace(/\s+/g, " ").trim().slice(0, 60) : null;
    }));
  }

  // 字幕的预览也进判据：画面里的示例字幕 + 两条轨（视频 / 字幕）。
  // 字段与下面的 stageGeo 对齐；这里 stageGeo 还没定义（在后面），所以就地采一份。
  console.log("字幕 挂上", JSON.stringify(await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
    const overlay = q(".pv-sub");
    return {
      stage: box(q(".pv-stage")),
      tracks: document.querySelectorAll(".pv-trow").length,
      clips: [...document.querySelectorAll(".pv-clip")].map((e) => e.textContent.trim()),
      cuts: document.querySelectorAll(".pv-cut").length,
      note: q(".pv-tnote") ? q(".pv-tnote").textContent : null,
      overlay: overlay ? { text: overlay.textContent.trim(), fontSize: getComputedStyle(overlay).fontSize } : null,
    };
  })));

  // 播放头：点轨道中部 → 时间码应走到一半
  const lane = await page.locator(".pv-lane").first().boundingBox();
  await page.mouse.click(lane.x + lane.width * 0.5, lane.y + lane.height / 2);
  await page.waitForTimeout(500);
  const afterSeek = await page.evaluate(() => ({
    tc: document.querySelector(".pv-tc").textContent,
    playX: Math.round(document.querySelector(".pv-play2").getBoundingClientRect().x),
    laneX: Math.round(document.querySelector(".pv-lane").getBoundingClientRect().x),
    laneW: Math.round(document.querySelector(".pv-lane").getBoundingClientRect().width),
  }));
  console.log("点轨道 50%", JSON.stringify(afterSeek));
  await shot(page, "03-seek.png");

  // 键盘微调
  await page.locator(".pv-lane").first().focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  console.log("键盘 +2%", await page.evaluate(() => document.querySelector(".pv-tc").textContent));

  // 主题：默认解析成深色，顶栏按钮的 title 会随之变成「切换到浅色模式」。
  // 以前这里按「切换到深色模式」找按钮并 catch 掉失败——默认就在深色，按钮根本叫「浅色」，
  // 于是这一步静默空转 30 s（默认超时）还什么都没验。改成按正则匹配当前标题，并断言真的翻了。
  const theme = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const themeBtn = () => page.getByRole("button", { name: /切换到(浅色|深色)模式/ }).first();
  const themeFrom = await theme();
  await themeBtn().click();
  await page.waitForTimeout(400);
  const themeTo = await theme();
  console.log("主题切换", JSON.stringify({ from: themeFrom, to: themeTo, flipped: themeFrom !== themeTo }));
  await shot(page, "04-dark.png");
  await themeBtn().click();
  await page.waitForTimeout(400);
  console.log("主题切回", JSON.stringify({ theme: await theme(), back: (await theme()) === themeFrom }));

  // 点顶栏队列胶囊 → 应切到队列态（三栏回来、任务列表占位）
  await page.locator(".qpill").first().click();
  await page.waitForTimeout(600);
  const queue = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
    return {
      phase: q(".body").getAttribute("data-phase"),
      grid: getComputedStyle(q(".body")).gridTemplateColumns,
      mid: box(q(".mid")),
      tasks: box(q(".tasks")),
      stage: q(".pv-stage") ? box(q(".pv-stage")) : null,
    };
  });
  console.log("队列态", JSON.stringify(queue));
  await shot(page, "05-queue.png");

  // 再点一个方法 → 回编辑态
  await page.getByText("视频转码", { exact: true }).first().click();
  await page.waitForTimeout(600);
  console.log("点方法后", JSON.stringify(await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return { phase: q(".body").getAttribute("data-phase"), grid: getComputedStyle(q(".body")).gridTemplateColumns };
  })));

  const stageGeo = async (tag) => {
    const info = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
      const sel = q(".pv-sel");
      const sr = sel ? sel.getBoundingClientRect() : null;
      const lane = q(".pv-lane");
      const lr = lane ? lane.getBoundingClientRect() : null;
      return {
        stage: box(q(".pv-stage")),
        tracks: document.querySelectorAll(".pv-trow").length,
        clips: [...document.querySelectorAll(".pv-clip")].map((e) => e.textContent.trim()),
        cuts: document.querySelectorAll(".pv-cut").length,
        selPct: sr && lr ? [Math.round(((sr.x - lr.x) / lr.width) * 1000) / 10, Math.round(((sr.x + sr.width - lr.x) / lr.width) * 1000) / 10] : null,
        note: q(".pv-tnote") ? q(".pv-tnote").textContent : null,
        caption: q(".pv-sub") ? "sub" : null,
      };
    });
    console.log(tag, JSON.stringify(info));
    return info;
  };

  // —— 画面裁剪：加一个视频就出「比例 → 裁剪」的内接框 ——
  __SEC_T("画面裁剪：居中裁成比例，框画在画面上");
  await page.getByText("画面裁剪", { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(900);
  await stageGeo("视频裁剪 比例框");

  // —— 添加水印：开关没开就不画；开了才出落点（时间码让位也走这条分支）——
  __SEC_T("添加水印：落点画在画面上，开关未开时不占画面");
  await page.getByText("添加水印", { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(900);
  const wmSwitch = page.locator('button.switch[aria-label="启用水印"]').first();
  if (await wmSwitch.count()) {
    const wasOn = await wmSwitch.evaluate((el) => el.getAttribute("aria-checked") === "true" || el.classList.contains("on"));
    if (wasOn) {
      await wmSwitch.click();
      await page.waitForTimeout(500);
    }
    await stageGeo("视频水印 未启用");
    await wmSwitch.click();
    await page.waitForTimeout(600);
    await stageGeo("视频水印 落点");
    // 复位成关闭，后续水印段用的还是「本来没开」的初始状态
    await wmSwitch.click();
    await page.waitForTimeout(500);
  } else {
    console.log("视频水印 落点 没找到「启用水印」开关");
  }

  // —— 转 GIF：单轨 + 可拖区间带，拖完写回「开始 / 时长」——
  __SEC_T("转 GIF：单轨 + 可拖区间带，拖完写回「开始 / 时长」");
  await page.getByText("转 GIF", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(800);
  await stageGeo("GIF 初始");
  const laneBox = await page.locator(".pv-lane").first().boundingBox();
  const handle = await page.locator(".pv-sel .pv-g.r").first().boundingBox();
  if (laneBox && handle) {
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(laneBox.x + laneBox.width * 0.8, handle.y + handle.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  } else {
    console.log("GIF 没找到选区手柄");
  }
  await stageGeo("GIF 拖完右端");
  await shot(page, "06-gif.png");

  __SEC_LAP();
  // —— 视频分割：轨道按段切块 + 切点画线 ——
  __SEC_T("视频分割：轨道按段切块 + 切点画线");
  await page.getByText("视频分割", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(800);
  await stageGeo("分割 空分段");
  const ta = page.locator(".inspector textarea").first();
  if (await ta.count()) {
    await ta.fill("0-60\n60-120\n120-192");
    await page.waitForTimeout(600);
  } else {
    console.log("没找到分段文本框");
  }
  await stageGeo("分割 三段");
  await shot(page, "07-split.png");

  __SEC_LAP();
  // —— 切点可拖：把第一个切点（60s）拖到 50%（96s），分段文本应跟着改 ——
  __SEC_T("切点可拖：把第一个切点（60s）拖到 50%（96s），分段文本应跟着改");
  {
    const cutBox = await page.locator(".pv-cut").first().boundingBox();
    const lb = await page.locator(".pv-lane").first().boundingBox();
    if (cutBox && lb) {
      await page.mouse.move(cutBox.x + cutBox.width / 2, cutBox.y + cutBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(lb.x + lb.width * 0.5, cutBox.y + cutBox.height / 2, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
    const text = await page.locator(".inspector textarea").first().inputValue();
    console.log("切点拖后 分段", JSON.stringify(text));
    console.log("切点拖后", JSON.stringify(await page.evaluate(() => ({
      clips: Array.from(document.querySelectorAll(".pv-clip")).map((c) => c.textContent.trim()),
      cuts: Array.from(document.querySelectorAll(".pv-cut")).length,
    }))));
  }

  __SEC_LAP();
  // —— 视频合并：一次选 3 个不同时长的文件，块宽应按时长占比 ——
  __SEC_T("视频合并：一次选 3 个不同时长的文件，块宽应按时长占比");
  await page.getByText("视频合并", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__multi = true; });
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  const merge = await stageGeo("合并 三文件");
  const mergeClips = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".pv-clip")).map((el) => ({
      label: (el.textContent || "").trim(),
      pct: el.style.left + "→" + el.style.width,
    })),
  );
  console.log("合并 块", JSON.stringify(mergeClips));
  await shot(page, "08-merge.png");

  __SEC_LAP();
  // —— 块可拖换序：把第 3 块（片C）拖到最前，顺序与块宽都应跟着换 ——
  __SEC_T("块可拖换序：把第 3 块（片C）拖到最前，顺序与块宽都应跟着换");
  {
    const lane = await page.locator(".pv-lane").first().boundingBox();
    const clips = page.locator(".pv-trow").first().locator(".pv-clip");
    const src = await clips.nth(2).boundingBox();
    if (lane && src) {
      await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
      await page.mouse.down();
      await page.mouse.move(lane.x + 6, src.y + src.height / 2, { steps: 14 });
      await page.mouse.up();
      await page.waitForTimeout(700);
    }
    const after = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".pv-trow")[0].querySelectorAll(".pv-clip")).map((el) => ({
        label: (el.textContent || "").trim(),
        pct: el.style.left + "→" + el.style.width,
      })),
    );
    console.log("合并 拖后顺序", JSON.stringify(after));
    console.log("合并 拖后注脚", await page.locator(".pv-tnote").first().textContent());
    await shot(page, "10-reorder.png");
  }

  __SEC_LAP();
  // —— 混流：视频 192s + 音频 42s，注脚应讲清「音频不够的部分静音补齐」——
  __SEC_T("混流：视频 192s + 音频 42s，注脚应讲清「音频不够的部分静音补齐」");
  await page.evaluate(() => { window.__multi = false; });
  await page.getByText("音视频混流", { exact: true }).first().click();
  await page.waitForTimeout(300);
  // 混流只有一个「加入文件」：MuxPanel.addFiles 是分步的，一下里先选视频再自动追着选音频
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(2000);
  const mux = await stageGeo("混流 视频+音频");
  const muxTracks = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".pv-trow")).map((row) => ({
      name: (row.querySelector(".pv-tname") || {}).textContent || "",
      clips: Array.from(row.querySelectorAll(".pv-clip")).map((c) => (c.textContent || "").trim()),
      empty: (row.querySelector(".pv-lane") || {}).textContent || "",
    })),
  );
  console.log("混流 轨", JSON.stringify(muxTracks));
  console.log("混流 note", mux.note);

  __SEC_LAP();
  // —— 取景类：画面裁剪，比例模式看内接框，自定义矩形在画面上拖框 ——
  __SEC_T("取景类：画面裁剪，比例模式看内接框，自定义矩形在画面上拖框");
  await page.getByText("画面裁剪", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  await stageGeo("裁剪 按比例");
  console.log("裁剪 比例框", JSON.stringify(await page.evaluate(() => {
    const el = document.querySelector(".pv-crop .rect-crop-selection");
    return el ? { left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height } : null;
  })));
  await shot(page, "11-crop-ratio.png");

  await page.getByText("自定义矩形", { exact: true }).first().click();
  await page.waitForTimeout(500);
  {
    const box = await page.locator(".pv-crop").first().boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(600);
    }
    const fields = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".rect-crop-fields input")).map((i) => i.value),
    );
    console.log("裁剪 框后参数", JSON.stringify(fields));
    console.log("裁剪 框后注脚", await page.locator(".pv-tnote").first().textContent());
    await shot(page, "12-crop-rect.png");
  }
  await shot(page, "09-mux.png");


  __SEC_LAP();
  // —— 水印：画面上自由拖，松手写回 custom 像素；九宫格仍能一键对齐 ——
  __SEC_T("水印：画面上自由拖，松手写回 custom 像素；九宫格仍能一键对齐");
  await page.getByText("添加水印", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  {
    const swm = page.locator('button.switch[aria-label="启用水印"]').first();
    if (await swm.count()) {
      await swm.click();
      await page.waitForTimeout(500);
    } else {
      console.log("没找到「启用水印」开关");
    }
    console.log(
      "水印 图片占位",
      JSON.stringify(
        await page.evaluate(() => {
          const el = document.querySelector(".pv-wm");
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            cls: el.className,
            text: (el.textContent || "").trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
            align: el.parentElement ? el.parentElement.getAttribute("data-align") : null,
          };
        }),
      ),
    );
    await shot(page, "13-wm-image.png");

    await page.getByText("文字水印", { exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.getByPlaceholder("例如：Transmutio 2026").first().fill("Transmutio 2026");
    await page.waitForTimeout(400);
    console.log("水印 初始注脚", await page.locator(".pv-tnote").first().textContent());
    console.log(
      "水印 字号实测",
      JSON.stringify(
        await page.evaluate(() => {
          const el = document.querySelector(".pv-wm");
          const cv = document.querySelector(".pv-canvas");
          if (!el || !cv) return null;
          return {
            fs: getComputedStyle(el).fontSize,
            canvasH: Math.round(cv.getBoundingClientRect().height),
            inline: el.style.fontSize,
          };
        }),
      ),
    );
    await shot(page, "14-wm-text.png");

    const wm = await page.locator(".pv-wm").first().boundingBox();
    const cv = await page.locator(".pv-canvas").first().boundingBox();
    console.log(
      "水印 layer/canvas 几何",
      JSON.stringify(
        await page.evaluate(() => {
          const l = document.querySelector(".pv-wm-layer");
          const c = document.querySelector(".pv-canvas");
          const r = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
          return { layer: r(l), canvas: r(c), canvasPos: c ? getComputedStyle(c).position : null };
        }),
      ),
    );
    if (wm && cv) {
      await page.mouse.move(wm.x + wm.width / 2, wm.y + wm.height / 2);
      await page.mouse.down();
      await page.mouse.move(cv.x + cv.width * 0.42, cv.y + cv.height * 0.42, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
    console.log(
      "水印 拖后",
      JSON.stringify(
        await page.evaluate(() => {
          const el = document.querySelector(".pv-wm");
          return el
            ? {
                align: el.parentElement ? el.parentElement.getAttribute("data-align") : null,
                left: el.style.left,
                top: el.style.top,
              }
            : null;
        }),
      ),
    );
    console.log("水印 拖后注脚", await page.locator(".pv-tnote").first().textContent());
    await shot(page, "15-wm-drag.png");

    await page.getByText("左上", { exact: true }).first().click();
    await page.waitForTimeout(400);
    console.log(
      "水印 回九宫格",
      JSON.stringify(
        await page.evaluate(() => {
          const el = document.querySelector(".pv-wm");
          return el
            ? {
                align: el.parentElement ? el.parentElement.getAttribute("data-align") : null,
                left: el.style.left || null,
              }
            : null;
        }),
      ),
    );
    console.log("水印 回九宫格注脚", await page.locator(".pv-tnote").first().textContent());
    console.log(
      "水印 回九宫格 rect",
      JSON.stringify(
        await page.evaluate(() => {
          const el = document.querySelector(".pv-wm");
          const cv = document.querySelector(".pv-canvas");
          if (!el || !cv) return null;
          const a = el.getBoundingClientRect();
          const b = cv.getBoundingClientRect();
          return {
            wmLeft: Math.round(a.left - b.left),
            wmTop: Math.round(a.top - b.top),
            wmW: Math.round(a.width),
            wmH: Math.round(a.height),
            cvW: Math.round(b.width),
            inlineLeft: el.style.left,
            transform: getComputedStyle(el).transform,
          };
        }),
      ),
    );
    await shot(page, "16-wm-anchor.png");

    // 时间码让位：水印锚在左上时不画那个 0:00，回右下要回来
    console.log(
      "水印 左上 时间码",
      JSON.stringify(
        await page.evaluate(() => {
          const tc = document.querySelector(".pv-tc");
          return { hidden: !tc, text: tc ? tc.textContent : null };
        }),
      ),
    );
    await shot(page, "19-wm-tc.png");
    await page.getByText("右下", { exact: true }).first().click();
    await page.waitForTimeout(350);
    console.log(
      "水印 右下 时间码",
      JSON.stringify(
        await page.evaluate(() => {
          const tc = document.querySelector(".pv-tc");
          return { hidden: !tc, text: tc ? tc.textContent : null };
        }),
      ),
    );
  }

  __SEC_LAP();
  // —— 音频截取：后端给峰值数组，前端画波形；选区在时间轴上拖，松手写回秒数 ——
  __SEC_T("音频截取：后端给峰值数组，前端画波形；选区在时间轴上拖，松手写回秒数");
  await page.getByText("音频", { exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByText("音频截取", { exact: true }).first().click();
  await page.waitForTimeout(300);

  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(900);
  await stageGeo("截取 初始");
  console.log(
    "截取 波形",
    JSON.stringify(
      await page.evaluate(() => {
        const path = document.querySelector(".pv-wave path");
        const lane = document.querySelector(".pv-lane");
        const d = path ? path.getAttribute("d") || "" : "";
        const svg = document.querySelector(".pv-wave");
        const bbox = path && path.getBBox ? path.getBBox() : null;
        return {
          wave: path ? { points: (d.match(/L/g) || []).length + 1, chars: d.length } : null,
          svgRect: svg ? [Math.round(svg.getBoundingClientRect().width), Math.round(svg.getBoundingClientRect().height)] : null,
          fill: path ? getComputedStyle(path).fill : null,
          bbox: bbox ? [Math.round(bbox.width), Math.round(bbox.height)] : null,
          svgZ: svg ? getComputedStyle(svg).zIndex : null,
          clipZ: document.querySelector(".pv-clip") ? getComputedStyle(document.querySelector(".pv-clip")).zIndex : null,
          lane: lane ? [Math.round(lane.getBoundingClientRect().width), Math.round(lane.getBoundingClientRect().height)] : null,
          mediaCard: document.querySelector(".pv-audioface") ? "card" : null,
          pathRect: path ? (() => { const r = path.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.x), Math.round(r.y)]; })() : null,
          pathLen: path && path.getTotalLength ? Math.round(path.getTotalLength()) : null,
          head: svg ? svg.outerHTML.slice(0, 160) : null,
        };
      }),
    ),
  );
  await shotEl(page.locator(".pv-tl2").first(), "18-wave-zoom.png");
  {
    const laneBox = await page.locator(".pv-lane").first().boundingBox();
    const handle = await page.locator(".pv-sel .pv-g.r").first().boundingBox();
    if (laneBox && handle) {
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(laneBox.x + laneBox.width * 0.6, handle.y + handle.height / 2, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    } else {
      console.log("截取 没找到选区手柄");
    }
    const inputs = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".row2 input")).map((i) => i.value),
    );
    console.log("截取 拖后秒数", JSON.stringify(inputs));
    console.log("截取 拖后注脚", await page.locator(".pv-tnote").first().textContent());
    await stageGeo("截取 拖完右端");
    await shot(page, "17-trim-wave.png");
  }

  __SEC_LAP();
  // —— 音频合并：一条轨、块宽=时长占比、拖块换序写回列表 ——
  __SEC_T("音频合并：一条轨、块宽=时长占比、拖块换序写回列表");
  const laneClips = () =>
    page.evaluate(() => {
      const lane = document.querySelector(".pv-lane");
      const lb = lane ? lane.getBoundingClientRect() : null;
      const lw = lb && lb.width > 0 ? lb.width : 1;
      return Array.from(document.querySelectorAll(".pv-clip")).map((c) => {
        const r = c.getBoundingClientRect();
        const p = c.querySelector(".pv-wave path");
        return {
          label: (c.textContent || "").trim(),
          leftPct: Math.round(((r.left - (lb ? lb.left : 0)) / lw) * 1000) / 10,
          widthPct: Math.round((r.width / lw) * 1000) / 10,
          wavePts: p ? ((p.getAttribute("d") || "").match(/L/g) || []).length + 1 : 0,
        };
      });
    });

  await page.getByText("音频合并", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__audioMulti = true;
  });
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1000);
  await stageGeo("合并 初始");
  console.log("合并 块", JSON.stringify(await laneClips()));
  console.log("合并 注脚", await page.locator(".pv-tnote").first().textContent());
  console.log(
    "合并 卡片",
    JSON.stringify(
      await page.evaluate(() => {
        const el = document.querySelector(".pv-audioface");
        return el ? el.textContent : null;
      }),
    ),
  );
  await shot(page, "20-audio-merge.png");
  {
    const firstClip = await page.locator(".pv-clip").first().boundingBox();
    const laneBox = await page.locator(".pv-lane").first().boundingBox();
    if (firstClip && laneBox) {
      await page.mouse.move(firstClip.x + firstClip.width / 2, firstClip.y + firstClip.height / 2);
      await page.mouse.down();
      await page.mouse.move(laneBox.x + laneBox.width * 0.98, firstClip.y + firstClip.height / 2, { steps: 14 });
      await page.mouse.up();
      await page.waitForTimeout(600);
    } else {
      console.log("合并 没找到块");
    }
    console.log("合并 换序后", JSON.stringify(await laneClips()));
    console.log("合并 换序注脚", await page.locator(".pv-tnote").first().textContent());
    await shot(page, "21-audio-merge-reorder.png");
  }
  console.log(
    "合并 输入清单",
    JSON.stringify(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll(".wb-inputs li")).map((li) => (li.textContent || "").trim()),
      ),
    ),
  );
  {
    const before = await page.locator(".wb-inputs li").count();
    await page.locator(".wb-inputs .rm").last().click();
    await page.waitForTimeout(500);
    console.log(
      "合并 移出一个",
      JSON.stringify({
        before,
        after: await page.locator(".wb-inputs li").count(),
        clips: await page.locator(".pv-clip").count(),
        note: await page.locator(".pv-tnote").first().textContent(),
      }),
    );
    await shot(page, "24-audio-merge-remove.png");
  }

  __SEC_LAP();
  // —— 音频混音：每路一条轨，块长就是它自己有多长 ——
  __SEC_T("音频混音：每路一条轨，块长就是它自己有多长");
  await page.getByText("音频混音", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1000);
  await stageGeo("混音 初始");
  console.log(
    "混音 轨",
    JSON.stringify(
      await page.evaluate(() => {
        return Array.from(document.querySelectorAll(".pv-trow")).map((row) => {
          const lane = row.querySelector(".pv-lane");
          const lw = lane ? lane.getBoundingClientRect().width || 1 : 1;
          const clip = row.querySelector(".pv-clip");
          const p = row.querySelector(".pv-wave path");
          const r = clip ? clip.getBoundingClientRect() : null;
          return {
            name: (row.querySelector(".pv-tname")?.textContent || "").trim(),
            widthPct: r ? Math.round((r.width / lw) * 1000) / 10 : null,
            wavePts: p ? ((p.getAttribute("d") || "").match(/L/g) || []).length + 1 : 0,
          };
        });
      }),
    ),
  );
  console.log("混音 注脚", await page.locator(".pv-tnote").first().textContent());
  console.log(
    "混音 输入清单几何",
    JSON.stringify(
      await page.evaluate(() => {
        const box = document.querySelector(".wb-inputs");
        const ul = document.querySelector(".wb-inputs ul");
        const li = document.querySelector(".wb-inputs li");
        const thumb = document.querySelector(".wb-inputs .thumb");
        const main = document.querySelector(".wb-main");
        const b = box ? box.getBoundingClientRect() : null;
        const m = main ? main.getBoundingClientRect() : null;
        const lr = li ? li.getBoundingClientRect() : null;
        const tr = thumb ? thumb.getBoundingClientRect() : null;
        return {
          box: b ? [Math.round(b.width), Math.round(b.height)] : null,
          mainH: m ? Math.round(m.height) : null,
          ulH: ul ? Math.round(ul.getBoundingClientRect().height) : null,
          ulScrollable: ul ? ul.scrollHeight > ul.clientHeight + 1 : null,
          liH: lr ? Math.round(lr.height) : null,
          thumb: tr ? [Math.round(tr.width), Math.round(tr.height)] : null,
          thumbPath: document.querySelectorAll(".wb-inputs .thumb path").length,
          thumbFlat: document.querySelectorAll(".wb-inputs .thumb line").length,
        };
      }),
    ),
  );
  await shotEl(page.locator(".pv-tl2").first(), "22-audio-mix-tl.png");
  await shot(page, "23-audio-mix.png");

  __SEC_LAP();
  // —— 变速：预览目的是「变完还有多长」，原长与变速后两条轨对比 ——
  __SEC_T("变速：预览目的是「变完还有多长」，原长与变速后两条轨对比");
  await page.getByText("音频", { exact: true }).first().click();
  await page.waitForTimeout(200);
  await page.getByText("变速与变调", { exact: true }).first().click();
  await page.waitForTimeout(600);
  console.log(
    "变速 面板",
    JSON.stringify({
      h1: await page.locator(".wb-main h1").first().textContent(),
      dz: await page.locator(".dz").count(),
      files: await page.locator(".wb-inputs li").count(),
      staged: await page.locator(".workbench.staged").count(),
    }),
  );
  await page.evaluate(() => {
    window.__audioMulti = false;
  });
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  console.log(
    "变速 加入后",
    JSON.stringify({
      dz: await page.locator(".dz").count(),
      files: await page.locator(".wb-inputs li").count(),
      clips: await page.locator(".pv-clip").count(),
    }),
  );
  await stageGeo("变速 初始");
  console.log(
    "变速 轨",
    JSON.stringify(
      await page.evaluate(() => {
        return Array.from(document.querySelectorAll(".pv-trow")).map((row) => {
          const lane = row.querySelector(".pv-lane");
          const lw = lane ? lane.getBoundingClientRect().width || 1 : 1;
          const clip = row.querySelector(".pv-clip");
          const r = clip ? clip.getBoundingClientRect() : null;
          return {
            name: (row.querySelector(".pv-tname")?.textContent || "").trim(),
            clip: (clip?.textContent || "").trim(),
            widthPct: r ? Math.round((r.width / lw) * 1000) / 10 : null,
            wavePts: ((row.querySelector(".pv-wave path")?.getAttribute("d") || "").match(/L/g) || []).length,
          };
        });
      }),
    ),
  );
  console.log("变速 注脚", await page.locator(".pv-tnote").first().textContent());
  await shot(page, "25-audio-speed.png");
  {
    // 选 2.00× ：变速后应恰好是原长的一半
    await page.getByRole("button", { name: "2×", exact: true }).first().click();
    await page.waitForTimeout(600);
    console.log(
      "变速 2× 轨",
      JSON.stringify(
        await page.evaluate(() =>
          Array.from(document.querySelectorAll(".pv-trow")).map((row) => {
            const lane = row.querySelector(".pv-lane");
            const lw = lane ? lane.getBoundingClientRect().width || 1 : 1;
            const clip = row.querySelector(".pv-clip");
            const r = clip ? clip.getBoundingClientRect() : null;
            return {
              name: (row.querySelector(".pv-tname")?.textContent || "").trim(),
              clip: (clip?.textContent || "").trim(),
              widthPct: r ? Math.round((r.width / lw) * 1000) / 10 : null,
            };
          }),
        ),
      ),
    );
    console.log("变速 2× 注脚", await page.locator(".pv-tnote").first().textContent());
    console.log(
      "变速 2× 清单",
      JSON.stringify(
        await page.evaluate(() =>
          Array.from(document.querySelectorAll(".wb-inputs li .dur")).map((s) => (s.textContent || "").trim()),
        ),
      ),
    );
    await shot(page, "26-audio-speed-2x.png");
  }

  __SEC_LAP();
  // —— 音量标准化：不使用时间轴，用一根电平尺（采样峰值 + 两条刻度线） ——
  __SEC_T("音量标准化：不使用时间轴，用一根电平尺（采样峰值 + 两条刻度线）");
  await page.getByText("音量标准化", { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  console.log(
    "音量 面板",
    JSON.stringify({
      h1: await page.locator(".wb-main h1").first().textContent(),
      staged: await page.locator(".workbench.staged").count(),
      meter: await page.locator(".lv").count(),
      timeline: await page.locator(".pv-tl2").count(),
      inputs: await page.locator(".wb-inputs").count(),
      title: await page.locator(".lv-title b").first().textContent(),
      sum: await page.locator(".lv-sum").first().textContent(),
      ticks: await page.locator(".lv-scale span").count(),
      head: await page.locator(".lv-title span").first().textContent(),
    }),
  );
  const meterRows = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll(".lv-row")).map((row) => {
        const bar = row.querySelector(".lv-bar");
        const track = row.querySelector(".lv-track");
        const tw = track ? track.getBoundingClientRect().width || 1 : 1;
        const bw = bar ? bar.getBoundingClientRect().width : 0;
        return {
          name: (row.querySelector("b")?.textContent || "").trim(),
          db: (row.querySelector(".lv-db")?.textContent || "").trim(),
          verdict: (row.querySelector(".lv-verdict")?.textContent || "").trim(),
          barPct: Math.round((bw / tw) * 1000) / 10,
          over: !!row.querySelector(".lv-track.over"),
        };
      }),
    );
  console.log("音量 行", JSON.stringify(await meterRows()));
  const meterGeo = await page.evaluate(() => {
    const el = document.querySelector(".lv");
    const r = el ? el.getBoundingClientRect() : null;
    return r ? [Math.round(r.width), Math.round(r.height)] : null;
  });
  console.log("音量 尺几何", JSON.stringify(meterGeo));
  await shotEl(page.locator(".lv-note"), "27b-lv-note.png");
  await shot(page, "27-audio-volume.png");
  {
    // 打开「启用音量增益」，一边是超上限的压峰说法，一边是提速后的电平
    await page.locator('button.switch[aria-label="启用音量增益"]').first().click();
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const input = document.querySelector(".slider");
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "-6");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(600);
    console.log("音量 增益行", JSON.stringify(await meterRows()));
    await shot(page, "28-audio-volume-gain.png");
  }

  __SEC_LAP();
  // —— 两步入队：加入文件只进清单（预览留下看），点「开始 X」才入队 ——
  __SEC_T("两步入队：加入文件只进清单（预览留下看），点「开始 X」才入队");
  {
    const btn = () =>
      page.evaluate(() => {
        const b = document.querySelector(".bottombar button.main");
        return {
          label: (b?.textContent || "").trim(),
          phase: document.querySelector(".body")?.getAttribute("data-phase"),
          staged: document.querySelectorAll(".workbench.staged").length,
        };
      });
    const openMethod = async (group, name) => {
      await page.getByText(group, { exact: true }).first().click();
      await page.waitForTimeout(200);
      await page.getByText(name, { exact: true }).first().click();
      await page.waitForTimeout(400);
    };
    const cases = [
      ["视频", "视频合并", true],
      ["视频", "音视频混流", false],
      ["视频", "转 GIF", false],
      ["音频", "音量标准化", false],
    ];
    for (const [group, name, multi] of cases) {
      await openMethod(group, name);
      await page.evaluate((m) => {
        window.__multi = m;
        window.__audioMulti = false;
      }, multi);
      const before = await btn();
      await page.locator(".bottombar button.main").click();
      await page.waitForTimeout(1400);
      const after = await btn();
      console.log("两步", name, JSON.stringify({ before, after }));
    }
    // 最后停在「音量标准化」：点「开始标准化」应真的入队、切到队列态
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = () => page.evaluate(() => (window.__calls || []).filter((c) => c.cmd === "enqueue_jobs").length);
    console.log("两步 开始后", JSON.stringify({ ...(await btn()), enqueued: await enq() }));
    await shot(page, "29-twostep.png");
    await page.evaluate(() => {
      window.__multi = false;
    });
  }

  __SEC_LAP();
  // —— 图片压缩：不画画面，画「压缩预算」（源 → 目标、缩放后尺寸、反而变大的风险） ——
  __SEC_T("图片压缩：不画画面，画「压缩预算」（源 → 目标、缩放后尺寸、反而变大的风险）");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片压缩", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const btn = () =>
      page.evaluate(() => {
        const b = document.querySelector(".bottombar button.main");
        return { label: (b?.textContent || "").trim(), staged: document.querySelectorAll(".workbench.staged").length };
      });
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          wb: box(document.querySelector(".workbench")),
          wbMain: box(document.querySelector(".wb-main")),
          wbStage: box(document.querySelector(".wb-stage")),
          insp: box(document.querySelector(".inspector")),
          cb: box(document.querySelector(".cb")),
          title: (document.querySelector(".cb-title b")?.textContent || "").trim(),
          sub: (document.querySelector(".cb-title span")?.textContent || "").trim(),
          sum: (document.querySelector(".cb-sum")?.textContent || "").trim(),
          warn: (document.querySelector(".cb-warn")?.textContent || "").replace(/\s+/g, " ").trim() || null,
          note: (document.querySelector(".cb-note")?.textContent || "").replace(/\s+/g, " ").trim(),
          rows: Array.from(document.querySelectorAll(".cb-row")).map((row) => ({
            name: (row.querySelector(".cb-name b")?.textContent || "").trim(),
            dim: (row.querySelector(".cb-dim")?.textContent || "").trim(),
            src: (row.querySelector(".cb-src")?.textContent || "").trim(),
            dst: (row.querySelector(".cb-dst")?.textContent || "").trim(),
            pct: (row.querySelector(".cb-pct")?.textContent || "").trim() || null,
            over: !!row.querySelector(".cb-pct.over"),
            unk: (row.querySelector(".cb-unk")?.textContent || "").trim() || null,
            barPct: (() => {
              const bar = row.querySelector(".cb-bar");
              const fill = row.querySelector(".cb-bar i");
              if (!bar || !fill) return null;
              return Math.round((fill.getBoundingClientRect().width / bar.getBoundingClientRect().width) * 1000) / 10;
            })(),
          })),
        };
      });

    console.log("压缩 面板", JSON.stringify(await read()));
    console.log("压缩 按钮", JSON.stringify(await btn()));
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    console.log("压缩 加入后", JSON.stringify({ ...(await read()), btn: await btn() }));
    await shot(page, "30-image-budget.png");
    await shotEl(page.locator(".cb-note"), "30b-budget-note.png");

    // 最长边 1920：大图应按比例缩到 1920×1080，竖图长边本来就 1920 不动
    await page.selectOption(".inspector select.select", "1920");
    await page.waitForTimeout(400);
    const resized = await read();
    console.log("压缩 缩边", JSON.stringify(resized.rows.map((r) => r.dim)));
    await shot(page, "31-budget-resize.png");

    // 固定质量：体积不可预估，行里必须是「体积未知」而不是编一个数
    await page.getByText("固定质量", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const qual = await read();
    console.log("压缩 固定质量", JSON.stringify({ sum: qual.sum, rows: qual.rows.map((r) => ({ name: r.name, dst: r.dst, pct: r.pct, unk: r.unk })) }));
    await shot(page, "32-budget-quality.png");

    // 回到目标大小 + 原图百分比 60%：目标合计应是源合计的 60%
    await page.getByText("目标大小", { exact: true }).first().click();
    await page.waitForTimeout(300);
    await page.getByText("原图百分比", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const percent = await read();
    console.log("压缩 百分比", JSON.stringify({ sum: percent.sum, rows: percent.rows.map((r) => ({ src: r.src, dst: r.dst, pct: r.pct })) }));

    // 点「开始压缩」：应真的入队（3 张 → 3 个 image-compress 任务）并切队列态
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        count: calls.filter((c) => c.cmd === "enqueue_jobs").length,
        specs: last ? (last.args?.specs || []).map((s) => ({ kind: s.kind, params: { mode: s.params?.compress?.mode, targetPercent: s.params?.compress?.targetPercent } })) : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("压缩 开始后", JSON.stringify(enq));
    await shot(page, "33-image-queue.png");
  }

  __SEC_LAP();
  // —— 图片缩放：不画画面，画「画幅对比」（原框 vs 新框同尺度、只缩不放、会不会根本不缩） ——
  __SEC_T("图片缩放：不画画面，画「画幅对比」（原框 vs 新框同尺度、只缩不放、会不会根本不缩）");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片批量缩放", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          wbMain: box(document.querySelector(".wb-main")),
          wbStage: box(document.querySelector(".wb-stage")),
          rf: box(document.querySelector(".rf")),
          title: (document.querySelector(".rf .cb-title b")?.textContent || "").trim(),
          sub: (document.querySelector(".rf .cb-title span")?.textContent || "").trim(),
          sum: (document.querySelector(".rf .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: (document.querySelector(".rf-warn")?.textContent || "").replace(/\s+/g, " ").trim() || null,
          note: (document.querySelector(".cb-note")?.textContent || "").replace(/\s+/g, " ").trim(),
          rows: Array.from(document.querySelectorAll(".rf-row")).map((row) => {
            const src = row.querySelector(".rf-box.src");
            const dst = row.querySelector(".rf-box.dst");
            return {
              name: (row.querySelector(".rf-name b")?.textContent || "").trim(),
              why: (row.querySelector(".rf-why")?.textContent || "").trim(),
              dim: (row.querySelector(".rf-dim")?.textContent || "").trim(),
              px: (row.querySelector(".rf-px")?.textContent || "").trim(),
              srcBox: box(src),
              dstBox: box(dst),
              shrink: !!row.querySelector(".rf-box.dst.shrink"),
            };
          }),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
        };
      });

    const empty = await read();
    console.log("缩放 空态", JSON.stringify({ h1: empty.h1, staged: empty.staged, rf: empty.rf, btn: empty.btn }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const added = await read();
    console.log("缩放 加入后", JSON.stringify(added));
    await shot(page, "34-resize-frames.png");

    // 上限 1920：3840 宽的大图缩一半，1080×1920 的竖图长边正好等于上限 → 不缩
    await page.selectOption(".inspector select.select", "1920");
    await page.waitForTimeout(400);
    const at1920 = await read();
    console.log("缩放 上限1920", JSON.stringify({ sum: at1920.sum, warn: at1920.warn, rows: at1920.rows.map((r) => ({ dim: r.dim, px: r.px, shrink: r.shrink, box: r.dstBox })) }));
    await shot(page, "35-resize-1920.png");

    // 保持原尺寸：一张都不缩，必须明说，而不是给个「完成」的样子
    await page.selectOption(".inspector select.select", "0");
    await page.waitForTimeout(400);
    const keep = await read();
    console.log("缩放 保持原尺寸", JSON.stringify({ sum: keep.sum, warn: keep.warn, rows: keep.rows.map((r) => ({ dim: r.dim, px: r.px, shrink: r.shrink })) }));
    await shot(page, "36-resize-keep.png");

    // 回到 1920 并「开始缩放」：3 张 → 3 个 image 任务，maxEdge=1920
    await page.selectOption(".inspector select.select", "1920");
    await page.waitForTimeout(300);
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        specs: last ? (last.args?.specs || []).map((s) => ({ kind: s.kind, maxEdge: s.params?.maxEdge, input: String(s.input).split(/[\\/]/).pop() })) : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("缩放 开始后", JSON.stringify(enq));
    await shot(page, "37-resize-queue.png");
  }

  __SEC_LAP();
  // —— 图片加水印：画「水印落点」（输出画幅 + 九宫格锚点 + 短边百分比 + 留白像素） ——
  __SEC_T("图片加水印：画「水印落点」（输出画幅 + 九宫格锚点 + 短边百分比 + 留白像素）");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片加水印", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          wbStage: box(document.querySelector(".wb-stage")),
          iw: box(document.querySelector(".iw")),
          title: (document.querySelector(".iw .cb-title b")?.textContent || "").trim(),
          sub: (document.querySelector(".iw .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".iw .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          // U-112 之后卡里不再有那段说明墙：未启用/未选图的「为什么」收进底栏那一句，
          // 卡上只留状态词。这里抓的就是那个词，仍是「这张卡此刻能不能用」的唯一读数。
          off: ((document.querySelector(".iw .cb-sum")?.textContent || "").trim().match(/^(未启用|未选水印图)/) || [])[0] || null,
          note: (document.querySelector(".cb-note")?.textContent || "").replace(/\s+/g, " ").trim(),
          rows: Array.from(document.querySelectorAll(".iw-row")).map((row) => {
            const frame = row.querySelector(".iw-frame");
            const wmBox = row.querySelector(".iw-box");
            const fr = frame.getBoundingClientRect();
            const br = wmBox.getBoundingClientRect();
            return {
              name: (row.querySelector(".iw-name b")?.textContent || "").trim(),
              why: (row.querySelector(".iw-why")?.textContent || "").trim(),
              dim: (row.querySelector(".iw-dim")?.textContent || "").trim(),
              frame: box(frame),
              wm: box(wmBox),
              rel: [Math.round(br.left - fr.left), Math.round(br.top - fr.top), Math.round(fr.right - br.right), Math.round(fr.bottom - br.bottom)],
              active: (row.querySelector(".iw-dot.on")?.getAttribute("title") || "").trim() || null,
            };
          }),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
        };
      });

    const empty = await read();
    console.log("水印 空态", JSON.stringify({ h1: empty.h1, staged: empty.staged, iw: empty.iw, btn: empty.btn }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const added = await read();
    console.log("水印 加入后（未启用）", JSON.stringify({ staged: added.staged, off: added.off, btn: added.btn, btnTitle: added.btnTitle, rows: added.rows.map((r) => r.name) }));

    // 开着水印才有「开始加水印」：先开开关，再选水印图，按钮才翻面
    await page.locator('button.switch[aria-label="启用水印"]').first().click();
    await page.waitForTimeout(400);
    const noPath = await read();
    console.log("水印 只开开关", JSON.stringify({ off: noPath.off, btn: noPath.btn }));

    await page.getByText("选择水印图片", { exact: true }).first().click();
    await page.waitForTimeout(500);
    const ready = await read();
    console.log(
      "水印 选好素材",
      JSON.stringify({ off: ready.off, btn: ready.btn, sub: ready.sub, sum: ready.sum, iw: ready.iw, wbStage: ready.wbStage, rows: ready.rows.map((r) => ({ why: r.why, dim: r.dim, frame: r.frame, wm: r.wm, rel: r.rel, active: r.active })) }),
    );
    await shot(page, "38-watermark-placement.png");

    // 最长边 1920：大图缩一半，水印跟着小一半——预览必须变，不能还停在 324
    await page.selectOption(".inspector select.select", "1920");
    await page.waitForTimeout(400);
    const at1920 = await read();
    console.log("水印 缩边1920", JSON.stringify({ sum: at1920.sum, rows: at1920.rows.map((r) => ({ name: r.name, why: r.why, wm: r.wm, rel: r.rel })) }));
    await shot(page, "39-watermark-1920.png");

    // 点左上圆点：锚点要真的写回参数（右栏 + 行内文案 + 方框位置一起变）
    await page.locator(".iw-row").first().locator(".iw-dot.d-nw").click();
    await page.waitForTimeout(400);
    const anchored = await read();
    console.log("水印 点左上", JSON.stringify({ titleSub: anchored.sub, rows: anchored.rows.map((r) => ({ dim: r.dim, active: r.active, rel: r.rel })) }));
    await shot(page, "40-watermark-nw.png");

    // 回到右下并「开始加水印」：3 张 → 3 个任务，watermark 参数必须真的带上去
    await page.locator(".iw-row").first().locator(".iw-dot.d-se").click();
    await page.waitForTimeout(300);
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        specs: last
          ? (last.args?.specs || []).map((s) => ({
              kind: s.kind,
              input: String(s.input).split(/[\\/]/).pop(),
              wm: s.params?.watermark
                ? { enabled: s.params.watermark.enabled, path: String(s.params.watermark.path).split(/[\\/]/).pop(), scale: s.params.watermark.scalePercent, position: s.params.watermark.position, margin: s.params.watermark.margin }
                : null,
            }))
          : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("水印 开始后", JSON.stringify(enq));
    await shot(page, "41-watermark-queue.png");
  }

  __SEC_LAP();
  // —— 图片裁剪：画「裁剪窗口」（源画幅 + 压暗窗外 + 保留面积 + 越界提前判） ——
  __SEC_T("图片裁剪：画「裁剪窗口」（源画幅 + 压暗窗外 + 保留面积 + 越界提前判）");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片裁剪", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          fc: box(document.querySelector(".fc")),
          sub: (document.querySelector(".fc .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".fc .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          rows: Array.from(document.querySelectorAll(".fc-row")).map((row) => {
            const frame = row.querySelector(".fc-frame");
            const win = row.querySelector(".fc-win");
            const fr = frame.getBoundingClientRect();
            const wr = win.getBoundingClientRect();
            return {
              name: (row.querySelector(".fc-name b")?.textContent || "").trim(),
              why: (row.querySelector(".fc-why")?.textContent || "").trim(),
              dim: (row.querySelector(".fc-dim")?.textContent || "").trim(),
              warn: (row.querySelector(".fc-warn")?.textContent || "").trim() || null,
              frame: box(frame),
              win: box(win),
              rel: [Math.round(wr.left - fr.left), Math.round(wr.top - fr.top)],
            };
          }),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
        };
      });

    const empty = await read();
    console.log("裁剪 空态", JSON.stringify({ h1: empty.h1, staged: empty.staged, fc: empty.fc, btn: empty.btn }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const square = await read();
    console.log("裁剪 加入后 1:1", JSON.stringify({ staged: square.staged, sub: square.sub, sum: square.sum, fc: square.fc, btn: square.btn, rows: square.rows }));
    await shot(page, "42-crop-square.png");

    // 9:16：宽高取偶，3840 宽的图应落在 1214×2160（不是 1215）
    await page.getByText("9:16", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const portrait = await read();
    console.log("裁剪 9:16", JSON.stringify({ sum: portrait.sum, rows: portrait.rows.map((r) => ({ why: r.why, dim: r.dim, win: r.win, rel: r.rel })) }));
    await shot(page, "43-crop-916.png");

    // 切自定义矩形：按第一张整幅起手 → 大图「等于整张图」，竖版/小图「越界」，按钮必须退回「加入文件」
    await page.getByText("自定义矩形", { exact: true }).first().click();
    await page.waitForTimeout(500);
    const custom = await read();
    console.log("裁剪 自定义（整幅起手）", JSON.stringify({ sub: custom.sub, sum: custom.sum, btn: custom.btn, btnTitle: custom.btnTitle, rows: custom.rows.map((r) => ({ why: r.why, dim: r.dim, warn: r.warn })) }));
    await shot(page, "44-crop-custom-overflow.png");

    // 收到 600×400：三张都落得下，按钮才翻成「开始裁剪」
    const rows2 = page.locator(".inspector .row2");
    await rows2.nth(1).locator("input").nth(0).fill("600");
    await rows2.nth(1).locator("input").nth(1).fill("400");
    await page.waitForTimeout(500);
    const fixed = await read();
    console.log("裁剪 600×400", JSON.stringify({ sum: fixed.sum, btn: fixed.btn, rows: fixed.rows.map((r) => ({ why: r.why, dim: r.dim, warn: r.warn, win: r.win })) }));
    await shot(page, "45-crop-fixed.png");

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        specs: last
          ? (last.args?.specs || []).map((s) => ({
              kind: s.kind,
              input: String(s.input).split(/[\\/]/).pop(),
              crop: { mode: s.params?.cropMode, x: s.params?.cropX, y: s.params?.cropY, w: s.params?.cropW, h: s.params?.cropH },
            }))
          : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("裁剪 开始后", JSON.stringify(enq));
    await shot(page, "46-crop-queue.png");
  }

  __SEC_LAP();
  // —— 图片批量转换：不画画面，只答「格式换过去会怎样」（体积走向 / 透明 / 质量档 / 同格式重编码） ——
  __SEC_T("图片批量转换：不画画面，只答「格式换过去会怎样」（体积走向 / 透明 / 质量档 / 同格式重编码）");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片批量转换", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          fp: box(document.querySelector(".fp")),
          sub: (document.querySelector(".fp-plan .fp-plan-target")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".fp-plan .fp-plan-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: Array.from(document.querySelectorAll(".fp-plan .fp-plan-warn")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          also: (document.querySelector(".fp-plan .fp-plan-also")?.textContent || "").replace(/\s+/g, " ").trim() || null,
          rows: Array.from(document.querySelectorAll(".fp-plan .fp-rows > .fp-row")).map((row) => ({
            name: (row.querySelector(".fp-name b")?.textContent || "").trim(),
            size: (row.querySelector(".fp-size")?.textContent || "").trim(),
            out: (row.querySelector(".fp-out")?.textContent || "").trim(),
            why: (row.querySelector(".fp-why")?.textContent || "").replace(/\s+/g, " ").trim(),
          })),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
        };
      });

    const empty = await read();
    console.log("转换 空态", JSON.stringify({ h1: empty.h1, staged: empty.staged, fp: empty.fp, btn: empty.btn }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const jpg = await read();
    console.log("转换 默认 JPG", JSON.stringify({ staged: jpg.staged, sub: jpg.sub, sum: jpg.sum, fp: jpg.fp, btn: jpg.btn, warn: jpg.warn, rows: jpg.rows }));
    await shot(page, "47-convert-jpg.png");

    // 换 PNG：JPG 源「通常变大」，PNG 源同格式重编码，质量档三行都该标注无效
    await page.getByText("PNG", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const png = await read();
    console.log("转换 PNG", JSON.stringify({ sub: png.sub, sum: png.sum, warn: png.warn, rows: png.rows }));
    await shot(page, "48-convert-png.png");

    // 换 WebP：两种源都「通常变小」，质量档恢复生效
    await page.getByText("WebP", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const webp = await read();
    console.log("转换 WebP", JSON.stringify({ sub: webp.sub, sum: webp.sum, rows: webp.rows }));
    await shot(page, "49-convert-webp.png");

    // 换 BMP：必须出橙色警告条 + 每行「大幅变大」，按钮仍是「开始转换」
    await page.getByText("BMP", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const bmp = await read();
    console.log("转换 BMP", JSON.stringify({ sub: bmp.sub, sum: bmp.sum, warn: bmp.warn, rows: bmp.rows, btn: bmp.btn }));
    await shot(page, "50-convert-bmp.png");

    // 转换与缩放/旋转/裁剪共用 build_image：展开其余参数开 1920，卡里必须自报「不只换格式」+ 每行输出尺寸
    await page.locator(".inspector").getByText("其余参数").first().click();
    await page.waitForTimeout(300);
    await page.locator(".inspector select.select").first().selectOption("1920");
    await page.waitForTimeout(400);
    const shift = await read();
    console.log("转换 叠加缩放", JSON.stringify({ also: shift.also, rows: shift.rows.map((r) => ({ name: r.name, out: r.out })) }));
    await shot(page, "51-convert-with-resize.png");

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        specs: last
          ? (last.args?.specs || []).map((s) => ({
              kind: s.kind,
              input: String(s.input).split(/[\\/]/).pop(),
              format: s.params?.format,
              quality: s.params?.quality,
              maxEdge: s.params?.maxEdge,
            }))
          : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("转换 开始后", JSON.stringify(enq));
    await shot(page, "52-convert-queue.png");
  }

  __SEC_LAP();
  // —— 图片转 GIF：看「帧序 + 每帧停留 + 画幅会不会被拉伸」，不画假缩略图 ——
  __SEC_T("图片转 GIF：看「帧序 + 每帧停留 + 画幅会不会被拉伸」，不画假缩略图");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片转 GIF", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const read = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          staged: document.querySelectorAll(".workbench.staged").length,
          gf: box(document.querySelector(".gf")),
          sub: (document.querySelector(".gf .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".gf .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: Array.from(document.querySelectorAll(".gf .fp-warn")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          tiles: Array.from(document.querySelectorAll(".gf-tile")).map((tile) => ({
            n: (tile.querySelector(".gf-n")?.textContent || "").trim(),
            name: (tile.querySelector(".gf-name")?.textContent || "").trim(),
            time: (tile.querySelector(".gf-time")?.textContent || "").trim(),
            box: box(tile.querySelector(".gf-box")),
          })),
          note: (document.querySelector(".gf .cb-note")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70),
          // 少帧时格子是不是都堆在左边（条 847 宽、3 格只用 292）：首末格到条边的留白
          gfPad: (() => {
            const strip = document.querySelector(".gf-strip");
            const tiles = Array.from(document.querySelectorAll(".gf-tile"));
            if (!strip || !tiles.length) return null;
            const sr = strip.getBoundingClientRect();
            const first = tiles[0].getBoundingClientRect();
            const last = tiles[tiles.length - 1].getBoundingClientRect();
            return [Math.round(first.left - sr.left), Math.round(sr.right - last.right)];
          })(),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
        };
      });

    const empty = await read();
    console.log("GIF 空态", JSON.stringify({ h1: empty.h1, staged: empty.staged, gf: empty.gf, btn: empty.btn }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const base = await read();
    console.log("GIF 默认 10fps", JSON.stringify({ staged: base.staged, sub: base.sub, sum: base.sum, gf: base.gf, warn: base.warn, tiles: base.tiles, gfPad: base.gfPad, btn: base.btn }));
    await shot(page, "53-gif-10fps.png");

    // 帧率 5：每帧停留翻倍、一遍时长翻倍，顺序不变
    const nums = page.locator(".inspector input[type=number]");
    await nums.nth(0).fill("5");
    await page.waitForTimeout(400);
    // 循环 2：共播 3 遍
    await nums.nth(1).fill("2");
    await page.waitForTimeout(400);
    const slow = await read();
    console.log("GIF 5fps 循环2", JSON.stringify({ sub: slow.sub, sum: slow.sum, tiles: slow.tiles.map((t) => t.time) }));
    await shot(page, "54-gif-5fps-loop2.png");

    // 最大宽度 1280：目标宽改由右栏决定
    await nums.nth(2).fill("1280");
    await page.waitForTimeout(400);
    const narrow = await read();
    console.log("GIF 目标宽 1280", JSON.stringify({ sum: narrow.sum, warn: narrow.warn }));

    // 拖动第 3 帧到最前：顺序就是 GIF 的播放顺序
    const tiles = page.locator(".gf-tile");
    const from = await tiles.nth(2).boundingBox();
    const to = await tiles.nth(0).boundingBox();
    if (from && to) {
      await page.mouse.move(from.x + from.width / 2, from.y + 20);
      await page.mouse.down();
      await page.mouse.move(to.x + 4, from.y + 20, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
    const moved = await read();
    console.log("GIF 拖到最前", JSON.stringify({ tiles: moved.tiles.map((t) => t.name) }));
    const fit = await page.evaluate(() => {
      const gf = document.querySelector(".gf");
      if (!gf) return null;
      // 第十九轮起卡内说明收进问号（.help-q），不再有常驻的 .cb-note：
      // 适配改成看卡片自己有没有被裁（scrollHeight vs clientHeight）与问号是否落在卡内。
      const q = gf.querySelector(".help-q");
      const g = gf.getBoundingClientRect();
      const qb = q ? q.getBoundingClientRect() : null;
      return {
        gfH: Math.round(g.height),
        scrollH: gf.scrollHeight,
        clientH: gf.clientHeight,
        clipped: gf.scrollHeight > gf.clientHeight + 1,
        helpIn: qb ? { qBottom: Math.round(qb.bottom), gfBottom: Math.round(g.bottom), inside: qb.bottom <= g.bottom + 1 } : null,
      };
    });
    console.log("GIF 卡适配", JSON.stringify(fit));
    await shot(page, "55-gif-reordered.png");

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      return {
        specs: last
          ? (last.args?.specs || []).map((s) => ({
              kind: s.kind,
              input: String(s.input).split(/[\\/]/).pop(),
              inputs: (s.inputs || []).map((p) => String(p).split(/[\\/]/).pop()),
              fps: s.params?.fps,
              loop: s.params?.loopCount,
              maxWidth: s.params?.maxWidth,
              dither: s.params?.dither,
            }))
          : [],
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("GIF 开始后", JSON.stringify(enq));
    await shot(page, "56-gif-queue.png");
  }

  __SEC_LAP();
  // —— 图片拼图：看「每张落在哪一格、被裁还是留底、画布多大」，画布按真实比例 ——
  __SEC_T("图片拼图：看「每张落在哪一格、被裁还是留底、画布多大」，画布按真实比例");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片拼图", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const readCl = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        const paper = document.querySelector(".cl-paper");
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          cl: box(document.querySelector(".cl")),
          paper: box(paper),
          paperBg: paper ? getComputedStyle(paper).backgroundColor : null,
          sub: (document.querySelector(".cl .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".cl .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: Array.from(document.querySelectorAll(".cl .fp-warn")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          cells: Array.from(document.querySelectorAll(".cl-cell")).map((cell) => ({
            blank: cell.classList.contains("blank"),
            crop: cell.classList.contains("crop"),
            box: box(cell),
            img: box(cell.querySelector(".cl-img")),
            name: (cell.querySelector(".cl-name")?.textContent || "").trim(),
          })),
          rows: Array.from(document.querySelectorAll(".cl-row")).map((row) => (row.textContent || "").replace(/\s+/g, " ").trim()),
          lost: Array.from(document.querySelectorAll(".cl-row.lost")).map((row) => (row.textContent || "").replace(/\s+/g, " ").trim()),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
          btnDisabled: document.querySelector(".bottombar button.main")?.disabled ?? null,
          hint: (document.querySelector(".bottombar .fh")?.textContent || "").replace(/\s+/g, " ").trim(),
        };
      });

    const empty = await readCl();
    console.log("拼图 空态", JSON.stringify({ h1: empty.h1, cl: empty.cl, btn: empty.btn, hint: empty.hint }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const base = await readCl();
    console.log("拼图 默认 2x2", JSON.stringify({ cl: base.cl, paper: base.paper, paperBg: base.paperBg, sub: base.sub, sum: base.sum, warn: base.warn, cells: base.cells, rows: base.rows, btn: base.btn, btnDisabled: base.btnDisabled }));
    await shot(page, "57-collage-2x2.png");

    // 适配方式改「裁剪填满」：同一批图的留底变裁切
    await page.locator(".inspector").getByText("裁剪填满", { exact: true }).first().click();
    await page.waitForTimeout(500);
    const cover = await readCl();
    console.log("拼图 裁剪填满", JSON.stringify({ sum: cover.sum, cells: cover.cells.map((c) => ({ crop: c.crop, box: c.box })), rows: cover.rows }));
    await shot(page, "58-collage-cover.png");

    // 行数改 1：3 张放不进 2x1，后端会拒，按钮必须退回不可点
    const nums = page.locator(".inspector input[type=number]");
    await nums.nth(1).fill("1");
    await page.waitForTimeout(500);
    const over = await readCl();
    console.log("拼图 越格", JSON.stringify({ sum: over.sum, warn: over.warn, btn: over.btn, btnDisabled: over.btnDisabled, btnTitle: over.btnTitle }));
    await shot(page, "59-collage-overflow.png");

    // 底色写成 white：后端只认 #RRGGBB
    await nums.nth(1).fill("0");
    await page.locator(".inspector").getByText("其余参数").first().click();
    await page.waitForTimeout(300);
    await page.locator('.inspector input[placeholder="#FFFFFF"]').fill("white");
    await page.waitForTimeout(400);
    const badColor = await readCl();
    console.log("拼图 底色非法", JSON.stringify({ warn: badColor.warn, btn: badColor.btn, btnDisabled: badColor.btnDisabled, paperBg: badColor.paperBg }));
    await shot(page, "60-collage-badcolor.png");

    await page.locator('.inspector input[placeholder="#FFFFFF"]').fill("#0E0F12");
    await page.waitForTimeout(400);
    const dark = await readCl();
    console.log("拼图 底色改深", JSON.stringify({ paperBg: dark.paperBg, btn: dark.btn, btnDisabled: dark.btnDisabled }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1000);
    const enq = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
      const spec = last?.args?.specs?.[0];
      return {
        kind: spec?.kind,
        input: spec ? String(spec.input).split(/[\\/]/).pop() : null,
        inputs: (spec?.inputs || []).map((p) => String(p).split(/[\\/]/).pop()),
        params: spec
          ? {
              cols: spec.params?.cols,
              rows: spec.params?.rows,
              cellWidth: spec.params?.cellWidth,
              cellHeight: spec.params?.cellHeight,
              gap: spec.params?.gap,
              background: spec.params?.background,
              fit: spec.params?.fit,
              format: spec.params?.format,
            }
          : null,
        phase: document.querySelector(".body")?.getAttribute("data-phase"),
      };
    });
    console.log("拼图 开始后", JSON.stringify(enq));
    await shot(page, "61-collage-queue.png");
  }

  __SEC_LAP();
  // —— 图片转 AVIF：看「哪些会被拦、体积往哪走、透明/元数据还在不在、尺寸会不会变」——
  __SEC_T("图片转 AVIF：看「哪些会被拦、体积往哪走、透明/元数据还在不在、尺寸会不会变」");
  {
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片转 AVIF", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const readAv = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          av: box(document.querySelector(".fp.pv-stage")),
          sub: (document.querySelector(".fp .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".fp .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: Array.from(document.querySelectorAll(".fp .fp-warn")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          rows: Array.from(document.querySelectorAll(".fp-row")).map((row) => ({
            name: (row.querySelector(".fp-name b")?.textContent || "").trim(),
            why: (row.querySelector(".fp-why")?.textContent || "").replace(/\s+/g, " ").trim(),
            dim: (row.querySelector(".fp-dim")?.textContent || "").replace(/\s+/g, " ").trim(),
            tag: (row.querySelector(".fp-tag")?.textContent || "").trim(),
            tagClass: row.querySelector(".fp-tag")?.className || "",
          })),
          note: (document.querySelector(".fp .cb-note")?.textContent || "").replace(/\s+/g, " ").trim(),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
          btnDisabled: document.querySelector(".bottombar button.main")?.disabled ?? null,
          hint: (document.querySelector(".bottombar .fh")?.textContent || "").replace(/\s+/g, " ").trim(),
          results: Array.from(document.querySelectorAll(".wb-main .note")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          overflowX: document.querySelector(".wb-main")?.scrollWidth - document.querySelector(".wb-main")?.clientWidth,
        };
      });
    const setRange = (label, value) =>
      page.evaluate(({ label, value }) => {
        const ranges = Array.from(document.querySelectorAll(".inspector input[type=range]"));
        const el = ranges.find((r) => (r.parentElement?.textContent || "").includes(label));
        if (!el) return { ok: false, seen: ranges.map((r) => (r.parentElement?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 16)) };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(el, String(value));
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return { ok: true, seen: ranges.length };
      }, { label, value });

    const settle = async () => {
      await page.waitForSelector(".toast", { state: "detached", timeout: 4000 }).catch(() => {});
    };
    await settle();
    const empty = await readAv();
    console.log("AVIF 空态", JSON.stringify({ h1: empty.h1, av: empty.av, btn: empty.btn, hint: empty.hint }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const base = await readAv();
    console.log("AVIF 默认", JSON.stringify({ av: base.av, sub: base.sub, sum: base.sum, warn: base.warn, rows: base.rows, btn: base.btn, btnDisabled: base.btnDisabled, overflowX: base.overflowX }));
    await settle();
    await shot(page, "62-avif-plan.png");

    // 质量压到 25、速度拉到 10：两条警告都该出来（速度在折叠组里，先展开）
    console.log("AVIF 滑杆 质量", JSON.stringify(await setRange("质量", 25)));
    await page.waitForTimeout(300);
    await page.locator(".inspector").getByText("其余参数").first().click();
    await page.waitForTimeout(300);
    console.log("AVIF 滑杆 速度", JSON.stringify(await setRange("速度", 10)));
    await page.waitForTimeout(400);
    const rough = await readAv();
    console.log("AVIF 低质量+高速", JSON.stringify({ sub: rough.sub, warn: rough.warn }));
    await settle();
    await shot(page, "63-avif-lowquality.png");

    // 调回默认再转：入参要带 quality / speed
    await setRange("质量", 70);
    await page.waitForTimeout(200);
    await setRange("速度", 6);
    await page.waitForTimeout(300);
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1200);
    const done = await readAv();
    const avifCall = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "encode_avif");
      return last
        ? { files: (last.args?.files || []).map((p) => String(p).split(/[\\/]/).pop()), quality: last.args?.params?.quality, speed: last.args?.params?.speed }
        : null;
    });
    console.log("AVIF 编码后", JSON.stringify({ call: avifCall, results: done.results.length, first: done.results[0], hint: done.hint }));
    await settle();
    await shot(page, "65-avif-done.png");

    // 清单里塞 .gif 与 .avif：两条拦截理由都要出，按钮必须不可点
    await page.evaluate(() => { window.__avifBad = true; });
    for (let i = 0; i < 3; i++) {
      const rm = page.locator(".fp-row .rm").first();
      if ((await rm.count()) === 0) break;
      await rm.click();
      await page.waitForTimeout(250);
    }
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const blocked = await readAv();
    console.log("AVIF 被拦", JSON.stringify({ sum: blocked.sum, warn: blocked.warn, rows: blocked.rows, results: blocked.results.length, btn: blocked.btn, btnDisabled: blocked.btnDisabled, btnTitle: blocked.btnTitle }));
    console.log("AVIF 对话框过滤", JSON.stringify(await page.evaluate(() => {
      const last = [...(window.__calls || [])].reverse().find((c) => c.cmd === "dialog>");
      return last ? last.args.filters : null;
    })));
    console.log("AVIF 按钮诊断", JSON.stringify(await page.evaluate(() => {
      const btn = document.querySelector(".bottombar button.main");
      const svg = btn?.querySelector("svg");
      const b = btn?.getBoundingClientRect();
      const s = svg?.getBoundingClientRect();
      const cs = btn ? getComputedStyle(btn) : null;
      return {
        btn: b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null,
        svg: s ? [Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)] : null,
        svgPos: svg ? getComputedStyle(svg).position : null,
        display: cs?.display, align: cs?.alignItems, opacity: cs?.opacity,
        disabled: btn?.disabled,
        cls: btn?.className,
        html: svg ? svg.outerHTML.slice(0, 160) : null,
      };
    })));
    await settle();
    await shot(page, "64-avif-blocked.png");
    await page.evaluate(() => { window.__avifBad = false; });
  }

  __SEC_LAP();
  // —— 图片转 HEIC：与 AVIF 同一套去向/拦截口径，编码器是纯 Rust heifer ——
  __SEC_T("图片转 HEIC：看「哪些会被拦、编码入参、结果条数与按钮」");
  {
    await page.evaluate(() => { window.__avifBad = false; window.__heicBad = false; });
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片转 HEIC", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const readHc = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          hc: box(document.querySelector(".fp.pv-stage")),
          sub: (document.querySelector(".fp .cb-title span")?.textContent || "").replace(/\s+/g, " ").trim(),
          sum: (document.querySelector(".fp .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
          warn: Array.from(document.querySelectorAll(".fp .fp-warn")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          rows: Array.from(document.querySelectorAll(".fp-row")).map((row) => ({
            name: (row.querySelector(".fp-name b")?.textContent || "").trim(),
            why: (row.querySelector(".fp-why")?.textContent || "").replace(/\s+/g, " ").trim(),
            tag: (row.querySelector(".fp-tag")?.textContent || "").trim(),
          })),
          btn: (document.querySelector(".bottombar button.main")?.textContent || "").trim(),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
          btnDisabled: document.querySelector(".bottombar button.main")?.disabled ?? null,
          hint: (document.querySelector(".bottombar .fh")?.textContent || "").replace(/\s+/g, " ").trim(),
          results: Array.from(document.querySelectorAll(".wb-main .note")).map((el) => el.textContent.replace(/\s+/g, " ").trim()),
          overflowX: document.querySelector(".wb-main")?.scrollWidth - document.querySelector(".wb-main")?.clientWidth,
        };
      });
    await page.waitForSelector(".toast", { state: "detached", timeout: 4000 }).catch(() => {});
    const empty = await readHc();
    console.log("HEIC 空态", JSON.stringify({ h1: empty.h1, hc: empty.hc, btn: empty.btn, hint: empty.hint }));

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const base = await readHc();
    console.log("HEIC 默认", JSON.stringify({ hc: base.hc, sub: base.sub, sum: base.sum, warn: base.warn, rows: base.rows, btn: base.btn, btnDisabled: base.btnDisabled, overflowX: base.overflowX }));
    await page.waitForSelector(".toast", { state: "detached", timeout: 4000 }).catch(() => {});
    await shot(page, "66-heic-plan.png");

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1200);
    const done = await readHc();
    const heicCall = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "encode_heic");
      return last
        ? { files: (last.args?.files || []).map((p) => String(p).split(/[\\/]/).pop()), quality: last.args?.params?.quality, speed: last.args?.params?.speed }
        : null;
    });
    console.log("HEIC 编码后", JSON.stringify({ call: heicCall, results: done.results.length, first: done.results[0], hint: done.hint }));
    await page.waitForSelector(".toast", { state: "detached", timeout: 4000 }).catch(() => {});
    await shot(page, "67-heic-done.png");

    await page.evaluate(() => { window.__heicBad = true; });
    for (let i = 0; i < 3; i++) {
      const rm = page.locator(".fp-row .rm").first();
      if ((await rm.count()) === 0) break;
      await rm.click();
      await page.waitForTimeout(250);
    }
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(900);
    const blocked = await readHc();
    console.log("HEIC 被拦", JSON.stringify({ sum: blocked.sum, warn: blocked.warn, rows: blocked.rows, results: blocked.results.length, btn: blocked.btn, btnDisabled: blocked.btnDisabled, btnTitle: blocked.btnTitle }));
    await page.waitForSelector(".toast", { state: "detached", timeout: 4000 }).catch(() => {});
    await shot(page, "68-heic-blocked.png");
    await page.evaluate(() => { window.__heicBad = false; });
  }

  __SEC_LAP();
  // —— EXIF 元数据写入：看「写哪几个标签、写到哪、哪些文件写不了、原来有什么」——
  __SEC_T("EXIF 元数据写入：看「写哪几个标签、写到哪、哪些文件写不了、原来有什么」");
  {
    await page.evaluate(() => { window.__avifBad = false; });
    await page.getByText("图片", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("EXIF 元数据写入", { exact: true }).first().click();
    await page.waitForTimeout(400);
    const readEx = () =>
      page.evaluate(() => {
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        const txt = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
        return {
          h1: document.querySelector(".wb-head h1")?.textContent,
          ex: box(document.querySelector(".fp.pv-stage")),
          sub: txt(document.querySelector(".fp .cb-title span")),
          sum: txt(document.querySelector(".fp .cb-sum")),
          warn: Array.from(document.querySelectorAll(".fp .fp-warn")).map(txt),
          fields: Array.from(document.querySelectorAll(".ex-fields li")).map((li) => ({
            label: txt(li.querySelector("b")),
            value: txt(li.querySelector("span")),
            tag: txt(li.querySelector("em")),
          })),
          rows: Array.from(document.querySelectorAll(".fp-row")).map((row) => ({
            name: txt(row.querySelector(".fp-name b")),
            why: txt(row.querySelector(".fp-why")),
            dim: txt(row.querySelector(".fp-dim")),
            tag: txt(row.querySelector(".fp-tag")),
            tagClass: row.querySelector(".fp-tag")?.className || "",
          })),
          note: txt(document.querySelector(".fp .cb-note")),
          // 写完一轮之后：卡留着但收成缩略摘要，逐张清单折叠起来（清单说「将写什么」，这时候已经发生过了）
          done: document.querySelector(".fp.pv-stage")?.getAttribute("data-done") ?? null,
          doneLine: txt(document.querySelector(".fp-done")),
          rowsHidden: document.querySelector(".fp-rows")?.hidden ?? null,
          btn: txt(document.querySelector(".bottombar button.main")),
          btnTitle: document.querySelector(".bottombar button.main")?.getAttribute("title"),
          btnDisabled: document.querySelector(".bottombar button.main")?.disabled ?? null,
          hint: txt(document.querySelector(".bottombar .fh")),
          results: Array.from(document.querySelectorAll(".wb-main .note")).map(txt),
          overflowX: document.querySelector(".wb-main")?.scrollWidth - document.querySelector(".wb-main")?.clientWidth,
        };
      });

    const emptyEx = await readEx();
    console.log("EXIF 空态", JSON.stringify({ h1: emptyEx.h1, ex: emptyEx.ex, btn: emptyEx.btn, hint: emptyEx.hint }));

    // 只有文件、没填任何字段：后端会拒，卡上要提前写清
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1200);
    const noField = await readEx();
    console.log("EXIF 无字段", JSON.stringify({ sub: noField.sub, sum: noField.sum, warn: noField.warn, fields: noField.fields.length, rows: noField.rows, btn: noField.btn, btnDisabled: noField.btnDisabled, btnTitle: noField.btnTitle, hint: noField.hint }));
    console.log("EXIF 按钮诊断", JSON.stringify(await page.evaluate(() => {
      const btn = document.querySelector(".bottombar button.main");
      const svg = btn?.querySelector("svg");
      const b = btn?.getBoundingClientRect();
      const s = svg?.getBoundingClientRect();
      const cs = btn ? getComputedStyle(btn) : null;
      const fieldsBox = document.querySelector(".ex-fields");
      return {
        btn: b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null,
        svg: s ? [Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)] : null,
        disabled: btn?.disabled,
        bg: cs?.backgroundColor, color: cs?.color,
        fieldsBox: fieldsBox ? [Math.round(fieldsBox.getBoundingClientRect().width), Math.round(fieldsBox.getBoundingClientRect().height)] : null,
      };
    })));
    await shot(page, "66-exif-nofield.png");

    // 填描述 + 方向 6
    await page.locator('.inspector input[placeholder="例如：现场照片"]').fill("现场照片");
    await page.waitForTimeout(300);
    await page.locator(".inspector").getByText("其余参数").first().click();
    await page.waitForTimeout(300);
    await page.locator(".inspector").getByText("6 顺时针 90°", { exact: true }).click();
    await page.waitForTimeout(400);
    const filled = await readEx();
    console.log("EXIF 填好", JSON.stringify({ sub: filled.sub, sum: filled.sum, warn: filled.warn, fields: filled.fields, rows: filled.rows, btn: filled.btn, btnDisabled: filled.btnDisabled, hint: filled.hint, overflowX: filled.overflowX }));
    await shot(page, "67-exif-plan.png");

    // 拍摄时间：界面上是 2026-11-06T12:00，落盘要写成 YYYY:MM:DD HH:MM:SS
    await page.evaluate(() => {
      const input = document.querySelector('.inspector input[type="datetime-local"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "2026-11-06T12:00");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(400);
    const withDate = await readEx();
    console.log("EXIF 带拍摄时间", JSON.stringify({ fields: withDate.fields, warn: withDate.warn, btnTitle: withDate.btnTitle }));
    await shot(page, "68-exif-date.png");

    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1200);
    const doneEx = await readEx();
    const exifCall = await page.evaluate(() => {
      const calls = window.__calls || [];
      const last = [...calls].reverse().find((c) => c.cmd === "write_exif");
      return last ? { files: (last.args.files || []).map((p) => String(p).split(/[\\/]/).pop()), fields: last.args.fields } : null;
    });
    console.log("EXIF 写入后", JSON.stringify({ call: exifCall, results: doneEx.results.length, first: doneEx.results[0], hint: doneEx.hint, done: doneEx.done, doneLine: doneEx.doneLine, rowsHidden: doneEx.rowsHidden, sub: doneEx.sub, ex: doneEx.ex }));
    await shot(page, "69-exif-done.png");

    // 摘要上要有退出口：换字段再写一轮、或者要动清单，都得能回到写入单（不是只能关页面）
    const reopen = await page.evaluate(() => {
      const b = document.querySelector(".fp-done .fp-reopen");
      return b ? { text: b.textContent.trim() } : null;
    });
    console.log("EXIF 摘要退回", JSON.stringify({ hasReopen: Boolean(reopen), text: reopen ? reopen.text : null }));
    await page.locator(".fp-done .fp-reopen").click();
    await page.waitForTimeout(300);
    const backEx = await readEx();
    console.log("EXIF 退回后", JSON.stringify({ done: backEx.done, rowsHidden: backEx.rowsHidden, rows: backEx.rows.length }));
    await shot(page, "69b-exif-reopened.png");

    // 清单里塞一张 bmp：格式不在白名单，按钮必须不可点
    await page.evaluate(() => { window.__pictureBad = true; });
    for (let i = 0; i < 4; i++) {
      const rm = page.locator(".fp-row .rm").first();
      if ((await rm.count()) === 0) break;
      await rm.click();
      await page.waitForTimeout(250);
    }
    await page.locator(".bottombar button.main").click();
    await page.waitForTimeout(1200);
    const badFormat = await readEx();
    console.log("EXIF 格式被拦", JSON.stringify({ sum: badFormat.sum, warn: badFormat.warn, rows: badFormat.rows, results: badFormat.results.length, btn: badFormat.btn, btnDisabled: badFormat.btnDisabled, btnTitle: badFormat.btnTitle, hint: badFormat.hint }));
    await shot(page, "70-exif-blocked.png");
    await page.evaluate(() => { window.__pictureBad = false; });
  }

  __SEC_LAP();
  // —— 校验类：按需预检浮层（视频转码 / 视频压缩）——
  __SEC_T("校验类：按需预检浮层（视频转码 / 视频压缩）");
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(250);
  await page.getByText("视频转码", { exact: true }).first().click();
  await page.waitForTimeout(500);

  const readPc = async () =>
    page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
      const sheet = q(".pc-sheet");
      const btn = q(".addrow .precheck");
      return {
        blank: q(".wb-blank") ? q(".wb-blank").textContent.replace(/\s+/g, " ").trim() : null,
        stage: q(".pv-stage") ? box(q(".pv-stage")) : null,
        add: box(q(".addrow .add")),
        preBtn: btn ? { text: btn.textContent.trim(), disabled: btn.disabled, box: box(btn) } : null,
        open: !!sheet,
        title: q(".pc-title b") ? q(".pc-title b").textContent.trim() : null,
        paramLine: q(".pc-title span") ? q(".pc-title span").textContent.trim() : null,
        head: q(".pc-sum") ? q(".pc-sum").textContent.replace(/\s+/g, " ").trim() : null,
        rows: [...document.querySelectorAll(".pc-row")].map((r) => ({
          name: r.querySelector(".pc-name b")?.textContent.trim(),
          chip: r.querySelector(".pc-chip")?.textContent.trim(),
          verdict: r.getAttribute("data-verdict"),
          lines: [...r.querySelectorAll(".pc-line")].map((l) => l.textContent.replace(/\s+/g, " ").trim()),
          notes: [...r.querySelectorAll(".pc-note")].map((n) => `${n.className.replace("pc-note", "").trim()}:${n.textContent.trim()}`),
        })),
        cmds: [...document.querySelectorAll(".pc-cmd")].map((c) => ({
          name: c.querySelector(".pc-cmd-name span")?.textContent.trim(),
          text: c.querySelector("pre")?.textContent.trim(),
          // 复制按钮：名字、能不能点、点完是不是真的进了剪贴板（data-copied=1）
          copy: c.querySelector(".pc-copy")
            ? {
                label: c.querySelector(".pc-copy").textContent.trim(),
                disabled: c.querySelector(".pc-copy").disabled,
                copied: c.querySelector(".pc-copy").getAttribute("data-copied"),
              }
            : null,
        })),
        load: q(".pc-cmd-load") ? q(".pc-cmd-load").textContent.trim() : null,
        // 复制按钮：每条命令都有；点完第一条之后这里应当是 "1"（真进剪贴板），不是只换个字
        copies: document.querySelectorAll(".pc-copy").length,
        copied: q(".pc-copy") ? q(".pc-copy").getAttribute("data-copied") : null,
        foot: q(".pc-foot .pc-notes") ? q(".pc-foot .pc-notes").textContent.replace(/\s+/g, " ").trim() : null,
        sheet: box(sheet),
        overflowX: sheet ? sheet.scrollWidth - sheet.clientWidth : null,
      };
    });

  const pcEmpty = await readPc();
  console.log("预检空态", JSON.stringify(pcEmpty));
  await shot(page, "73-precheck-empty.png");

  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(800);
  const pcReady = await readPc();
  console.log("预检待点", JSON.stringify({ blank: pcReady.blank, preBtn: pcReady.preBtn, add: pcReady.add }));

  await page.locator(".addrow .precheck").first().click();
  await page.waitForTimeout(1200);
  const pcOne = await readPc();
  console.log("预检默认", JSON.stringify(pcOne));
  await shot(page, "74-precheck-default.png");

  // 复制命令：点第一条的「复制」，按钮要把文本真的送进剪贴板（data-copied=1），
  // 而不是只换个字面写着「已复制」。无头里 Clipboard API 会拒，组件退到 execCommand，
  // 两条路都失败就记 0 —— 那时候按钮会说「复制失败」，不能假装成功。
  await page.locator(".pc-copy").first().click();
  await page.waitForTimeout(350);
  const pcCopy = await readPc();
  console.log("预检复制", JSON.stringify({
    copies: pcCopy.copies,
    copied: pcCopy.copied,
    per: pcCopy.cmds.map((c) => c.copy),
    kept: pcCopy.cmds[0]?.text?.slice(0, 40),
  }));
  await shot(page, "74b-precheck-copy.png");

  // Esc 关：浮层不能挡住后面的参数改动
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  console.log("预检 Esc 后", JSON.stringify({ open: (await readPc()).open }));

  // 改三处参数：降分辨率 / 降帧率 / 码率抬到源以上（后者必须变成「有提醒」）
  await page.locator('.inspector select:has(option[value="1440"])').selectOption("1440");
  await page.waitForTimeout(200);
  // 帧率在折叠的「其余参数」里，先展开
  await page.locator(".inspector").getByText("其余参数").first().click();
  await page.waitForTimeout(300);
  await page.locator('.inspector select:has(option[value="30"])').selectOption("30");
  await page.waitForTimeout(200);
  await page.getByText("自定义码率", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.locator('.inspector input[type="number"]').first().fill("12000");
  await page.waitForTimeout(500);

  await page.locator(".addrow .precheck").first().click();
  await page.waitForTimeout(1200);
  const pcWarn = await readPc();
  console.log("预检提醒", JSON.stringify(pcWarn));
  await shot(page, "75-precheck-warn.png");

  // 点遮罩关
  await page.locator(".ds-modal-backdrop").first().click({ position: { x: 6, y: 6 } });
  await page.waitForTimeout(400);
  console.log("预检遮罩后", JSON.stringify({ open: (await readPc()).open }));

  // 视频压缩：首次进入套第一条场景（原画 CRF 20），改回「自定义码率 4000」才看得出压缩口径
  await page.getByText("视频压缩", { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByText("自定义码率", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.locator('.inspector input[type="number"]').first().fill("4000");
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__multi = true; });
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1000);
  const pcCompReady = await readPc();
  console.log("压缩待点", JSON.stringify({ blank: pcCompReady.blank, preBtn: pcCompReady.preBtn }));
  await page.locator(".addrow .precheck").first().click();
  await page.waitForTimeout(1600);
  const pcComp = await readPc();
  console.log("压缩预检", JSON.stringify(pcComp));
  await shot(page, "76-precheck-compress.png");

  await page.locator(".pc-close").first().click();
  await page.waitForTimeout(400);
  console.log("压缩关闭", JSON.stringify({ open: (await readPc()).open }));
  await page.evaluate(() => { window.__multi = false; });

  // 源没有音轨：参数里还写着 AAC，但输出不会凭空多一条 → 必须是「有提醒」并说清
  await page.evaluate(() => { window.__videoMute = true; });
  await page.getByText("视频转码", { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(900);
  await page.locator(".addrow .precheck").first().click();
  await page.waitForTimeout(1200);
  const pcMute = await readPc();
  console.log("预检无音轨", JSON.stringify({ head: pcMute.head, rows: pcMute.rows, cmds: pcMute.cmds.length }));
  await shot(page, "77-precheck-mute.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__videoMute = false; });

  __SEC_LAP();
  // —— 视频 → 图片序列：抽帧样张（抽哪些时刻 / 一共多少张 / 名到几号 / 输出多大）——
  __SEC_T("视频 → 图片序列：抽帧样张（抽哪些时刻 / 一共多少张 / 名到几号 / 输出多大）");
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(250);
  await page.getByText("视频转图片序列", { exact: true }).first().click();
  await page.waitForTimeout(600);

  const readFm = async () =>
    page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
      const btn = q(".bottombar button.main");
      return {
        blank: q(".wb-blank") ? q(".wb-blank").textContent.replace(/\s+/g, " ").trim() : null,
        card: box(q(".fm.pv-stage")),
        count: q(".fm-title b") ? q(".fm-title b").textContent.trim() : null,
        sub: q(".fm-title span") ? q(".fm-title span").textContent.trim() : null,
        meta: q(".fm-meta") ? q(".fm-meta").textContent.replace(/\s+/g, " ").trim() : null,
        // 命名范围单列出来：模板生效时是「整批第一张 → 整批最后一张」，不是第一个视频自己的范围
        name: q(".fm-name") ? q(".fm-name").textContent.replace(/\s+/g, " ").trim() : null,
        nameFrom: q(".fm-name") ? q(".fm-name").textContent.split("→")[0].trim() : null,
        nameTo: q(".fm-name") && q(".fm-name").textContent.includes("→") ? q(".fm-name").textContent.split("→")[1].trim() : null,
        templated: q(".fm-meta") ? /整批连续编号/.test(q(".fm-meta").textContent) : null,
        warns: [...document.querySelectorAll(".fm-warn p")].map((p) => p.textContent.trim()),
        cells: [...document.querySelectorAll(".fm-cell")].map((c) => ({
          no: c.querySelector("b")?.textContent.trim(),
          tc: c.querySelector("figcaption span")?.textContent.trim(),
          img: !!c.querySelector("img"),
          shot: box(c.querySelector(".fm-shot")),
        })),
        ticks: document.querySelectorAll(".fm-ticks i").length,
        // 少样本时格子是不是都堆在左边：首末格到条边的留白（抽帧固定 6 格，这里当对照档）
        fmPad: (() => {
          const strip = q(".fm-strip");
          const cells = [...document.querySelectorAll(".fm-cell")];
          if (!strip || !cells.length) return null;
          const sr = strip.getBoundingClientRect();
          const first = cells[0].getBoundingClientRect();
          const last = cells[cells.length - 1].getBoundingClientRect();
          return [Math.round(first.left - sr.left), Math.round(sr.right - last.right)];
        })(),
        axis: q(".fm-axis") ? q(".fm-axis").textContent.replace(/\s+/g, " ").trim() : null,
        barOff: !!q(".fm-bar.off"),
        notes: document.querySelectorAll(".fm-foot p").length,
        extra: q(".fm-extra") ? { text: q(".fm-extra").textContent.replace(/\s+/g, " ").trim(), chips: document.querySelectorAll(".fm-extra button").length } : null,
        btn: btn ? { text: btn.textContent.trim(), disabled: btn.disabled, title: btn.title } : null,
        hint: q(".bottombar .fh") ? q(".bottombar .fh").textContent.trim() : null,
        overflowX: q(".wb-main") ? q(".wb-main").scrollWidth - q(".wb-main").clientWidth : null,
      };
    });

  const fmEmpty = await readFm();
  console.log("抽帧空态", JSON.stringify({ blank: fmEmpty.blank, card: fmEmpty.card, btn: fmEmpty.btn, hint: fmEmpty.hint }));
  await shot(page, "79-frames-empty.png");

  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1800);
  const fmReady = await readFm();
  console.log("抽帧默认", JSON.stringify(fmReady));
  await shot(page, "80-frames-default.png");

  // fps 30 + 目标宽 7680：张数上三万、宽度大于源宽，两条提醒必须同时出现
  await page.locator('.inspector input[type="number"]').first().fill("30");
  await page.waitForTimeout(250);
  await page.locator('.inspector input[type="number"]').nth(1).fill("7680");
  await page.waitForTimeout(900);
  const fmWarn = await readFm();
  console.log("抽帧告警", JSON.stringify({ count: fmWarn.count, sub: fmWarn.sub, meta: fmWarn.meta, warns: fmWarn.warns, axis: fmWarn.axis, overflow: fmWarn.overflowX }));
  await shot(page, "81-frames-warn.png");

  // fps 越界：后端只收 1–60，界面要拦住而不是等入队失败
  await page.locator('.inspector input[type="number"]').first().fill("0");
  await page.waitForTimeout(500);
  const fmBad = await readFm();
  console.log("抽帧 fps 越界", JSON.stringify({ count: fmBad.count, warns: fmBad.warns, btn: fmBad.btn, hint: fmBad.hint }));
  await shot(page, "82-frames-fps-bad.png");

  // 三个视频整批一个任务：样张取第一个，其余点名并给各自张数，可当场移出
  await page.locator('.inspector input[type="number"]').first().fill("5");
  await page.waitForTimeout(200);
  await page.locator('.inspector input[type="number"]').nth(1).fill("0");
  await page.waitForTimeout(400);
  // 清单里已有一个视频：再加两个走整窗拖入（没有投放区可点了）
  console.log("抽帧 拖入", JSON.stringify(await dropIn()), JSON.stringify(await dropIn()));
  const fmMulti = await readFm();
  console.log("抽帧多文件", JSON.stringify({ count: fmMulti.count, sub: fmMulti.sub, extra: fmMulti.extra, warns: fmMulti.warns, hint: fmMulti.hint, btn: fmMulti.btn }));
  await shot(page, "83-frames-multi.png");

  await page.locator(".fm-extra button").first().click();
  await page.waitForTimeout(400);
  const fmOne = await readFm();
  console.log("抽帧移出一个", JSON.stringify({ count: fmOne.count, extra: fmOne.extra, hint: fmOne.hint }));

  // 命名模板对整批生效：{index} 是「第几个视频」，帧号跨视频连续（不是每片从 0001 重来）。
  // 这一档同时钉住两件事：卡上写的是整批范围而不是第一个视频的范围；入队时模板真的传下去了。
  await page.locator('.inspector input[placeholder="{name}"]').fill("shot-{index}");
  await page.waitForTimeout(700);
  const fmTpl = await readFm();
  console.log("抽帧命名模板", JSON.stringify({ count: fmTpl.count, name: fmTpl.name, nameFrom: fmTpl.nameFrom, nameTo: fmTpl.nameTo, templated: fmTpl.templated, meta: fmTpl.meta, notes: fmTpl.notes }));
  await shot(page, "83b-frames-naming.png");

  await page.locator(".bottombar button.main").click();
  await page.waitForTimeout(900);
  const fmJob = await page.evaluate(() => {
    const calls = window.__calls || [];
    const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
    return last ? last.args : null;
  });
  // 整批一个任务：必须只有 1 条 spec、inputs 带全 2 个视频（移出 1 个后剩 2 个）
  const fmSpecs = (fmJob && fmJob.specs) || [];
  console.log("抽帧入队", JSON.stringify({
    specs: fmSpecs.length,
    kinds: fmSpecs.map((s) => s.kind),
    inputs: fmSpecs.map((s) => (s.inputs || []).length),
    stems: fmSpecs.map((s) => s.outputStem),
    tpls: fmSpecs.map((s) => s.nameTemplate ?? null),
    fps: fmSpecs.map((s) => s.params && s.params.fps),
  }));
  console.log("抽帧入队原始", JSON.stringify(fmSpecs));
  await page.waitForTimeout(600);
  const fmAfter = await readFm();
  console.log("抽帧入队后", JSON.stringify({ blank: fmAfter.blank, card: fmAfter.card, hint: fmAfter.hint }));
  await shot(page, "84-frames-after.png");
  await page.evaluate(() => { window.__multi = false; });

  __SEC_LAP();
  // —— 图片序列 → 视频：序列卡（能不能读成序列 / 几张 / 多长 / 画幅怎么统一）——
  __SEC_T("图片序列 → 视频：序列卡（能不能读成序列 / 几张 / 多长 / 画幅怎么统一）");
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(250);
  await page.getByText("图片序列转视频", { exact: true }).first().click();
  await page.waitForTimeout(600);

  const readSq = async () =>
    page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
      const btn = q(".bottombar button.main");
      return {
        blank: q(".wb-blank") ? q(".wb-blank").textContent.replace(/\s+/g, " ").trim() : null,
        card: box(q(".sq.pv-stage")),
        head: box(q(".sq-head")),
        strip: box(q(".sq-strip")),
        count: q(".sq-title b")?.textContent.trim() ?? null,
        sub: q(".sq-title span")?.textContent.trim() ?? null,
        meta: q(".sq-meta")?.textContent.replace(/\s+/g, " ").trim() ?? null,
        bad: [...document.querySelectorAll(".sq-warn.bad p")].map((p) => p.textContent.trim()),
        warns: [...document.querySelectorAll(".sq-warn:not(.bad) p")].map((p) => p.textContent.trim()),
        cells: [...document.querySelectorAll(".sq-cell")].map((c) => ({
          no: c.querySelector(".sq-shot span")?.textContent.trim(),
          size: c.querySelector("figcaption")?.textContent.trim(),
          shot: box(c.querySelector(".sq-shot")),
          keep: box(c.querySelector(".sq-keep")),
          tip: c.querySelector(".sq-shot")?.title ?? null,
        })),
        more: q(".sq-more")?.textContent.trim() ?? null,
        checks: [...document.querySelectorAll(".sq-check")].map((c) => ({
          label: c.querySelector("b").textContent.trim(),
          detail: c.querySelector("span").textContent.trim(),
          ng: c.classList.contains("ng"),
        })),
        btn: btn ? { text: btn.textContent.trim(), disabled: btn.disabled, title: btn.title } : null,
        hint: q(".bottombar .fh")?.textContent.trim() ?? null,
        overflowX: q(".wb-main") ? q(".wb-main").scrollWidth - q(".wb-main").clientWidth : null,
        // 校验点的状态色：默认模式也要采，别只在「皮肤」段里采到（否则改色在默认基线里无感）
        okDot: q(".sq-check:not(.ng) i") ? getComputedStyle(q(".sq-check:not(.ng) i")).backgroundColor : null,
        ngDot: q(".sq-check.ng i") ? getComputedStyle(q(".sq-check.ng i")).backgroundColor : null,
        // 角色名：rgb 跨皮肤必然不同，角色名才是可断言的语义
        okRole: q(".sq-check:not(.ng) i") ? window.__roleOf(getComputedStyle(q(".sq-check:not(.ng) i")).backgroundColor) : null,
        ngRole: q(".sq-check.ng i") ? window.__roleOf(getComputedStyle(q(".sq-check.ng i")).backgroundColor) : null,
        warnColor: q(".sq-warn.bad") ? getComputedStyle(q(".sq-warn.bad")).color : null,
        warnRole: q(".sq-warn.bad") ? window.__roleOf(getComputedStyle(q(".sq-warn.bad")).color) : null,

      };
    });

  const sqEmpty = await readSq();
  console.log("序列空态", JSON.stringify({ blank: sqEmpty.blank, card: sqEmpty.card, btn: sqEmpty.btn, hint: sqEmpty.hint }));
  await shot(page, "86-seq-empty.png");

  // 8 张定长编号：3×2 之外正好验「每张 1 帧、时长 = 张数 ÷ 帧率」
  await page.evaluate(() => { window.__seq = 8; });
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  const sqOk = await readSq();
  console.log("序列默认", JSON.stringify(sqOk));
  await shot(page, "87-seq-default.png");

  // 1–2 张：格子少时预览区到底空出多少（先量数再决定要不要让格子横向拉伸）
  const readRoom = () =>
    page.evaluate(() => {
      const stage = document.querySelector(".wb-stage");
      const card = document.querySelector(".sq.pv-stage");
      if (!stage || !card) return null;
      const sr = stage.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      const strip = card.querySelector(".sq-strip")?.getBoundingClientRect();
      const cells = [...card.querySelectorAll(".sq-cell")].map((c) => c.getBoundingClientRect());
      const first = cells[0];
      const lastCell = cells[cells.length - 1];
      return {
        stage: [Math.round(sr.width), Math.round(sr.height)],
        gapBelow: Math.round(sr.bottom - cr.bottom),
        gapRight: Math.round(sr.right - cr.right),
        padLeft: strip && first ? Math.round(first.left - strip.left) : null,
        padRight: strip && lastCell ? Math.round(strip.right - lastCell.right) : null,
      };
    });

  for (const n of [1, 2]) {
    await page.evaluate((k) => { window.__seq = k; window.__seqGap = false; window.__seqMix = false; }, n);
    await page.getByText("视频", { exact: true }).first().click();
    await page.waitForTimeout(200);
    await page.getByText("图片序列转视频", { exact: true }).first().click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
    await page.waitForTimeout(1000);
    const sqN = await readSq();
    console.log(
      `序列 ${n} 张`,
      JSON.stringify({ card: sqN.card, strip: sqN.strip, cells: sqN.cells.map((c) => c.shot), room: await readRoom() }),
    );
    await shot(page, `94-seq-${n}.png`);
  }
  await page.evaluate(() => { window.__seq = 0; });

  // 断号：1、2、4 —— 缺 0003，后端会拒，界面要先把缺口点名并禁用按钮
  await page.evaluate(() => { window.__seq = 3; window.__seqGap = true; });
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(200);
  await page.getByText("图片序列转视频", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  const sqGap = await readSq();
  console.log("序列断号", JSON.stringify({ count: sqGap.count, bad: sqGap.bad, checks: sqGap.checks, ngDot: sqGap.ngDot, ngRole: sqGap.ngRole, warnRole: sqGap.warnRole, btn: sqGap.btn, hint: sqGap.hint }));
  await shot(page, "88-seq-gap.png");

  // 混合画幅 + 「要求同尺寸」：必拒；换「按首帧」后要讲清谁被补了黑边
  await page.evaluate(() => { window.__seqGap = false; window.__seq = 3; window.__seqMix = true; });
  await page.getByText("视频", { exact: true }).first().click();
  await page.waitForTimeout(200);
  await page.getByText("图片序列转视频", { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
  await page.waitForTimeout(1200);
  // 1.5.3：这个方法的「首次进入」现在会套第一条预设（按首帧），严格档不再是隐式默认。
  // 探针要验的是「要求同尺寸」这一档必须拒单，所以要显式点它，不能靠默认值。
  await page.getByText("要求同尺寸", { exact: true }).first().click();
  await page.waitForTimeout(500);
  const sqMix = await readSq();
  console.log("序列混尺寸-要求同尺寸", JSON.stringify({ count: sqMix.count, bad: sqMix.bad, checks: sqMix.checks, btn: sqMix.btn }));
  await shot(page, "89-seq-mix-reject.png");

  await page.getByText("按首帧", { exact: true }).first().click();
  await page.waitForTimeout(500);
  const sqFirst = await readSq();
  console.log("序列混尺寸-按首帧", JSON.stringify({ meta: sqFirst.meta, warns: sqFirst.warns, cells: sqFirst.cells, btn: sqFirst.btn, hint: sqFirst.hint, overflowX: sqFirst.overflowX }));
  await shot(page, "90-seq-mix-first.png");

  // 多余部分 = 裁切填满：卡面 meta 改口、格子叠保留窗（虚线）、警告点名裁掉多少像素
  await page.getByText("裁切填满", { exact: true }).first().click();
  await page.waitForTimeout(500);
  const sqCrop = await readSq();
  console.log("序列混尺寸-裁切填满", JSON.stringify({ meta: sqCrop.meta, warns: sqCrop.warns, cells: sqCrop.cells, btn: sqCrop.btn, hint: sqCrop.hint, overflowX: sqCrop.overflowX }));
  await shot(page, "92-seq-fit-crop.png");

  await page.locator(".bottombar button.main").click();
  await page.waitForTimeout(900);
  const sqJob = await page.evaluate(() => {
    const calls = window.__calls || [];
    const last = [...calls].reverse().find((c) => c.cmd === "enqueue_jobs");
    return last ? last.args : null;
  });
  console.log("序列入队", JSON.stringify(sqJob));
  await page.evaluate(() => { window.__seq = 0; window.__seqGap = false; window.__seqMix = false; });

  __SEC_LAP();
  // —— 皮肤回归（skins 段才跑）：底栏胶囊的图标垂直居中与禁用态在三套皮肤下都要成立 ——
  __SEC_T("皮肤回归（skins 段才跑）：底栏胶囊的图标垂直居中与禁用态在三套皮肤下都要成立");
  if (SKINS) {
    for (const skin of ["hig", "brand"]) {
      await page.evaluate((s) => {
        const raw = JSON.parse(localStorage.getItem("transmutio:settings") || "{}");
        const data = raw && typeof raw === "object" && raw.data && typeof raw.data === "object" ? raw.data : {};
        localStorage.setItem("transmutio:settings", JSON.stringify({ version: raw.version || 1, data: { ...data, skin: s } }));
      }, skin);
      await harvestCards(page);
      await page.reload();
      await page.waitForTimeout(1000);
      await armCards(page);
      if (skin === "fluent") console.log("LS", JSON.stringify(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)))));
      await page.evaluate(() => { window.__avifBad = true; });
      await page.getByText("图片", { exact: true }).first().click();
      await page.waitForTimeout(200);
      await page.getByText("图片转 AVIF", { exact: true }).first().click();
      await page.waitForTimeout(400);
      await page.locator(".bottombar button.main").click();
      await page.waitForTimeout(900);
      const m = await page.evaluate(() => {
        const btn = document.querySelector(".bottombar button.main");
        const svg = btn?.querySelector("svg");
        const b = btn.getBoundingClientRect();
        const s = svg.getBoundingClientRect();
        const cs = getComputedStyle(btn);
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          btn: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
          svg: [Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)],
          svgSquare: Math.round(s.width) === Math.round(s.height),
          iconCenterOffsetY: Math.round(s.y + s.height / 2 - (b.y + b.height / 2)),
          bg: cs.backgroundColor,
          color: cs.color,
          disabled: btn ? btn.disabled : null,
        };
      });
      console.log("皮肤 " + skin, JSON.stringify(m));
      await shot(page, `71-skin-${skin}.png`);

      // EXIF 写入单在两种皮肤下：卡片底色只是白色透明层，按钮禁用态要跟底栏一致
      await page.evaluate(() => { window.__avifBad = false; window.__pictureBad = true; });
      await page.getByText("图片", { exact: true }).first().click();
      await page.waitForTimeout(200);
      await page.getByText("EXIF 元数据写入", { exact: true }).first().click();
      await page.waitForTimeout(400);
      await page.locator(".bottombar button.main").click();
      await page.waitForTimeout(900);
      const mx = await page.evaluate(() => {
        const btn = document.querySelector(".bottombar button.main");
        const cs = btn ? getComputedStyle(btn) : null;
        const card = document.querySelector(".fp.pv-stage");
        const warn = document.querySelector(".fp .fp-warn");
        const wcs = warn ? getComputedStyle(warn) : null;
        const b = btn?.getBoundingClientRect();
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          card: card ? [Math.round(card.getBoundingClientRect().width), Math.round(card.getBoundingClientRect().height)] : null,
          rows: document.querySelectorAll(".fp-row").length,
          warnBorder: wcs?.borderColor, warnColor: wcs?.color,
          btnBg: cs?.backgroundColor, btnColor: cs?.color,
          btn: b ? [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] : null,
          disabled: btn ? btn.disabled : null,
          overflowX: document.querySelector(".wb-main")?.scrollWidth - document.querySelector(".wb-main")?.clientWidth,
        };
      });
      console.log("皮肤 EXIF " + skin, JSON.stringify(mx));
      await shot(page, `72-skin-exif-${skin}.png`);
      await page.evaluate(() => { window.__pictureBad = false; });

      // 预检浮层在两种皮肤下：外壳、命令块、chip 与底栏入口都要读得到
      await page.getByText("视频", { exact: true }).first().click();
      await page.waitForTimeout(250);
      await page.getByText("视频转码", { exact: true }).first().click();
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
      await page.waitForTimeout(800);
      await page.locator(".addrow .precheck").first().click();
      await page.waitForTimeout(1200);
      const mp = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const cs = (s) => (q(s) ? getComputedStyle(q(s)) : null);
        const box = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
        const sheet = q(".pc-sheet");
        const chip = q(".pc-chip");
        const pcBtn = q(".addrow .precheck");
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          sheet: box(sheet),
          sheetBg: cs(".pc-sheet")?.backgroundColor,
          sheetBorder: cs(".pc-sheet")?.borderColor,
          chip: chip ? [chip.textContent.trim(), getComputedStyle(chip).color, getComputedStyle(chip).backgroundColor] : null,
          cmdBg: cs(".pc-cmd")?.backgroundColor,
          pcBtn: pcBtn ? [box(pcBtn), getComputedStyle(pcBtn).backgroundColor, getComputedStyle(pcBtn).color] : null,
          blankBorder: cs(".wb-blank")?.borderColor,
          overflowX: sheet ? sheet.scrollWidth - sheet.clientWidth : null,
          docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      console.log("皮肤 预检 " + skin, JSON.stringify(mp));
      await shot(page, `78-skin-precheck-${skin}.png`);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);

      // 抽帧样张在两种皮肤下：卡面、格边、刻度和注脚都要读得到
      await page.getByText("视频", { exact: true }).first().click();
      await page.waitForTimeout(250);
      await page.getByText("视频转图片序列", { exact: true }).first().click();
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
      await page.waitForTimeout(1800);
      const mf = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const cs = (s) => (q(s) ? getComputedStyle(q(s)) : null);
        const card = q(".fm.pv-stage");
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          card: card ? [Math.round(card.getBoundingClientRect().width), Math.round(card.getBoundingClientRect().height)] : null,
          cardBg: cs(".fm.pv-stage")?.backgroundColor,
          shotBorder: cs(".fm-shot")?.borderColor,
          tickLine: cs(".fm-ticks")?.borderBottomColor,
          cells: document.querySelectorAll(".fm-cell").length,
          noteColor: cs(".fm-foot p")?.color,
          count: q(".fm-title b")?.textContent.trim(),
          overflowX: q(".wb-main") ? q(".wb-main").scrollWidth - q(".wb-main").clientWidth : null,
        };
      });
      console.log("皮肤 抽帧 " + skin, JSON.stringify(mf));
      await shot(page, `85-skin-frames-${skin}.png`);

      // 序列卡在两种皮肤下：卡面、格边、校验点的通过/不通过两色、注脚
      await page.evaluate(() => { window.__seq = 3; window.__seqGap = true; window.__seqMix = false; });
      await page.getByText("视频", { exact: true }).first().click();
      await page.waitForTimeout(250);
      await page.getByText("图片序列转视频", { exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
      await page.waitForTimeout(1200);
      const ms = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const cs = (s) => (q(s) ? getComputedStyle(q(s)) : null);
        const card = q(".sq.pv-stage");
        const ng = q(".sq-check.ng i");
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          card: card ? [Math.round(card.getBoundingClientRect().width), Math.round(card.getBoundingClientRect().height)] : null,
          cardBg: cs(".sq.pv-stage")?.backgroundColor,
          shotBorder: cs(".sq-shot")?.borderColor,
          okDot: cs(".sq-check:not(.ng) i")?.backgroundColor,
          ngDot: ng ? getComputedStyle(ng).backgroundColor : null,
          okRole: q(".sq-check:not(.ng) i") ? window.__roleOf(cs(".sq-check:not(.ng) i").backgroundColor) : null,
          ngRole: ng ? window.__roleOf(getComputedStyle(ng).backgroundColor) : null,
          warnRole: q(".sq-warn.bad") ? window.__roleOf(cs(".sq-warn.bad").color) : null,
          badBorder: cs(".sq-warn.bad")?.borderColor,
          cells: document.querySelectorAll(".sq-cell").length,
          noteColor: cs(".sq-title .help-q")?.color,
          btnDisabled: q(".bottombar button.main")?.disabled ?? null,
          overflowX: q(".wb-main") ? q(".wb-main").scrollWidth - q(".wb-main").clientWidth : null,
        };
      });
      console.log("皮肤 序列 " + skin, JSON.stringify(ms));
      if (ms.okRole !== "ok") roleIssues.push(`皮肤 ${skin}：「序列」通过点颜色不是 --pv-ok-dot（实测 ${ms.okDot} → ${ms.okRole}）`);
      if (ms.ngRole !== "warn") roleIssues.push(`皮肤 ${skin}：「序列」缺失点颜色不是 --ds-color-warn（实测 ${ms.ngDot} → ${ms.ngRole}）`);
      if (ms.warnRole !== "dangerInk") roleIssues.push(`皮肤 ${skin}：断号条文字色不是 --pv-danger-ink（实测 → ${ms.warnRole}）`);
      await shot(page, `91-skin-seq-${skin}.png`);

      // 裁切填满的保留窗在两种皮肤下：虚线窗要压在白格子上也看得见
      await page.evaluate(() => { window.__seqGap = false; window.__seqMix = true; });
      await page.getByText("视频", { exact: true }).first().click();
      await page.waitForTimeout(250);
      await page.getByText("图片序列转视频", { exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.getByRole("button", { name: "加入文件", exact: true }).first().click();
      await page.waitForTimeout(1200);
      await page.getByText("按首帧", { exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.getByText("裁切填满", { exact: true }).first().click();
      await page.waitForTimeout(500);
      const mc = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const cs = (s) => (q(s) ? getComputedStyle(q(s)) : null);
        const keep = q(".sq-keep");
        return {
          skin: document.documentElement.getAttribute("data-skin"),
          meta: q(".sq-meta")?.textContent.replace(/\s+/g, " ").trim() ?? null,
          keepBorder: keep ? `${cs(".sq-keep")?.borderTopColor} ${cs(".sq-keep")?.borderTopStyle}` : null,
          keep: keep ? [Math.round(keep.getBoundingClientRect().width), Math.round(keep.getBoundingClientRect().height)] : null,
          seg: [...document.querySelectorAll(".segmented button")].filter((b) => /补黑边|裁切填满/.test(b.textContent)).map((b) => [b.textContent.trim(), b.classList.contains("on"), getComputedStyle(b).backgroundColor]),
          overflowX: q(".wb-main") ? q(".wb-main").scrollWidth - q(".wb-main").clientWidth : null,
        };
      });
      console.log("皮肤 序列裁切 " + skin, JSON.stringify(mc));
      await shot(page, `93-skin-seq-crop-${skin}.png`);
      await page.getByText("补黑边", { exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.evaluate(() => { window.__seq = 0; window.__seqGap = false; window.__seqMix = false; });
    }
  }

  console.log("errors:", errors.length ? errors : "none");
  // 收割必须在关浏览器之前：观察器活在页面里，关掉就取不到了
  await harvestCards(page);
  console.log("卡片注册", JSON.stringify({ cards: [...CARD_SEEN].sort() }));
  {
  }
  __SEC_LAP();
  {
    const rank = SEC_TIMES.slice().sort((a, b) => b[1] - a[1]);
    const total = SEC_TIMES.reduce((s, r) => s + r[1], 0);
    say(`[timing] ${SEC_TIMES.length} 段，合计 ${(total / 1000).toFixed(1)}s`);
    for (const [n, ms] of rank) say(`[timing] ${(ms / 1000).toFixed(1)}s  ${n}`);
  }
  await browser.close();
  server.close();

  finish(lines, errors);
})();
