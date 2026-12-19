import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
const open = () => page.evaluate(() => { const t = [...document.querySelectorAll("button")].find(e => e.getAttribute("aria-label") === "任务中心"); if (t) t.click(); });
await open(); await page.waitForTimeout(600);

let iter = 0;
for (; iter < 6; iter += 1) {
  const n = await page.evaluate(() => {
    const btns = [...document.querySelectorAll(".trow")].map(r => [...r.querySelectorAll("button")].find(x => (x.innerText||"").trim() === "✕")).filter(Boolean);
    btns.forEach(x => x.click());
    return btns.length;
  });
  if (!n) break;
  await page.waitForTimeout(700);
}
const st = await page.evaluate(() => {
  const rows = [...document.querySelectorAll(".trow")];
  const statuses = {};
  for (const r of rows) { const c = [...r.children].map(x => (x.innerText||"").trim()); statuses[c[3] || "?"] = (statuses[c[3]||"?"]||0)+1; }
  return { n: rows.length, statuses, pill: ([...document.querySelectorAll(".pill")].map(e=>(e.innerText||"").trim()).find(t=>/队列/.test(t))||"").replace(/\n/g,"/") };
});
await page.evaluate(() => { const f = document.querySelector(".tasks-foot"); const b = [...(f?.querySelectorAll("button")||[])].find(x => (x.innerText||"").trim() === "清理已完成"); if (b) b.click(); });
await page.waitForTimeout(800);
const st2 = await page.evaluate(() => ({ n: document.querySelectorAll(".trow").length, foot: (document.querySelector(".tasks-foot")?.innerText||"").replace(/\n+/g," · ").slice(0,60) }));
console.log("CANCEL-ROUNDS", iter, JSON.stringify(st), "AFTER-CLEAN", JSON.stringify(st2));
await b.close();
process.exit(0);
