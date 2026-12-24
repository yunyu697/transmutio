/**
 * shot179-caps.mjs · 1.7.9 取证截图：明细分层（折叠态 / 展开态各一张）
 * 前置：屏幕外起 1.7.9 包，CDP 在 127.0.0.1:9222。
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(620);
await page.screenshot({ path: "caps-folded.png" });

const more = page.locator(".settings-pane-body .cap-more").first();
if (await more.count()) {
  await more.click();
  await page.waitForTimeout(420);
  await page.evaluate(() => {
    const box = document.querySelector(".settings-pane-title");
    box?.scrollIntoView({ block: "start" });
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: "caps-unfolded.png" });
}
await page.keyboard.press("Escape");
await page.waitForTimeout(240);
await b.close();
process.exit(0);
