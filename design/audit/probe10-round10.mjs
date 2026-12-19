/**
 * 第六轮修复的实机验收（U-37 有文件态收窄条 / U-40 序列有了预设 / U-42 拖不带编号的图不再白屏）。
 * 投递走 Tauri 真实拖放通道（tauri://drag-drop → shared.tsx 的 windowDropBridge → routeDrop），
 * 和真人把文件拖进窗口是同一条路径。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const M = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const S = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\seq\\";
const A = OUT + "\\";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const res = [];

async function open(group, method) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(600);
}

async function dropAtZone(index, paths) {
  const pos = await page.evaluate((i) => {
    const zones = [...document.querySelectorAll(".ds-drop")];
    const el = zones[i] || zones[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  }, index);
  if (!pos) return "no-zone";
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: pos },
  );
  return "ok";
}

const snap = () =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const zones = [...document.querySelectorAll(".ds-drop")];
    const dzs = zones.flatMap((z) => [...z.querySelectorAll(".dz")]);
    return {
      rootLen: document.getElementById("root").innerHTML.length,
      zones: zones.length,
      zoneH: zones.map((z) => Math.round(z.getBoundingClientRect().height)),
      dzH: dzs.map((d) => Math.round(d.getBoundingClientRect().height)),
      dzFilled: dzs.map((d) => d.classList.contains("filled")),
      dzText: dzs.map((d) => clean(d.innerText).slice(0, 30)),
      filledAll: dzs.length > 0 && dzs.every((d) => d.classList.contains("filled")),
      main: clean(document.querySelector("button.main")?.innerText),
      presets: document.querySelectorAll(".ps").length,
      problems: [...document.querySelectorAll(".seq-prob, .prob, .plan-problem")].map((e) => clean(e.innerText)).slice(0, 2),
      cardText: clean(document.querySelector(".seq-card, .plan")?.innerText).slice(0, 80),
      crashPanel: !!document.querySelector(".crash-panel"),
      emptyBigText: dzs.some((d) => !d.classList.contains("filled") && /^拖.*到这里/.test(clean(d.querySelector("b")?.innerText))),
    };
  });

async function shot(name) {
  const p = `${OUT}/r10x-${name}.png`;
  await page.screenshot({ path: p });
  return p;
}

// 1) U-37：三屏常规文件，投放区应变窄条
const cases = [
  ["视频", "视频转码", [[0, [M + "演示片A.mp4", M + "演示片B.mp4"]]], "视频转码"],
  ["图片", "图片压缩", [[0, [A + "r10-视频转码.png"]]], "图片压缩"],
  ["音频", "音频合并", [[0, [M + "旁白.mp3"]]], "音频合并"],
];
for (const [g, m, drops, label] of cases) {
  await open(g, m);
  const before = await snap();
  for (const [i, paths] of drops) await dropAtZone(i, paths);
  await page.waitForTimeout(1500);
  const after = await snap();
  res.push({ label, before, after, shot: await shot(label) });
}

// 2) U-40 + U-37：序列屏，编号帧；再看预设与序列卡
await open("视频", "图片序列转视频");
const seqBefore = await snap();
await dropAtZone(0, [S + "frame0001.png", S + "frame0002.png"]);
await page.waitForTimeout(1600);
const seqAfter = await snap();
res.push({ label: "图片序列转视频·编号帧", before: seqBefore, after: seqAfter, shot: await shot("图片序列转视频") });

// 3) U-42：序列屏，拖一个不带编号的图 —— 旧版这里整窗白屏
await open("视频", "图片序列转视频");
await dropAtZone(0, [A + "r10-视频转码.png"]);
await page.waitForTimeout(1600);
const bad = await snap();
res.push({ label: "图片序列转视频·无编号", after: bad, shot: await shot("图片序列转视频-无编号") });

// 4) 音视频混流：视频投第一个区、音频投第二个区
await open("视频", "音视频混流");
const muxBefore = await snap();
await dropAtZone(0, [M + "演示片A.mp4"]);
await page.waitForTimeout(1200);
await dropAtZone(1, [M + "旁白.mp3"]);
await page.waitForTimeout(1500);
const muxAfter = await snap();
res.push({ label: "音视频混流", before: muxBefore, after: muxAfter, shot: await shot("音视频混流") });

fs.writeFileSync(`${OUT}/round10-fix-verify.json`, JSON.stringify(res, null, 1), "utf8");
for (const r of res) {
  const a = r.after || {};
  console.log(
    `${r.label}\troot=${a.rootLen}\t区=${a.zones} 高${JSON.stringify(a.zoneH)}\tdz${JSON.stringify(a.dzH)} filled${JSON.stringify(a.dzFilled)}\t空态大块还在=${a.emptyBigText}\t预设=${a.presets}\t主「${a.main}」\t${a.crashPanel ? "出兜底卡" : "未白屏"}`,
  );
  if (a.dzText) console.log(`   条文案：${a.dzText.join(" | ")}`);
  if (a.problems?.length) console.log(`   问题文案：${a.problems.join(" / ")}`);
  if (a.cardText) console.log(`   卡面：${a.cardText}`);
}
await b.close();
process.exit(0);
