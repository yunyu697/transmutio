/**
 * 1.5.4 出包后收尾：读「关于」里的版本号，再把用户配色恢复成暖砂 + brand。
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);

// 关于里的版本号
await page.evaluate(() => document.querySelector('button[aria-label="设置"]')?.click());
await page.waitForTimeout(600);
await page.evaluate(() => {
  const g = [...document.querySelectorAll(".settings-nav button, .set-nav button, button")].find((e) =>
    /关于/.test(e.innerText),
  );
  g?.click();
});
await page.waitForTimeout(500);
const about = await page.evaluate(() => {
  const txt = document.querySelector(".settings-backdrop")?.innerText || "";
  return {
    verLine: (txt.match(/v?\d+\.\d+\.\d+/g) || []).slice(0, 3),
    hasVersion: /1\.5\.4/.test(txt),
  };
});
console.log("ABOUT", JSON.stringify(about));

// 回外观，恢复暖砂
await page.evaluate(() => {
  const g = [...document.querySelectorAll(".settings-nav button, .set-nav button, button")].find((e) =>
    /外观/.test(e.innerText),
  );
  g?.click();
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  const card = [...document.querySelectorAll(".palette")].find((e) => /暖砂/.test(e.innerText));
  card?.click();
});
await page.waitForTimeout(900);
await page.evaluate(() => {
  const close = [...document.querySelectorAll(".settings-backdrop button")].find((e) =>
    /完成|关闭|好/.test(e.innerText),
  );
  close?.click();
});
await page.waitForTimeout(700);
const state = await page.evaluate(() => ({
  palette: document.documentElement.dataset.palette,
  skin: document.documentElement.dataset.skin,
  theme: document.documentElement.dataset.theme,
  bg: getComputedStyle(document.documentElement).getPropertyValue("--ff-bg").trim(),
}));
console.log("STATE", JSON.stringify(state));
await b.close();

