import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
await p.waitForTimeout(300);

// 复原到视频转码
await p.evaluate(() => { const g=[...document.querySelectorAll("button.grow")].find(e=>e.innerText.trim()==="视频"); if(g) g.click(); });
await p.waitForTimeout(250);
await p.evaluate(() => { const m=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()==="视频转码"); if(m) m.click(); });
await p.waitForTimeout(400);

// 1 预设重复入口：右栏 chips vs 底部 select
const preset = await p.evaluate(() => {
  const chips = [...document.querySelectorAll(".ps")].map(e => (e.innerText||"").trim().replace(/\s+/g," "));
  const sel = document.querySelector("select");
  const opts = sel ? [...sel.options].map(o => o.text.trim()) : [];
  const selLabel = sel ? (sel.getAttribute("aria-label")||sel.title||"") : "";
  const bottomRow = (document.querySelector(".bottombar")?.innerText||"").replace(/\n+/g," | ").slice(0,120);
  return { chips, selTag: sel?.tagName, opts, selLabel, bottomRow, addps: (document.querySelector(".addps")?.getAttribute("aria-label")||"") };
});
console.log("PRESET", JSON.stringify(preset));

// 2 快捷键 ⌘K 与 /
await p.evaluate(() => document.activeElement?.blur?.());
const before = await p.evaluate(() => ({ dlg: !!document.querySelector("[class*=dlg],[class*=modal]"), ph: (document.activeElement?.tagName||"") + "." + (document.activeElement?.className||"") }));
await p.keyboard.press("Control+KeyK");
await p.waitForTimeout(400);
const k = await p.evaluate(() => ({ dlg: !!document.querySelector("[class*=dlg],[class*=modal]"), active: (document.activeElement?.tagName||"") + "." + (document.activeElement?.className||""), hasList: !!document.querySelector("[class*=palette],[class*=cmdlist]") }));
await p.keyboard.press("Slash");
await p.waitForTimeout(400);
const s = await p.evaluate(() => ({ dlg: !!document.querySelector("[class*=dlg],[class*=modal]"), active: (document.activeElement?.tagName||"") + "." + (document.activeElement?.className||""), searchVal: document.querySelector("input[type=search], .search input, input.input")?.value }));
console.log("KEYS", JSON.stringify({ before, k, s }));

// 3 Tab 序 + 焦点可见性
const tab = await p.evaluate(() => {
  document.activeElement?.blur?.();
  const all = [...document.querySelectorAll("button, input, select, [tabindex]")].filter(e => e.checkVisibility() && !e.disabled && e.tabIndex >= 0);
  return { focusable: all.length, sample: all.slice(0, 10).map(e => `${e.tagName}.${(e.className||"").toString().slice(0,18)}「${(e.innerText||"").trim().slice(0,10)}」`) };
});
const ring = [];
for (let i = 0; i < 12; i += 1) {
  await p.keyboard.press("Tab");
  await p.waitForTimeout(120);
  const r = await p.evaluate(() => {
    const a = document.activeElement; if (!a) return null;
    const st = getComputedStyle(a);
    const b = a.getBoundingClientRect();
    return { tag: a.tagName, cls: (a.className||"").toString().slice(0,22), t: (a.innerText||"").trim().slice(0,12) || a.getAttribute("aria-label"), outline: `${st.outlineStyle} ${st.outlineWidth} ${st.outlineColor}`, boxShadow: st.boxShadow.slice(0, 40), rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] };
  });
  ring.push(r);
}
console.log("TAB", JSON.stringify({ ...tab, ring }, null, 0).slice(0, 1600));

// 4 右键：任务行 / 主区 / 参数栏
await p.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await p.waitForTimeout(600);
const rc = async (sel, label) => {
  const box = await p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; }, sel);
  if (!box) return { label, missing: true };
  await p.mouse.click(box.x, box.y, { button: "right" });
  await p.waitForTimeout(500);
  const res = await p.evaluate(() => ({ menu: document.querySelectorAll("[data-ff-menu]").length, nodes: document.querySelectorAll("*").length }));
  await p.keyboard.press("Escape");
  return { label, ...res };
};
const tasks = [];
await p.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await p.waitForTimeout(400);
await p.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await p.waitForTimeout(500);
tasks.push(await rc(".inspector .ps", "预设 chip"));
console.log("RIGHTCLICK", JSON.stringify(tasks));
await p.screenshot({ path: `${OUT}/r10-narrow-shot.png` });
await b.close();
process.exit(0);
