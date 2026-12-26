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
 * 判定本体在 `scripts/lib/readout-rules.mjs`（批 U 抽出，带自证）；本脚本只取文件、报读数。
 */
import fs from "node:fs";
import path from "node:path";
import { judgeHeadLine, selfTest } from "./lib/readout-rules.mjs";

if (process.argv.includes("--self-test")) {
  const { fails, bad, good } = selfTest({ only: "head-line" });
  if (fails.length) {
    console.error(`[head-line] 自证不通过：${fails.length} 条`);
    for (const f of fails) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`[head-line] 自证通过：${bad} 种坏输入各自只红自己那条、${good} 组好输入 0 命中`);
  process.exit(0);
}

const ROOT = path.resolve(process.cwd(), "src");

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name)) files.push(full);
  }
})(ROOT);

const hits = [];
for (const file of files) {
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  for (const h of judgeHeadLine(fs.readFileSync(file, "utf8"))) {
    hits.push({ rule: h.rule, where: `${rel}:${h.line}`, why: h.why, text: h.text });
  }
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
