/**
 * 第十八轮取证：设置·诊断与更新（用户截图那一屏）+ 侧栏收起态，确认选中项没有左竖条
 * 用法：node design/audit/probe18-shot.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";

const OUT = process.env.TEMP + "\\sums152\\shots18\\";
import { mkdirSync } from "node:fs";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

await page.evaluate(() => {
  const el = document.querySelector('.sibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(700);
await page.evaluate(() => {
  const nav = [...document.querySelectorAll(".settings-nav button")];
  nav.find((x) => /诊断与更新/.test(x.innerText))?.click();
});
await page.waitForTimeout(500);
// 取静息态：焦点环是另一条线索（2px outline），这里要证的是「没有左竖条」
await page.evaluate(() => document.activeElement?.blur());
await page.waitForTimeout(200);
const s1 = await page.evaluate(() => {
  const on = document.querySelector(".settings-nav button.on");
  const cs = on ? getComputedStyle(on) : null;
  return {
    label: on?.innerText?.trim(),
    shadow: cs?.boxShadow,
    bg: cs?.backgroundColor,
    borderLeft: cs ? `${cs.borderLeftWidth} ${cs.borderLeftStyle}` : null,
  };
});
await page.screenshot({ path: OUT + "r18-settings-nav.png" });
console.log(`[shot1] ${JSON.stringify(s1)}`);

await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title*="侧栏"], .ibtn[aria-label*="侧栏"]');
  btn?.click();
});
await page.waitForTimeout(600);
const s2 = await page.evaluate(() => {
  const act = document.querySelector(".railbtn.active");
  const cs = act ? getComputedStyle(act) : null;
  return { rail: !!act, shadow: cs?.boxShadow, bg: cs?.backgroundColor, color: cs?.color };
});
await page.screenshot({ path: OUT + "r18-rail.png" });
console.log(`[shot2] ${JSON.stringify(s2)}`);

await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title*="侧栏"], .ibtn[aria-label*="侧栏"]');
  btn?.click();
});
await page.waitForTimeout(400);
console.log(`out=${OUT}`);
await b.close();
