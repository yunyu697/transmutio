import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const cases = [
  ["视频", "视频转码", ["C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\演示片A.mp4"]],
  ["图片", "图片压缩", [OUT + "\\r10-视频转码.png"]],
  ["视频", "图片序列转视频", [OUT + "\\r10-视频转码.png"]],
];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
let logs = [];
page.on("console", (m) => {
  const t = m.text();
  if (/crash|error/i.test(t)) logs.push(t.slice(0, 1200));
});
page.on("pageerror", (e) => logs.push("pageerror:" + String(e.stack || e).slice(0, 900)));

for (const [group, method, paths] of cases) {
  logs = [];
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
  const target = await page.evaluate(() => {
    const r = document.querySelector(".ds-drop").getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  });
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: target },
  );
  await page.waitForTimeout(1600);
  const st = await page.evaluate(() => ({
    rootLen: document.getElementById("root").innerHTML.length,
    filled: !!document.querySelector(".dz.filled"),
    dzH: document.querySelector(".ds-drop .dz") ? Math.round(document.querySelector(".ds-drop .dz").getBoundingClientRect().height) : null,
    main: (document.querySelector("button.main")?.innerText || "").trim(),
    presets: document.querySelectorAll(".ps").length,
  }));
  console.log(`${method}\troot=${st.rootLen}\tfilled=${st.filled}\tdzH=${st.dzH}\t预设=${st.presets}\t主「${st.main}」`);
  if (logs.length) console.log("   LOG:", logs.join("\n   ").slice(0, 900));
}
await b.close();
process.exit(0);
