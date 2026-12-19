import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const METHODS = [
  "视频转码", "视频压缩", "画面裁剪", "视频合并", "添加水印", "添加字幕",
  "音视频混流", "转 GIF", "视频分割", "图片序列转视频", "视频转图片序列",
];
const AUDIO = ["音频转码", "音频合并", "音频混音", "音频截取", "变速与变调", "音量标准化"];
const IMAGE = ["图片批量转换", "图片压缩", "图片批量缩放", "图片裁剪", "图片加水印", "图片拼图", "图片转 GIF", "EXIF 元数据写入", "图片转 AVIF"];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(400);

// 若设置弹窗仍在，先关掉
for (let i = 0; i < 3; i++) {
  const open = await page.evaluate(() => {
    const t = document.body.innerText.slice(0, 40);
    return /设置与能力/.test(document.body.innerText) && !!document.querySelector(".dlg, .modal, [class*=modal]");
  });
  if (!open) break;
  await page.evaluate(() => {
    const c = [...document.querySelectorAll("button")].find((e) => (e.getAttribute("aria-label") || "").includes("关闭") || e.innerText.trim() === "关闭");
    if (c) c.click();
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

const clickMethod = async (name) => {
  const ok = await page.evaluate((n) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === n);
    if (!el) return false;
    el.click();
    return true;
  }, name);
  await page.waitForTimeout(280);
  return ok;
};

const collect = () =>
  page.evaluate(() => {
    const parse = (s) => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] };
    };
    const over = (f, bg) => ({ r: f.r * f.a + bg.r * (1 - f.a), g: f.g * f.a + bg.g * (1 - f.a), b: f.b * f.a + bg.b * (1 - f.a), a: 1 });
    const effBg = (el) => {
      const st = [];
      let n = el;
      while (n && n.nodeType === 1) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) st.push(c);
        n = n.parentElement;
      }
      st.push({ r: 255, g: 255, b: 255, a: 1 });
      let acc = st.pop();
      while (st.length) acc = over(st.pop(), acc);
      return acc;
    };
    const lum = (c) => {
      const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const cr = (a, b) => { const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };
    const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
    const vis = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true });

    // 1 文本对比度
    const bad = [];
    let total = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const t = (n.textContent || "").trim();
      if (!t) continue;
      const el = n.parentElement;
      const st = getComputedStyle(el);
      if (st.visibility === "hidden" || st.display === "none" || parseFloat(st.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const fg = parse(st.color);
      if (!fg) continue;
      const bg = effBg(el);
      const fgC = fg.a < 1 ? over(fg, bg) : fg;
      total += 1;
      const ratio = cr(fgC, bg);
      const size = parseFloat(st.fontSize);
      const bold = parseInt(st.fontWeight, 10) >= 600;
      const large = size >= 24 || (size >= 18.66 && bold);
      const need = large ? 3 : 4.5;
      if (ratio < need) bad.push({ t: t.slice(0, 20), cls: (el.className || "").toString().slice(0, 34), size, ratio: Math.round(ratio * 100) / 100, fg: hex(fgC), bg: hex(bg) });
    }

    // 2 命中区
    const clickable = [...document.querySelectorAll("button, a, [role=button], input, select, label, summary")]
      .filter((e) => vis(e) && e.getBoundingClientRect().width > 0 && !e.disabled);
    const small = clickable
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { t: (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 22) || e.getAttribute("aria-label") || e.name || e.type, w: Math.round(r.width), h: Math.round(r.height), cls: (e.className || "").toString().slice(0, 30) };
      })
      .filter((e) => e.h < 24 || e.w < 24);

    // 3 遮挡
    const occluded = [];
    for (const e of clickable) {
      const r = e.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
      const top = document.elementFromPoint(cx, cy);
      if (!top) continue;
      if (top === e || e.contains(top) || top.contains(e)) continue;
      occluded.push({
        t: (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 20) || e.getAttribute("aria-label") || e.className.toString().slice(0, 20),
        by: (top.className || "").toString().slice(0, 34) || top.tagName,
        byText: (top.innerText || "").trim().replace(/\s+/g, " ").slice(0, 22),
      });
    }

    // 4 截断 / 溢出
    const clipped = [];
    for (const e of document.querySelectorAll("*")) {
      if (!vis(e)) continue;
      const st = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      if (r.width < 20 || r.height < 12) continue;
      const hiddenX = st.overflowX === "hidden" || st.overflow === "hidden" || st.textOverflow === "ellipsis";
      const hiddenY = st.overflowY === "hidden" || st.overflow === "hidden";
      const dx = e.scrollWidth - e.clientWidth;
      const dy = e.scrollHeight - e.clientHeight;
      if ((hiddenX && dx > 2) || (hiddenY && dy > 2)) {
        clipped.push({ cls: (e.className || "").toString().slice(0, 30) || e.tagName, dx, dy, t: (e.innerText || "").trim().slice(0, 16), h: Math.round(r.height) });
      }
    }

    // 5 状态矛盾：disabled 但视觉像可用 / class on 但不可点
    const stateOdd = [];
    for (const e of document.querySelectorAll("button, [role=button]")) {
      if (!vis(e)) continue;
      const st = getComputedStyle(e);
      const looksOn = e.className.toString().includes("on") || e.className.toString().includes("active");
      if (e.disabled && !(st.opacity < 0.7 || st.cursor === "not-allowed")) {
        stateOdd.push({ t: (e.innerText || "").trim().slice(0, 18), why: "disabled 但无禁用视觉", op: st.opacity, cur: st.cursor });
      }
      if (!e.disabled && st.cursor !== "pointer" && (e.innerText || "").trim()) {
        stateOdd.push({ t: (e.innerText || "").trim().slice(0, 18), why: "可点但 cursor 非 pointer", cur: st.cursor });
      }
    }

    // 6 token 实测
    const rs = getComputedStyle(document.documentElement);
    const tokens = {};
    for (const k of ["--ff-bg", "--ff-bg2", "--ff-surf", "--ff-surf2", "--ff-surf3", "--ff-fg", "--ff-fg2", "--ff-fg3", "--ff-accent", "--ff-line"]) {
      const v = rs.getPropertyValue(k).trim();
      if (v) tokens[k] = v;
    }

    // 7 重复文案
    const dupText = {};
    for (const e of document.querySelectorAll("*")) {
      if (!vis(e)) continue;
      if (e.children.length > 0) continue;
      const t = (e.innerText || "").trim();
      if (t.length < 8) continue;
      dupText[t] = (dupText[t] || 0) + 1;
    }
    const dups = Object.entries(dupText).filter(([, c]) => c > 1).map(([t, c]) => ({ t: t.slice(0, 30), c }));

    return {
      theme: document.documentElement.getAttribute("data-theme"),
      palette: document.documentElement.getAttribute("data-palette"),
      skin: document.documentElement.getAttribute("data-skin"),
      tokens,
      textTotal: total,
      badCount: bad.length,
      bad,
      clickable: clickable.length,
      smallCount: small.length,
      small: small.slice(0, 40),
      occludedCount: occluded.length,
      occluded: occluded.slice(0, 20),
      clippedCount: clipped.length,
      clipped: clipped.slice(0, 20),
      stateOdd: stateOdd.slice(0, 20),
      dups: dups.slice(0, 10),
    };
  });

const groups = [["视频", METHODS], ["音频", AUDIO], ["图片", IMAGE]];
const all = [];
for (const [group, list] of groups) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  const present = await page.evaluate(() => [...document.querySelectorAll("button.side-method")].map((e) => e.innerText.trim()));
  for (const m of list) {
    if (!present.includes(m)) { all.push({ group, screen: m, missing: true }); continue; }
    const clicked = await clickMethod(m);
    if (!clicked) { all.push({ group, screen: m, noMethod: true }); continue; }
    const d = await collect();
    all.push({ group, screen: m, ...d });
    await page.screenshot({ path: `${OUT}/shot-${m.replace(/[\\/:*?"<>| ]/g, "_")}.png` });
  }
}

fs.writeFileSync(`${OUT}/matrix-screens.json`, JSON.stringify(all, null, 1), "utf8");
const summary = all.filter((x) => !x.missing && !x.noMethod).map((x) => `${x.screen}\t文本${x.textTotal}/bad${x.badCount}\t小命中${x.smallCount}\t遮挡${x.occludedCount}\t截断${x.clippedCount}\t状态异常${x.stateOdd.length}\t重复文案${x.dups.length}`);
console.log(summary.join("\n"));
console.log("screens:", all.length);
await b.close();
process.exit(0);
