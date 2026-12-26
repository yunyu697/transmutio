#!/usr/bin/env node
/* 批 L / 批 Q 判据：标题区只留一行 + 问号；底栏空态不重复主区那句「拖…进来」；底栏读数不推人去点按钮。
 *
 * 规则
 *   head-lead   —— `.wb-head` 里不许再出现第二个文本块（`<p>`）。标题区只能有 h1 + 问号；
 *                  26 个方法各压一行 18px 说明，等于在主区顶部常驻一条说明墙。
 *   fh-lead     —— 面板源码里不许再写「拖图片进来 / 拖文件进来 / 拖视频进来 / 拖音频进来」。
 *                  无文件时主区已经有一行 `EMPTY_TEXT`，底栏再写一遍是同一句话占两处。
 *   fh-push     —— 底栏不许在读数后面粘一句「确认…后点「开始 X」／…后开始 X」。
 *                  底栏右侧那颗按钮本来就写着「开始…」，读数是读数、按钮是出口；
 *                  以前 14 处把两件事拼成一句（U-158/U-159）。阻断类说明（`.fh-stop`、
 *                  「改成整数再开始，否则后端会拒单」）不在此列：那是原因与后果，不是催促。
 *
 * 三条都从现状（合规）代码反推：先跑现状必须 0 命中，再把规则改坏做反证必须真红。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd(), "src");
const HEAD_WINDOW = 8;
// fh-push：`后点「开始`（确认预算后点「开始压缩」）、`后开始`（至少添加 2 个文件后开始合并）、
// `再点开始` / `再点「开始`（看过校验再点开始）。要求「点」字，好让「改成整数再开始」这类阻断句过关。
const PUSH = /(?:后点「开始|后开始|再点「?开始)/;

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name)) files.push(full);
  }
})(ROOT);

const hits = [];

// 注释剥离：整段 `/* … *\/` 与行尾 `// …` 换成等长空白（换行保留，行号不变）。
// head-lead / fh-lead 沿用行首判断的老做法；fh-push 要判正文里的字符串模板，
// 注释里本来就写了反例（「以前这里还跟一句…」），必须先把注释抹掉再判。
function stripComments(src) {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return noBlock.replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

for (const file of files) {
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  const raw = fs.readFileSync(file, "utf8");
  const lines = raw.split(/\r?\n/);
  const codeLines = stripComments(raw).split(/\r?\n/);

  lines.forEach((line, index) => {
    // 注释行不判：本批就在注释里写了「底栏别再写『拖图片进来』」，首版把它自己判红了
    // （同类第五次：U-139 注释行 / U-142 真乘法 / 批 K 的取模运算符）。
    const bare = line.trim();
    if (bare.startsWith("//") || bare.startsWith("/*") || bare.startsWith("*") || bare.startsWith("{/*")) return;

    // head-lead：从 `className="wb-head"` 起向后数 8 行，出现 `<p>` 即红。
    if (/className="wb-head"/.test(line)) {
      const window = lines.slice(index, index + HEAD_WINDOW).join("\n");
      const p = window.match(/<p[\s>]/);
      if (p) {
        hits.push({
          rule: "head-lead",
          where: `${rel}:${index + 1}`,
          text: line.trim(),
          why: `标题区里出现第二个文本块（第 ${index + 1} 行起 ${HEAD_WINDOW} 行内找到 <p>）`,
        });
      }
    }
    // fh-lead：面板源码里不许再手写底栏空态句（「拖…进来」这一种写法）。
    // 另一半「把视频拖到窗口任意位置」在源码级判不了——主区与底栏都可能有「拖…窗口」，
    // 无法只靠行内上下文区分，交由机侧 probe58 的 A4 在真渲染上拦。
    const lead = line.match(/拖(图片|文件|视频|音频)进来/);
    if (lead) {
      hits.push({
        rule: "fh-lead",
        where: `${rel}:${index + 1}`,
        text: line.trim(),
        why: "底栏又在说主区空态已经说过的那句「拖…进来」",
      });
    }
    // fh-push：底栏读数后面不许粘「…后点「开始 X」／…后开始 X」。只判代码（注释已抹掉）。
    const code = codeLines[index] ?? "";
    const push = code.match(PUSH);
    if (push) {
      hits.push({
        rule: "fh-push",
        where: `${rel}:${index + 1}`,
        text: line.trim(),
        why: "底栏读数后面粘了一句催人去点「开始…」的叮嘱；读数归底栏、出口是那颗按钮",
      });
    }
  });
}

if (hits.length === 0) {
  console.log(`[head-line] 通过：${files.length} 个文件，0 处`);
  process.exit(0);
}

console.error(`[head-line] 红：${hits.length} 处`);
for (const hit of hits) {
  console.error(`  ${hit.rule}  ${hit.where}`);
  console.error(`    ${hit.why}`);
  console.error(`    > ${hit.text}`);
}
process.exit(1);
