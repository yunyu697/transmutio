import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(1200);

const data = await page.evaluate(() => {
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] };
  };
  const over = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const effectiveBg = (el) => {
    const stack = [];
    let n = el;
    while (n && n.nodeType === 1) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) stack.push(c);
      n = n.parentElement;
    }
    stack.push({ r: 255, g: 255, b: 255, a: 1 });
    let acc = stack.pop();
    while (stack.length) acc = over(stack.pop(), acc);
    return acc;
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  };
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

  const root = document.documentElement;
  const theme = root.getAttribute("data-theme");
  const palette = root.getAttribute("data-palette");
  const skin = root.getAttribute("data-skin");

  // 骨架：body 起三层
  const skeleton = [];
  const walk = (el, depth) => {
    if (depth > 3) return;
    for (const c of [...el.children]) {
      const r = c.getBoundingClientRect();
      if (r.width < 20 || r.height < 10) continue;
      const bg = effectiveBg(c);
      skeleton.push({
        d: depth, tag: c.tagName, cls: (c.className || "").toString().slice(0, 60),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        pos: getComputedStyle(c).position, bg: hex(bg),
      });
      walk(c, depth + 1);
    }
  };
  walk(document.body, 1);

  const sel = [
    ["body", "body"],
    ["sidebar", ".sidebar, .rail, nav"],
    ["main", ".main, .work, .stagewrap"],
    ["params", ".params, .side, .right"],
    ["bottombar", ".fbar, .foot, .bottom"],
    ["card", ".card, .pcard, .blk"],
    ["input", "input, select"],
    ["btn-main", "button.main"],
    ["chip", ".chip, .scene, .sg"],
  ];
  const faces = [];
  for (const [name, s] of sel) {
    const els = [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().width > 0);
    if (!els.length) { faces.push({ name, count: 0 }); continue; }
    const e = els[0];
    const st = getComputedStyle(e);
    faces.push({
      name, count: els.length,
      cls: (e.className || "").toString().slice(0, 40),
      bg: hex(effectiveBg(e)),
      bgRaw: st.backgroundColor,
      border: st.borderTopWidth + " " + st.borderTopColor,
      shadow: st.boxShadow.slice(0, 60),
      color: st.color,
    });
  }

  // 文本对比度全量（可见文本节点）
  const bad = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  let total = 0;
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
    const bg = effectiveBg(el);
    const fgC = fg.a < 1 ? over(fg, bg) : fg;
    total += 1;
    const ratio = contrast(fgC, bg);
    const size = parseFloat(st.fontSize);
    const bold = parseInt(st.fontWeight, 10) >= 600;
    const large = size >= 24 || (size >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    if (ratio < need) {
      bad.push({ t: t.slice(0, 18), cls: (el.className || "").toString().slice(0, 32), size, ratio: Math.round(ratio * 100) / 100, need, fg: hex(fgC), bg: hex(bg) });
    }
  }

  return { theme, palette, skin, skeleton: skeleton.slice(0, 40), faces, textTotal: total, contrastBad: bad.length, badSample: bad.slice(0, 24) };
});
console.log(JSON.stringify(data, null, 1).slice(0, 6000));
await page.screenshot({ path: `${OUT}-dark-main.png` });
await b.close();
process.exit(0);
