#!/usr/bin/env node
/**
 * 三条**已经拍过板**的决定，做成能断言的钉子。
 *
 * 为什么单开一道：这三条都不是「代码对不对」，是「说好了的事有没有被人改回去」。
 * 它们改坏了不会红任何现有门禁——② 多加一个入口，界面照样跑；⑤ 谁顺手写回一个字面量，
 * 四张卡的注脚就悄悄分叉；⑥ 加一个 .woff2，排版度量和像素基线全部换一套，而 CI 只会说「有点漂」。
 *
 * ② 图片序列转视频只有一个入口（视频分区 + 只有 VideoPanel 用的序列卡）。
 *    留第二个入口等于承认「从图片分区也能开」，同一件事两种说法，迟早两边行为不一样。
 * ⑤ 卡底注脚只有一套口径：`--pv-note-size/lh/ink/gap`，四条规则只准引用令牌、不准写字面量；
 *    三套皮肤都不准覆盖它们（换皮就换口径 = 同一张卡在别人机器上长成另一个样子）。
 * ⑥ 不自托管字体：src/public/dist 里没有字体文件、CSS 里没有 @font-face。
 *    回退栈是系统字体，一加字体文件，环境戳里的字体度量、两段基线的每个宽度都要跟着重采。
 *
 * 退出码：0 都钉着 / 20 有一条被改了
 *
 * 用法：
 *   node scripts/check-decisions.mjs
 *   node scripts/check-decisions.mjs --exit-codes
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXIT = { pass: 0, drift: 20 };
// 自检缝：指向另一份 checkout 就能在临时目录里做反证，不用改真仓库（改了要还原字节与 mtime）
const ROOT = process.env.DECISIONS_ROOT
  ? path.resolve(process.env.DECISIONS_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
if (args.includes("--exit-codes")) {
  console.log(JSON.stringify({ decisions: { pass: EXIT.pass, drift: EXIT.drift } }));
  process.exit(0);
}

const problems = [];
const lines = [];
const ok = (text) => lines.push(`  ✓ ${text}`);
const ng = (text) => {
  lines.push(`  ✗ ${text}`);
  problems.push(text);
};

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function walk(rel, out = []) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) walk(child, out);
    else out.push(child.split(path.sep).join("/"));
  }
  return out;
}

// ── ② 图片序列转视频：只有一个入口 ───────────────────────────────────────────
const catalog = read("src/catalog.ts");
const entries = [...catalog.matchAll(/\bm\(\s*"([\w-]+)"\s*,\s*"([\w-]+)"/g)].map((m) => ({
  section: m[1],
  id: m[2],
}));
const seq = entries.filter((e) => e.id === "image-seq-video");
if (seq.length === 1 && seq[0].section === "video") {
  ok("② 图片序列转视频只有 1 个入口，挂在 video 分区");
} else if (seq.length === 1) {
  ng(`② 入口挂在 ${seq[0].section} 分区，应当在 video：分区一换，就是「图片分区也能转」的第二种说法`);
} else {
  ng(
    `② 图片序列转视频的入口有 ${seq.length} 个（${seq.map((e) => e.section).join(" / ") || "一个都没有"}）：` +
      "说好只留视频分区一个，多一个就是两套行为",
  );
}
const seqUsers = walk("src")
  .filter((rel) => /\.(tsx|ts)$/.test(rel) && !rel.endsWith("components/SeqPlan.tsx"))
  // 先去注释再数：注释里提一嘴组件名不该算第二处渲染
  .filter((rel) =>
    /<SeqPlanCard/.test(read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")),
  );
if (seqUsers.length === 1) {
  ok(`② 序列卡只被渲染一次（${seqUsers[0]}）`);
} else {
  ng(`② 序列卡被渲染 ${seqUsers.length} 次（${seqUsers.join("、") || "一次都没有"}）：第二个使用者就是第二个入口`);
}

// ── ⑤ 注脚只有一套口径，且皮肤不覆盖 ─────────────────────────────────────────
const cssText = read("src/styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = new Map();
for (const m of cssText.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  for (const sel of m[1].split(",")) rules.set(sel.trim().replace(/\s+/g, " "), m[2]);
}

const TOKENS = {
  "--pv-note-size": "10px",
  "--pv-note-lh": "1.55",
  "--pv-note-ink": "rgba(255, 255, 255, 0.4)",
  "--pv-note-gap": "3px",
};
for (const [name, value] of Object.entries(TOKENS)) {
  const decl = `${name}: ${value};`;
  if (cssText.includes(decl)) ok(`⑤ ${decl}`);
  else ng(`⑤ 令牌被改了：找不到「${decl}」——注脚的唯一真值就在这一行，改了要同步四张卡的说明与基线`);
}

const FOOT_RULES = {
  ".lv-note": ["font-size", "line-height", "color"],
  ".cb-note": ["font-size", "line-height", "color"],
  ".fm-foot p": ["font-size", "line-height", "color"],
  ".sq-foot": ["font-size", "line-height", "color"],
  ".fm-foot p + p": ["margin-top"],
  ".sq-foot p + p": ["margin-top"],
};
const TOKEN_OF = {
  "font-size": "--pv-note-size",
  "line-height": "--pv-note-lh",
  color: "--pv-note-ink",
  "margin-top": "--pv-note-gap",
};
for (const [sel, props] of Object.entries(FOOT_RULES)) {
  const body = rules.get(sel);
  if (body === undefined) {
    ng(`⑤ 找不到规则「${sel}」：卡底注脚少一条，等于这一张卡自己另写一套`);
    continue;
  }
  const bad = props.filter((prop) => !new RegExp(`\\b${prop}\\s*:\\s*var\\(${TOKEN_OF[prop]}\\)\\s*;`).test(body));
  if (bad.length) {
    ng(`⑤「${sel}」把 ${bad.join("、")} 写成了字面量：四张卡当初就是各写一份 1.5/1.6/1.55、.38/.40/.42 才分叉的`);
  } else {
    ok(`⑤「${sel}」引用了 ${props.map((p) => TOKEN_OF[p]).join(" ")}`);
  }
}
const skinHits = [...rules.keys()].filter(
  (sel) =>
    /data-skin/.test(sel) &&
    [".lv-note", ".cb-note", ".fm-foot", ".sq-foot"].some((cls) => sel.includes(cls)),
);
if (!skinHits.length) ok("⑤ 三套皮肤都没有覆盖卡底注脚");
else ng(`⑤ 皮肤覆盖了注脚：${skinHits.join("、")}——同一张卡换皮就换口径，等于三套说法`);

const pcNote = rules.get(".pc-note") ?? "";
if (/font-size\s*:\s*10\.5px/.test(pcNote)) ok("⑤ 面板注脚 .pc-note 仍是 10.5px（浮层里的字，不是卡底那套）");
else ng("⑤ .pc-note 的字号变了：它不是卡底注脚，改它要连浮层的行高一起重新量");

// ── ⑥ 不自托管字体 ──────────────────────────────────────────────────────────
const FONT_RE = /\.(woff2?|ttf|otf)$/i;
const fontFiles = [...walk("src"), ...walk("public"), ...walk("dist")].filter((rel) => FONT_RE.test(rel));
if (!fontFiles.length) ok("⑥ src / public / dist 里没有字体文件");
else ng(`⑥ 出现自托管字体：${fontFiles.join("、")}——排版度量会变，环境戳与两段基线都得重采`);

const faces = [...cssText.matchAll(/@font-face/gi)].length;
if (!faces) ok("⑥ styles.css 没有 @font-face（走系统字体栈）");
else ng(`⑥ styles.css 出现 ${faces} 处 @font-face：等于把字体搬进包里，回退栈不再生效`);

// ── 结论 ────────────────────────────────────────────────────────────────────
const code = problems.length ? EXIT.drift : EXIT.pass;
const out = problems.length ? console.error : console.log;
out("[decisions] 三条决定的钉子（② 单入口 / ⑤ 注脚一套口径 / ⑥ 不自托管字体）");
for (const line of lines) out(line);
if (problems.length) {
  out("");
  out(`[decisions] ${problems.length} 条被改了（exit ${EXIT.drift}）。`);
  out("[decisions] 如果这次改是想要的：改的是决定，不是代码——先改这段判据与它引用的说明，再说别的。");
} else {
  out("[decisions] 通过：三条都还钉着。");
}
process.exit(code);
