#!/usr/bin/env node
/**
 * pct-readout 判据（U-145）
 *
 * 判据：百分比读数的画法只有一处定义（`measure.ts`），组件层不许自己拼 `%`，
 * 也不许在组件里定义和格式器同名的局部 `pct`。
 *
 *   - 进度 / 占比 / 输入镜像（整数步进档位）→ `pctInt(v)` → `43%`
 *   - 变化量 / 相对差异、0.5 步进档位 → `pct(v)` → `43.2%`
 *   反例：`{progress}%`、`≈{ratio}%`、`${Math.round(x)}%`、`const pct = (db) => …`
 *
 * 覆盖对象：`.tsx` 的 JSX 文本与模板字符串里的 `}%` / `)%`，以及 `src/**` 的 `pct` 局部声明。
 * 不覆盖：CSS 值（行内含 style= / calc( / CSS 属性名即豁免）、注释行、取模运算符。
 *
 * 判定本体在 `scripts/lib/readout-rules.mjs`（批 U 抽出，带自证）；本脚本只取文件、报读数。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { judgePctReadout, selfTest } from "./lib/readout-rules.mjs";

if (process.argv.includes("--self-test")) {
  const { fails, bad, good } = selfTest({ only: "pct-readout" });
  if (fails.length) {
    console.error(`[pct-readout] 自证不通过：${fails.length} 条`);
    for (const f of fails) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`[pct-readout] 自证通过：${bad} 种坏输入各自只红自己那条、${good} 组好输入 0 命中`);
  process.exit(0);
}

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx"]);
// 格式器本体（measure.ts）当然要声明 pct，跳过
const FORMATTER_FILE = join(SRC, "lib", "measure.ts");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (EXTS.has(name.slice(name.lastIndexOf(".")))) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const hits = [];
for (const file of files) {
  if (file === FORMATTER_FILE) continue;
  const rel = relative(ROOT, file);
  const isTsx = file.endsWith(".tsx");
  for (const h of judgePctReadout(readFileSync(file, "utf8"), { isTsx })) {
    hits.push({ file: rel, line: h.line, rule: h.rule, text: h.text });
  }
}

if (hits.length) {
  console.error(`[pct-readout] 不通过：${hits.length} 处百分比读数自己拼，或局部名与格式器撞名`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]  ${h.text}`);
  console.error("[pct-readout] 改法：进度/占比/整数档位走 pctInt(v)，变化量与 0.5 步进档位走 pct(v)；");
  console.error("[pct-readout]       位置映射这类不是读数的函数请改名为 posOf / ratioOf / atOf");
  process.exit(1);
}

console.log(`[pct-readout] 通过：${files.length} 个文件，0 处手拼百分比（文本形态）、0 个同名字面量`);
