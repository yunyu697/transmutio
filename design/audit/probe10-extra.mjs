import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const p = b.contexts()[0].pages()[0];
await p.waitForTimeout(300);

const clickMethod = async (g, m) => {
  await p.evaluate((x) => { const e=[...document.querySelectorAll("button.grow")].find(a=>a.innerText.trim()===x); if(e) e.click(); }, g);
  await p.waitForTimeout(220);
  await p.evaluate((x) => { const e=[...document.querySelectorAll("button.side-method")].find(a=>a.innerText.trim()===x); if(e) e.click(); }, m);
  await p.waitForTimeout(420);
};

// A 图片序列转视频：正常空态
await clickMethod("视频", "图片序列转视频");
const seq = await p.evaluate(() => ({
  main: (document.querySelector("button.main")?.innerText||"").trim(),
  mainDis: !!document.querySelector("button.main")?.disabled,
  drops: [...document.querySelectorAll(".ds-drop")].map(d => (d.innerText||"").replace(/\n+/g," | ").slice(0,60)),
  title: (document.querySelector(".phead, h2, .ptitle")?.innerText||"").trim().slice(0,30),
  bad: document.querySelectorAll(".badge, .warn").length,
  body: document.body.innerText.slice(0, 260).replace(/\n+/g," | "),
}));
console.log("SEQ", JSON.stringify(seq));
await p.screenshot({ path: `${OUT}/r10-seq-empty.png` });

// B 右键三处：任务行（需先有任务）/ 主区空白 / 参数栏标签
await clickMethod("视频", "视频转码");
const rc = async (sel, label) => {
  const box = await p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + Math.min(r.width/2, 40)), y: Math.round(r.y + r.height/2) }; }, sel);
  if (!box) return { label, missing: true };
  await p.mouse.click(box.x, box.y, { button: "right" });
  await p.waitForTimeout(450);
  const res = await p.evaluate(() => {
    const m = document.querySelector("[data-ff-menu]");
    return { menu: document.querySelectorAll("[data-ff-menu]").length, items: m ? [...m.querySelectorAll("button,[role=menuitem]")].map(x=>(x.innerText||"").trim()).slice(0,6) : [] };
  });
  await p.keyboard.press("Escape");
  return { label, ...res };
};
const r1 = await rc(".wb-main .fh, .wb-main .ds-drop", "主区空白");
const r2 = await rc(".inspector .flabel, .inspector label, .inspector .sl", "参数栏标签");
console.log("RC", JSON.stringify([r1, r2]));

// C 设置弹窗：配色差异（U-25）
const open = await p.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="设置"); if(t){t.click();return true;} return false; });
await p.waitForTimeout(900);
const pal = await p.evaluate(() => {
  const cards = [...document.querySelectorAll("[class*=palette], [data-palette]")].filter(e => e.getBoundingClientRect().height > 20 && e.getBoundingClientRect().width > 20);
  const uniq = {};
  for (const c of cards) {
    const key = `${Math.round(c.getBoundingClientRect().width)}x${Math.round(c.getBoundingClientRect().height)}`;
    uniq[key] = (uniq[key]||0)+1;
  }
  const dlg = document.querySelector("[class*=dlg],[class*=modal]");
  const db = dlg?.getBoundingClientRect();
  return { opened: !!dlg, cards: cards.length, sizes: uniq, dlg: db ? {w:Math.round(db.width),h:Math.round(db.height)} : null, text: (dlg?.innerText||"").slice(0,200).replace(/\n+/g," | ") };
});
console.log("SETTINGS", JSON.stringify(pal));
await p.screenshot({ path: `${OUT}/r10-settings.png` });
await b.close();
process.exit(0);
