import { chromium } from "playwright-core";

/* 1.8.5 机侧读数：设置弹窗剩余几页（U-121~U-123）。 */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 10000 });

const shots = { "外观与语言": "settings185-appearance", "任务与输出": "settings185-task", "许可策略": "settings185-license", "预设": "settings185-preset", "FFmpeg": "settings185-ffmpeg" };
const read = {};
for (const [label, file] of Object.entries(shots)) {
  await page.locator(".settings-nav button").filter({ hasText: label }).first().click();
  await page.waitForTimeout(300);
  read[label] = await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const kv = [...body.querySelectorAll(".kv")].map((el) => (el.innerText || "").replace(/\s+/g, " ").trim());
    const palettes = [...body.querySelectorAll(".palette")].map((el) => Math.round(el.getBoundingClientRect().width));
    const opts = [...body.querySelectorAll("select option")].map((el) => (el.textContent || "").trim());
    return { kv, palettes, opts, height: Math.round(body.getBoundingClientRect().height) };
  });
  const box = await page.locator(".settings-modal").boundingBox();
  await page.screenshot({ path: `samples/${file}.png`, clip: box });
  console.log(`${label}  ${Math.round(box.width)}x${Math.round(box.height)}`);
}
console.log(JSON.stringify(read, null, 1));
await b.close();