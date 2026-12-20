/**
 * 第十六轮取证：两张原图（不给对照板）。
 *   1) 设置弹窗打开、键盘焦点在左侧导航某一项上（焦点环可见）
 *   2) 主界面、键盘 Tab 走到方法列表第一项（焦点环可见）
 * 用法：node design/audit/probe16-shot.mjs
 * 依赖：应用已由 launch-behind.ps1 起在 9222（不抢前台）。
 */
import { chromium } from "playwright-core";

const OUT = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\shots16\\";
import fs from "node:fs";
fs.mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2800);

// 1) 设置弹窗 + 焦点环
await page.evaluate(() => {
  const el = document.querySelector('.side-foot .sibtn[title="设置"]') || document.querySelector('.sibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(800);
for (let i = 0; i < 3; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(120);
}
await page.screenshot({ path: OUT + "r16-settings-focus.png" });

// 2) Esc 关闭 → 焦点回到设置按钮（一并取证），再 Tab 到方法列表
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
const restored = await page.evaluate(() => {
  const el = document.activeElement;
  return { title: el?.getAttribute("title"), isSettings: !!(el && el.matches?.('.sibtn[title="设置"]')) };
});
for (let i = 0; i < 7; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(110);
}
const focused = await page.evaluate(() => {
  const el = document.activeElement;
  return { label: (el?.innerText || "").trim().split("\n")[0], cls: el?.className?.toString() };
});
await page.screenshot({ path: OUT + "r16-main-focus.png" });

console.log(JSON.stringify({ restored, focused, out: OUT }, null, 2));
process.exit(restored.isSettings && focused.cls?.includes("side-method") ? 0 : 1);
