import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
await p.waitForTimeout(200);
await p.evaluate(() => { const g=[...document.querySelectorAll("button.grow")].find(e=>e.innerText.trim()==="音频"); if(g) g.click(); });
await p.waitForTimeout(250);
await p.evaluate(() => { const m=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()==="变速与变调"); if(m) m.click(); });
await p.waitForTimeout(500);
const r = await p.evaluate(() => {
  const box = (el) => { if(!el) return null; const b=el.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}; };
  const insp = document.querySelector(".inspector");
  const main = document.querySelector(".wb-main");
  const bottom = document.querySelector(".bottombar");
  const status = document.querySelector(".statusbar");
  const ov = (el) => { if(!el) return null; const s=getComputedStyle(el); return {ovY:s.overflowY, sh:el.scrollHeight, ch:el.clientHeight, scrollable: el.scrollHeight-el.clientHeight}; };
  // 找倍速按钮的真实 y 与其是否在底栏之下
  const seg = [...document.querySelectorAll(".inspector button, .inspector .on")].slice(0, 20).map(e => ({ t:(e.innerText||"").trim().slice(0,10), y: Math.round(e.getBoundingClientRect().y), h: Math.round(e.getBoundingClientRect().height) }));
  return { vp:[innerWidth,innerHeight], insp:box(insp), main:box(main), bottom:box(bottom), status:box(status), inspOv:ov(insp), mainOv:ov(main), seg };
});
console.log(JSON.stringify(r, null, 1));
await p.screenshot({ path: "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit/r10-narrow-变速.png" });
await b.close();
process.exit(0);
