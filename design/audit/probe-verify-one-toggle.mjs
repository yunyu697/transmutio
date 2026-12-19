import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
await page.waitForTimeout(500);

const st = () => page.evaluate(() => {
  const body = document.querySelector(".body");
  const nav = document.querySelector(".sidenav");
  const topSide = document.querySelectorAll(".top [aria-label*='侧栏']").length;
  const collapse = document.querySelectorAll(".sidenav .collapse").length;
  const c = document.querySelector(".sidenav .collapse");
  const r = c ? c.getBoundingClientRect() : null;
  const ae = document.activeElement;
  return {
    collapsed: body ? body.className.includes("rail") : null,
    w: nav ? Math.round(nav.getBoundingClientRect().width) : -1,
    顶栏侧栏按钮: topSide,
    侧栏折叠按钮: collapse,
    折叠按钮: r ? `${Math.round(r.width)}x${Math.round(r.height)} @${Math.round(r.x)},${Math.round(r.y)} aria=${c.getAttribute("aria-label")}` : "不存在",
    focus: ae ? `${ae.tagName}|${(ae.getAttribute && ae.getAttribute("placeholder")) || ""}` : null,
  };
});

const rows = [];
// 回展开态
await page.evaluate(() => { const c = document.querySelector(".sidenav .collapse[aria-label='展开侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
rows.push({ step: "展开态", ...(await st()) });
await page.screenshot({ path: `${OUT}/one-toggle-expanded.png` });

// 点唯一开关收起
await page.evaluate(() => { const c = document.querySelector(".sidenav .collapse[aria-label='收起侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
rows.push({ step: "点折叠按钮→收起", ...(await st()) });
await page.screenshot({ path: `${OUT}/one-toggle-collapsed.png` });
await page.screenshot({ path: `${OUT}/one-toggle-topbar.png`, clip: { x: 0, y: 0, width: 900, height: 60 } });

// rail 态点同一按钮展开
await page.evaluate(() => { const c = document.querySelector(".sidenav .collapse[aria-label='展开侧栏']"); if (c) c.click(); });
await page.waitForTimeout(500);
rows.push({ step: "点折叠按钮→展开", ...(await st()) });

// 往返 3 次
for (let i = 0; i < 3; i++) {
  await page.evaluate(() => { const c = document.querySelector(".sidenav .collapse"); if (c) c.click(); });
  await page.waitForTimeout(350);
  await page.evaluate(() => { const c = document.querySelector(".sidenav .collapse"); if (c) c.click(); });
  await page.waitForTimeout(350);
}
rows.push({ step: "往返 3 次后", ...(await st()) });

console.log(rows.map((r) => `${r.step.padEnd(18)} collapsed=${String(r.collapsed).padEnd(5)} w=${String(r.w).padEnd(4)} 顶栏侧栏按钮=${r.顶栏侧栏按钮} 侧栏折叠按钮=${r.侧栏折叠按钮} | ${r.折叠按钮}`).join("\n"));
await b.close();
process.exit(0);
