/**
 * shot1710-sheet.mjs · 1.7.10 两张原图：展开前（居中、高度随内容）与展开后（钉顶边、往下长）
 * 前置：屏幕外起 1.7.10 包，CDP 127.0.0.1:9222。
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal");
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(400);

const clip = async () => {
  const box = await page.locator(".settings-backdrop").boundingBox();
  return box;
};

const shot = async (path) => {
  const box = await clip();
  await page.screenshot({ path, clip: box });
};

await shot("sheet-folded.png");
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(600);
await shot("sheet-expanded.png");
await page.keyboard.press("Escape");
await page.waitForTimeout(260);
await b.close();
process.exit(0);
