import { chromium } from "playwright-core";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);
await page.evaluate(() => { const g=[...document.querySelectorAll("button.grow")].find(e=>e.innerText.trim()==="视频"); if(g) g.click(); });
await page.waitForTimeout(250);
await page.evaluate(() => { const m=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()==="视频转码"); if(m) m.click(); });
await page.waitForTimeout(400);
await page.evaluate(async (ps) => {
  const t = window.__TAURI_INTERNALS__;
  const files = await t.invoke("probe_files", { paths: ps });
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
  const targets = [];
  const walk = (f, d) => {
    if (!f || d > 90) return;
    if (typeof f.type === "function" && f.memoizedState) {
      let h = f.memoizedState, i = 0;
      while (h && i < 80) {
        const arr = h.memoizedState;
        const isFileArr = Array.isArray(arr) && (arr.length === 0 || (arr[0] && typeof arr[0].path === "string" && typeof arr[0].name === "string" && !("params" in arr[0])));
        if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ h: i, dispatch: h.queue.dispatch });
        h = h.next; i++;
      }
    }
    walk(f.child, d + 1); walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  for (const tg of targets) { tg.dispatch(files); await new Promise(r=>setTimeout(r,400)); const btn=(document.querySelector("button.main")?.innerText||""); if (btn && !/加入文件/.test(btn)) break; tg.dispatch([]); await new Promise(r=>setTimeout(r,200)); }
}, [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"]);
const pill = () => page.evaluate(() => ([...document.querySelectorAll(".pill")].map(e=>(e.innerText||"").replace(/\s+/g," ").trim()).find(t=>/队列/.test(t))||"") + " ｜ foot: " + (document.querySelector(".tasks-foot")?.innerText||"").replace(/\s+/g," ").trim());
await page.evaluate(() => document.querySelector("button.main")?.click());
await page.waitForTimeout(900);
// 队列相位点「当前方法」是 no-op，必须切到另一个方法才会回到 edit 相位
await page.evaluate(() => { const m=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()==="视频压缩"); if(m) m.click(); });
await page.waitForTimeout(700);
console.log("running 时 pill:", await pill());
await page.screenshot({ path: "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit/r10fix-running.png" });
await page.waitForTimeout(6000);
console.log("跑完 pill:", await pill());
await page.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await page.waitForTimeout(500);
await page.evaluate(() => { const b2=[...document.querySelectorAll(".tasks-foot button")].find(x=>x.innerText.trim().startsWith("清理")); if(b2) b2.click(); });
await page.waitForTimeout(400);
await page.evaluate(() => { const it=[...document.querySelectorAll("[data-ff-menu] .ctx-item")].find(x=>x.innerText.includes("清空列表")); if(it) it.click(); });
await page.waitForTimeout(1200);
console.log("清空后 foot:", await page.evaluate(() => (document.querySelector(".tasks-foot")?.innerText||"").replace(/\s+/g," ").trim().slice(0,60)));
await b.close(); process.exit(0);

