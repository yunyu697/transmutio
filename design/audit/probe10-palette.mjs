import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
await p.waitForTimeout(300);

// 设置已开着
const cards = await p.evaluate(() => {
  const dlg = document.querySelector("[class*=dlg],[class*=modal]");
  const rows = [...dlg.querySelectorAll("button, [role=button], [class*=card]")].filter(e => /石墨|深海|暖砂|苔原|HIG/.test((e.innerText||"")));
  return rows.map(e => ({ t: (e.innerText||"").replace(/\n+/g," / ").slice(0, 40), tag: e.tagName, dis: !!e.disabled, role: e.getAttribute("role"), aria: e.getAttribute("aria-pressed") }));
});
console.log("CARDS", JSON.stringify(cards, null, 0));

const before = await p.evaluate(() => ({ pal: document.documentElement.getAttribute("data-palette"), theme: document.documentElement.getAttribute("data-theme") }));
const clicked = await p.evaluate(() => {
  const dlg = document.querySelector("[class*=dlg],[class*=modal]");
  const t = [...dlg.querySelectorAll("button, [role=button], [class*=card]")].find(e => /暖砂/.test((e.innerText||"")));
  if (!t) return null;
  t.click(); return (t.innerText||"").replace(/\n+/g," / ").slice(0,30);
});
await p.waitForTimeout(600);
const after = await p.evaluate(() => ({ pal: document.documentElement.getAttribute("data-palette"), theme: document.documentElement.getAttribute("data-theme"), bg: getComputedStyle(document.documentElement).getPropertyValue("--ff-bg").trim() }));
console.log("PALETTE-CLICK", JSON.stringify({ before, clicked, after }));

// 关设置
await p.keyboard.press("Escape"); await p.waitForTimeout(500);
// 主区右键
const rc = await p.evaluate(async () => {
  const e = document.querySelector(".wb-main");
  if (!e) return { missing: true };
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2), w: Math.round(r.width), h: Math.round(r.height) };
});
if (!rc.missing) {
  await p.mouse.click(rc.x, rc.y, { button: "right" });
  await p.waitForTimeout(500);
  const m = await p.evaluate(() => ({ menu: document.querySelectorAll("[data-ff-menu]").length, nodes: document.querySelectorAll("*").length }));
  console.log("RC-MAIN", JSON.stringify({ ...rc, ...m }));
  await p.keyboard.press("Escape");
}
await b.close();
process.exit(0);
