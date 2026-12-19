import { chromium } from "playwright-core";
import fs from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const GROUPS = {
  视频: ["视频转码", "视频压缩", "画面裁剪", "视频合并", "添加水印", "添加字幕", "音视频混流", "转 GIF", "视频分割", "图片序列转视频", "视频转图片序列"],
  音频: ["音频转码", "音频合并", "音频混音", "音频截取", "变速与变调", "音量标准化"],
  图片: ["图片批量转换", "图片压缩", "图片批量缩放", "图片裁剪", "图片加水印", "图片拼图", "图片转 GIF", "EXIF 元数据写入", "图片转 AVIF"],
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

const collect = () =>
  page.evaluate(() => {
    const vis = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true });
    const rect = (e) => e.getBoundingClientRect();

    // ---- 1 相邻兄弟间距 ----
    const tight = [];
    const stats = { hMin: 999, vMin: 999, h4: 0, v4: 0, h8: 0, v8: 0, neg: 0 };
    for (const parent of document.querySelectorAll("*")) {
      if (!vis(parent)) continue;
      const kids = [...parent.children].filter((c) => {
        if (!vis(c)) return false;
        const r = rect(c);
        return r.width > 6 && r.height > 6;
      });
      if (kids.length < 2 || kids.length > 40) continue;
      const pr = rect(parent);
      if (pr.width < 20 || pr.height < 8) continue;
      for (let i = 0; i < kids.length - 1; i++) {
        const a = rect(kids[i]), bb = rect(kids[i + 1]);
        const sameRow = Math.abs(a.y - bb.y) < Math.min(a.height, bb.height) * 0.6;
        const sameCol = Math.abs(a.x - bb.x) < Math.min(a.width, bb.width) * 0.6;
        let gap = null, dir = null;
        if (sameRow) { gap = bb.x - (a.x + a.width); dir = "h"; }
        else if (sameCol) { gap = bb.y - (a.y + a.height); dir = "v"; }
        if (gap === null) continue;
        if (gap < -2) { stats.neg++; continue; }
        if (gap > 40) continue;
        if (dir === "h") { stats.hMin = Math.min(stats.hMin, Math.round(gap)); if (gap < 4) stats.h4++; if (gap < 8) stats.h8++; }
        else { stats.vMin = Math.min(stats.vMin, Math.round(gap)); if (gap < 4) stats.v4++; if (gap < 8) stats.v8++; }
        if (gap < 4) {
          tight.push({
            dir, gap: Math.round(gap * 10) / 10,
            parent: (parent.className || "").toString().slice(0, 26) || parent.tagName,
            a: (kids[i].innerText || "").trim().slice(0, 14) || (kids[i].className || "").toString().slice(0, 16),
            b: (kids[i + 1].innerText || "").trim().slice(0, 14) || (kids[i + 1].className || "").toString().slice(0, 16),
            x: Math.round(a.x), y: Math.round(a.y),
          });
        }
      }
    }

    // ---- 2 内边距 ----
    const padTight = [];
    for (const e of document.querySelectorAll("button, input, select, label, [role=button], .field, .row, td")) {
      if (!vis(e)) continue;
      const st = getComputedStyle(e);
      const r = rect(e);
      if (r.width < 20 || r.height < 14) continue;
      const p = { t: parseFloat(st.paddingTop), b: parseFloat(st.paddingBottom), l: parseFloat(st.paddingLeft), r: parseFloat(st.paddingRight) };
      const minPad = Math.min(p.t, p.b, p.l, p.r);
      if (minPad < 4) {
        padTight.push({ cls: (e.className || "").toString().slice(0, 24) || e.tagName, t: (e.innerText || "").trim().slice(0, 12), p, h: Math.round(r.height) });
      }
    }

    // ---- 3 行高挤 ----
    const tightLines = [];
    for (const e of document.querySelectorAll("*")) {
      if (!vis(e)) continue;
      if (e.children.length > 0) continue;
      if (!(e.innerText || "").trim()) continue;
      const st = getComputedStyle(e);
      const fs = parseFloat(st.fontSize);
      const lh = st.lineHeight === "normal" ? fs * 1.2 : parseFloat(st.lineHeight);
      if (!fs || !lh) continue;
      if (lh / fs < 1.25) tightLines.push({ cls: (e.className || "").toString().slice(0, 22), t: (e.innerText || "").trim().slice(0, 12), fs, lh, r: Math.round(lh / fs * 100) / 100 });
    }

    // ---- 4 同一 onClick 多入口 ----
    const handlers = new Map();
    for (const e of document.querySelectorAll("*")) {
      if (!vis(e)) continue;
      const k = Object.keys(e).find((x) => x.startsWith("__reactProps$"));
      if (!k) continue;
      const oc = e[k] && e[k].onClick;
      if (typeof oc !== "function") continue;
      if (!handlers.has(oc)) handlers.set(oc, []);
      handlers.get(oc).push({
        t: (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 16) || e.getAttribute("aria-label") || "",
        cls: (e.className || "").toString().slice(0, 22),
        tag: e.tagName,
        x: Math.round(rect(e).x), y: Math.round(rect(e).y),
      });
    }
    const dupHandlers = [];
    for (const [, els] of handlers) {
      const uniq = [];
      const seen = new Set();
      for (const el of els) {
        const sig = `${el.cls}|${el.t}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        uniq.push(el);
      }
      if (uniq.length >= 2) dupHandlers.push(uniq);
    }

    // ---- 5 同文案多入口 ----
    const textMap = new Map();
    for (const e of document.querySelectorAll("button, [role=button], a, label[for]")) {
      if (!vis(e)) continue;
      const t = (e.innerText || "").trim();
      if (t.length < 2) continue;
      if (!textMap.has(t)) textMap.set(t, []);
      textMap.get(t).push({ cls: (e.className || "").toString().slice(0, 22), x: Math.round(rect(e).x), y: Math.round(rect(e).y) });
    }
    const dupText = [...textMap.entries()].filter(([, v]) => v.length >= 2).map(([t, v]) => ({ t: t.slice(0, 18), n: v.length, where: v.map((x) => `${x.x},${x.y}`) }));

    return {
      stats,
      tightCount: tight.length,
      tight: tight.slice(0, 22),
      padCount: padTight.length,
      pad: padTight.slice(0, 14),
      lineCount: tightLines.length,
      lines: tightLines.slice(0, 12),
      dupHandlers: dupHandlers.map((g) => g.slice(0, 4)),
      dupText,
    };
  });

const all = [];
for (const [g, list] of Object.entries(GROUPS)) {
  await page.evaluate((gg) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === gg);
    if (el) el.click();
  }, g);
  await page.waitForTimeout(260);
  for (const m of list) {
    const ok = await page.evaluate((mm) => {
      const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === mm);
      if (!el) return false;
      el.click();
      return true;
    }, m);
    if (!ok) { all.push({ group: g, screen: m, missing: true }); continue; }
    await page.waitForTimeout(300);
    const d = await collect();
    all.push({ group: g, screen: m, ...d });
    console.log(`${m}\th<4:${d.stats.h4} v<4:${d.stats.v4}\tvMin:${d.stats.vMin} hMin:${d.stats.hMin}\tpad:${d.padCount}\tline:${d.lineCount}\t同handler:${d.dupHandlers.length}\t同文案:${d.dupText.length}`);
  }
}
fs.writeFileSync(`${OUT}/geometry.json`, JSON.stringify(all, null, 1), "utf8");
await b.close();
process.exit(0);
