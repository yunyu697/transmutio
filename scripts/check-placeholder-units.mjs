#!/usr/bin/env node
/**
 * placeholder-units 判据（U-138）
 *
 * 判据：界面代码里**字面量**破折号 `"—"` 不得直接贴着单位或拼接符出现。
 *   反例：`{sizePct ?? "—"}%`、`{targetWidth || "—"} px`、`{a ?? "—"}/{b ?? "—"}`、
 *        `{x ? y : "—"} · {z}`
 *   为什么：破折号的语义是「这一项没有值」，一旦后面贴了 % / px / 斜杠 / 中间点，
 *   屏幕上就成了「约原体积 —%」「目标宽 — px」「v1.8.8 · —/—」这种带单位的读数，
 *   与真值同形，读的人没法区分「没算出来」和「算出来是负号」。
 *   U-135 只清了设置页 kv 的整值 `—`，这四处在面板与状态栏，全都没被覆盖到。
 *
 * 覆盖对象：字面量 `"—"` → JSX 表达式收尾 `}` → 紧接单位或拼接符（中间只允许空白）。
 * 不覆盖：变量形态（例如常量 UNKNOWN 的调用点）、整格孤立的 `—`（表格空值位是合法画法）。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx"]);

// 破了这条，屏幕上就是一句带单位的读数
const UNIT_OR_JOIN = String.raw`(?:\/|·|%|px|Hz|kHz|dB|dBFS|ms|秒|次|声道|张|帧)`;
const RISK = new RegExp(String.raw`"—"\s*\}\s*${UNIT_OR_JOIN}`);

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
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    // 注释里写反例是说明，不是代码；只跳过整行注释（块注释中间行以 * 开头）
    const head = line.trimStart();
    if (head.startsWith("//") || head.startsWith("/*") || head.startsWith("*")) return;
    const m = RISK.exec(line);
    if (!m) return;
    hits.push({
      file: relative(ROOT, file),
      line: i + 1,
      text: line.trim().slice(0, 120),
    });
  });
}

if (hits.length) {
  console.error(`[placeholder-units] 不通过：${hits.length} 处破折号被贴成读数`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.text}`);
  console.error("[placeholder-units] 改法：没有值就整段不写（或换成状态词），不要把 — 塞进单位前面");
  process.exit(1);
}

console.log(
  `[placeholder-units] 通过：${files.length} 个文件，0 处破折号带单位/拼接（字面量形态）`,
);
