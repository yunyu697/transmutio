#!/usr/bin/env node
/**
 * px-readout 判据（U-140）
 *
 * 判据：尺寸与像素读数只有两种写法，组件层不许自己拼。
 *   - 成对尺寸：`dims(w, h)` → `1920×1080`（`×` 两侧不留空格、后面不带 ` px`）
 *   - 单值像素：`pxOf(v)` → `32 px`（数字与单位之间一个空格）
 *   反例：`${w} × ${h} px`（`×` 两侧空格 + 带单位）、`${w}×${h} px`、`${w}x${h} px`、
 *        `宽 ${n}px`（贴死无空格）、`${cols}x${rows} 格`（ASCII x 当乘号）
 *   为什么：同一个「画布多大」在拼图页写 `1920x1080 px`、在裁剪页写 `1920 × 1080 px`、
 *   在任务行写 `1920×1080`，读的人会以为这是三种不同的量；单位一会儿带空格一会儿不带，
 *   也不像同一个产品。
 *
 * 覆盖对象：模板字符串（`${…}`）与 JSX 文本（`{…}`）里的占位符与 px / × 的组合。
 * 不覆盖：CSS 值（`style={{ maxHeight: `${cap}px` }}` 这类，行内含 style 或 CSS 属性名即豁免）、
 *        注释行、毫秒 `ms`、百分比 `%`（`%` 在 CSS 与参数标签里大量合法，另条判据管）。
 *
 * 判定本体在 `scripts/lib/readout-rules.mjs`（批 U 抽出，带自证）；本脚本只取文件、报读数。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { judgePxReadout, selfTest } from "./lib/readout-rules.mjs";

if (process.argv.includes("--self-test")) {
  const { fails, bad, good } = selfTest({ only: "px-readout" });
  if (fails.length) {
    console.error(`[px-readout] 自证不通过：${fails.length} 条`);
    for (const f of fails) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`[px-readout] 自证通过：${bad} 种坏输入各自只红自己那条、${good} 组好输入 0 命中`);
  process.exit(0);
}

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx"]);

const WHY = {
  "pair-unit": "成对尺寸后面不许带 px（单位在旁边的标签里），成对一律走 dims()",
  "ascii-x": "乘号用 ×，不用 ASCII x（列×行、宽×高都一样）",
  "glued-px": "单值像素走 pxOf()（数字与单位之间一个空格）",
};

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
  const rel = relative(ROOT, file);
  for (const h of judgePxReadout(readFileSync(file, "utf8"))) {
    hits.push({ file: rel, line: h.line, rule: h.rule, why: WHY[h.rule], text: h.text });
  }
}

if (hits.length) {
  console.error(`[px-readout] 不通过：${hits.length} 处尺寸/像素读数自己拼单位`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]  ${h.text}`);
  console.error("[px-readout] 改法：成对走 dims(w, h)（`1920×1080`），单值走 pxOf(v)（`32 px`）");
  process.exit(1);
}

console.log(`[px-readout] 通过：${files.length} 个文件，0 处手拼尺寸单位（文本形态）`);
