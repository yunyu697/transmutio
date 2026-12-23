/**
 * 探针 29：时长只有一种写法（U-88）。
 *
 * 断言方式：不按组件写死期望串，把五屏里所有「时长」抓出来按四条判据逐个验：
 *   ① 秒不得两位小数（`0.50 s` 这种）
 *   ② 数字与单位之间必须有空格（`3s` 红、`3 s` 绿）
 *   ③ 毫秒必须是整数（`12.5 ms` 红）
 *   ④ 一位小数不得是尾随 `.0`（`8.0 s` 红、`8 s` 绿）；满 60 秒必须回时间码（`75 s` 红、`1:15` 绿）
 * 再加两条时间码判据：
 *   ⑤ 时间码秒位必须两位、小数至多一位（`0:4.5` 红）——抽帧的时间点带一位小数
 *   ⑥ 绝对时长四舍五入到整秒：3.63 s 的片要写 `0:04`，不是 `0:03`
 * 以及「不知道」与「零」不混：没时长的文件给 `—`，0 秒的时间点给 `0:00.0`。
 *
 * 用法：node design/audit/probe29-dur.mjs <wide.png> <small.png> <片A.mp4> <片B.mp4>
 *      MUTATE=1 反证：把 `0.4 s` 塞成 `0.40 s`、把 `8 s` 塞成 `8s`，两条必须红。
 */
import { chromium } from "playwright-core";

const [widePath, smallPath, clipA, clipB] = process.argv.slice(2);
if (!widePath || !smallPath || !clipA || !clipB) {
  console.error("用法：node probe29-dur.mjs <wide.png> <small.png> <片A.mp4> <片B.mp4>");
  process.exit(2);
}

let bad = 0;
const check = (name, ok, detail = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  —  ${detail}` : ""}`);
};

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

// 带单位的时长读数：`0.4 s` / `8 s` / `500 ms`
const SEC = /(\d+(?:\.\d+)?)\s*s\b(?!\w)/g;
const MS = /(\d+(?:\.\d+)?)\s*ms\b/g;
const TC = /\b\d{1,3}:\d{2}(?:\.\d)?(?![\d:])/g; // 只认 m:ss / h:mm:ss；16:9 这种画幅比不算时间码

function scan(label, text) {
  const secs = [...text.matchAll(SEC)].map((m) => m[1]);
  const mss = [...text.matchAll(MS)].map((m) => m[1]);
  const tcs = [...text.matchAll(TC)].map((m) => m[0]);

  const twoDp = secs.filter((v) => /\.\d{2,}$/.test(v));
  check(`${label}：秒不出现两位小数`, twoDp.length === 0, `s=[${secs.join(", ")}] 越界=[${twoDp.join(", ")}]`);

  const stuck = [...text.matchAll(/(?<![\d.])(\d+)s\b(?![a-z])/g)].map((m) => m[0]);
  check(`${label}：数字与 s 之间有空格`, stuck.length === 0, `贴连=[${stuck.join(", ")}]`);

  const msFloat = mss.filter((v) => v.includes("."));
  check(`${label}：毫秒是整数`, msFloat.length === 0, `ms=[${mss.join(", ")}] 越界=[${msFloat.join(", ")}]`);

  const trailingZero = secs.filter((v) => v.endsWith(".0"));
  check(`${label}：秒不带尾随 .0`, trailingZero.length === 0, `越界=[${trailingZero.join(", ")}]`);

  const overMinute = secs.filter((v) => Number(v) >= 60);
  check(`${label}：满 60 秒回到时间码`, overMinute.length === 0, `越界=[${overMinute.join(", ")}]`);

  const tcBad = tcs.filter((v) => {
    const [mm, rest] = v.split(":");
    const sec = rest.split(".")[0];
    const dec = rest.split(".")[1] ?? "";
    return sec.length !== 2 || dec.length > 1;
  });
  check(`${label}：时间码秒位两位、小数至多一位`, tcBad.length === 0, `时间码=[${tcs.join(", ")}] 越界=[${tcBad.join(", ")}]`);
  return { text, secs, mss, tcs };
}

// ① 图片转 GIF：每帧停留、一遍、循环遍数
await goSection("图片");
await goMethod("图片转 GIF");
await drop([widePath, smallPath]);
const gif = await stage();
const gifScan = scan("GIF", gif);
check("GIF：每帧与一遍用同一族写法（秒或毫秒，不混两位小数）", /每帧 \d+(?:\.\d)? (?:s|ms)/.test(gif), (gif.match(/每帧[^\n]*/) ?? [""])[0]);
check("GIF：循环遍数带时长（或明说无限）", /共 \d+ 遍 · \d+(?:\.\d)? (?:s|ms)/.test(gif) || /循环 0（无限）/.test(gif), (gif.match(/循环[^\n]*/) ?? [""])[0]);

// ② 图片序列转视频：序列卡总长
await goSection("视频");
await goMethod("图片序列转视频");
await drop([widePath, smallPath]);
const seq = await stage();
scan("序列", seq);
check("序列：总长走同一族写法", /\d+ 张 · \d+(?:\.\d)? (?:s|ms)/.test(seq), (seq.match(/\d+ 张[^\n]*/) ?? [""])[0]);

// ③ 视频转图片序列：抽帧时间点带一位小数时间码
await goMethod("视频转图片序列");
await drop([clipA]);
const frames = await stage();
scan("抽帧", frames);
const points = frames.match(/\b\d+:\d{2}\.\d\b/g) ?? [];
check("抽帧：时间点是带一位小数的时间码", points.length >= 3, `时间点=[${points.join(", ")}]`);
check("抽帧：第一个时间点写 0:00.x，不写 —", /0:00\.\d/.test(frames), (frames.match(/0:0\d\.\d/) ?? [""])[0]);

// ④ 视频转码：3.63 秒的片四舍五入成 0:04
await goMethod("视频转码");
await drop([clipB]);
const trans = await stage();
scan("转码", trans);
check("转码：3.63 s 四舍五入写 0:04（不是 0:03）", /0:04/.test(trans) && !/0:03/.test(trans), (trans.match(/0:0\d/g) ?? []).join(", "));

// ⑤ 视频合并：合计时长与每段时长同族
await goMethod("视频合并");
await drop([clipA, clipB]);
const merge = await stage();
scan("合并", merge);
check("合并：9.63 s 合计写 0:10", /0:10/.test(merge), (merge.match(/0:\d\d/g) ?? []).join(", "));

if (process.env.MUTATE) {
  // 反证：把老写法（两位小数秒、数字贴单位）塞回画面，两条判据必须自己红。
  // React 把「每帧」「100 ms」拆成多个文本节点，所以这里插入一条独立的坏读数，验的是判据而不是改 React 树。
  await goSection("图片");
  await goMethod("图片转 GIF");
  await drop([widePath, smallPath]);
  const m1 = await page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    if (!root) return "no-root";
    const host = document.createElement("span");
    host.textContent = "每帧 0.40 s";
    root.appendChild(host);
    return "two-dp-ok";
  });
  const t1 = await stage();
  const bad1 = [...t1.matchAll(SEC)].map((m) => m[1]).filter((v) => /\.\d{2,}$/.test(v));
  check("反证：秒改成两位小数必须红", bad1.length > 0, `[mutate] ${m1} 越界=[${bad1.join(", ")}]`);

  await goSection("视频");
  await goMethod("图片序列转视频");
  await drop([widePath, smallPath]);
  const m2 = await page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    if (!root) return "no-root";
    const host = document.createElement("span");
    host.textContent = "时长 8s";
    root.appendChild(host);
    return "stuck-ok";
  });
  const t2 = await stage();
  const bad2 = [...t2.matchAll(/(?<![\d.])(\d+)s\b(?![a-z])/g)].map((m) => m[0]);
  check("反证：数字与 s 贴连必须红", bad2.length > 0, `[mutate] ${m2} 贴连=[${bad2.join(", ")}]`);
}

console.log(bad === 0 ? "全部通过" : `${bad} 条失败`);
await b.close();
process.exit(bad ? 1 : 0);
