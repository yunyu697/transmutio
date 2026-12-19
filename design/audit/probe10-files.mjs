import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const FILES = {
  video: [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"],
  audio: [MEDIA + "旁白.mp3", MEDIA + "旁白.mp3"],
  image: [OUT + "\\r10-视频转码.png", OUT + "\\r10-图片压缩.png"],
};
const LIST = [
  ["视频","视频转码","video"],["视频","视频压缩","video"],["视频","画面裁剪","video"],["视频","视频合并","video"],
  ["视频","添加水印","video"],["视频","添加字幕","video"],["视频","音视频混流","video"],["视频","转 GIF","video"],
  ["视频","视频分割","video"],["视频","图片序列转视频","image"],["视频","视频转图片序列","video"],
  ["音频","音频转码","audio"],["音频","音频合并","audio"],["音频","音频混音","audio"],["音频","音频截取","audio"],
  ["音频","变速与变调","audio"],["音频","音量标准化","audio"],
  ["图片","图片批量转换","image"],["图片","图片压缩","image"],["图片","图片批量缩放","image"],["图片","图片裁剪","image"],
  ["图片","图片加水印","image"],["图片","图片拼图","image"],["图片","图片转 GIF","image"],["图片","EXIF 元数据写入","image"],
  ["图片","图片转 AVIF","image"],
];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];

const collect = () => page.evaluate(() => {
  const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r:p[0],g:p[1],b:p[2],a:p[3]===undefined?1:p[3] }; };
  const over = (f,bg) => ({ r:f.r*f.a+bg.r*(1-f.a), g:f.g*f.a+bg.g*(1-f.a), b:f.b*f.a+bg.b*(1-f.a), a:1 });
  const effBg = (el) => { const st=[]; let n=el; while(n&&n.nodeType===1){ const c=parse(getComputedStyle(n).backgroundColor); if(c&&c.a>0) st.push(c); n=n.parentElement; } st.push({r:255,g:255,b:255,a:1}); let acc=st.pop(); while(st.length) acc=over(st.pop(),acc); return acc; };
  const lum = (c) => { const f=(v)=>{const s=v/255;return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4);}; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const cr = (a,b) => { const l1=lum(a),l2=lum(b); const hi=Math.max(l1,l2),lo=Math.min(l1,l2); return (hi+0.05)/(lo+0.05); };
  const vis = (el) => el.checkVisibility({visibilityProperty:true,opacityProperty:true,contentVisibilityAuto:true});
  const bad=[]; let total=0;
  const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let n;
  while((n=w.nextNode())){
    const t=(n.textContent||"").trim(); if(!t) continue;
    const el=n.parentElement; if(!el) continue; const st=getComputedStyle(el);
    if(st.visibility==="hidden"||st.display==="none"||parseFloat(st.opacity)===0) continue;
    const r=el.getBoundingClientRect(); if(r.width<2||r.height<2) continue;
    const fg=parse(st.color); if(!fg) continue; const bg=effBg(el); const fgC=fg.a<1?over(fg,bg):fg;
    total++; const ratio=cr(fgC,bg); const size=parseFloat(st.fontSize); const bold=parseInt(st.fontWeight,10)>=600;
    const need=(size>=24||(size>=18.66&&bold))?3:4.5;
    if(ratio<need) bad.push({t:t.slice(0,16),size,ratio:Math.round(ratio*100)/100});
  }
  const clickable=[...document.querySelectorAll("button,a,[role=button],input,select,label,summary")].filter(e=>vis(e)&&e.getBoundingClientRect().width>0&&!e.disabled);
  const small=clickable.map(e=>{const r=e.getBoundingClientRect();return {t:(e.innerText||"").trim().replace(/\s+/g," ").slice(0,18)||e.getAttribute("aria-label")||e.type,w:Math.round(r.width),h:Math.round(r.height)};}).filter(e=>e.h<24||e.w<24);
  const occluded=[];
  for(const e of clickable){ const r=e.getBoundingClientRect(); if(r.width<8||r.height<8) continue; const cx=r.x+r.width/2, cy=r.y+r.height/2;
    if(cx<0||cy<0||cx>innerWidth||cy>innerHeight) continue; const top=document.elementFromPoint(cx,cy);
    if(!top||top===e||e.contains(top)||top.contains(e)) continue;
    occluded.push({t:(e.innerText||"").trim().slice(0,16),by:(top.className||"").toString().slice(0,26)});
  }
  const drop = document.querySelector(".ds-drop");
  const stage = document.querySelector("[class*=stage], .edit, .wb-stage");
  const emptyRe = document.body.innerText.match(/拖.{0,6}到这里|还没有|暂无/g) || [];
  return { main: (document.querySelector("button.main")?.innerText||"").trim(), mainDisabled: !!document.querySelector("button.main")?.disabled,
    textTotal: total, badCount: bad.length, bad: bad.slice(0,12), smallCount: small.length, small: small.slice(0,12),
    occludedCount: occluded.length, occluded: occluded.slice(0,8),
    dropVisible: !!drop && vis(drop), emptyWords: [...new Set(emptyRe)].slice(0,4),
    stageVisible: !!stage && vis(stage), rowsInList: document.querySelectorAll("[class*=flist] > *, .filelist > *").length,
    chipsVisible: document.querySelectorAll(".ps").length };
});

const clearJobs = async () => {
  await page.evaluate(() => { const t = [...document.querySelectorAll("button")].find(e => e.getAttribute("aria-label") === "任务中心"); if (t) t.click(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => { const f = document.querySelector(".tasks-foot"); const b = [...(f?.querySelectorAll("button")||[])].find(x => (x.innerText||"").trim() === "清理已完成"); if (b) b.click(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { const t = [...document.querySelectorAll("button")].find(e => e.getAttribute("aria-label") === "任务中心"); if (t) t.click(); });
  await page.waitForTimeout(300);
};

const results = [];
for (const [group, m, kind] of LIST) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  await page.evaluate((g) => { const el = [...document.querySelectorAll("button.grow")].find(e => e.innerText.trim() === g); if (el) el.click(); }, group);
  await page.waitForTimeout(250);
  const ok = await page.evaluate((x) => { const el = [...document.querySelectorAll("button.side-method")].find(e => e.innerText.trim() === x); if (!el) return false; el.click(); return true; }, m);
  if (!ok) { results.push({ screen: m, noMethod: true }); continue; }
  await page.waitForTimeout(400);
  const before = await collect();

  const inj = await page.evaluate(async (ps) => {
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
          if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ hook: i, dispatch: h.queue.dispatch, len: arr.length, name: f.type.name || "anon" });
          h = h.next; i++;
        }
      }
      walk(f.child, d + 1); walk(f.sibling, d);
    };
    walk(rootEl[ck], 0);
    let used = null;
    for (const tg of targets) {
      tg.dispatch(files);
      await new Promise((r) => setTimeout(r, 420));
      const rowCount = document.querySelectorAll("[class*=flist] > *, .filelist > *, [class*=frow]").length;
      const btn = (document.querySelector("button.main")?.innerText || "").trim();
      if (rowCount > 0 || (btn && !/加入文件|选择文件/.test(btn))) { used = tg; break; }
      tg.dispatch([]);
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 500));
    return { cand: targets.length, used: used ? `${used.name}#${used.hook}` : null };
  }, FILES[kind]);

  const after = await collect();
  await page.screenshot({ path: `${OUT}/r10f-${m.replace(/[\\/:*?"<>| ]/g, "_")}.png` });

  // 点主键（有文件态），记录入队结果
  const clicked = await page.evaluate(() => { const bt = document.querySelector("button.main"); if (!bt || bt.disabled) return false; bt.click(); return true; });
  await page.waitForTimeout(1400);
  const act = await page.evaluate(() => ({
    toast: (document.querySelector("[class*=toast]")?.innerText || "").trim().slice(0, 40),
    pill: ([...document.querySelectorAll(".pill")].map(e=>(e.innerText||"").trim()).find(t=>/队列/.test(t))||"").replace(/\n/g,"/"),
    drawerRows: document.querySelectorAll(".trow").length,
  }));

  results.push({ screen: m, kind, inj, before, after, clicked, act });
  await clearJobs();
  const rowsTail = await page.evaluate(() => document.querySelectorAll(".trow").length);
  results[results.length - 1].afterClear = rowsTail;
}

fs.writeFileSync(`${OUT}/round10-files.json`, JSON.stringify(results, null, 1), "utf8");
for (const r of results) {
  if (r.noMethod) { console.log(`${r.screen}\t缺失`); continue; }
  console.log(`${r.screen}\tinj=${r.inj.used || "FAIL"}\t主「${r.after.main}」drop=${r.after.dropVisible}\t空词${r.after.emptyWords.join(",")}\tbad ${r.before.badCount}→${r.after.badCount}\t小命中${r.after.smallCount}\t遮挡${r.after.occludedCount}\t点=${r.clicked} toast「${r.act.toast}」${r.act.pill} rows=${r.act.drawerRows}→${r.afterClear}`);
}
await b.close();
process.exit(0);
