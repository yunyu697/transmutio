/**
 * probe49-hw.mjs · 批 C（P-07 / 1.8.4）硬件解码 × 三条滤镜链的边界矩阵
 *
 * 问题：`hw_decode` 拼出的 `-hwaccel d3d11va` 在三条「帧要从解码器交给滤镜」的链上还成立不成立——
 *   ① 水印（overlay + 第二路图片输入）
 *   ② 烧字幕（subtitles / ass 滤镜）
 *   ③ 变速（setpts + atempo）
 *
 * 取证分两层，都不碰系统文件对话框（对话框会顶到前台，违反「测试绝不占前台」）：
 *   UI 层：真开「硬件解码」开关、真放真文件、真出队列任务，证明界面这一侧把 hwDecode 送对了；
 *   链层：把 UI 任务日志里那份 VideoParams 原样取出，逐链补上该链自己的字段，
 *        交 `enqueue_jobs` 真跑（真 ffmpeg、真文件），再把同一份参数交 `preview_command`
 *        （后端与执行期同一组 `args::build_*`）读出 argv。
 *
 * 判据（每条链 5 项）：
 *   a 任务 status=done（滤镜链接得住，没有 Failed setup for format / Impossible to convert）
 *   b 执行参数里 hwDecode=true 且该链自己的字段确实在（path / mode / speed）
 *   c 等效 argv 带 -hwaccel
 *   d 等效 argv 不带 -hwaccel_output_format（带了帧就留在显存里，滤镜侧必须自己 upload——本产品没做）
 *   e 产物真的落盘且非空
 *
 * MUTATE=1：把 params.hwDecode 改 false 再取 argv，判据 c 必须变红。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const DIR = process.env.PROBE_MEDIA || "";
const IN = path.join(DIR, "in.mp4");
const WM = path.join(DIR, "wm.png");
const SRT = path.join(DIR, "sub.srt");
if (!DIR || !fs.existsSync(IN)) {
  console.error("缺 PROBE_MEDIA（in.mp4 / wm.png / sub.srt 所在目录）");
  process.exit(2);
}
const MUTATE = process.env.MUTATE === "1";
const LOGS = path.join(process.env.APPDATA || "", "app.transmutio.desktop.gpl", "logs");

const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

/* ===== UI 层：开关真的开着，且界面出去的参数里 hwDecode=true ===== */
await page.locator("button.grow", { hasText: "视频" }).first().click();
await page.waitForTimeout(420);
await page.locator("button.side-method", { hasText: "视频转码" }).first().click();
await page.waitForTimeout(460);
const sw = page.locator('button.switch[aria-label="硬件解码"]').first();
const uiState = await sw.evaluate((el) => ({ pressed: el.getAttribute("aria-pressed"), disabled: el.disabled }));
check(uiState.pressed === "true" && uiState.disabled === false, "UI. 「硬件解码」开关在实机上开着且可点", JSON.stringify(uiState));

/* 一次真实的 UI 任务：放文件 → 开始。这条任务的日志就是后面三条链的参数基线。 */
await page.evaluate(
  (p) => {
    window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "tauri://drag-drop",
      payload: { type: "drop", paths: [p], position: { x: 420, y: 320 }, names: [p.split(/[\\/]/).pop()] },
    });
  },
  IN,
);
await page.waitForTimeout(1600);
const before = new Set((await invoke("list_jobs", {})).map((j) => j.id));
await page.locator(".bottombar .main").first().click();
let uiJob = null;
for (let i = 0; i < 90; i++) {
  await page.waitForTimeout(700);
  const fresh = (await invoke("list_jobs", {})).filter((j) => !before.has(j.id));
  if (fresh.length && fresh.every((j) => ["done", "failed", "canceled", "error"].includes(String(j.status)))) {
    uiJob = fresh[0];
    break;
  }
}
check(Boolean(uiJob), "UI. 界面真跑出一个任务", uiJob ? `${uiJob.id} status=${uiJob.status}` : "90s 内没有新任务");

const readLog = (id) => {
  const p = path.join(LOGS, `job-${id}.log`);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
};
const parseLog = (text) => {
  const i = text.indexOf("params:");
  let params = null;
  if (i >= 0) {
    const rest = text.slice(i + "params:".length);
    const end = rest.indexOf("\n\n---");
    try {
      params = JSON.parse((end >= 0 ? rest.slice(0, end) : rest).trim());
    } catch {
      params = null;
    }
  }
  return {
    status: (/^status:\s*(.+)$/m.exec(text) || [, ""])[1].trim(),
    params,
    stderr: (text.split("--- ffmpeg stderr ---")[1] || "").trim(),
  };
};
const uiLog = parseLog(readLog(uiJob?.id ?? ""));
check(uiLog.params?.hwDecode === true, "UI. 界面任务的执行参数里 hwDecode=true", `hwDecode=${uiLog.params?.hwDecode}`);
if (!uiLog.params) {
  console.error("读不到 UI 任务参数，后面三条链没有基线");
  process.exit(1);
}

/* ===== 链层：同一份参数，逐链补字段，真跑。 */
const base = { ...uiLog.params };
delete base.__cfg;
delete base.__meta;

const runJob = async (params) => {
  const spec = { kind: "video-mp4", input: IN, inputs: [], outputDir: DIR, params };
  const queued = await invoke("enqueue_jobs", { specs: [spec] });
  const id = queued?.[0]?.id;
  let job = null;
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(700);
    const list = await invoke("list_jobs", {});
    job = list.find((j) => j.id === id) ?? null;
    if (job && ["done", "failed", "canceled", "error"].includes(String(job.status))) break;
  }
  return { id, job };
};

const chain = async (title, patch) => {
  const params = { ...base, hwDecode: true, ...patch };
  const { id, job } = await runJob(params);
  const log = parseLog(readLog(id ?? ""));
  const stderr = log.stderr;
  const broken = /Failed setup for format|Impossible to convert between the formats|Could not initialize the hwaccel|No device available/i.test(stderr);
  check(job?.status === "done" && !broken, `[${title}] a. 任务跑完且没有硬解/滤镜错配`, `status=${job?.status ?? "无"}${broken ? ` ${stderr.slice(0, 120)}` : ""}`);
  const fieldsOk =
    title === "水印"
      ? params.watermark?.path === WM && params.watermark?.enabled === true
      : title === "烧字幕"
        ? params.subtitle?.mode === "hard" && params.subtitle?.path === SRT && params.subtitle?.enabled === true
        : params.speed === 1.5;
  check(
    fieldsOk && log.params?.hwDecode === true,
    `[${title}] b. 执行参数带上本链字段且 hwDecode=true`,
    JSON.stringify({ speed: log.params?.speed, wm: log.params?.watermark?.path ?? null, sub: log.params?.subtitle?.mode ?? null }),
  );
  const probeParams = MUTATE ? { ...params, hwDecode: false } : params;
  const cmd = await invoke("preview_command", { spec: { kind: "video-mp4", input: IN, inputs: [], outputDir: DIR, params: probeParams } });
  const text = typeof cmd === "string" ? cmd : "";
  const hw = / -hwaccel (\S+)/.exec(text);
  check(Boolean(hw), `[${title}] ${MUTATE ? "c′（反证）" : "c"}. 等效命令带 -hwaccel`, hw ? `accel=${hw[1]}` : `没有（${text.slice(0, 80)}）`);
  check(!/-hwaccel_output_format/.test(text), `[${title}] d. 不带 -hwaccel_output_format`, /-hwaccel_output_format/.test(text) ? "带了" : "没带");
  const out = job?.output ?? "";
  const size = out && fs.existsSync(out) ? fs.statSync(out).size : 0;
  check(size > 0, `[${title}] e. 产物落盘非空`, out ? `${path.basename(out)} ${size} B` : "没有输出路径");
  return { job: job?.id, status: job?.status, encoder: job?.encoderUsed ?? null, out, size, cmd: text, stderr: stderr.slice(0, 400) };
};

const report = { uiJob: uiJob?.id, base };
report.watermark = await chain("水印", {
  watermark: { enabled: true, mode: "image", path: WM, position: "se", opacity: 0.85, scalePercent: 15, margin: 24, rotation: 0 },
});
report.subtitle = await chain("烧字幕", {
  subtitle: { enabled: true, mode: "hard", path: SRT, language: "chi", defaultTrack: true, fontSizePct: 4.5, outline: 2, position: "bottom", color: "#FFFFFF", marginPct: 24 },
});
report.speed = await chain("变速", { speed: 1.5 });

fs.writeFileSync(path.join("samples", MUTATE ? "hw49-mut.json" : "hw49.json"), JSON.stringify(report, null, 2));
await page.screenshot({ path: path.join("samples", MUTATE ? "hw184-mut.png" : "hw184.png") });
await b.close();

const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS${bad ? `，${bad} FAIL` : ""}`);
process.exit(bad ? 1 : 0);
