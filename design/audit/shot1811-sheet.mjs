/**
 * shot1811-sheet.mjs · 1.8.1 两张原图：明细（可用项单行）与「用不了」筛选态
 * 前置：屏幕外起 1.8.1 包，CDP 127.0.0.1:9222。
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

const shot = async (path) => {
  const box = await page.locator(".settings-backdrop").boundingBox();
  await page.screenshot({ path, clip: box });
};

await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(620);
await shot("caps-single.png");

await page
  .locator(".settings-pane-body .cap-filter .segmented button")
  .filter({ hasText: "用不了" })
  .first()
  .click();
await page.waitForTimeout(320);
await shot("caps-blocked.png");

await page.keyboard.press("Escape");
await page.waitForTimeout(260);
await b.close();
process.exit(0);
