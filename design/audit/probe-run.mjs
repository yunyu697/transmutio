import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

const snap = (tag) =>
  page.evaluate((t) => ({
    tag: t,
    btn: (document.querySelector("button.main")?.innerText || "").trim().slice(0, 30),
    dis: document.querySelector("button.main")?.disabled ?? null,
    toast: [...document.querySelectorAll("[class*=toast]")].map((e) => e.innerText.trim().slice(0, 40)),
    queue: (document.querySelector(".qpill, [class*=qpill]")?.innerText || "").trim(),
    bar: [...document.querySelectorAll("[class*=prog], progress")].map((e) => ({
      cls: e.className.toString().slice(0, 24),
      v: e.getAttribute("value") || e.getAttribute("aria-valuenow") || "",
      w: Math.round(e.getBoundingClientRect().width),
    })).slice(0, 6),
    foot: (document.querySelector(".bottombar")?.innerText || "").replace(/\n/g, " | ").slice(0, 120),
  }), tag);

// 起跑
const pre = await snap("pre");
await page.evaluate(() => document.querySelector("button.main")?.click());
const seq = [];
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(320);
  seq.push(await snap(`t${i}`));
}
await page.screenshot({ path: `${OUT}/shot-run-${Date.now() }.png` });
await page.waitForTimeout(2500);
const end = await snap("end");
await page.screenshot({ path: `${OUT}/shot-run-end.png` });

// 打开任务中心
await page.evaluate(() => {
  const b2 = [...document.querySelectorAll("button[aria-label='任务中心']")][0];
  if (b2) b2.click();
});
await page.waitForTimeout(600);
const q = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 900),
  rows: document.querySelectorAll("[class*=job], [class*=task], tr").length,
}));
await page.screenshot({ path: `${OUT}/shot-queue.png` });

console.log(JSON.stringify({ pre, seq, end, q }, null, 1).slice(0, 3500));
await b.close();
process.exit(0);
