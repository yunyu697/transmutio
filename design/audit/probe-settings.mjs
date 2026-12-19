import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(500);

const collect = `(() => {
  const parse = (s) => { const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r:p[0], g:p[1], b:p[2], a: p[3]===undefined?1:p[3] }; };
  const over = (f,bg) => ({ r:f.r*f.a+bg.r*(1-f.a), g:f.g*f.a+bg.g*(1-f.a), b:f.b*f.a+bg.b*(1-f.a), a:1 });
  const eff = (el) => { const st=[]; let n=el; while(n&&n.nodeType===1){ const c=parse(getComputedStyle(n).backgroundColor); if(c&&c.a>0) st.push(c); n=n.parentElement; } st.push({r:255,g:255,b:255,a:1}); let acc=st.pop(); while(st.length) acc=over(st.pop(),acc); return acc; };
  const Y = (c) => { const f=(v)=>{const s=v/255; return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4);}; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const cr = (a,b) => { const l1=Y(a), l2=Y(b); const hi=Math.max(l1,l2), lo=Math.min(l1,l2); return (hi+0.05)/(lo+0.05); };
  const hex = (c) => "#" + [c.r,c.g,c.b].map(v=>Math.round(v).toString(16).padStart(2,"0")).join("");
  const vis = (el) => { try { return el.checkVisibility ? el.checkVisibility({ visibilityProperty:true, opacityProperty:false, contentVisibilityAuto:true }) : true; } catch { return true; } };
  const bad=[]; let total=0;
  const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while((n=w.nextNode())){
    const t=(n.textContent||"").trim(); if(!t) continue;
    const el=n.parentElement; const st=getComputedStyle(el);
    if(!vis(el)) continue;
    const r=el.getBoundingClientRect(); if(r.width<2||r.height<2) continue;
    if(el.closest("[aria-disabled=true], [disabled]")) continue;
    const fg=parse(st.color); if(!fg) continue;
    const bg=eff(el); const fgC= fg.a<1? over(fg,bg):fg; total++;
    const size=parseFloat(st.fontSize); const bold=parseInt(st.fontWeight,10)>=600;
    const large = size>=24||(size>=18.66&&bold); const need = large?3:4.5;
    const ratio=cr(fgC,bg);
    if(ratio<need) bad.push({ t:t.slice(0,18), cls:(el.className||"").toString().slice(0,26), ratio:Math.round(ratio*100)/100, size, fg:hex(fgC), bg:hex(bg) });
  }
  const mute=[], small=[];
  for(const el of document.querySelectorAll("button, a[href], [role=button], li[onclick]")){
    const r=el.getBoundingClientRect(); if(r.width<1||r.height<1) continue;
    if(el.getAttribute("tabindex")==="-1") continue;
    if(!vis(el)) continue;
    const nm=(el.innerText||"").trim();
    const al=el.getAttribute("aria-label")||el.getAttribute("title")||"";
    if(!nm && !al) mute.push({ cls:(el.className||"").toString().slice(0,26), w:Math.round(r.width), h:Math.round(r.height), html: el.outerHTML.slice(0,90) });
    if(Math.min(r.width,r.height)<24) small.push({ cls:(el.className||"").toString().slice(0,24), w:Math.round(r.width), h:Math.round(r.height), label: nm.slice(0,8)||al });
  }
  return { total, bad, mute, small, theme:document.documentElement.getAttribute("data-theme"), palette:document.documentElement.getAttribute("data-palette") };
})()`;

// 打开设置
const opened = await page.evaluate(() => {
  const el = [...document.querySelectorAll("button, [role=button], div")].find((e) => (e.getAttribute("aria-label") || "").includes("设置") || ((e.innerText||"").trim() === "设置" && e.offsetParent));
  if (!el) return "no-btn";
  el.click();
  return "clicked";
});
console.log("open=" + opened);
await page.waitForTimeout(900);

const r = await page.evaluate(collect);
const stats = {};
for (const x of r.bad) stats[`${x.fg}@${x.bg}`] = (stats[`${x.fg}@${x.bg}`] || 0) + 1;
console.log(`设置弹窗-外观 | theme=${r.theme}/${r.palette} text=${r.total} bad=${r.bad.length} mute=${r.mute.length} small=${r.small.length}`);
console.log(JSON.stringify(stats).slice(0, 260));
console.log("smallDetail=" + JSON.stringify(r.small.slice(0, 10)));
console.log("badSample=" + JSON.stringify(r.bad.slice(0, 8)));
await page.screenshot({ path: `${OUT}/settings-dark.png` });

// 逐个分组
const groups = await page.evaluate(() => [...document.querySelectorAll(".settings *")].filter((e) => e.offsetParent && e.getBoundingClientRect().height >= 20 && e.getBoundingClientRect().width < 200).map((e) => (e.innerText || "").trim()).filter((t) => t && t.length < 12 && !t.includes("\n")).slice(0, 30));
console.log("groups=" + JSON.stringify(groups));

for (const g of ["任务与输出", "FFmpeg", "硬件能力", "许可策略", "预设", "诊断与更新", "关于"]) {
  const ok = await page.evaluate((lb) => {
    const c = [...document.querySelectorAll("div, button, a, li, [role=button]")].filter((e) => (e.innerText || "").trim() === lb && e.offsetParent && e.getBoundingClientRect().height >= 16);
    if (!c.length) return 0;
    c.sort((x, y) => x.getBoundingClientRect().width * x.getBoundingClientRect().height - y.getBoundingClientRect().width * y.getBoundingClientRect().height);
    c[0].click();
    return 1;
  }, g);
  if (!ok) { console.log("skip:" + g); continue; }
  await page.waitForTimeout(450);
  const d = await page.evaluate(collect);
  console.log(`${g} | text=${d.total} bad=${d.bad.length} mute=${d.mute.length} small=${d.small.length}`);
  if (g === "关于") await page.screenshot({ path: `${OUT}/settings-about-dark.png` });
}
await b.close();
process.exit(0);
