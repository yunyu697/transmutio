import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

// 视频转码：参数栏上部（场景区）+ 输入框行
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (el) el.click();
});
await page.waitForTimeout(350);

const insp = await page.evaluate(() => {
  const aside = document.querySelector(".inspector, aside");
  if (!aside) return null;
  const r = aside.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
});
if (insp) {
  await page.screenshot({ path: `${OUT}/clip-inspector-top.png`, clip: { x: insp.x, y: insp.y, width: insp.w, height: 300 } });
}

const numBox = await page.evaluate(() => {
  const el = document.querySelector("input[type=number]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
});
if (numBox) {
  await page.screenshot({
    path: `${OUT}/clip-input-tight.png`,
    clip: { x: Math.max(0, numBox.x - 210), y: Math.max(0, numBox.y - 34), width: 360, height: 130 },
  });
}

// 音频合并：组标题与首字段贴死
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "音频");
  if (g) g.click();
});
await page.waitForTimeout(260);
await page.evaluate(() => {
  const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "音频合并");
  if (m) m.click();
});
await page.waitForTimeout(350);
const insp2 = await page.evaluate(() => {
  const aside = document.querySelector(".inspector, aside");
  if (!aside) return null;
  const r = aside.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
});
if (insp2) {
  await page.screenshot({ path: `${OUT}/clip-audio-groups.png`, clip: { x: insp2.x, y: insp2.y, width: insp2.w, height: 420 } });
}

console.log(JSON.stringify({ insp, numBox, insp2 }));
await b.close();
process.exit(0);
