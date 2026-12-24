import { chromium } from "playwright-core";
import path from "node:path";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(500);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(600);
const search = page.locator(".settings-pane-body .cap-search input").first();
await search.fill("amd");
await page.waitForTimeout(500);
const view = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  return {
    heads: [...body.querySelectorAll(".cap-group")].map((e) => e.textContent.trim()),
    rows: [...body.querySelectorAll(".cap-row")].map((e) => (e.innerText || "").replace(/\s+/g, " ").trim()),
    placeholder: body.querySelector(".cap-search input")?.getAttribute("placeholder"),
    more: (body.querySelector(".cap-more")?.textContent || "").trim(),
  };
});
console.log(JSON.stringify(view, null, 1));
await page.screenshot({ path: path.join("samples", "caps184-search.png") });
await search.fill("zzzz");
await page.waitForTimeout(400);
const empty = await page.evaluate(() => (document.querySelector(".settings-pane-body .cap-empty")?.textContent || "").trim());
console.log("空结果一行=" + JSON.stringify(empty));
await b.close();