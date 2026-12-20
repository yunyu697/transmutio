/* 第十九轮取证：问号气泡展开态、顶栏齿轮开设置弹窗。
 * 只截图 + 打印读数，不做门禁断言（断言在 probe19-shot / probe19-veil / probe18-linebar）。
 * 用法：node design/audit/probe19-help-shot.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.TEMP + "\\sums152\\shots19\\";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

// 应用记得上次方法，先显式回到「视频 · 转码与压缩」的空态。
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  if (g) g.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (m) m.click();
});
await page.waitForTimeout(700);

// H1 问号点开：一句操作语还在，解释在气泡里向上展开。
await page.evaluate(() => document.querySelector(".wb-tip .help-q")?.click());
await page.waitForTimeout(400);
const h1 = await page.evaluate(() => {
  const tip = document.querySelector(".wb-tip");
  const body = tip?.querySelector(".help-body");
  const q = tip?.querySelector(".help-q");
  const r = body?.getBoundingClientRect();
  return {
    on: Boolean(tip?.querySelector(".help.on")),
    expanded: q?.getAttribute("aria-expanded"),
    bodyH: r ? Math.round(r.height) : -1,
    bodyW: r ? Math.round(r.width) : -1,
    inViewport: r ? r.top >= 0 && r.left >= 0 : false,
  };
});
console.log("H1 问号展开", JSON.stringify(h1));
await page.screenshot({ path: OUT + "r19-help-open.png" });

// H2 点外收起：气泡高度回到 0。
await page.mouse.click(900, 620);
await page.waitForTimeout(400);
const h2 = await page.evaluate(() => {
  const body = document.querySelector(".wb-tip .help-body");
  return { bodyH: body ? Math.round(body.getBoundingClientRect().height) : -1 };
});
console.log("H2 点外收起", JSON.stringify(h2));

// H3 顶栏齿轮开设置弹窗（左栏底栏已删，这是唯一入口）。
await page.evaluate(() => document.querySelector('.ibtn[title="设置"]')?.click());
await page.waitForTimeout(700);
const h3 = await page.evaluate(() => {
  const nav = document.querySelector(".settings-nav");
  const on = nav?.querySelector("button.on");
  return {
    open: Boolean(nav),
    groups: nav ? nav.querySelectorAll("button").length : 0,
    on: on ? on.innerText.trim() : null,
    sideFoot: document.querySelectorAll(".side-foot, .rail-foot, .iconrow").length,
  };
});
console.log("H3 顶栏齿轮→设置", JSON.stringify(h3));
await page.screenshot({ path: OUT + "r19-settings-top.png" });

console.log("截图 r19-help-open.png / r19-settings-top.png");
await b.close();
