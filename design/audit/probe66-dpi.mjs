/* 诊断：应用自己怎么看自己的窗口（逻辑坐标 vs 物理坐标）
 *
 * 用法：node design/audit/probe66-dpi.mjs
 * 前提：已经用 launch-behind.ps1 起了包（9222 可连）。
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(2000);

const view = await page.evaluate(() => ({
  dpr: window.devicePixelRatio,
  outerW: window.outerWidth,
  outerH: window.outerHeight,
  innerW: window.innerWidth,
  screenX: window.screenX,
  screenY: window.screenY,
  screenAvailWidth: window.screen.availWidth,
}));

const tauri = await page.evaluate(async () => {
  const inv = window.__TAURI_INTERNALS__?.invoke;
  if (!inv) return { error: "no invoke" };
  const out = {};
  try {
    const win = window.__TAURI_INTERNALS__?.metadata?.currentWindow;
    out.label = win?.label ?? "";
  } catch (e) {
    out.error = String(e);
  }
  return out;
});

console.log(JSON.stringify({ view, tauri }, null, 2));
await b.close();
