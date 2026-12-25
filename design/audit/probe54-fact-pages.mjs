import { chromium } from "playwright-core";

/* 机侧读数：设置弹窗事实行的页（1.8.6 三页 → 1.8.7 加外观页的「当前生效」，U-133
   → 1.8.8 把 FFmpeg 与许可策略两页也纳入，这两页就是 U-135 改的占位符现场）。
   文件名前缀用 PREFIX 覆盖，默认 settings188。 */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 10000 });

const prefix = process.env.PREFIX || "settings188";
const pages = {
  "外观与语言": `${prefix}-appearance`,
  "FFmpeg": `${prefix}-ffmpeg`,
  "硬件能力": `${prefix}-caps`,
  "许可策略": `${prefix}-license`,
  "诊断与更新": `${prefix}-diag`,
  "关于": `${prefix}-about`,
};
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
