/**
 * probe40b-cmd.mjs · 应用生成的 D3D12VA 命令要能真跑通（U-100 / 1.7.8）
 *
 * 只验「判定说可用」不够：判定通过了、真转码却跑不起来，等于把假否定换成假肯定。
 * 这里让应用自己生成命令（走 preview_command 同一条构造链），再在本机执行、核验产出。
 *
 * 前置：屏幕外起 1.7.8 包，CDP 在 127.0.0.1:9222；样本与输出都在 %TEMP% 下。
 * MUTATE=1 反证：把 -init_hw_device 从命令里摘掉，执行必须失败（ffmpeg 不认裸 hwupload）。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const TMP = process.env.TEMP || "";
const SRC = join(TMP, "sums168", "media", "片A.mp4");
const OUTDIR = join(TMP, "d3d12run");
const OUT = join(OUTDIR, "片A.mp4");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

if (!existsSync(SRC)) {
  console.log(`缺样本：${SRC}`);
  process.exit(2);
}
mkdirSync(OUTDIR, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

/* 参数与界面「视频转码 / 手动选 h264_d3d12va」同一份形状。 */
const spec = {
  kind: "video-mp4",
  input: SRC,
  inputs: [],
  outputDir: OUTDIR,
  params: {
    container: "mp4",
    codec: "h264",
    encoder: "h264_d3d12va",
    rate_mode: "bitrate",
    quality: 23,
    bitrate_kbps: 2000,
    resolution: "720",
    fps: "source",
    crop: "source",
    crop_mode: "",
    crop_x_pct: 0,
    crop_y_pct: 0,
    crop_w_pct: 0,
    crop_h_pct: 0,
    rotation: "0",
    audio_mode: "copy",
    audio_bitrate_kbps: 192,
    hw_decode: false,
    faststart: true,
    speed: 1.0,
    keep_pitch: true,
    watermark: { enabled: false },
    subtitle: { enabled: false },
    volume: { mode: "off" },
    split: { mode: "off" },
    audio_rate_mode: "bitrate",
    source_video_kbps: 0,
    source_audio_kbps: 0,
  },
};

let cmd = null;
try {
  cmd = await page.evaluate(
    (s) => window.__TAURI_INTERNALS__.invoke("preview_command", { spec: s }),
    spec,
  );
} catch (error) {
  console.log(`invoke 失败：${String(error).slice(0, 200)}`);
}
await b.close();

check(!!cmd, "1. 应用能生成 h264_d3d12va 的命令", cmd ? `${String(cmd).length} 字` : "未取到");
if (!cmd) process.exit(1);

const text = String(cmd);
check(
  text.includes("-init_hw_device d3d12va=hd") &&
    text.includes("-filter_hw_device hd") &&
    text.includes("format=nv12,hwupload") &&
    !text.includes("-pix_fmt"),
  "2. 命令带 d3d12 设备与 hwupload、不带 -pix_fmt",
  text.includes("-init_hw_device") ? "设备参数在" : "缺设备参数",
);

const run = MUTATE
  ? text.replace(/-init_hw_device d3d12va=hd -filter_hw_device hd /, "")
  : text;
const started = Date.now();
const out = spawnSync("cmd.exe", ["/c", run], { encoding: "utf8", timeout: 180000 });
const took = ((Date.now() - started) / 1000).toFixed(1);
const size = existsSync(OUT) ? statSync(OUT).size : 0;

if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  check(out.status !== 0, "3. 摘掉设备参数后执行失败（反证）", `exit=${out.status}`);
  console.log(`\n反证：红 ${reds.length} 条 → ${reds.join(" / ") || "无"}`);
  process.exit(reds.length === 0 ? 0 : 1);
}

check(out.status === 0, "3. 命令在本机执行成功", `exit=${out.status} 用时 ${took}s`);
check(size > 100_000, "4. 产出视频体积合理", `${size} B`);
if (out.status !== 0) console.log((out.stderr || "").slice(-600));

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
process.exit(badCount ? 1 : 0);
