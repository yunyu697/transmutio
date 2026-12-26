#!/usr/bin/env node
/**
 * 「量的写法只有一个出口」的执行侧门禁（U-90）。
 *
 * 判据本身写在 `src/lib/measure.ts` 的文件头：体积走 `bytes`、时长读数走 `dur`、
 * 位置走 `timecode`、尺寸走 `dims`……但判据只写在注释里就等于没有——
 * 上一轮（U-89）就是这么漏的：单源函数建好了，`formatBytes` / `formatDuration`
 * 仍被 15 个组件从 `@transmutio/design-tokens` 直连，同一个 3.63 s 在卡片里是
 * `3.6 s`、在任务行里是 `0:04`。
 *
 * 所以这里只做一件事：**除 `src/lib/measure.ts` 以外，任何 `src/` 源码不许从
 * design-tokens 导入 `formatBytes` / `formatDuration`，measure 也不许把它们再导出。**
 *
 * 为什么挂在 `npm run build` 里而不是新增一道钩子：build 是 ship、pre-push 钩子、
 * CI 与 release 四条路径的共同前置，挂上去四处同时生效，不用改门禁清单的三份事实
 * （钩子 / 登记簿 / 棘轮），也不会让「加了一道门」和「删了一道门」互相掩盖。
 *
 * 退出码：0 通过 / 1 有直连（逐条点名文件行号）
 * 用法：
 *   node scripts/check-measure-imports.mjs
 *   node scripts/check-measure-imports.mjs --root src        # 自检时指到临时目录
 *   node scripts/check-measure-imports.mjs --self-test       # 只跑自证，不扫源码
 *
 * 判定本体在 `scripts/lib/readout-rules.mjs`（批 U 抽出，带自证）；本脚本只取文件、报读数。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { judgeMeasureImports, selfTest } from "./lib/readout-rules.mjs";

if (process.argv.includes("--self-test")) {
  const { fails, bad, good } = selfTest({ only: "measure-imports" });
  if (fails.length) {
    console.error(`[measure-imports] 自证不通过：${fails.length} 条`);
    for (const f of fails) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`[measure-imports] 自证通过：${bad} 种坏输入各自只红自己那条、${good} 组好输入 0 命中`);
  process.exit(0);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : "";
};

const srcRoot = path.resolve(argOf("--root") || path.join(ROOT, "src"));
const MEASURE = path.join(srcRoot, "lib", "measure.ts");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const hits = [];
if (!fs.existsSync(srcRoot)) {
  console.error(`check-measure-imports：目录不存在 ${srcRoot}`);
  process.exit(1);
}

for (const file of walk(srcRoot)) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const isMeasure = file === MEASURE;
  for (const h of judgeMeasureImports(fs.readFileSync(file, "utf8"), { isMeasure })) {
    hits.push({ rel, line: h.line, what: h.what, text: h.text });
  }
}

if (hits.length) {
  console.error(`check-measure-imports：${hits.length} 处直连 design-tokens 的格式化函数`);
  for (const h of hits) console.error(`  ${h.rel}:${h.line}  ${h.what}\n      ${h.text}`);
  console.error("量的写法只有 src/lib/measure.ts 一个出口：体积 bytes、时长读数 dur、位置 timecode、尺寸 dims。");
  process.exit(1);
}

console.log("check-measure-imports：PASS（formatBytes / formatDuration 只在 src/lib/measure.ts 内出现）");
