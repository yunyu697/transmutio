import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
await page.evaluate(() => { const t = [...document.querySelectorAll("button")].find(e => e.getAttribute("aria-label") === "任务中心"); if (t) t.click(); });
await page.waitForTimeout(800);

const snap = () => page.evaluate(() => {
  const pill = [...document.querySelectorAll(".pill")].map(e => (e.innerText||"").trim()).find(t => /队列/.test(t)) || "";
  const foot = document.querySelector(".tasks-foot");
  const footText = (foot?.innerText || "").replace(/\n+/g, " · ");
  const footBtns = [...(foot?.querySelectorAll("button") || [])].map(b => ({ t: (b.innerText||"").trim(), dis: b.disabled, a: b.getAttribute("aria-label") }));
  const rows = [...document.querySelectorAll(".trow")];
  const statuses = {};
  for (const r of rows) { const c = [...r.children].map(x => (x.innerText||"").trim()); const s = c[c.length-2] || ""; statuses[s] = (statuses[s]||0)+1; }
  const drawer = document.querySelector("aside.tasks");
  const r0 = drawer?.getBoundingClientRect();
  return { pill, footText, footBtns, n: rows.length, statuses, drawer: r0 ? { x: Math.round(r0.x), w: Math.round(r0.width), h: Math.round(r0.height) } : null };
});

console.log("BEFORE", JSON.stringify(await snap()));

// 逐行取消（每轮取所有仍带 ✕ 的行）
for (let round = 0; round < 4; round += 1) {
  const n = await page.evaluate(() => {
    const btns = [...document.querySelectorAll(".trow")].map(r => [...r.querySelectorAll("button")].find(b => (b.innerText||"").trim() === "✕")).filter(Boolean);
    btns.forEach(b => b.click());
    return btns.length;
  });
  if (!n) break;
  await page.waitForTimeout(600);
  await page.evaluate(() => { const c = [...document.querySelectorAll("button")].find(e => /^(取消任务|确认|移除)$/.test((e.innerText||"").trim())); if (c) c.click(); });
  await page.waitForTimeout(400);
}
await page.waitForTimeout(700);
console.log("AFTER-CANCEL", JSON.stringify(await snap()));

// 试「清理已完成」与其它底部按钮
const tried = await page.evaluate(() => {
  const foot = document.querySelector(".tasks-foot");
  const outs = [];
  for (const b of [...(foot?.querySelectorAll("button") || [])]) {
    const label = (b.innerText||"").trim();
    if (!label) continue;
    if (/继续队列|暂停|并发/.test(label)) continue;
    const before = document.querySelectorAll(".trow").length;
    b.click();
    outs.push({ label, dis: b.disabled, before });
  }
  return outs;
});
await page.waitForTimeout(1200);
console.log("TRIED", JSON.stringify(tried));
console.log("AFTER-CLEAN", JSON.stringify(await snap()));
await page.screenshot({ path: `${OUT}/r10-queue-empty.png` });
await b.close();
process.exit(0);
