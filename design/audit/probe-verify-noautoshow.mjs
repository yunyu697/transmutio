import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
await page.waitForTimeout(500);

const st = () => page.evaluate(() => {
  const body = document.querySelector(".body");
  const sidenav = document.querySelector(".sidenav");
  const pill = [...document.querySelectorAll("button.pill")].map((e) => (e.innerText || "").replace(/\s+/g, " ").trim());
  const ae = document.activeElement;
  return {
    collapsed: body ? body.className.includes("rail") : null,
    sidenavW: sidenav ? Math.round(sidenav.getBoundingClientRect().width) : -1,
    pills: pill,
    allMethodsPill: pill.some((t) => t.includes("全部功能")),
    focus: ae ? `${ae.tagName}|${(ae.getAttribute && ae.getAttribute("placeholder")) || ""}` : null,
  };
});

const rows = [];
// 1 初始
rows.push({ step: "启动初始", ...(await st()) });

// 确保展开
await page.evaluate(() => { const x = document.querySelector(".top [aria-label='显示侧栏']"); if (x) x.click(); });
await page.waitForTimeout(500);
rows.push({ step: "强制展开（点顶栏开关）", ...(await st()) });

// 2 展开态点 pill：应聚焦搜索框，侧栏宽度不变
await page.evaluate(() => { const p = [...document.querySelectorAll("button.pill")].find((e) => (e.innerText || "").includes("全部功能")); if (p) p.click(); });
await page.waitForTimeout(400);
rows.push({ step: "展开态点「全部功能」", ...(await st()) });

// 3 收起
await page.evaluate(() => { const x = document.querySelector(".sidenav [aria-label='收起侧栏']"); if (x) x.click(); });
await page.waitForTimeout(500);
rows.push({ step: "点「收起侧栏」", ...(await st()) });
await page.screenshot({ path: `${OUT}/fixed-collapsed.png` });
await page.screenshot({ path: `${OUT}/fixed-topbar-collapsed.png`, clip: { x: 0, y: 0, width: 900, height: 60 } });

// 4 收起态尝试展开：rail 分组 / 任务中心 / 设置
await page.evaluate(() => { const r = document.querySelector(".sidenav .railbtn[aria-label='音频']"); if (r) r.click(); });
await page.waitForTimeout(400);
rows.push({ step: "收起态点 rail 音频", ...(await st()) });
await page.evaluate(() => { const t = document.querySelector(".sidenav .railbtn[aria-label='任务中心']"); if (t) t.click(); });
await page.waitForTimeout(400);
rows.push({ step: "收起态点任务中心", ...(await st()) });
await page.evaluate(() => { const t = document.querySelector(".sidenav .railbtn[aria-label='任务中心']"); if (t) t.click(); });
await page.waitForTimeout(300);

// 5 展开
await page.evaluate(() => { const x = document.querySelector(".top [aria-label='显示侧栏']"); if (x) x.click(); });
await page.waitForTimeout(500);
rows.push({ step: "点顶栏「显示侧栏」", ...(await st()) });

// 6 pill 去掉自动展开后：收起→展开 反复 3 次，pill 不参与
for (let i = 0; i < 3; i++) {
  await page.evaluate(() => { const x = document.querySelector(".sidenav [aria-label='收起侧栏']"); if (x) x.click(); });
  await page.waitForTimeout(350);
  await page.evaluate(() => { const x = document.querySelector(".top [aria-label='显示侧栏']"); if (x) x.click(); });
  await page.waitForTimeout(350);
}
rows.push({ step: "3 次开关往返后", ...(await st()) });

console.log(rows.map((r) => `${r.step.padEnd(22)} collapsed=${String(r.collapsed).padEnd(5)} w=${String(r.sidenavW).padEnd(4)} 全部功能pill=${String(r.allMethodsPill).padEnd(5)} focus=${r.focus}`).join("\n"));
await b.close();
process.exit(0);
