import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
await p.waitForTimeout(300);

// 1 还原配色到 ocean / dark
await p.evaluate(() => { document.documentElement.setAttribute("data-palette", "ocean"); document.documentElement.setAttribute("data-theme", "dark"); });
await p.waitForTimeout(300);
const restored = await p.evaluate(() => ({ pal: document.documentElement.getAttribute("data-palette"), theme: document.documentElement.getAttribute("data-theme"), bg: getComputedStyle(document.documentElement).getPropertyValue("--ff-bg").trim() }));

// 2 造 2 条任务行：视频转码 + 注入
await p.evaluate(() => { const g=[...document.querySelectorAll("button.grow")].find(e=>e.innerText.trim()==="视频"); if(g) g.click(); });
await p.waitForTimeout(250);
await p.evaluate(() => { const m=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()==="视频转码"); if(m) m.click(); });
await p.waitForTimeout(400);
await p.evaluate(async () => {
  const t = window.__TAURI_INTERNALS__;
  const files = await t.invoke("probe_files", { paths: ["C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\演示片A.mp4","C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\演示片B.mp4"] });
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find(k => k.startsWith("__reactContainer$"));
  const targets = [];
  const walk = (f, d) => { if (!f || d > 90) return; if (typeof f.type === "function" && f.memoizedState) { let h = f.memoizedState, i = 0; while (h && i < 80) { const a = h.memoizedState; if (h.queue && typeof h.queue.dispatch === "function" && Array.isArray(a) && (a.length === 0 || (a[0] && typeof a[0].path === "string" && typeof a[0].name === "string"))) targets.push(h.queue.dispatch); h = h.next; i++; } } walk(f.child, d+1); walk(f.sibling, d); };
  walk(rootEl[ck], 0);
  for (const d of targets) { d(files); await new Promise(r => setTimeout(r, 400)); if ((document.querySelector("button.main")?.innerText||"").includes("开始")) break; d([]); }
});
await p.waitForTimeout(900);
await p.evaluate(() => { document.querySelector("button.main")?.click(); });
await p.waitForTimeout(1200);
// 打开抽屉截图
await p.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await p.waitForTimeout(700);
await p.screenshot({ path: `${OUT}/r10-drawer-2.png` });
const drawer = await p.evaluate(() => ({
  pill: ([...document.querySelectorAll(".pill")].map(e=>(e.innerText||"").trim()).find(t=>/队列/.test(t))||"").replace(/\n/g,"/"),
  foot: (document.querySelector(".tasks-foot")?.innerText||"").replace(/\n+/g," · ").slice(0,70),
  rows: [...document.querySelectorAll(".trow")].map(r => [...r.children].map(c=>(c.innerText||"").trim()).slice(0,5)),
}));
console.log("RESTORED", JSON.stringify(restored));
console.log("DRAWER", JSON.stringify(drawer));
await b.close();
process.exit(0);
