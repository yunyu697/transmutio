#!/usr/bin/env node
/**
 * 结构戳的静态核对（0 ms，不启浏览器）：这一版 dist 有没有跑过结构比对。
 *
 * 为什么需要它：pre-push 的两段 gate 只能证明「报告当时是真的」，证明不了
 * 「这一版构建里 13 张卡还渲染得出来」。结构比对要真浏览器、410 s，不能塞进钩子；
 * 所以让 --structure（或一次干净的全量采集）落戳，钩子只核对戳与 dist 的对应关系。
 *
 * 戳按模式分文件，两段并行时不会互相覆盖：
 *   samples/preview-structure.default.json
 *   samples/preview-structure.skins.json
 *   { version, mode, dist: <dist/index.html 的 mtime ms>, at, lines, objects, chrome }
 *
 * 判据：两段的戳都在，且每段戳里的 dist 与当前 dist 一致（重建过就作废）。
 * 退出码：0 通过 / 8 没有有效戳。
 *
 * 用法：node scripts/check-preview-structure.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLES = path.join(ROOT, "samples");
const DIST = path.join(ROOT, "dist", "index.html");
const WANT = ["default", "skins"];
const JSON_OUT = process.argv.includes("--json");
const EXIT = { pass: 0, missing: 8 };
// 机器可读出口：scripts/check-preview-docs.mjs 用它校对 README 里的退出码表
if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ structureCheck: EXIT }, null, 2));
  process.exit(0);
}

const problems = [];
const notes = [];
const distMs = fs.existsSync(DIST) ? Math.floor(fs.statSync(DIST).mtimeMs) : 0;

if (!distMs) problems.push("dist/index.html 不存在：先 npm run build");

for (const mode of WANT) {
  const file = path.join(SAMPLES, `preview-structure.${mode}.json`);
  if (!fs.existsSync(file)) {
    problems.push(`缺 ${mode} 段的结构戳：${file}`);
    continue;
  }
  let rec;
  try {
    rec = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    problems.push(`${mode} 段的结构戳读不出来（${path.basename(file)}）：${e.message}`);
    continue;
  }
  if (distMs && rec.dist !== distMs) {
    problems.push(
      `${mode} 段的结构戳不是这一版 dist 跑的（戳 ${new Date(rec.dist).toISOString()}，dist ${new Date(distMs).toISOString()}）：dist 重建过，戳作废`,
    );
    continue;
  }
  notes.push(`${mode} ${rec.objects} 对象 / ${rec.lines} 行  ${rec.at}  Chrome ${rec.chrome ?? "?"}`);
}

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: !problems.length, problems, notes }, null, 2));
} else if (problems.length) {
  console.log(`[structure-check] 不通过 ${problems.length} 处：`);
  for (const p of problems) console.log(`  ${p}`);
  console.log("[structure-check] 补跑（两段并行，约 4 分钟，不写报告、不碰基线）：");
  console.log("  node scripts/run-parallel.mjs --structure");
} else {
  console.log(`[structure-check] 通过：这一版 dist 两段结构比对都跑过（${notes.join("；")}）`);
}
process.exit(problems.length ? EXIT.missing : EXIT.pass);
