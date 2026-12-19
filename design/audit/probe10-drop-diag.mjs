import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
page.on("console", (m) => console.log(`[console:${m.type()}]`, m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 500)));

await page.reload({ waitUntil: "domcontentloaded" });
await page.evaluate(() => {
  window.__errs = [];
  window.addEventListener("error", (e) => window.__errs.push(String(e.message) + " @" + (e.filename || "") + ":" + e.lineno));
  window.addEventListener("unhandledrejection", (e) => window.__errs.push("rej:" + String(e.reason)));
});
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  if (el) el.click();
});
await page.waitForTimeout(260);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "图片序列转视频");
  if (el) el.click();
});
await page.waitForTimeout(600);

const target = await page.evaluate(() => {
  const r = document.querySelector(".ds-drop").getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
});
console.log("target", JSON.stringify(target));

const res = await page.evaluate(async (position) => {
  try {
    await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "tauri://drag-drop",
      payload: { type: "drop", paths: ["C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\audit\\r10-视频转码.png"], position },
    });
    return "ok";
  } catch (e) {
    return "err:" + String(e);
  }
}, target);
console.log("emit", res);
await page.waitForTimeout(1500);
console.log("state", JSON.stringify(await page.evaluate(() => ({
  rootLen: document.getElementById("root").innerHTML.length,
  errs: window.__errs,
  body: document.body.innerText.slice(0, 80).replace(/\s+/g, " "),
}))));
await page.screenshot({ path: `${OUT}/diag-drop.png` });
await b.close();
process.exit(0);
