#!/usr/bin/env node
/**
 * pct-readout 判据（U-145）
 *
 * 判据：百分比读数的画法只有一处定义（`measure.ts`），组件层不许自己拼 `%`，
 * 也不许在组件里定义和格式器同名的局部 `pct`。
 *
 *   - 进度 / 占比 / 输入镜像（整数步进档位）→ `pctInt(v)` → `43%`
 *   - 变化量 / 相对差异、0.5 步进档位（字号 5.5%）→ `pct(v)` → `43.2%`
 *   反例：`{progress}%`、`≈{ratio}%`、`${Math.round(x)}%`、`const pct = (db) => …`
 *
 * 覆盖对象：`.tsx` 的 JSX 文本与模板字符串里的 `}%` / `)%`，以及 `src/**` 的 `pct` 局部声明。
 * 不覆盖：CSS 值（行内含 style= / calc( / CSS 属性名即豁免）、注释行。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx"]);

// 手拼百分号：`{x}%`（JSX 文本）或 `)%`（模板里 Math.round(...)%）。
// 后面紧跟标识符/数字/左括号的是**取模运算符**（`(a + b) % 4`），不是百分号 —— 首版没排除，一次误伤 10 处。
const HAND_PCT = /[\})]%(?!\s*[A-Za-z0-9_$(])/;
// 局部 `pct` 声明：与格式器同名，读代码时会误以为已经格式化过
const LOCAL_PCT = /(?:const|let|var)\s+pct\s*=|\bfunction\s+pct\s*\(|^\s*pct\?:\s*\(/;
// 格式器本体（measure.ts）当然要声明 pct，跳过
const FORMATTER_FILE = join(SRC, "lib", "measure.ts");

// CSS 值豁免：本项目的 CSS 百分比都写在 style 对象或 calc 里，同行必带 style 或 CSS 属性名
const CSS_HINT =
  /(?:style=|calc\(|(?:width|height|left|top|right|bottom|maxWidth|minWidth|maxHeight|minHeight|fontSize|gap|transform|maskImage|background)\s*:|\$\{[^}]*\}\s*%(?:`|\s*[,}])|%`)/;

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
  const isTsx = file.endsWith(".tsx");
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    // 注释里写反例是说明，不是读数
    const head = line.trimStart();
    if (head.startsWith("//") || head.startsWith("/*") || head.startsWith("*")) return;

    if (LOCAL_PCT.test(line)) {
      hits.push({
        file: relative(ROOT, file),
        line: i + 1,
        rule: "local-pct",
        text: line.trim().slice(0, 140),
      });
      return;
    }

    if (!isTsx) return;
    if (!HAND_PCT.test(line)) return;
    if (CSS_HINT.test(line)) return;
    hits.push({
      file: relative(ROOT, file),
      line: i + 1,
      rule: "hand-pct",
      text: line.trim().slice(0, 140),
    });
  });
}

if (hits.length) {
  console.error(`[pct-readout] 不通过：${hits.length} 处百分比读数自己拼，或局部名与格式器撞名`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]  ${h.text}`);
  console.error("[pct-readout] 改法：进度/占比/整数档位走 pctInt(v)，变化量与 0.5 步进档位走 pct(v)；");
  console.error("[pct-readout]       位置映射这类不是读数的函数请改名为 posOf / ratioOf / atOf");
  process.exit(1);
}

console.log(`[pct-readout] 通过：${files.length} 个文件，0 处手拼百分比（文本形态）、0 个同名字面量`);
