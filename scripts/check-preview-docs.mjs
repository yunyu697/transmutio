#!/usr/bin/env node
/**
 * 校对 scripts/preview-README.md 里的退出码表与代码是否一致。
 *
 * 为什么要有这一步：这类「码 → 含义」的对照表三个月必漂——改了退出码、忘了改文档，
 * 下一个人按文档排错会排到错的地方（上一轮就吃过：文档里写的 must 条数还是 v3 时点的）。
 * 所以文档里留一段机器可读的块，这里读回来比。
 *
 * README 里要有：
 *   <!-- exit-codes
 *   gate: 0 1 2 3 4 5 6 7
 *   structure: 0 1 8
 *   registry: 0 6
 *   structure-check: 0 8
 *   -->
 *
 * 三个脚本各支持 --exit-codes（不启浏览器、秒回）。
 * 退出码：0 一致 / 1 不一致或读不到。
 *
 * 用法：node scripts/check-preview-docs.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// PREVIEW_README 只给 selftest 用：换一份假 README，验证「比对逻辑」本身会红。
// 被调用的三个脚本仍用真仓库里的，这样比的是「文档 vs 真代码」。
const README = process.env.PREVIEW_README ? path.resolve(process.env.PREVIEW_README) : path.join(ROOT, "scripts", "preview-README.md");
// PREVIEW_PROBE 也只给 selftest 用：换一份假探针源码，验证「新开关没登记就红」这条逻辑本身会红。
const PROBE_SRC = process.env.PREVIEW_PROBE ? path.resolve(process.env.PREVIEW_PROBE) : path.join(ROOT, "scripts", "preview-probe.cjs");

const problems = [];
const notes = [];

function codesOf(script, ...args) {
  // 子进程挂了不能把整段堆栈甩出去：README 要对账的是「代码里的码」，
  // 而「代码根本起不来」本身就是要报出来的问题（新克隆还没 build 时曾在这里炸过一次）。
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, "scripts", script), "--exit-codes", ...args], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(out);
  } catch (e) {
    const detail = String(e.stderr || e.message || "").trim().split("\n")[0];
    problems.push(`跑 ${script} --exit-codes 失败：${detail}`);
    return null;
  }
}

// 文档里声明的
let declared = null;
if (!fs.existsSync(README)) {
  problems.push(`没有 ${README}`);
} else {
  const text = fs.readFileSync(README, "utf8");
  const block = text.match(/<!--\s*exit-codes\s*([\s\S]*?)-->/);
  if (!block) {
    problems.push("README 里没有 <!-- exit-codes … --> 块");
  } else {
    declared = {};
    for (const line of block[1].split("\n")) {
      const m = line.match(/^\s*([a-z-]+)\s*:\s*(.+?)\s*$/);
      if (!m) continue;
      declared[m[1]] = m[2]
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number)
        .sort((a, b) => a - b);
    }
  }
}

if (declared) {
  // 代码里的
  const probe = codesOf("preview-probe.cjs");
  const actual = {
    gate: [...new Set(Object.values(probe.gate))].sort((a, b) => a - b),
    structure: [...new Set(Object.values(probe.structure))].sort((a, b) => a - b),
    registry: [...new Set(Object.values(codesOf("check-preview-registry.mjs").registry))].sort((a, b) => a - b),
    "structure-check": [...new Set(Object.values(codesOf("check-preview-structure.mjs").structureCheck))].sort((a, b) => a - b),
    inputs: [...new Set(Object.values(codesOf("check-preview-inputs.mjs").inputs))].sort((a, b) => a - b),
    baseline: [...new Set(Object.values(codesOf("check-preview-baseline.mjs").baseline))].sort((a, b) => a - b),
    smoke: [...new Set(Object.values(codesOf("preview-smoke.mjs").smoke))].sort((a, b) => a - b),
    seal: [...new Set(Object.values(codesOf("preview-seal.mjs").seal))].sort((a, b) => a - b),
    "gates-check": [...new Set(Object.values(codesOf("check-preview-gates.mjs").gatesCheck))].sort((a, b) => a - b),
    "rust-style": [...new Set(Object.values(codesOf("check-rust-style.mjs").rustStyle))].sort((a, b) => a - b),
    "hooks-installed": [...new Set(Object.values(codesOf("check-preview-hooks.mjs").hooksInstalled))].sort((a, b) => a - b),
    "release-provenance": [...new Set(Object.values(codesOf("check-release-provenance.mjs").releaseProvenance))].sort((a, b) => a - b),
    decisions: [...new Set(Object.values(codesOf("check-decisions.mjs").decisions))].sort((a, b) => a - b),
    "selftest-coverage": [...new Set(Object.values(codesOf("check-selftest-coverage.mjs").selftestCoverage))].sort((a, b) => a - b),
    "selftest-colors": [...new Set(Object.values(codesOf("selftest-preview-colors.mjs").selftestColors))].sort((a, b) => a - b),
  };

  for (const key of Object.keys(actual)) {
    const want = actual[key];
    const got = declared[key];
    if (!got) {
      problems.push(`README 的 exit-codes 块里缺 ${key}（代码里是 ${want.join(" ")}）`);
      continue;
    }
    const same = want.length === got.length && want.every((v, i) => v === got[i]);
    if (!same) problems.push(`${key}：文档写 ${got.join(" ")}，代码是 ${want.join(" ")}`);
    else notes.push(`${key} = ${want.join(" ")}`);
  }

  // —— 入口表：源码里的开关 ↔ 探针 MODES ↔ README <!-- modes --> 三方对账 ——
  // 前几道门证明「每条路都合格」，这一道证明「路被数齐了」：新增开关忘了登记，或者登记了却删了代码，都会红。
  const modes = probe.modes ?? [];
  const declaredModes = new Map(modes.map((m) => [m.flag ?? "默认采集", m]));
  const srcFlags = new Set([...fs.readFileSync(PROBE_SRC, "utf8").matchAll(/ARGS\.has\("(--[a-z0-9-]+)"\)/g)].map((m) => m[1]));
  for (const f of srcFlags) {
    if (!declaredModes.has(f)) problems.push(`源码里有 ${f}，但 MODES 表没登记它：新开关必须写清「会不会改文件」`);
  }
  for (const key of declaredModes.keys()) {
    if (key !== "默认采集" && !srcFlags.has(key)) problems.push(`MODES 表登记了 ${key}，源码里却没有这个开关（删开关要一起删登记）`);
  }
  const WRITABLE = new Set(["report", "baseline", "structure"]);
  for (const [key, m] of declaredModes) {
    if (!m.does) problems.push(`MODES.${key} 没写 does（这个入口是干什么的）`);
    for (const w of m.writes ?? []) {
      if (!WRITABLE.has(w)) problems.push(`MODES.${key}.writes 里有 ${w}：只认 report / baseline / structure`);
    }
  }
  // README 里那份人读的入口表，同样留一段机器可读的块
  const modeBlock = (fs.existsSync(README) ? fs.readFileSync(README, "utf8") : "").match(/<!--\s*modes\s*([\s\S]*?)-->/);
  if (!modeBlock) {
    problems.push("README 里没有 <!-- modes … --> 块（入口 × 会写什么）");
  } else {
    const docModes = new Map();
    for (const line of modeBlock[1].split("\n")) {
      const m = line.match(/^\s*([^\s:]+)\s*:\s*(.+?)\s*$/);
      if (!m) continue;
      docModes.set(m[1], m[2] === "-" ? [] : m[2].split(/[\s,]+/).filter(Boolean).sort());
    }
    for (const [key, m] of declaredModes) {
      const want = [...(m.writes ?? [])].sort();
      const got = docModes.get(key);
      if (!got) problems.push(`README 的 modes 块里缺 ${key}`);
      else if (want.join(" ") !== got.join(" ")) problems.push(`modes.${key}：文档写「${got.join(" ") || "不改文件"}」，代码是「${want.join(" ") || "不改文件"}」`);
    }
    for (const key of docModes.keys()) {
      if (!declaredModes.has(key)) problems.push(`README 的 modes 块里有 ${key}，代码里没有这个入口`);
    }
    if (!problems.length) notes.push(`入口 ${declaredModes.size} 个`);
  }
}

// —— 当前规模：正文里那些「有多少卡 / 多少输入 / 多少对象」的数字，同样留机器块、同样对账 ——
// 这些数全体曾整段停在 v7 时代：13 张卡 / 106 条 must / 71 个输入 / 131 与 143 对象，
// 而真值是 23 / 140 / 78 / 171 与 183。数字不驱动代码，但排错的人按它估量级。
function overviewActual() {
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "preview-cards.json"), "utf8"));
  const cards = Object.values(reg.cards ?? {});
  const sealPath = path.join(ROOT, "preview-seal.json");
  const seal = fs.existsSync(sealPath) ? JSON.parse(fs.readFileSync(sealPath, "utf8")) : null;
  const hookPath = path.join(ROOT, "scripts", "hooks", "pre-push");
  const hookText = fs.existsSync(hookPath) ? fs.readFileSync(hookPath, "utf8") : "";
  return {
    cards: cards.length,
    "key-lines": cards.reduce((a, c) => a + (c.keyLines?.length ?? 0), 0),
    "must-lines": cards.reduce((a, c) => a + Object.values(c.must ?? {}).reduce((b, m) => b + m.length, 0), 0),
    "list-version": reg.version,
    inputs: seal?.inputs?.count ?? -1,
    "structure-default": seal?.reports?.default?.lineCount ?? -1,
    "structure-skins": seal?.reports?.skins?.lineCount ?? -1,
    hooks: (hookText.match(/^node scripts\//gm) ?? []).length,
  };
}
const overview = overviewActual();
const ovText = fs.existsSync(README) ? fs.readFileSync(README, "utf8") : "";
const ovBlock = ovText.match(/<!--\s*overview\s*([\s\S]*?)-->/);
if (!ovBlock) {
  problems.push("README 里没有 <!-- overview … --> 块（当前规模的数字要机器可读，别只写成人话）");
} else {
  const docOv = {};
  for (const line of ovBlock[1].split("\n")) {
    const m = line.match(/^\s*([a-z-]+)\s*:\s*(-?\d+)\s*$/);
    if (m) docOv[m[1]] = Number(m[2]);
  }
  for (const [k, want] of Object.entries(overview)) {
    const got = docOv[k];
    if (got === undefined) problems.push(`README 的 overview 块里缺 ${k}（实际是 ${want}）`);
    else if (got !== want) problems.push(`overview.${k}：文档写 ${got}，实际是 ${want}`);
  }
  for (const k of Object.keys(docOv)) {
    if (!(k in overview)) problems.push(`README 的 overview 块里有 ${k}，check-preview-docs 不认这一项`);
  }
  if (!problems.length) notes.push(`规模 ${Object.entries(overview).map(([k, v]) => `${k}=${v}`).join(" ")}`);
}
// —— 现状快照：报告头部那四行，与 overview 同源（版本另从 package.json 读）——
// 报告是历史文档，各章节里的数字是当时的事实，不改；这里只钉住「现在是哪个版本、
// 几道门禁、多少卡、多少输入」——读报告的人不会把旧版本当现行件。
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const snapshotWanted = {
  version: String(pkg.version ?? ""),
  hooks: String(overview.hooks),
  cards: String(overview.cards),
  inputs: String(overview.inputs),
};
const SNAPSHOT_DOC = path.join(ROOT, "design", "audit-report-1.5.2.md");
if (!fs.existsSync(SNAPSHOT_DOC)) {
  problems.push("design/audit-report-1.5.2.md 不存在，现状快照无处对账");
} else {
  const snapDoc = fs.readFileSync(SNAPSHOT_DOC, "utf8");
  const snapBlock = snapDoc.match(/<!--\s*snapshot\s*([\s\S]*?)-->/);
  if (!snapBlock) {
    problems.push("报告里没有 <!-- snapshot … --> 块（现行版本 / 门禁道数 / 规模要机器可读）");
  } else {
    const docSnap = {};
    for (const line of snapBlock[1].split("\n")) {
      const m = line.match(/^\s*([a-z-]+)\s*:\s*([0-9][0-9.]*)\s*$/);
      if (m) docSnap[m[1]] = m[2];
    }
    for (const [k, want] of Object.entries(snapshotWanted)) {
      const got = docSnap[k];
      if (got === undefined) problems.push(`现状快照缺 ${k}（实际是 ${want}）`);
      else if (got !== want) problems.push(`snapshot.${k}：报告写 ${got}，实际是 ${want}`);
    }
    for (const k of Object.keys(docSnap)) {
      if (!(k in snapshotWanted)) problems.push(`现状快照里有 ${k}，check-preview-docs 不认这一项`);
    }
    if (!problems.length) {
      notes.push(`快照 ${Object.entries(snapshotWanted).map(([k, v]) => `${k}=${v}`).join(" ")}`);
    }
  }
}
if (problems.length) {
  console.log(`[docs] 不通过 ${problems.length} 处：`);
  for (const p of problems) console.log(`  ${p}`);
  console.log("[docs] 照代码改 README 的 <!-- exit-codes --> 块，别反过来改代码迁就文档。");
} else {
  console.log(`[docs] 通过：README 的退出码表与代码一致（${notes.join("；")}）`);
}
process.exit(problems.length ? 1 : 0);
