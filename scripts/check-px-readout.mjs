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
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx"]);

// 占位符：模板 `${…}` 或 JSX `{…}`（内部不许跨花括号，够用）
const PH = String.raw`(?:\$\{[^{}]*\}|\{[^{}]*\})`;

const RULES = [
  {
    id: "pair-unit",
    // `${w}×${h} px` / `{w}x{h} px`
    re: new RegExp(String.raw`[×x]\s*${PH}\s*px`),
    why: "成对尺寸后面不许带 px（单位在旁边的标签里），成对一律走 dims()",
  },
  {
    id: "ascii-x",
    // `${a}x${b}` —— ASCII x 当乘号
    re: new RegExp(String.raw`${PH}x${PH}`),
    why: "乘号用 ×，不用 ASCII x（列×行、宽×高都一样）",
  },
  {
    id: "glued-px",
    // `${n}px` 贴死无空格
    re: new RegExp(String.raw`${PH}px`),
    why: "单值像素走 pxOf()（数字与单位之间一个空格）",
    cssExempt: true,
  },
];

// CSS 值豁免：本项目所有 CSS px 都写在 style 对象里，同行必带 style 或 CSS 属性名
const CSS_HINT = /(?:style=|(?:width|height|left|top|right|bottom|maxHeight|minHeight|maxWidth|minWidth|fontSize|gap|cap)\s*:)/;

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
    // 注释里写反例是说明，不是读数（U-140 首版漏了这一条，反例被当真命中）
    const head = line.trimStart();
    if (head.startsWith("//") || head.startsWith("/*") || head.startsWith("*")) return;
    for (const rule of RULES) {
      if (!rule.re.test(line)) continue;
      if (rule.cssExempt && CSS_HINT.test(line)) continue;
      hits.push({
        file: relative(ROOT, file),
        line: i + 1,
        rule: rule.id,
        why: rule.why,
        text: line.trim().slice(0, 140),
      });
      break;
    }
  });
}

if (hits.length) {
  console.error(`[px-readout] 不通过：${hits.length} 处尺寸/像素读数自己拼单位`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]  ${h.text}`);
  console.error("[px-readout] 改法：成对走 dims(w, h)（`1920×1080`），单值走 pxOf(v)（`32 px`）");
  process.exit(1);
}

console.log(`[px-readout] 通过：${files.length} 个文件，0 处手拼尺寸单位（文本形态）`);
