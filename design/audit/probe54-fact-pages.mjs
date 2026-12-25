import { chromium } from "playwright-core";

/* 1.8.6 机侧读数：设置弹窗三页事实行（P-16 / U-129）。 */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 10000 });

const pages = { "硬件能力": "settings186-caps", "诊断与更新": "settings186-diag", "关于": "settings186-about" };
const read = {};
for (const [label, file] of Object.entries(pages)) {
  await page.locator(".settings-nav button").filter({ hasText: label }).first().click();
  await page.waitForTimeout(400);
  read[label] = await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const kv = [...body.querySelectorAll(".kv")].map((el) => (el.innerText || "").replace(/\s+/g, " ").trim());
    return { kvCount: kv.length, kv, height: Math.round(body.getBoundingClientRect().height) };
  });
  const box = await page.locator(".settings-modal").boundingBox();
  await page.screenshot({ path: `samples/${file}.png`, clip: box });
  console.log(`${label}  ${Math.round(box.width)}x${Math.round(box.height)}  kv=${read[label].kvCount}`);
}
console.log(JSON.stringify(read, null, 1));
await b.close();
