import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
const open = async (g, m) => {
  await p.evaluate((g) => { const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g); if (el) el.click(); }, g);
  await p.waitForTimeout(260);
  await p.evaluate((m) => { const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m); if (el) el.click(); }, m);
  await p.waitForTimeout(600);
};
await open("视频", "视频转码");
await p.evaluate(() => { const c = [...document.querySelectorAll(".ps")].find((e) => !e.classList.contains("on")); if (c) c.click(); });
await p.waitForTimeout(2600);
await p.screenshot({ path: `${OUT}/r8-screen-videotranscode.png` });
const s = await p.evaluate(() => ({
  sw: document.querySelector(".add .sw")?.innerText.replace(/\s+/g, " ").trim(),
  swx: document.querySelectorAll(".sw .swx").length,
  selects: document.querySelectorAll(".sw select").length,
  chipsOn: document.querySelector(".ps.on")?.innerText.replace(/\s+/g, " ").trim(),
}));
console.log("VIDEO", JSON.stringify(s));
await open("视频", "图片序列转视频");
await p.waitForTimeout(600);
await p.screenshot({ path: `${OUT}/r8-screen-seq.png` });
console.log("SEQ-OK");
await b.close(); process.exit(0);
