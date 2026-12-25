/* 批 N 交付原图（机侧）：设置页无副行 + 主界面状态栏版本
 *
 * 两张都是屏幕外窗口的 CDP 截图——窗口本身在 -8000,-8000，不占前台、不出现在桌面。
 * 用法：node design/audit/probe63-shots.mjs --out <目录前缀>（生成 <前缀>-settings.png / <前缀>-app.png）
 */
import { chromium } from "playwright-core";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const out = argOf("--out") || "samples/n194";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(2200);

/* 主界面：图片批量转换（空态，最干净的一屏） */
await page.evaluate(() => {
  const group = [...document.querySelectorAll(".sidenav .side-group:first-child .grow")].find((el) => el.textContent.trim() === "图片");
  group?.click();
});
await page.waitForTimeout(260);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".sidenav .side-method")].find((el) => el.textContent.trim() === "图片批量转换");
  btn?.click();
});
await page.waitForTimeout(360);
await page.screenshot({ path: `${out}-app.png` });

/* 设置弹窗：任务与输出（本轮删副行的现场之一） */
await page.click('.ibtn[aria-label="设置"], .ibtn[title="设置"]');
await page.waitForTimeout(420);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-nav button")].find((el) => el.textContent.trim() === "任务与输出");
  btn?.click();
});
await page.waitForTimeout(320);
const meta = await page.evaluate(() => {
  const head = document.querySelector(".settings-pane-head");
  const title = document.querySelector(".settings-pane-title h2");
  const modal = document.querySelector(".settings-modal");
  const rect = modal?.getBoundingClientRect();
  return {
    title: title ? title.textContent.trim() : "",
    // 标题区里除 h2 与问号之外还有几块文字（本轮判据：必须 0）
    extra: head ? [...head.querySelectorAll("p, .sub, .note, small")].length : -1,
    help: head ? head.querySelectorAll(".help").length : -1,
    modal: rect ? `${Math.round(rect.width)}x${Math.round(rect.height)}` : "",
    screenX: Math.round(window.screenX),
  };
});
await page.screenshot({ path: `${out}-settings.png` });
console.log(
  `settings title=${meta.title} 副行块=${meta.extra} 问号=${meta.help} modal=${meta.modal} screenX=${meta.screenX}`,
);
await b.close();
