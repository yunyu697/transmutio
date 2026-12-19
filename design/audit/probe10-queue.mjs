import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);

const pre = await page.evaluate(() => {
  const raw = localStorage.getItem("transmutio:presets:v1");
  let info = null;
  try { const o = JSON.parse(raw || "{}"); info = { n: (o.presets||[]).length, last: o.last, sample: (o.presets||[]).slice(0,3).map(p=>({id:p.id,name:p.name,methodId:p.methodId,keys:Object.keys(p.params||{}).slice(0,5)})) }; } catch (e) { info = { err: String(e) }; }
  return { rawLen: (raw||"").length, info };
});
console.log("PRESETS", JSON.stringify(pre));

// 打开任务中心（底栏或 rail）
const opened = await page.evaluate(() => {
  const cands = [...document.querySelectorAll("button")].filter(e => /任务中心|队列|任务/.test(e.innerText || ""));
  const t = cands.find(e => /任务中心/.test(e.innerText)) || cands[0];
  if (t) { t.click(); return (t.innerText||"").trim().slice(0,20); }
  return null;
});
await page.waitForTimeout(900);
const ui = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 900).replace(/\n+/g, " | "),
  btns: [...document.querySelectorAll("button")].map(e => ({ t: (e.innerText||"").trim().slice(0,14), a: e.getAttribute("aria-label"), cls: (e.className||"").toString().slice(0,22) })).filter(x => x.t || x.a).slice(0, 45),
}));
console.log("OPENED", opened);
console.log("BTNS", JSON.stringify(ui.btns, null, 0).slice(0, 3000));
console.log("TEXT", ui.text);
await page.screenshot({ path: "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit/r10-queue.png" });
await b.close();
process.exit(0);
