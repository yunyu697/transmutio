/**
 * 探针 30：同一个量只有一种写法（续）——尺寸、码率、帧率，以及「不知道」只有一种写法（U-89）。
 *
 * 分两段：
 *   A 纯函数段：把 src/lib/measure.ts 用 esbuild 打成临时 ESM，逐个验 `dims` / `bitrate` /
 *     `bitrateOfBps` / `framerate` / `bytes` 的取值形态（Mbps 分支只有这里能验到，
 *     实机里的源片码率都在 kbps 量级）。
 *   B 实机段：屏幕外起的官方包，在四屏里把带单位的读数抓出来按判据验：
 *     ① 尺寸只写紧贴的 `宽×高`，不出现 `1920 × 1080`
 *     ② 码率单位与量级匹配：<1000 kbps 写整数 `kbps`，≥1000 才写 `Mbps`，不得出现 `0.4 Mbps`
 *     ③ 码率不出现两位以上小数；帧率最多两位小数、不带尾随 `.0`
 *     ④ 「不知道」只写 `—`，不再出现「尺寸未知 / 体积未知 / 时长未知 / 码率未知 / 帧率未知 / 画幅未知」
 *
 * 用法：node design/audit/probe30-units.mjs <wide.png> <small.png> <片A.mp4>
 *      MUTATE=1 反证：塞 `尺寸未知`、`1600 × 900`、`帧率 29.970 fps` 三条，判据各自必须红。
 */
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const [widePath, smallPath, clipA] = process.argv.slice(2);
if (!widePath || !smallPath || !clipA) {
  console.error("用法：node probe30-units.mjs <wide.png> <small.png> <片A.mp4>");
  process.exit(2);
}

let bad = 0;
const check = (name, ok, detail = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  —  ${detail}` : ""}`);
};

/* ---------- A 纯函数段 ---------- */
const bundle = join(tmpdir(), `transmutio-measure-${Date.now()}.mjs`);
execFileSync(
  process.execPath,
  ["node_modules/esbuild/bin/esbuild", "--bundle", "--format=esm", `--outfile=${bundle}`, "src/lib/measure.ts"],
  { stdio: "pipe" },
);
const M = await import(pathToFileURL(bundle).href);

check("A1 尺寸紧贴、无空格", M.dims(1920, 1080) === "1920×1080", M.dims(1920, 1080));
check("A2 尺寸任一边缺失给 —", M.dims(null, 1080) === "—" && M.dims(1920, undefined) === "—", `${M.dims(null, 1080)} / ${M.dims(1920, undefined)}`);
check("A3 尺寸 0 不给 0×0", M.dims(0, 0) === "—", M.dims(0, 0));

check("A4 码率 <1000 走整数 kbps", M.bitrate(320) === "320 kbps", M.bitrate(320));
check("A5 码率 999 仍是 kbps", M.bitrate(999) === "999 kbps", M.bitrate(999));
check("A6 码率 1000 换 Mbps 且不带尾随 .0", M.bitrate(1000) === "1 Mbps", M.bitrate(1000));
check("A7 码率 8000 写 8 Mbps", M.bitrate(8000) === "8 Mbps", M.bitrate(8000));
check("A8 码率 6480 一位小数", M.bitrate(6480) === "6.5 Mbps", M.bitrate(6480));
check("A9 码率未知给 —", M.bitrate(0) === "—" && M.bitrate(null) === "—", `${M.bitrate(0)} / ${M.bitrate(null)}`);
check("A10 源码率 bps→kbps 后同一写法", M.bitrateOfBps(6_800_000) === "6.8 Mbps", M.bitrateOfBps(6_800_000));
check("A11 源码率 212300 bps 写 212 kbps（不写 0.2 Mbps）", M.bitrateOfBps(212_300) === "212 kbps", M.bitrateOfBps(212_300));

check("A12 帧率整数不带小数", M.framerate(24) === "24 fps", M.framerate(24));
check("A13 帧率两位小数", M.framerate(30000 / 1001) === "29.97 fps", M.framerate(30000 / 1001));
check("A14 帧率不带尾随 0", M.framerate(23.98) === "23.98 fps" && M.framerate(59.94) === "59.94 fps", `${M.framerate(23.98)} / ${M.framerate(59.94)}`);
check("A15 帧率未知给 —", M.framerate(0) === "—" && M.framerate(null) === "—", `${M.framerate(0)} / ${M.framerate(null)}`);

check("A16 体积一位小数", M.bytes(1_572_864) === "1.5 MB", M.bytes(1_572_864));
check("A17 体积未知给 —（不写 0 B）", M.bytes(undefined) === "—" && M.bytes(null) === "—", `${M.bytes(undefined)} / ${M.bytes(null)}`);
check("A18 真实 0 字节仍是 0 B", M.bytes(0) === "0 B", M.bytes(0));

/* ---------- B 实机段 ---------- */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(900);

async function goSection(name) {
  if (await page.locator('.ibtn[title="显示侧栏"]').count()) await page.locator('.ibtn[title="显示侧栏"]').first().click();
  await page.waitForTimeout(200);
  await page.locator("button.grow", { hasText: name }).first().click();
  await page.waitForTimeout(220);
}

async function goMethod(name) {
  await page.locator("button.side-method", { hasText: name }).first().click();
  await page.waitForTimeout(320);
}

async function drop(paths) {
  await page.evaluate(async (ps) => {
    const el = document.querySelector(".wb-stage") ?? document.body;
    const r = el.getBoundingClientRect();
    await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "tauri://drag-drop",
      payload: { type: "drop", paths: ps, position: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } },
    });
  }, paths);
  await page.waitForTimeout(900);
}

const stage = async () =>
  page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    return root.innerText;
  });

const UNKNOWN_WORDS = /尺寸未知|体积未知|时长未知|码率未知|帧率未知|画幅未知|宽高未知|分辨率未知|码率未知/g;
const DIM_SPACED = /\d+ × \d+/g;
const KBPS = /(\d+(?:\.\d+)?)\s*kbps/g;
const MBPS = /(\d+(?:\.\d+)?)\s*Mbps/g;
const FPS = /(\d+(?:\.\d+)?)\s*fps/g;

function scan(label, text) {
  const unknown = [...text.matchAll(UNKNOWN_WORDS)].map((m) => m[0]);
  check(`${label}：不知道只写 —`, unknown.length === 0, `未知词=[${unknown.join(", ")}]`);

  const spaced = [...text.matchAll(DIM_SPACED)].map((m) => m[0]);
  check(`${label}：尺寸紧贴不写空格`, spaced.length === 0, `越界=[${spaced.join(", ")}]`);

  const kbps = [...text.matchAll(KBPS)].map((m) => m[1]);
  const kbpsBad = kbps.filter((v) => v.includes(".") || Number(v) >= 1000);
  check(`${label}：kbps 为整数且 <1000`, kbpsBad.length === 0, `kbps=[${kbps.join(", ")}] 越界=[${kbpsBad.join(", ")}]`);

  const mbps = [...text.matchAll(MBPS)].map((m) => m[1]);
  const mbpsBad = mbps.filter((v) => Number(v) < 1 || /\.\d{2,}$/.test(v));
  check(`${label}：Mbps ≥1 且至多一位小数`, mbpsBad.length === 0, `Mbps=[${mbps.join(", ")}] 越界=[${mbpsBad.join(", ")}]`);

  const fps = [...text.matchAll(FPS)].map((m) => m[1]);
  const fpsBad = fps.filter((v) => /\.\d{2,}$/.test(v) || /\.\d?0$/.test(v));
  check(`${label}：帧率至多两位小数、不带尾随 0`, fpsBad.length === 0, `fps=[${fps.join(", ")}] 越界=[${fpsBad.join(", ")}]`);
  return { text, kbps, mbps, fps };
}

// ① 图片压缩卡：尺寸紧贴 + 体积一位小数
await goSection("图片");
await goMethod("图片压缩");
await drop([widePath, smallPath]);
const compress = await stage();
scan("压缩", compress);
const dims = compress.match(/\d+×\d+/g) ?? [];
check("压缩：两张图的尺寸都紧贴写出", dims.includes("1600×900") && dims.includes("200×160"), `尺寸=[${dims.join(", ")}]`);
check("压缩：体积按 formatBytes 写（B/KB/MB + 空格）", /\d+(?:\.\d)? (?:B|KB|MB|GB)/.test(compress), (compress.match(/源[^\n]*/) ?? [""])[0]);

// ② 视频转码预检浮层：源行尺寸/帧率/码率同族
await goSection("视频");
await goMethod("视频转码");
await drop([clipA]);
await page.locator("button.precheck").first().click();
await page.waitForTimeout(900);
const sheet = await page.evaluate(() => {
  const root = document.querySelector('[data-pv="pc"]') ?? document.body;
  return root.innerText;
});
scan("预检", sheet);
const srcLine = (sheet.match(/源[^\n]*\n?[^\n]*/) ?? [""])[0];
check("预检：源行尺寸紧贴", /640×360/.test(sheet), (sheet.match(/\d+×\d+/g) ?? []).join(", "));
check("预检：源行帧率写整数 fps", /(?:^|\s)24 fps/.test(sheet), (sheet.match(/\d+(?:\.\d+)? fps/g) ?? []).join(", "));
check("预检：源行码率带单位且量级匹配", /(\d+ kbps|\d+(?:\.\d)? Mbps)/.test(sheet), srcLine.replace(/\n/g, " / "));
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// ③ 图片转 GIF：帧率写法
await goSection("图片");
await goMethod("图片转 GIF");
await drop([widePath, smallPath]);
const gif = await stage();
scan("GIF", gif);
check("GIF：帧率写成 `N fps`", /\d+ fps/.test(gif), (gif.match(/\d+(?:\.\d+)? fps/g) ?? []).join(", "));

if (process.env.MUTATE) {
  // 反证：三条老写法各塞一条独立读数，验判据而不是改 React 树（React 会把读数拆成多个文本节点）。
  await goSection("图片");
  await goMethod("图片压缩");
  await drop([widePath, smallPath]);
  const inject = async (text) => {
    await page.evaluate((t) => {
      const root = document.querySelector(".wb-stage") ?? document.body;
      root.querySelectorAll('[data-mutate="1"]').forEach((el) => el.remove());
      const host = document.createElement("span");
      host.dataset.mutate = "1";
      host.textContent = t;
      root.appendChild(host);
    }, text);
    await page.waitForTimeout(150);
    return stage();
  };

  const t1 = await inject("尺寸未知");
  check("反证：写「尺寸未知」必须红", [...t1.matchAll(UNKNOWN_WORDS)].length > 0, `未知词=${[...t1.matchAll(UNKNOWN_WORDS)].map((m) => m[0]).join(", ")}`);

  const t2 = await inject("1600 × 900");
  check("反证：尺寸带空格必须红", [...t2.matchAll(DIM_SPACED)].length > 0, `越界=${[...t2.matchAll(DIM_SPACED)].map((m) => m[0]).join(", ")}`);

  const t3 = await inject("帧率 29.970 fps");
  const fpsBad = [...t3.matchAll(FPS)].map((m) => m[1]).filter((v) => /\.\d{2,}$/.test(v));
  check("反证：帧率三位小数必须红", fpsBad.length > 0, `越界=[${fpsBad.join(", ")}]`);
}

console.log(bad === 0 ? "全部通过" : `${bad} 条失败`);
await b.close();
process.exit(bad ? 1 : 0);
