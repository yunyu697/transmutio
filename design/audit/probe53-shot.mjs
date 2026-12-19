import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);
await page.evaluate(() => document.querySelector('button[aria-label="设置"]')?.click());
await page.waitForTimeout(700);
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button")].find((e) => /关于/.test(e.innerText));
  g?.click();
});
await page.waitForTimeout(600);
await page.screenshot({ path: OUT + "/v153-about.png" });
console.log("SHOT ok");
await b.close();
