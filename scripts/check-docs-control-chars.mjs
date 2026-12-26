#!/usr/bin/env node
/**
 * check-docs-control-chars.mjs — 文档里不许出现 C0 控制字符（白名单只有 \t \n \r）与 DEL。
 *
 * 为什么要有这道门：写文档用的 here-string 若用了双引号，反引号会被 shell 当转义符——
 * `` `b`` 变 0x08、`` `v`` 变 0x0B、`` `f`` 变 0x0C、`` `e`` 变 0x1B、`` `0`` 变 0x00、
 * `` `n`` 变换行、`` `r`` 变回车。前五种落在文件里是渲染成空白/乱码的隐形字节（本轮清出 31 处，
 * 最早的躺了好几轮，所有门禁全绿）；后两种会把一个词直接劈成两半，肉眼也不易察觉。
 *
 * 这道门只能抓前五种（它们是独立的非法字节）；后两种在文件里就是正常的换行/回车，
 * 字节层面无法与真正的段落分界区分，只能靠写入纪律（PLAN §三 第 7 条：含反引号的文本一律用单引号 here-string）。
 *
 * 用法：
 *   node scripts/check-docs-control-chars.mjs              # 扫全量，违规 exit 1
 *   node scripts/check-docs-control-chars.mjs --self-test  # 自证：好样本 / 五种坏样本 / 白名单
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DOCS_EXIT = { pass: 0, found: 1 };

// 只有这三种 C0 在 Markdown 里有正当身份：制表、换行、回车。其余一律不认。
const ALLOWED = new Set([0x09, 0x0a, 0x0d]);
const MIN_SUMMARY = 24;
const MAX_SUMMARY = 96;

/** 一行里出现违规字节时，把它显示成 <0x08>，方便在终端里看见。 */
export function markCtl(text) {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0);
    out += (c < 0x20 && !ALLOWED.has(c)) || c === 0x7f ? `<0x${c.toString(16).padStart(2, "0")}>` : ch;
  }
  return out;
}

/**
 * 纯函数：吃文件全文，吐违规清单。行号从 1 起，列号是字节在行内的序号（1 起）。
 * snippet 里控制字符已显示成 <0xNN>，且去掉了行尾的 \r。
 */
export function scanText(text) {
  const hits = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (let j = 0; j < line.length; j++) {
      const c = line.charCodeAt(j);
      if (!((c < 0x20 && !ALLOWED.has(c)) || c === 0x7f)) continue;
      const marked = markCtl(line.replace(/\r$/, ""));
      const snippet = marked.length <= MAX_SUMMARY ? marked : `${marked.slice(0, MAX_SUMMARY)}…`;
      hits.push({ line: i + 1, col: j + 1, code: c, snippet });
    }
  }
  return hits;
}

function walk(dir, acc) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === "node_modules" || ent.name === ".git" || ent.name === "samples") continue;
      walk(full, acc);
    } else if (ent.name.endsWith(".md")) {
      acc.push(full);
    }
  }
  return acc;
}

/** 目标清单：仓库里所有「人写的」Markdown。dist / samples / target 一律不扫。 */
export function targets() {
  const list = [path.join(ROOT, "TODO.md"), path.join(ROOT, "README.md"), path.join(ROOT, "scripts", "preview-README.md")];
  walk(path.join(ROOT, "design"), list);
  for (const f of fs.existsSync(path.join(ROOT, "release-notes")) ? fs.readdirSync(path.join(ROOT, "release-notes")) : []) {
    if (f.endsWith(".md")) list.push(path.join(ROOT, "release-notes", f));
  }
  return [...new Set(list)].filter((f) => fs.existsSync(f)).sort();
}

function scanFiles(files) {
  let lines = 0;
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    lines += text.split("\n").length;
    for (const h of scanText(text)) hits.push({ file: path.relative(ROOT, f), ...h });
  }
  return { lines, hits, files: files.length };
}

function selfTest() {
  const failures = [];
  let n = 0;
  const expect = (name, got, want) => {
    n++;
    if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${name}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`);
  };

  // 1) 好样本：Markdown 常用的多行文本 + 制表 + 中文 + 反引号 + Windows 换行，一律 0 处
  const clean = "# 标题\n\n- 制表\t分隔\n- 反引号 `build` 与 `v1.10.1`\r\n- 中文与 emoji ✅\n";
  expect("干净文本 0 处", scanText(clean).length, 0);

  // 2) 五种被反引号吃掉的字节，各抓一处，并且报对行号
  for (const code of [0x00, 0x07, 0x08, 0x0b, 0x0c, 0x1b]) {
    const bad = `第一行\n进 ${String.fromCharCode(code)}uild 链\n`;
    const hits = scanText(bad);
    expect(`0x${code.toString(16).padStart(2, "0")} 命中一处`, hits.length, 1);
    expect(`0x${code.toString(16).padStart(2, "0")} 行号 2`, hits[0]?.line, 2);
    expect(`0x${code.toString(16).padStart(2, "0")} 摘要可见`, hits[0]?.snippet.includes(`<0x${code.toString(16).padStart(2, "0")}>`), true);
  }

  // 3) DEL（0x7F）同样不认
  expect("DEL 命中", scanText("a" + String.fromCharCode(0x7f) + "b\n").length, 1);

  // 4) 一行两处只报一次行号、但两处都要列出来（防止「一行只报第一条」把第二处藏起来）
  const twice = `x${String.fromCharCode(8)}y${String.fromCharCode(0x1b)}z\n`;
  expect("一行两处各报一条", scanText(twice).length, 2);

  // 5) 真实仓库现状必须是 0（这条是本门的存在理由：它扫的就是人写的那几个文件）
  const live = scanFiles(targets());
  expect("仓库现状 0 处", live.hits.length, 0);

  if (failures.length) {
    console.log(`[docs-chars-selftest] 不通过 ${failures.length} / ${n} 项：`);
    for (const f of failures) console.log(`  ${f}`);
    process.exit(DOCS_EXIT.found);
  }
  console.log(`[docs-chars-selftest] 通过 ${n} 项（现状扫 ${live.files} 个文件 / ${live.lines} 行 / 0 处控制字符）`);
  process.exit(DOCS_EXIT.pass);
}

function main() {
  const files = targets();
  const { lines, hits } = scanFiles(files);
  if (hits.length) {
    console.log(`[docs-chars] 不通过 ${hits.length} 处控制字符（当前目录 ${MIN_SUMMARY} 字符起截断）：`);
    for (const h of hits) console.log(`  ${h.file}:${h.line}:${h.col}  0x${h.code.toString(16).padStart(2, "0")}  ${h.snippet}`);
    console.log("[docs-chars] 修法：把控制字符还原成它本来的字符（多半是被 shell 吃掉的反引号后面那个字母），");
    console.log("[docs-chars] 并且以后写含反引号的文本一律用单引号 here-string（PLAN §三 第 7 条）。");
    process.exit(DOCS_EXIT.found);
  }
  console.log(`[docs-chars] PASS 扫 ${files.length} 个文件 / ${lines} 行 / 0 处控制字符`);
  process.exit(DOCS_EXIT.pass);
}

const argv = process.argv.slice(2);
if (argv.includes("--self-test")) selfTest();
else if (argv.includes("--exit-codes")) console.log(JSON.stringify({ docsChars: DOCS_EXIT }));
else main();
