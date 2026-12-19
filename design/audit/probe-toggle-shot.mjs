import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

// 展开态
await page.evaluate(() => { const x = document.querySelector(".top [aria-label='显示侧栏']"); if (x) x.click(); });
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/toggle-expanded.png` });
await page.screenshot({ path: `${OUT}/clip-top-left.png`, clip: { x: 0, y: 0, width: 260, height: 60 } });
await page.screenshot({ path: `${OUT}/clip-side-bottom.png`, clip: { x: 150, y: 745, width: 250, height: 120 } });

const persist = await page.evaluate(() => {
  const k = Object.keys(localStorage).find((x) => x.endsWith(":settings") || x === "settings");
  return { key: k || null, value: k ? localStorage.getItem(k) : null };
});
console.log("settings 持久化:", JSON.stringify(persist));

// 收起态
await page.evaluate(() => { const x = document.querySelector(".sidenav [aria-label='收起侧栏']"); if (x) x.click(); });
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/toggle-collapsed.png` });
await page.screenshot({ path: `${OUT}/clip-rail.png`, clip: { x: 0, y: 0, width: 300, height: 900 } });

const both = await page.evaluate(() => {
  const f = (e) => {
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { vis: e.checkVisibility({ visibilityProperty: true }), aria: e.getAttribute("aria-label"), at: `${Math.round(r.x)},${Math.round(r.y)}`, wh: `${Math.round(r.width)}x${Math.round(r.height)}` };
  };
  return {
    top: f(document.querySelector(".top [aria-label='显示侧栏']")),
    side: f(document.querySelector(".sidenav [aria-label='展开侧栏']")),
    railW: Math.round((document.querySelector(".sidenav") || { getBoundingClientRect: () => ({ width: -1 }) }).getBoundingClientRect().width),
  };
});
console.log("收起态两入口:", JSON.stringify(both));

await page.evaluate(() => { const x = document.querySelector(".top [aria-label='显示侧栏']"); if (x) x.click(); });
await page.waitForTimeout(500);
await b.close();
process.exit(0);
