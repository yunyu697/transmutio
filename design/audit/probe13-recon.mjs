/**
 * 第十三轮取证（只读，不改任何状态）：面层级 / 文字对比度 / 配色矩阵 / 浅色硬编码 / 小字号灰字 / 命中区。
 * 用法：node design/audit/probe13-recon.mjs（输出 JSON 到 stdout，由 PowerShell 重定向落盘）
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);

const helpers = () => {
  const parse = (s) => {
    const m = (s || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const ratio = (a, c) => {
    const x = lum(a);
    const y = lum(c);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const opaqueBg = (el) => {
    const chain = [];
    let node = el;
    while (node && node !== document.documentElement) {
      const s = getComputedStyle(node);
      if (s.backgroundImage !== "none") return null;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) {
        chain.push(c);
        if (c.a >= 0.999) break;
      }
      node = node.parentElement;
    }
    let base = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    if (base.a < 0.999) base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = chain.length - 1; i >= 0; i--) base = over(chain[i], base);
    return base;
  };
  const sel = (el) => {
    const cls = (el.className || "").toString().trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  return { parse, lum, over, ratio, opaqueBg, sel };
};

// A. 面层级：各区域实际底色（当前皮肤/配色下）
const layerInfo = await page.evaluate(() => {
  const parse = (s) => {
    const m = (s || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const pick = (s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const c = parse(cs.backgroundColor);
    return { selector: s, bg: c ? `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${c.a})` : cs.backgroundColor, L: c && c.a > 0 ? Number(lum(c).toFixed(4)) : null };
  };
  return {
    attrs: {
      theme: document.documentElement.getAttribute("data-theme"),
      palette: document.documentElement.getAttribute("data-palette"),
      skin: document.documentElement.getAttribute("data-skin"),
    },
    regions: [".app", ".rail", ".side-scroll", ".mid", ".wb-main", ".bottombar", ".statusbar"].map(pick),
    appChildren: [...document.querySelectorAll(".app > *")].map((el) => {
      const cs = getComputedStyle(el);
      const c = parse(cs.backgroundColor);
      return { tag: el.tagName.toLowerCase(), cls: (el.className || "").toString().slice(0, 40), bg: c ? `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${c.a})` : cs.backgroundColor };
    }),
  };
});

// B. 配色 × 明暗矩阵：切换 data-palette 后 --ff-* 与 .app 底色是否真的变
const palettes = ["graphite", "ocean", "amber", "forest"];
const modes = ["dark", "light"];
const matrix = [];
for (const p of palettes) {
  for (const m of modes) {
    const row = await page.evaluate(async ({ p, m }) => {
      const el = document.documentElement;
      el.setAttribute("data-palette", p);
      el.setAttribute("data-theme", m);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const cs = getComputedStyle(el);
      const app = getComputedStyle(document.querySelector(".app"));
      const v = (n) => cs.getPropertyValue(n).trim();
      return {
        palette: p,
        mode: m,
        ffBg: v("--ff-bg"),
        ffSurf: v("--ff-surf"),
        ffFg3: v("--ff-fg3"),
        ffAccent: v("--ff-accent"),
        appBg: app.backgroundColor,
      };
    }, { p, m });
    matrix.push(row);
  }
}
// 复原
await page.evaluate(async (orig) => {
  const el = document.documentElement;
  el.setAttribute("data-palette", orig.palette);
  el.setAttribute("data-theme", orig.theme);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}, layerInfo.attrs);

// C. 当前屏文字对比度：按字号分桶，列最差样本
const contrast = await page.evaluate(() => {
  const parse = (s) => {
    const m = (s || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const ratio = (a, c) => {
    const x = lum(a);
    const y = lum(c);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const opaqueBg = (el) => {
    const chain = [];
    let node = el;
    while (node && node !== document.documentElement) {
      const s = getComputedStyle(node);
      if (s.backgroundImage !== "none") return null;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) {
        chain.push(c);
        if (c.a >= 0.999) break;
      }
      node = node.parentElement;
    }
    let base = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 0, g: 0, b: 0, a: 1 };
    if (base.a < 0.999) base = { r: 24, g: 24, b: 24, a: 1 };
    for (let i = chain.length - 1; i >= 0; i--) base = over(chain[i], base);
    return base;
  };
  const sel = (el) => {
    const cls = (el.className || "").toString().trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.opacity === "0") continue;
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = opaqueBg(el);
    if (!bg) continue;
    const composed = over(fg, bg);
    const cr = ratio(composed, bg);
    out.push({
      sel: sel(el),
      text: t.textContent.trim().slice(0, 24),
      size: parseFloat(cs.fontSize),
      weight: cs.fontWeight,
      color: cs.color,
      bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
      ratio: Number(cr.toFixed(2)),
    });
  }
  const buckets = {};
  for (const row of out) {
    const need = row.size >= 24 || (row.size >= 18.66 && Number(row.weight) >= 700) ? 3 : 4.5;
    const key = `${row.size}px`;
    buckets[key] = buckets[key] || { total: 0, fail: 0, min: 99 };
    buckets[key].total += 1;
    if (row.ratio < need) buckets[key].fail += 1;
    buckets[key].min = Math.min(buckets[key].min, row.ratio);
  }
  out.sort((a, b) => a.ratio - b.ratio);
  return { total: out.length, buckets, worst: out.slice(0, 25), failCount: out.filter((r) => r.ratio < 4.5).length };
});

// D. 暗色下的浅色硬编码底
const lightOnDark = await page.evaluate(() => {
  const parse = (s) => {
    const m = (s || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const hits = [];
  for (const el of document.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    const c = parse(cs.backgroundColor);
    if (!c || c.a < 0.6) continue;
    const L = lum(c);
    if (L > 0.7) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      hits.push({
        sel: el.tagName.toLowerCase() + "." + (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."),
        bg: cs.backgroundColor,
        L: Number(L.toFixed(3)),
        w: Math.round(r.width),
        h: Math.round(r.height),
      });
    }
  }
  const uniq = new Map();
  for (const h of hits) {
    const key = h.sel + h.bg;
    uniq.set(key, (uniq.get(key) || { ...h, count: 0 }));
    uniq.get(key).count += 1;
  }
  return { total: hits.length, groups: [...uniq.values()].slice(0, 15) };
});

// E. 小字号灰字（11px 及以下 + 弱化文字槽）
const smallMuted = await page.evaluate(() => {
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--ds-color-text-muted").trim();
  const rows = [];
  for (const el of document.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    if (size > 11.5) continue;
    const txt = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(" ");
    if (!txt) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    rows.push({
      sel: el.tagName.toLowerCase() + "." + (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."),
      size,
      color: cs.color,
      text: txt.slice(0, 30),
    });
  }
  return { mutedToken: muted, count: rows.length, samples: rows.slice(0, 20) };
});

// F. 主按钮：底色 vs 文字色
const buttons = await page.evaluate(() => {
  const parse = (s) => {
    const m = (s || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, c) => {
    const x = lum(a);
    const y = lum(c);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const rows = [];
  for (const el of document.querySelectorAll("button")) {
    const cs = getComputedStyle(el);
    const bg = parse(cs.backgroundColor);
    if (!bg || bg.a < 0.5) continue;
    const fg = parse(cs.color);
    if (!fg) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 8) continue;
    const cr = ratio(fg, bg);
    rows.push({
      text: el.innerText.trim().split("\n")[0].slice(0, 20),
      cls: (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."),
      bg: cs.backgroundColor,
      fg: cs.color,
      ratio: Number(cr.toFixed(2)),
      h: Math.round(r.height),
    });
  }
  rows.sort((a, b) => a.ratio - b.ratio);
  return { total: rows.length, under45: rows.filter((r) => r.ratio < 4.5).length, worst: rows.slice(0, 12) };
});

// G. 命中区高度分布
const hitAreas = await page.evaluate(() => {
  const rows = [];
  for (const el of document.querySelectorAll("button, input, select, textarea, [role=button], .seg, .seg button, .enc-option, .side-method, .chip")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height <= 0) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    rows.push({ sel: el.tagName.toLowerCase() + "." + (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."), h: Number(r.height.toFixed(1)), w: Math.round(r.width) });
  }
  const under24 = rows.filter((r) => r.h < 24);
  const group = {};
  for (const r of under24) group[r.sel] = (group[r.sel] || 0) + 1;
  return {
    total: rows.length,
    under24: under24.length,
    bySel: Object.entries(group).sort((a, b) => b[1] - a[1]).slice(0, 12),
  };
});

const report = { layerInfo, matrix, contrast, lightOnDark, smallMuted, buttons, hitAreas };
console.log(JSON.stringify(report, null, 1));
