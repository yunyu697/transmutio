#!/usr/bin/env node
/**
 * 结构比对戳的静态核对（0 ms，不启浏览器）：这一版 dist 有没有跑过结构比对。
 *
 * 为什么需要它：pre-push 的两段 gate 只能证明「报告当时是真的」，证明不了
 * 「这一版构建里 13 张卡还渲染得出来」。结构比对要真浏览器、410 s，不能塞进钩子；
 * 所以让 --structure 通过时落一个戳，钩子只核对戳与 dist 的对应关系。
 *
 * 戳：samples/preview-structure.json（samples/ 在 .gitignore，只在本机有意义）
 *   { version, dist: <dist/index.html 的 mtime ms>, modes: { default, skins } }
 *
 * 判据三条：戳存在、戳里的 dist 与当前 dist 一致（重建过就作废）、两段都跑过。
 * 退出码：0 通过 / 8 没有有效戳。
 *
 * 用法：node scripts/check-preview-structure.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAMP = path.join(ROOT, "samples", "preview-structure.json");
const DIST = path.join(ROOT, "dist", "index.html");
const WANT = ["default", "skins"];
const JSON_OUT = process.argv.includes("--json");

const problems = [];
const notes = [];

let stamp = null;
if (!fs.existsSync(STAMP)) {
  problems.push(`没有结构比对记录：${STAMP}`);
} else {
  try {
    stamp = JSON.parse(fs.readFileSync(STAMP, "utf8"));
  } catch (e) {
    problems.push(`结构比对记录读不出来：${e.message}`);
  }
}

if (stamp) {
  const distMs = fs.existsSync(DIST) ? Math.floor(fs.statSync(DIST).mtimeMs) : 0;
  if (!distMs) {
    problems.push("dist/index.html 不存在：先 npm run build");
  } else if (stamp.dist !== distMs) {
    problems.push(
      `结构比对不是这一版 dist 跑的（戳 ${new Date(stamp.dist).toISOString()}，dist ${new Date(distMs).toISOString()}）：dist 重建过，戳作废`,
    );
  }
  const done = Object.keys(stamp.modes ?? {});
  for (const m of WANT) {
    if (!done.includes(m)) problems.push(`结构比对缺 ${m} 段：node scripts/preview-probe.cjs${m === "skins" ? " --skins" : ""} --structure`);
  }
  for (const m of WANT) {
    const rec = stamp.modes?.[m];
    if (rec) notes.push(`${m} ${rec.objects} 对象 / ${rec.lines} 行  ${rec.at}  Chrome ${rec.chrome ?? "?"}`);
  }
}

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: !problems.length, problems, notes }, null, 2));
} else if (problems.length) {
  console.log(`[structure-check] 不通过 ${problems.length} 处：`);
  for (const p of problems) console.log(`  ${p}`);
  console.log("[structure-check] 补跑（每段约 3–4 分钟，不写报告、不碰基线）：");
  console.log("  node scripts/preview-probe.cjs --structure");
  console.log("  node scripts/preview-probe.cjs --skins --structure");
} else {
  console.log(`[structure-check] 通过：这一版 dist 两段结构比对都跑过（${notes.join("；")}）`);
}
process.exit(problems.length ? 8 : 0);
