import { chromium } from "playwright-core";
import fs from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

// 关任务抽屉，回到视频转码
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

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
    const lum = (c) => { const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const cr = (a, b) => { const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };
    const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

    let total = 0, bad = 0;
    const badPairs = {};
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
      total++;
      const ratio = cr(fgC, bg);
      const size = parseFloat(st.fontSize);
      const bold = parseInt(st.fontWeight, 10) >= 600;
      const large = size >= 24 || (size >= 18.66 && bold);
      if (ratio < (large ? 3 : 4.5)) {
        bad++;
        const k = `${hex(fgC)}@${hex(bg)}`;
        badPairs[k] = (badPairs[k] || 0) + 1;
      }
    }
    const rs = getComputedStyle(document.documentElement);
    const tok = {};
    for (const k of ["--ff-bg", "--ff-surf", "--ff-fg2", "--ff-fg3", "--ff-accent"]) tok[k] = rs.getPropertyValue(k).trim();
    // 侧栏选中项
    const act = document.querySelector("button.side-method.active");
    const actInfo = act ? { bg: hex(effBg(act)), color: act.style.color || getComputedStyle(act).color, ratio: Math.round(cr(parse(getComputedStyle(act).color), effBg(act)) * 100) / 100 } : null;
    return { total, bad, pct: Math.round((bad / total) * 1000) / 10, top: Object.entries(badPairs).sort((a, b) => b[1] - a[1]).slice(0, 4), tok, actInfo, theme: document.documentElement.getAttribute("data-theme"), palette: document.documentElement.getAttribute("data-palette") };
  });

const rows = [];
const save = { theme: await page.evaluate(() => document.documentElement.getAttribute("data-theme")), palette: await page.evaluate(() => document.documentElement.getAttribute("data-palette")), skin: await page.evaluate(() => document.documentElement.getAttribute("data-skin")) };

for (const theme of ["dark", "light"]) {
  for (const pal of ["graphite", "ocean", "sand", "tundra", "hig"]) {
    await page.evaluate((v) => {
      document.documentElement.setAttribute("data-theme", v.t);
      document.documentElement.setAttribute("data-palette", v.p);
    }, { t: theme, p: pal });
    await page.waitForTimeout(320);
    rows.push({ theme, palette: pal, ...(await collect()) });
  }
}

// 还原
await page.evaluate((s) => {
  document.documentElement.setAttribute("data-theme", s.theme);
  document.documentElement.setAttribute("data-palette", s.palette);
}, save);

fs.writeFileSync(`${OUT}/theme-matrix.json`, JSON.stringify(rows, null, 1), "utf8");
for (const r of rows) console.log(`${r.theme}/${r.palette}\t文本${r.total}/bad${r.bad} ${r.pct}%\t底${r.tok["--ff-bg"]} fg2=${r.tok["--ff-fg2"]} fg3=${r.tok["--ff-fg3"]} accent=${r.tok["--ff-accent"]}\t选中项 ${r.actInfo ? r.actInfo.bg + " 字" + r.actInfo.ratio : "—"}\tTop: ${r.top.map((t) => t[0] + "×" + t[1]).join(" ")}`);
await b.close();
process.exit(0);
