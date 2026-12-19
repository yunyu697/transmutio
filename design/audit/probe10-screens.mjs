import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const METHODS = ["视频转码","视频压缩","画面裁剪","视频合并","添加水印","添加字幕","音视频混流","转 GIF","视频分割","图片序列转视频","视频转图片序列"];
const AUDIO = ["音频转码","音频合并","音频混音","音频截取","变速与变调","音量标准化"];
const IMAGE = ["图片批量转换","图片压缩","图片批量缩放","图片裁剪","图片加水印","图片拼图","图片转 GIF","EXIF 元数据写入","图片转 AVIF"];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(400);
for (let i = 0; i < 3; i++) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
}

const collect = () => page.evaluate(() => {
  const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r:p[0],g:p[1],b:p[2],a:p[3]===undefined?1:p[3] }; };
  const over = (f,bg) => ({ r:f.r*f.a+bg.r*(1-f.a), g:f.g*f.a+bg.g*(1-f.a), b:f.b*f.a+bg.b*(1-f.a), a:1 });
  const effBg = (el) => { const st=[]; let n=el; while(n&&n.nodeType===1){ const c=parse(getComputedStyle(n).backgroundColor); if(c&&c.a>0) st.push(c); n=n.parentElement; } st.push({r:255,g:255,b:255,a:1}); let acc=st.pop(); while(st.length) acc=over(st.pop(),acc); return acc; };
  const lum = (c) => { const f=(v)=>{const s=v/255;return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4);}; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const cr = (a,b) => { const l1=lum(a),l2=lum(b); const hi=Math.max(l1,l2),lo=Math.min(l1,l2); return (hi+0.05)/(lo+0.05); };
  const hex = (c) => "#"+[c.r,c.g,c.b].map(v=>Math.round(v).toString(16).padStart(2,"0")).join("");
  const vis = (el) => el.checkVisibility({visibilityProperty:true,opacityProperty:true,contentVisibilityAuto:true});

  // 1 文本对比度
  const bad=[]; let total=0; const smallFont=[];
  const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let n;
  while((n=w.nextNode())){
    const t=(n.textContent||"").trim(); if(!t) continue;
    const el=n.parentElement; if(!el) continue;
    const st=getComputedStyle(el);
    if(st.visibility==="hidden"||st.display==="none"||parseFloat(st.opacity)===0) continue;
    const r=el.getBoundingClientRect(); if(r.width<2||r.height<2) continue;
    const fg=parse(st.color); if(!fg) continue;
    const bg=effBg(el); const fgC=fg.a<1?over(fg,bg):fg;
    total++;
    const ratio=cr(fgC,bg); const size=parseFloat(st.fontSize);
    const bold=parseInt(st.fontWeight,10)>=600;
    const large=size>=24||(size>=18.66&&bold);
    const need=large?3:4.5;
    if(ratio<need) bad.push({t:t.slice(0,18),cls:(el.className||"").toString().slice(0,30),size,ratio:Math.round(ratio*100)/100,fg:hex(fgC),bg:hex(bg)});
    if(size<11) smallFont.push({t:t.slice(0,16),size,cls:(el.className||"").toString().slice(0,26)});
  }

  // 2 命中区
  const clickable=[...document.querySelectorAll("button,a,[role=button],input,select,label,summary")].filter(e=>vis(e)&&e.getBoundingClientRect().width>0&&!e.disabled);
  const small=clickable.map(e=>{const r=e.getBoundingClientRect();return {t:(e.innerText||"").trim().replace(/\s+/g," ").slice(0,20)||e.getAttribute("aria-label")||e.name||e.type,w:Math.round(r.width),h:Math.round(r.height),cls:(e.className||"").toString().slice(0,26)};}).filter(e=>e.h<24||e.w<24);

  // 3 遮挡
  const occluded=[];
  for(const e of clickable){ const r=e.getBoundingClientRect(); if(r.width<8||r.height<8) continue;
    const cx=r.x+r.width/2, cy=r.y+r.height/2; if(cx<0||cy<0||cx>innerWidth||cy>innerHeight) continue;
    const top=document.elementFromPoint(cx,cy); if(!top||top===e||e.contains(top)||top.contains(e)) continue;
    occluded.push({t:(e.innerText||"").trim().replace(/\s+/g," ").slice(0,18)||e.className.toString().slice(0,18),by:(top.className||"").toString().slice(0,30)||top.tagName,byText:(top.innerText||"").trim().replace(/\s+/g," ").slice(0,18)});
  }

  // 4 截断
  const clipped=[];
  for(const e of document.querySelectorAll("*")){
    if(!vis(e)) continue; const st=getComputedStyle(e); const r=e.getBoundingClientRect();
    if(r.width<20||r.height<12) continue;
    const hx=st.overflowX==="hidden"||st.overflow==="hidden"||st.textOverflow==="ellipsis";
    const hy=st.overflowY==="hidden"||st.overflow==="hidden";
    const dx=e.scrollWidth-e.clientWidth, dy=e.scrollHeight-e.clientHeight;
    if((hx&&dx>2)||(hy&&dy>2)) clipped.push({cls:(e.className||"").toString().slice(0,26)||e.tagName,dx,dy,t:(e.innerText||"").trim().slice(0,14)});
  }

  // 5 零间距相邻对（同容器 flex/grid，gap 0，子块都有底色或描边）
  const zeroGap=[];
  for(const c of document.querySelectorAll("div,section,ul,nav,form")){
    if(!vis(c)) continue; const st=getComputedStyle(c);
    if(!/flex|grid/.test(st.display)) continue;
    const kr=parseFloat(st.rowGap||"0"), kc=parseFloat(st.columnGap||"0");
    if(kr>0&&kc>0) continue;
    const kids=[...c.children].filter(k=>k.nodeType===1&&vis(k)&&k.getBoundingClientRect().height>4);
    if(kids.length<2) continue;
    for(let i=0;i<kids.length-1;i++){
      const a=kids[i].getBoundingClientRect(), d=kids[i+1].getBoundingClientRect();
      const vertical=Math.abs(a.left-d.left)<2;
      const gap=vertical?Math.round((d.top-a.bottom)*10)/10:Math.round((d.left-a.right)*10)/10;
      if(gap===0){
        const ks=getComputedStyle(kids[i]), ks2=getComputedStyle(kids[i+1]);
        const decorated=(parse(ks.backgroundColor)?.a>0)||(parse(ks2.backgroundColor)?.a>0)||parseFloat(ks.borderBottomWidth)>0||parseFloat(ks2.borderTopWidth)>0;
        if(decorated) zeroGap.push({p:(c.className||"").toString().slice(0,24),a:(kids[i].className||"").toString().slice(0,20),b:(kids[i+1].className||"").toString().slice(0,20),dir:vertical?"v":"h"});
      }
    }
  }

  // 6 无障碍名缺失
  const noName=[];
  for(const e of clickable){
    const t=(e.innerText||"").trim();
    const al=e.getAttribute("aria-label")||e.getAttribute("title")||e.getAttribute("aria-labelledby");
    if(!t&&!al) noName.push({tag:e.tagName,cls:(e.className||"").toString().slice(0,30),w:Math.round(e.getBoundingClientRect().width)});
  }

  // 7 动效 + reduced-motion
  let trans=0,maxDur=0;
  for(const e of document.querySelectorAll("*")){
    const st=getComputedStyle(e); const d=st.transitionDuration;
    if(d&&d!=="0s"){ trans++; const v=Math.max(...d.split(",").map(x=>parseFloat(x)||0)); if(v>maxDur) maxDur=v; }
  }
  let rm=false;
  for(const ss of document.styleSheets){ try{ for(const r of ss.cssRules){ if(r.conditionText&&/prefers-reduced-motion/.test(r.conditionText)) rm=true; } }catch{} }

  // 8 滚动容器
  const scrollers=[...document.querySelectorAll("*")].filter(e=>vis(e)&&(e.scrollHeight-e.clientHeight>4)&&/auto|scroll/.test(getComputedStyle(e).overflowY)).map(e=>({cls:(e.className||"").toString().slice(0,26),dh:e.scrollHeight-e.clientHeight}));

  const rs=getComputedStyle(document.documentElement); const tokens={};
  for(const k of ["--ff-bg","--ff-bg2","--ff-surf","--ff-surf2","--ff-fg","--ff-fg2","--ff-fg3","--ff-accent"]){ const v=rs.getPropertyValue(k).trim(); if(v) tokens[k]=v; }

  return {theme:document.documentElement.getAttribute("data-theme"),palette:document.documentElement.getAttribute("data-palette"),skin:document.documentElement.getAttribute("data-skin"),vp:[innerWidth,innerHeight],tokens,
    textTotal:total,badCount:bad.length,bad:bad.slice(0,25),smallFontCount:smallFont.length,smallFont:smallFont.slice(0,12),
    clickable:clickable.length,smallCount:small.length,small:small.slice(0,30),occludedCount:occluded.length,occluded:occluded.slice(0,15),
    clippedCount:clipped.length,clipped:clipped.slice(0,15),zeroGapCount:zeroGap.length,zeroGap:zeroGap.slice(0,20),
    noNameCount:noName.length,noName:noName.slice(0,15),trans,maxDur,reducedMotion:rm,scrollers};
});

const clickGroup = async (g) => { await page.evaluate((x)=>{const el=[...document.querySelectorAll("button.grow")].find(e=>e.innerText.trim()===x); if(el) el.click();},g); await page.waitForTimeout(260); };
const clickMethod = async (m) => page.evaluate((x)=>{const el=[...document.querySelectorAll("button.side-method")].find(e=>e.innerText.trim()===x); if(!el) return false; el.click(); return true;},m);

const tag = process.argv[2] || "A";
const all=[];
for(const [group,list] of [["视频",METHODS],["音频",AUDIO],["图片",IMAGE]]){
  await clickGroup(group);
  const present = await page.evaluate(()=>[...document.querySelectorAll("button.side-method")].map(e=>e.innerText.trim()));
  for(const m of list){
    if(!present.includes(m)){ all.push({group,screen:m,missing:true}); continue; }
    if(!(await clickMethod(m))){ all.push({group,screen:m,noMethod:true}); continue; }
    await page.waitForTimeout(300);
    const d = await collect();
    all.push({group,screen:m,...d});
    if(tag==="A") await page.screenshot({path:`${OUT}/r10-${m.replace(/[\\/:*?"<>| ]/g,"_")}.png`});
  }
}
fs.writeFileSync(`${OUT}/round10-screens-${tag}.json`, JSON.stringify(all,null,1),"utf8");
for(const x of all){
  if(x.missing||x.noMethod){ console.log(`${x.screen}\t缺失`); continue; }
  console.log(`${x.screen}\t文${x.textTotal}/bad${x.badCount}\t小字${x.smallFontCount}\t命中${x.clickable}/<24 ${x.smallCount}\t遮挡${x.occludedCount}\t截断${x.clippedCount}\t零距${x.zeroGapCount}\t无名${x.noNameCount}\t动${x.trans}/${x.maxDur}s\trm=${x.reducedMotion}`);
}
console.log("vp", all.find(x=>x.vp)?.vp, "screens", all.length);
await b.close();
process.exit(0);
