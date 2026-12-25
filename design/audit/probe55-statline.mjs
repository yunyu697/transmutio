import { chromium } from "playwright-core";

/* 机侧读数：状态栏版本行与编码段（1.8.9 的现场之一）。
   断的是「破折号不许被单位或斜杠接成读数」：整条状态栏里不该出现 `—`。
   前缀用 PREFIX 覆盖，默认 statline189。 */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const prefix = process.env.PREFIX || "statline189";

const read = await page.evaluate(() => {
  const bar = document.querySelector(".statusbar");
  const enc = document.querySelector(".stat-enc");
  const text = (bar?.innerText || "").replace(/\s+/g, " ").trim();
  return {
    text,
    enc: enc ? (enc.innerText || "").replace(/\s+/g, " ").trim() : null,
    height: Math.round(bar?.getBoundingClientRect().height || 0),
  };
});

const view = page.viewportSize() || { width: 0, height: 0 };
await page.screenshot({ path: `samples/${prefix}-app.png` });

console.log(`状态栏 视口 ${view.width}x${view.height}  条高 ${read.height}`);
console.log(`文本：${read.text}`);
console.log(`编码段：${read.enc}`);
console.log(`破折号：${(read.text.match(/—/g) || []).length} 处`);

// 关于页回归：版本号必须跟包一致
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 10000 });
await page.locator(".settings-nav button").filter({ hasText: "关于" }).first().click();
await page.waitForTimeout(400);
const about = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  return [...body.querySelectorAll(".kv")].map((el) => (el.innerText || "").replace(/\s+/g, " ").trim());
});
const mbox = await page.locator(".settings-modal").boundingBox();
await page.screenshot({ path: `samples/${prefix}-about.png`, clip: mbox });
console.log(`关于 ${Math.round(mbox.width)}x${Math.round(mbox.height)} kv=${about.length}`);
console.log(JSON.stringify(about, null, 1));
await b.close();
