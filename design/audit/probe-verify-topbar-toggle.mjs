import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
await page.waitForTimeout(500);

const st = () => page.evaluate(() => {
  const body = document.querySelector(".body");
  const nav = document.querySelector(".sidenav");
  const top = [...document.querySelectorAll(".top [aria-label='隐藏侧栏'], .top [aria-label='显示侧栏']")];
  const t = top[0];
  const r = t ? t.getBoundingClientRect() : null;
  const sideNavOnes = document.querySelectorAll(".sidenav .collapse, .sidenav [aria-label='收起侧栏'], .sidenav [aria-label='展开侧栏']").length;
  const railBtns = [...document.querySelectorAll(".sidenav .railbtn")].map((e) => e.getAttribute("aria-label"));
  return {
    collapsed: body ? body.className.includes("rail") : null,
    w: nav ? Math.round(nav.getBoundingClientRect().width) : -1,
    顶栏开关数: top.length,
    顶栏开关: r ? `${Math.round(r.width)}x${Math.round(r.height)} @${Math.round(r.x)},${Math.round(r.y)} aria=${t.getAttribute("aria-label")} pressed=${t.getAttribute("aria-pressed")}` : "不存在",
    侧栏内同功能数: sideNavOnes,
    rail底部图标: railBtns,
  };
});

// 先收起，确认状态
await page.evaluate(() => { const c = document.querySelector(".top [aria-label='隐藏侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
const rows = [];
rows.push({ step: "收起态", ...(await st()) });
await page.screenshot({ path: `${OUT}/final-collapsed.png` });
await page.screenshot({ path: `${OUT}/final-collapsed-left.png`, clip: { x: 0, y: 0, width: 120, height: 880 } });

await page.evaluate(() => { const c = document.querySelector(".top [aria-label='显示侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
rows.push({ step: "点顶栏开关→展开", ...(await st()) });
await page.screenshot({ path: `${OUT}/final-expanded.png` });

await page.evaluate(() => { const c = document.querySelector(".top [aria-label='隐藏侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
rows.push({ step: "再点→收起", ...(await st()) });

for (let i = 0; i < 3; i++) {
  await page.evaluate(() => { const c = document.querySelector(".top [aria-label='显示侧栏']") || document.querySelector(".top [aria-label='隐藏侧栏']"); if (c) c.click(); });
  await page.waitForTimeout(350);
  await page.evaluate(() => { const c = document.querySelector(".top [aria-label='显示侧栏']") || document.querySelector(".top [aria-label='隐藏侧栏']"); if (c) c.click(); });
  await page.waitForTimeout(350);
}
rows.push({ step: "往返 3 次后", ...(await st()) });

// 展开收尾
await page.evaluate(() => { const c = document.querySelector(".top [aria-label='显示侧栏']"); if (c) c.click(); });
await page.waitForTimeout(400);

console.log(rows.map((r) => `${r.step.padEnd(18)} collapsed=${String(r.collapsed).padEnd(5)} w=${String(r.w).padEnd(4)} 顶栏开关=${r.顶栏开关数} 侧栏内同功能=${r.侧栏内同功能数} | ${r.顶栏开关}`).join("\n"));
console.log("rail 底部图标:", JSON.stringify(rows[0].rail底部图标));
await b.close();
process.exit(0);
