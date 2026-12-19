import fs from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const all = JSON.parse(fs.readFileSync(`${OUT}/geometry.json`, "utf8"));
const ok = all.filter((x) => !x.missing);

console.log("=== 零/近零间距：按父容器聚类（Top 12）===");
const agg = {};
for (const s of ok) {
  for (const t of s.tight) {
    if (t.gap > 1.5) continue;
    const k = `${t.dir} ${t.parent}`;
    agg[k] = agg[k] || { n: 0, screens: new Set(), samples: [] };
    agg[k].n++;
    agg[k].screens.add(s.screen);
    if (agg[k].samples.length < 3) agg[k].samples.push(`${t.a}↔${t.b}@${t.x},${t.y}`);
  }
}
for (const [k, v] of Object.entries(agg).sort((a, b) => b[1].n - a[1].n).slice(0, 12)) {
  console.log(`${v.n}次 [${k}] ${v.screens.size}屏 例: ${v.samples.join(" | ")}`);
}

console.log("\n=== 内边距 <4 的控件（按 class 聚类 Top 12）===");
const padAgg = {};
for (const s of ok) {
  for (const p of s.pad) {
    const k = `${p.cls} p${p.p.t}/${p.p.b}/${p.p.l}/${p.p.r} h${p.h}`;
    padAgg[k] = padAgg[k] || { n: 0, screens: new Set(), t: p.t };
    padAgg[k].n++;
    padAgg[k].screens.add(s.screen);
  }
}
for (const [k, v] of Object.entries(padAgg).sort((a, b) => b[1].n - a[1].n).slice(0, 12)) {
  console.log(`${v.n}次 ${k} 「${v.t}」 ${v.screens.size}屏`);
}

console.log("\n=== 行高比最小（Top 10 类型）===");
const lineAgg = {};
for (const s of ok) {
  for (const l of s.lines) {
    const k = `${l.cls} ${l.fs}/${l.lh}=${l.r}`;
    lineAgg[k] = lineAgg[k] || { n: 0, t: l.t, screens: new Set() };
    lineAgg[k].n++;
    lineAgg[k].screens.add(s.screen);
  }
}
for (const [k, v] of Object.entries(lineAgg).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 10)) {
  console.log(`${v.n}次 ${k} 「${v.t}」`);
}
console.log(`行高 <1.25 合计 ${ok.reduce((a, s) => a + s.lineCount, 0)} 处 / 26 屏`);

console.log("\n=== 同文案多入口 ===");
for (const s of ok.filter((x) => x.dupText.length)) {
  console.log(`${s.screen}: ${s.dupText.map((d) => `「${d.t}」×${d.n} @${d.where.join(" ")}`).join("  ")}`);
}

console.log("\n=== 汇总 ===");
const sum = ok.reduce((a, s) => ({
  h4: a.h4 + s.stats.h4, v4: a.v4 + s.stats.v4, h8: a.h8 + s.stats.h8, v8: a.v8 + s.stats.v8,
  pad: a.pad + s.padCount, line: a.line + s.lineCount,
}), { h4: 0, v4: 0, h8: 0, v8: 0, pad: 0, line: 0 });
console.log(`26 屏合计：水平 <4px ${sum.h4} 处 / <8px ${sum.h8}；垂直 <4px ${sum.v4} / <8px ${sum.v8}；内边距<4 ${sum.pad}；行高<1.25 ${sum.line}`);
console.log(`单屏中位：水平<4 ${Math.round(sum.h4 / 26)}，垂直<4 ${Math.round(sum.v4 / 26)}，内边距<4 ${Math.round(sum.pad / 26)}，行高<1.25 ${Math.round(sum.line / 26)}`);
