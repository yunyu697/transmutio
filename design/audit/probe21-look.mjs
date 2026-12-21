/* 第二十一轮取证（只截图，不做断言）：主界面 / 方法面板 / 设置两组 / 队列态 / 窄窗。
 * 用法：node design/audit/probe21-look.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222（屏幕外、不抢前台）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = (process.env.TEMP || "/tmp") + (process.env.LOOK_DIR || "\\sums112\\look\\");
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const shot = async (name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + name });
  console.log("shot " + name);
};

const click = async (sel) => {
  const ok = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    el.click();
    return true;
  }, sel);
  await page.waitForTimeout(600);
  return ok;
};

// 1) 主界面空态（视频转码默认）
await shot("a-main-empty.png");

// 2) 一个方法面板：视频转码分组下的第一个方法
const picked = await page.evaluate(() => {
  const g = document.querySelector("button.grow");
  g?.click();
  return !!g;
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  const m = document.querySelector("button.side-method");
  m?.click();
});
await shot("b-method-video.png");

// 3) 音频 / 图片各一个方法
await page.evaluate(() => {
  const gs = [...document.querySelectorAll("button.grow")];
  gs[1]?.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector("button.side-method")?.click());
await shot("c-method-audio.png");

await page.evaluate(() => {
  const gs = [...document.querySelectorAll("button.grow")];
  gs[2]?.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector("button.side-method")?.click());
await shot("d-method-image.png");

// 4) 设置：外观与语言 / 诊断与更新
await click('.ibtn[title="设置"]');
await shot("e-settings-appearance.png");
await page.evaluate(() => {
  const items = [...document.querySelectorAll(".setn, .set-nav button, .dlg button")];
  const t = items.find((x) => x.innerText.trim().startsWith("诊断与更新"));
  t?.click();
});
await shot("f-settings-diag.png");
await page.evaluate(() => {
  const items = [...document.querySelectorAll(".setn, .set-nav button, .dlg button")];
  const t = items.find((x) => x.innerText.trim().startsWith("关于"));
  t?.click();
});
await shot("g-settings-about.png");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 5) 队列态
await page.evaluate(() => document.querySelector(".qpill")?.click());
await shot("h-queue.png");

// 6) 窄窗
const session = await page.context().newCDPSession(page);
await session.send("Emulation.setDeviceMetricsOverride", { width: 1014, height: 650, deviceScaleFactor: 2, mobile: false });
await shot("i-narrow.png");
await session.send("Emulation.clearDeviceMetricsOverride");
await page.waitForTimeout(300);

console.log("截图目录 " + OUT);
await b.close();
