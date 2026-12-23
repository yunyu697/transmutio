/**
 * 探针 31：时长读数也只有一种写法（U-90）。
 *
 * 上一轮（U-89）把尺寸/码率/帧率收进 `src/lib/measure.ts`，但时长这一项只做到「卡片内统一」——
 * 组件层还在从 design-tokens 直连 `formatDuration`（时间码），于是同一个 3.63 s 的片
 * 在卡片里是 `3.6 s`、在任务行和音频截取注脚里是 `0:04`。本轮把直连全部退到 `dur` / `timecode`，
 * 并加了执行侧门禁 `scripts/check-measure-imports.mjs`（挂在 npm run build 上）。
 *
 * 分两段：
 *   A 纯函数段：esbuild 打 `measure.ts`，验 `dur` 的档位边界与 `durFamily` 的同族规则
 *     （≥60 s 的句子整体回到时间码，`42 s + 1:08 + 25 s` 这种混族写法不许出现）。
 *   B 实机段：屏幕外起的官方包，在四屏里扫注脚与任务行：
 *     ① 短时长（<60 s）不写时间码：`共 0:30` / `最长 0:06` / `原长 0:08` 都算越界
 *     ② 时长不带两位小数（`3.63 s`）、不带尾随 `.0`（`5.0 s`）
 *     ③ 一句「段相加」里单位同族：要么全 `s`，要么全 `m:ss`
 *     ④ 「不知道」仍只写 `—`
 *
 * 用法：node design/audit/probe31-dur.mjs <片A.mp4> <声A.m4a>
 *      MUTATE=1 反证：塞 `共 0:06`、`3.63 s`、`5.0 s` 三条，判据各自必须红。
 */
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const [clipA, clipAudio] = process.argv.slice(2);
if (!clipA || !clipAudio) {
  console.error("用法：node probe31-dur.mjs <片A.mp4> <声A.m4a>");
  process.exit(2);
}

let bad = 0;
const check = (name, ok, detail = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  —  ${detail}` : ""}`);
};

/* ---------- A 纯函数段 ---------- */
const bundle = join(tmpdir(), `transmutio-measure31-${Date.now()}.mjs`);
execFileSync(
  process.execPath,
  ["node_modules/esbuild/bin/esbuild", "--bundle", "--format=esm", `--outfile=${bundle}`, "src/lib/measure.ts"],
  { stdio: "pipe" },
);
const M = await import(pathToFileURL(bundle).href);

check("A1 不足 1 秒走整毫秒", M.dur(0.4) === "400 ms", M.dur(0.4));
check("A2 0.999 秒仍是毫秒", M.dur(0.999) === "999 ms", M.dur(0.999));
check("A3 满 1 秒不再写毫秒", M.dur(1) === "1 s", M.dur(1));
check("A4 一位小数、整数不带尾随 .0", M.dur(3.63) === "3.6 s" && M.dur(5) === "5 s", `${M.dur(3.63)} / ${M.dur(5)}`);
check("A5 25.2 秒保留一位小数", M.dur(25.2) === "25.2 s", M.dur(25.2));
check("A6 满 60 秒回到时间码", M.dur(65.4) === "1:05", M.dur(65.4));
check("A7 59.96 秒四舍五入进 1:00", M.dur(59.96) === "1:00", M.dur(59.96));
check("A8 600 秒以上不带小数位", M.dur(605) === "10:05", M.dur(605));
check("A9 未知/非正值不写时间码", M.dur(null) === "0 s" && M.dur(-2) === "0 s" && M.dur(Number.NaN) === "0 s", `${M.dur(null)} / ${M.dur(-2)} / ${M.dur(Number.NaN)}`);

check("A10 同族：参照 ≥60 秒时整句回时间码", M.durFamily(135, 42) === "0:42", M.durFamily(135, 42));
check("A11 同族：参照 <60 秒时写秒", M.durFamily(42, 42) === "42 s", M.durFamily(42, 42));
check("A12 同族：参照 ≥60 秒的差值也写时间码", M.durFamily(135, 25) === "0:25", M.durFamily(135, 25));
check("A13 同族：参照缺失时按短时长处理", M.durFamily(null, 8) === "8 s", M.durFamily(null, 8));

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

// 短时长被写成时间码：`共 0:30`、`最长 0:06`、`原长 0:08`、`源 0:42`
const SHORT_AS_TIMECODE = /(?:共|最长|原长|合计|源|时长|成片)[^0-9\n]{0,3}0:0\d/g;
const TWO_DECIMALS = /\d+\.\d{2,} s/g;
const TAIL_ZERO = /\d+\.0 s/g;
const UNKNOWN_WORDS = /尺寸未知|体积未知|时长未知|码率未知|帧率未知|画幅未知|宽高未知/g;

function scan(label, text) {
  const short = [...text.matchAll(SHORT_AS_TIMECODE)].map((m) => m[0]);
  check(`${label}：短时长不写时间码`, short.length === 0, `越界=[${short.join(", ")}]`);

  const twoDec = [...text.matchAll(TWO_DECIMALS)].map((m) => m[0]);
  check(`${label}：时长至多一位小数`, twoDec.length === 0, `越界=[${twoDec.join(", ")}]`);

  const tail = [...text.matchAll(TAIL_ZERO)].map((m) => m[0]);
  check(`${label}：不带尾随 .0`, tail.length === 0, `越界=[${tail.join(", ")}]`);

  const unknown = [...text.matchAll(UNKNOWN_WORDS)].map((m) => m[0]);
  check(`${label}：不知道只写 —`, unknown.length === 0, `未知词=[${unknown.join(", ")}]`);

  // 段相加同族：一行里不许同时出现 `N s` 与 `m:ss`
  const sumLines = text.split("\n").filter((l) => l.includes("段相加"));
  const mixed = sumLines.filter((l) => /\d+ s/.test(l) && /\d+:\d\d/.test(l));
  check(`${label}：段相加单位同族`, mixed.length === 0, mixed.length ? mixed.join(" | ") : sumLines.join(" | "));
  return text;
}

// ① 视频分割：`最长 6 s` 而不是 `最长 0:06`
await goSection("视频");
await goMethod("视频分割");
await drop([clipA]);
const split = await stage();
scan("分割", split);
check("分割：最长段写成秒", /最长 \d+(?:\.\d)? s/.test(split), (split.match(/最长[^\n]{0,20}/) ?? [""])[0]);

// ② 音频截取：`共 X s · 源 8 s`
await goSection("音频");
await goMethod("音频截取");
await drop([clipAudio]);
const trim = await stage();
scan("截取", trim);
check(
  "截取：注脚给秒数",
  /(?:共|超出源时长) \d+(?:\.\d)? s/.test(trim) && !/源 \d+:\d\d/.test(trim),
  (trim.match(/[^\n]*(?:共|超出源时长)[^\n]*/) ?? [""])[0],
);

// ③ 变速：`原长 8 s` / `1.5× · 5.3 s`
await goMethod("变速");
await drop([clipAudio]);
const speed = await stage();
scan("变速", speed);
check("变速：原长写秒", /原长 \d+(?:\.\d)? s/.test(speed), (speed.match(/原长[^\n]{0,24}/) ?? [""])[0]);

// ④ 音频合并：`N 段相加 · 6 s + 8 s = 14 s`（同族全 s）
await goMethod("音频合并");
await drop([clipA, clipAudio]);
const merge = await stage();
scan("合并", merge);
const sumLine = (merge.match(/[^\n]*段相加[^\n]*/) ?? [""])[0];
check("合并：段相加给出合计", /= \d+(?:\.\d)?(?: s|:\d\d)/.test(sumLine), sumLine);

if (process.env.MUTATE) {
  await goSection("音频");
  await goMethod("音频截取");
  await drop([clipAudio]);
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

  const t1 = await inject("共 0:06 · 源 8 s");
  check("反证：短时长写成时间码必须红", [...t1.matchAll(SHORT_AS_TIMECODE)].length > 0, `越界=${[...t1.matchAll(SHORT_AS_TIMECODE)].map((m) => m[0]).join(", ")}`);

  const t2 = await inject("共 3.63 s");
  check("反证：两位小数必须红", [...t2.matchAll(TWO_DECIMALS)].length > 0, `越界=${[...t2.matchAll(TWO_DECIMALS)].map((m) => m[0]).join(", ")}`);

  const t3 = await inject("原长 5.0 s");
  check("反证：尾随 .0 必须红", [...t3.matchAll(TAIL_ZERO)].length > 0, `越界=${[...t3.matchAll(TAIL_ZERO)].map((m) => m[0]).join(", ")}`);
}

console.log(bad === 0 ? "全部通过" : `${bad} 条失败`);
await b.close();
process.exit(bad ? 1 : 0);
