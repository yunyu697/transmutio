import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

const state = () => page.evaluate(() => {
  const body = document.querySelector(".body");
  const topBtn = document.querySelector(".top .ibtn");
  const ae = document.activeElement;
  return {
    collapsed: body ? body.className.includes("rail") : null,
    topAria: topBtn ? topBtn.getAttribute("aria-label") : null,
    focus: ae ? `${ae.tagName}.${(ae.className || "").toString().slice(0, 18)}|${ae.getAttribute && ae.getAttribute("placeholder") || ""}` : null,
    sidenavW: Math.round((document.querySelector(".sidenav") || { getBoundingClientRect: () => ({ width: -1 }) }).getBoundingClientRect().width),
  };
});

// 0 持久化现状
const persist = await page.evaluate(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const v = localStorage.getItem(k) || "";
    out[k] = v.length > 260 ? v.slice(0, 260) + "…" : v;
  }
  return out;
});

const steps = [];
const log = async (name, act) => {
  if (act) await act();
  await page.waitForTimeout(450);
  steps.push({ name, ...(await state()) });
};

// 保证侧栏展开
await page.evaluate(() => {
  const btn = document.querySelector(".top [aria-label='显示侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(400);
await log("初始展开");

// 收起
await log("点侧栏「收起侧栏」", async () => {
  await page.evaluate(() => { const b2 = document.querySelector(".sidenav [aria-label='收起侧栏']"); if (b2) b2.click(); });
});
await log("收起态基线");

// 键盘：Ctrl+K
await log("按 Ctrl+K", async () => { await page.keyboard.press("Control+KeyK"); });
// 键盘：Meta+K（Windows 上多半无效，但开发者文案写的是 ⌘K）
await log("按 Meta(⌘)+K", async () => { await page.keyboard.press("Meta+KeyK"); });
// 键盘：斜杠（搜索框 kbd 写的是 "/"）
await log("按 /", async () => { await page.keyboard.press("Slash"); });

// 点顶栏 pill「全部功能」
await log("点顶栏「全部功能」pill", async () => {
  await page.evaluate(() => { const p = [...document.querySelectorAll("button.pill")].find((e) => (e.innerText || "").includes("全部功能")); if (p) p.click(); });
});

// 再收起，测 rail 分组
await page.evaluate(() => { const b2 = document.querySelector(".sidenav [aria-label='收起侧栏']") || document.querySelector(".top [aria-label='隐藏侧栏']"); if (b2) b2.click(); });
await page.waitForTimeout(400);
await log("收起态基线2");
await log("点 rail「音频」", async () => {
  await page.evaluate(() => { const r = document.querySelector(".sidenav .railbtn[aria-label='音频']"); if (r) r.click(); });
});
await log("点 rail 后");

// 收起态点任务中心
await page.evaluate(() => { const c = document.querySelector(".top [aria-label='隐藏侧栏']") || document.querySelector(".collapse[aria-label='收起侧栏']"); if (c) c.click(); });
await page.waitForTimeout(400);
await log("点任务中心（rail）", async () => {
  await page.evaluate(() => { const t = document.querySelector(".sidenav .railbtn[aria-label='任务中心']"); if (t) t.click(); });
});
await log("任务中心后");
// 关掉任务中心
await page.evaluate(() => { const t = document.querySelector(".sidenav .railbtn[aria-label='任务中心']"); if (t) t.click(); });
await page.waitForTimeout(400);

// 收起态点设置
await log("点设置（rail）", async () => {
  await page.evaluate(() => { const s = document.querySelector(".sidenav .railbtn[aria-label='设置']"); if (s) s.click(); });
});
await log("设置后");
await page.evaluate(() => { const c = document.querySelector("[aria-label='关闭设置'], .settings-close, .sheet-x"); if (c) c.click(); });
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// 收尾：展开回来
await page.evaluate(() => { const b3 = document.querySelector(".top [aria-label='显示侧栏']") || document.querySelector(".collapse[aria-label='展开侧栏']"); if (b3) b3.click(); });
await page.waitForTimeout(400);

// 键盘监听是否存在：统计 window 上挂的 keydown 不能直接看，用行为测：按 K 后 sidebar 是否展开即结论
const summary = steps.map((s) => `${s.name.padEnd(22)} collapsed=${String(s.collapsed).padEnd(5)} sidenavW=${String(s.sidenavW).padEnd(4)} focus=${s.focus}`);
console.log(summary.join("\n"));
console.log("\n== localStorage ==");
console.log(JSON.stringify(persist, null, 1).slice(0, 900));

writeFileSync(`${OUT}/probe-autoshow.json`, JSON.stringify({ steps, persist }, null, 1), "utf8");
await b.close();
process.exit(0);
