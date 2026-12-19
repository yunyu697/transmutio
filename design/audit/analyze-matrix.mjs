import fs from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const all = JSON.parse(fs.readFileSync(`${OUT}/matrix-screens.json`, "utf8"));

const missing = all.filter((x) => x.missing || x.noMethod).map((x) => `${x.group}/${x.screen}${x.missing ? "(不存在)" : "(未点中)"}`);
console.log("=== 缺失屏 ===\n" + (missing.join("\n") || "无"));

console.log("\n=== 小命中区（按控件聚类）===");
const smallAgg = {};
for (const s of all.filter((x) => x.small)) {
  for (const it of s.small) {
    const k = `${it.cls}|${it.w}x${it.h}`;
    smallAgg[k] = smallAgg[k] || { n: 0, screens: new Set(), sample: it.t };
    smallAgg[k].n++;
    smallAgg[k].screens.add(s.screen);
  }
}
for (const [k, v] of Object.entries(smallAgg).sort((a, b) => b[1].n - a[1].n).slice(0, 25)) {
  console.log(`${v.n}次 ${k} 「${v.sample}」 出现在 ${v.screens.size} 屏: ${[...v.screens].slice(0, 5).join("/")}`);
}

console.log("\n=== 遮挡明细（前 12）===");
for (const s of all.filter((x) => x.occluded && x.occluded.length)) {
  for (const o of s.occluded) console.log(`${s.screen}: 「${o.t}」 被 ${o.by}「${o.byText}」 盖住`);
}

console.log("\n=== 截断明细（去重前 12）===");
const clipAgg = {};
for (const s of all.filter((x) => x.clipped)) {
  for (const c of s.clipped) {
    const k = `${c.cls}|${c.dx}x${c.dy}`;
    clipAgg[k] = clipAgg[k] || { n: 0, t: c.t, screens: new Set() };
    clipAgg[k].n++;
    clipAgg[k].screens.add(s.screen);
  }
}
for (const [k, v] of Object.entries(clipAgg).sort((a, b) => b[1].n - a[1].n).slice(0, 12)) {
  console.log(`${v.n}次 ${k} 「${v.t}」 ${[...v.screens].slice(0, 4).join("/")}`);
}

console.log("\n=== 状态异常 ===");
for (const s of all.filter((x) => x.stateOdd && x.stateOdd.length)) {
  for (const o of s.stateOdd) console.log(`${s.screen}: 「${o.t}」 ${o.why} op=${o.op} cur=${o.cur}`);
}

console.log("\n=== 重复文案 ===");
for (const s of all.filter((x) => x.dups && x.dups.length)) {
  console.log(`${s.screen}: ${s.dups.map((d) => `「${d.t}」×${d.c}`).join("  ")}`);
}

console.log("\n=== bad 用色组合（全局 Top 15）===");
const pairAgg = {};
for (const s of all.filter((x) => x.bad)) {
  for (const b of s.bad) {
    const k = `${b.fg}@${b.bg}|${b.size}`;
    pairAgg[k] = pairAgg[k] || { n: 0, ratio: b.ratio, screens: new Set(), sample: b.t };
    pairAgg[k].n++;
    pairAgg[k].screens.add(s.screen);
  }
}
for (const [k, v] of Object.entries(pairAgg).sort((a, b) => b[1].n - a[1].n).slice(0, 15)) {
  console.log(`${v.n}次 ${k} ${v.ratio}:1 「${v.sample}」 ${v.screens.size}屏`);
}

console.log("\n=== token 实测 ===");
console.log(JSON.stringify(all.find((x) => x.tokens)?.tokens || {}, null, 1));
