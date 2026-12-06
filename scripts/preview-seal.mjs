#!/usr/bin/env node
/**
 * 封印（seal）：把「这一版界面过了门禁」这件事写成一份入库的、几 KB 的凭据。
 *
 * 为什么需要它：八道门禁全在客户端钩子上，`git push --no-verify` 一次就整条跳过；
 * 服务端 CI 又跑不了 `--gate`——`samples/` 是 gitignore 的，CI 里没有报告可判。
 * 于是「界面漂了但没人重测」这件事，在 PR 上没有任何痕迹。
 *
 * 封印只记**可跨机复现的哈希**，不记几何数值（字体与 Chrome 版本不同，数值跨机不可比）：
 *   yardstick  尺子指纹（探针 / 注册表 / 清单 / 基线内容哈希，同结构戳那套）
 *   baseline   基线内容哈希
 *   inputs     会进 dist 的 71 个文件的内容哈希 + 数量（跨机稳定；mtime 不行，clone 后全变）
 *   reports    两段报告的 generatedAt / judgeStamp / 行数 / 内容哈希（只有本机有，CI 用 --portable 跳过）
 *
 * 用法：
 *   node scripts/preview-seal.mjs --write      # 两段 --judge 之后盖章（本机）
 *   node scripts/preview-seal.mjs              # 全量校验：哈希 + 报告都在且没被改
 *   node scripts/preview-seal.mjs --portable   # 只校验跨机可复现的那部分（CI 用）
 *
 * 退出码：0 一致 / 12 没有封印 / 13 封印过期 / 14 封印形态不对 / 15 封印不是为这条历史线盖的
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
// 放仓库根，不放 samples/：samples/ 是 gitignore 的，封印必须入库才有意义。
// 也不能放 scripts/preview-*.json：那个名字会进 stamp.all（判据新鲜度），
// 于是「写封印 → 判据变旧 → 要重判 → 报告变 → 要重写封印」变成死循环。
const SEAL = process.env.PREVIEW_SEAL ? path.resolve(process.env.PREVIEW_SEAL) : path.join(ROOT, "preview-seal.json");
const MODES = ["default", "skins"];
const EXIT = { pass: 0, missing: 12, stale: 13, shape: 14, lineage: 15 };

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

if (has("--exit-codes")) {
  console.log(JSON.stringify({ seal: EXIT }));
  process.exit(0);
}

// 哈希一律走 registry 里的 sha256Text：它先把 CRLF 归一成 LF。
// 封印要在别的机器上比，而 Windows 的 autocrlf 检出会把 LF 写成 CRLF——
// 不归一的话，别人克隆出来第一个 --portable 就 13（实测 54 个「输入内容变了」）。
const { sha256Text, yardstickHash } = require("./preview-registry.cjs");
const sha = (buf) => sha256Text(buf);
const shaFile = (p) => sha256Text(fs.readFileSync(p));
const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
// samples/ 可被 PREVIEW_SAMPLES 覆盖：门禁自检要在**没有报告**的干净克隆里也能跑，
// 否则「自检」这一步本身就只在本机能过（smoke 实测：干净克隆 selftest=1）。
const SAMPLES = process.env.PREVIEW_SAMPLES ? path.resolve(process.env.PREVIEW_SAMPLES) : path.join(ROOT, "samples");
const reportPath = (mode) => path.join(SAMPLES, `preview-probe.${mode}.json`);

// —— 三个可跨机复现的哈希 ——
function yardstick() {
  return yardstickHash([
    path.join(ROOT, "scripts", "preview-probe.cjs"),
    path.join(ROOT, "scripts", "preview-registry.cjs"),
    path.join(ROOT, "scripts", "preview-cards.json"),
    path.join(ROOT, "scripts", "preview-probe.expect.json"),
  ]);
}

function inputs() {
  const { uiInputs } = require("./preview-inputs.cjs");
  const files = uiInputs(ROOT).map((p) => ({ path: rel(p), digest: shaFile(p) })).sort((a, b) => (a.path < b.path ? -1 : 1));
  // 逐个文件的哈希一起进总哈希：这样「哪个文件变了」也能在报错里点出来
  return { count: files.length, digest: sha(files.map((f) => `${f.path}:${f.digest}`).join("\n")), files };
}

function baseline() {
  return shaFile(path.join(ROOT, "scripts", "preview-probe.expect.json"));
}

function summaryOf(mode) {
  const p = reportPath(mode);
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p);
  let r;
  try {
    r = JSON.parse(raw.toString("utf8"));
  } catch {
    return { corrupt: true, digest: sha(raw) };
  }
  return {
    digest: sha(raw),
    generatedAt: r.generatedAt ?? null,
    judgeStamp: r.judgeStamp ?? null,
    mode: r.mode ?? null,
    lineCount: r.lineCount ?? (Array.isArray(r.lines) ? r.lines.length : null),
    errors: Array.isArray(r.errors) ? r.errors.length : null,
    envForced: !!r.envForced,
    env: r.env ? { platform: r.env.platform ?? null, chromeMajor: r.env.chromeMajor ?? null, dpr: r.env.dpr ?? null } : null,
  };
}

function head() {
  const r = spawnSync("git", ["-C", ROOT, "rev-parse", "--short", "HEAD"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// —— 写 ——
if (has("--write")) {
  const reports = {};
  const problems = [];
  for (const mode of MODES) {
    const s = summaryOf(mode);
    if (!s) {
      problems.push(`没有 ${mode} 段报告（${rel(reportPath(mode))}）`);
      continue;
    }
    if (s.corrupt) {
      problems.push(`${mode} 段报告不是合法 JSON`);
      continue;
    }
    // 只封印「判过的」报告：没 judgeStamp 说明这份还没按当前尺子判过，封了就是在替它背书
    if (!s.judgeStamp) problems.push(`${mode} 段报告没有 judgeStamp（先跑 --judge）`);
    if (s.errors) problems.push(`${mode} 段报告有 ${s.errors} 个页面报错`);
    if (s.envForced) problems.push(`${mode} 段报告标了 envForced（强制放过环境差异的报告不许盖章）`);
    reports[mode] = s;
  }
  if (problems.length) {
    console.error(`[seal] 不盖章：\n  ${problems.join("\n  ")}`);
    process.exit(EXIT.stale);
  }
  const inp = inputs();
  const seal = {
    version: 1,
    sealedAt: new Date().toISOString(),
    head: head(),
    yardstick: yardstick(),
    baseline: baseline(),
    inputs: { count: inp.count, digest: inp.digest, files: inp.files },
    reports,
  };
  fs.mkdirSync(path.dirname(SEAL), { recursive: true });
  fs.writeFileSync(SEAL, JSON.stringify(seal, null, 2) + "\n", "utf8");
  console.log(
    `[seal] 已封印：${rel(SEAL)}\n  head ${seal.head}  尺子 ${seal.yardstick}  输入 ${inp.count} 个 ${inp.digest.slice(0, 12)}\n` +
      MODES.map((m) => `  ${m}: ${reports[m].judgeStamp}（${reports[m].lineCount} 行）`).join("\n"),
  );
  process.exit(EXIT.pass);
}

// —— 校验 ——
const problems = [];
if (!fs.existsSync(SEAL)) {
  console.error(`[seal] 没有封印：${rel(SEAL)}\n  本机：两段 --judge 之后跑 node scripts/preview-seal.mjs --write`);
  process.exit(EXIT.missing);
}

let seal;
try {
  seal = JSON.parse(fs.readFileSync(SEAL, "utf8"));
} catch (e) {
  console.error(`[seal] 封印不是合法 JSON：${e.message}`);
  process.exit(EXIT.shape);
}

// 形态：字段缺了就说「这份凭据本身不可信」，别降级成「过期」——两者处置不同
const isSha = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const isShortSha = (v) => typeof v === "string" && /^[0-9a-f]{7,40}$/.test(v);
if (seal.version !== 1) problems.push(`version 应为 1，实际 ${JSON.stringify(seal.version)}`);
if (typeof seal.sealedAt !== "string" || !Number.isFinite(Date.parse(seal.sealedAt))) problems.push("sealedAt 不是时间");
if (!isShortSha(seal.head)) problems.push("head 不是提交号");
if (!/^[0-9a-f]{16}$/.test(seal.yardstick ?? "")) problems.push("yardstick 应是 16 位十六进制");
if (!isSha(seal.baseline ?? "")) problems.push("baseline 应是 sha256");
if (!seal.inputs || typeof seal.inputs.count !== "number" || !isSha(seal.inputs.digest ?? "")) problems.push("inputs 形态不对");
if (problems.length) {
  console.error(`[seal] 形态不对（这份凭据本身不可信）：\n  ${problems.join("\n  ")}`);
  process.exit(EXIT.shape);
}

// —— 来历：封印必须是为「当前这条历史线」盖的 ——
// 只防一种事：把别的分支/旧线上的封印 merge / revert 回来当新的用。哈希那关拦不住它
// （有人把源码一起回退时哈希全对）。
// 浅克隆里那个提交对象不在本地，判不了就跳过——CI 的 checkout 默认 depth 1，
// 硬判会在 CI 上假红，那正是上一轮刚修过的那种错。
function lineageProblem(head) {
  const known = spawnSync("git", ["-C", ROOT, "cat-file", "-e", `${head}^{commit}`]).status === 0;
  if (!known) return null;
  const anc = spawnSync("git", ["-C", ROOT, "merge-base", "--is-ancestor", head, "HEAD"]).status;
  if (anc === 0) return null;
  if (anc === 1) return `封印记的 head ${head} 不是当前 HEAD 的祖先（这份封印来自另一条历史线，不是为这一版盖的）`;
  return null; // git 自己出错（不是仓库 / 没装 git）：不假装判过
}

const stale = [];
const inp = inputs();
if (seal.yardstick !== yardstick()) stale.push(`尺子变了：封印 ${seal.yardstick} / 现在 ${yardstick()}`);
if (seal.baseline !== baseline()) stale.push("基线变了（accept / update 之后要重新封）");
if (seal.inputs.count !== inp.count) stale.push(`输入文件数变了：封印 ${seal.inputs.count} / 现在 ${inp.count}`);
else if (seal.inputs.digest !== inp.digest) {
  // 点出到底哪几个文件变了——只说「输入变了」的话，人还得自己二分
  const sealed = seal.inputs.files ?? null;
  const now = new Map(inp.files.map((f) => [f.path, f.digest]));
  const detail = sealed
    ? sealed.filter((f) => now.get(f.path) !== f.digest).map((f) => `改/删 ${f.path}`).concat([...now.keys()].filter((p) => !sealed.some((f) => f.path === p)).map((p) => `新增 ${p}`))
    : [];
  stale.push(`输入内容变了${detail.length ? `：${detail.slice(0, 6).join("、")}${detail.length > 6 ? ` 等 ${detail.length} 处` : ""}` : ""}`);
}

if (!has("--portable")) {
  for (const mode of MODES) {
    const sealed = seal.reports?.[mode];
    const now = summaryOf(mode);
    if (!sealed) stale.push(`封印里没有 ${mode} 段记录`);
    else if (!now) stale.push(`没有 ${mode} 段报告（${rel(reportPath(mode))}）`);
    else if (now.corrupt) stale.push(`${mode} 段报告不是合法 JSON`);
    else if (now.digest !== sealed.digest) stale.push(`${mode} 段报告与封印不是同一份（重采/重判之后要重新封）`);
    else if (now.judgeStamp !== sealed.judgeStamp) stale.push(`${mode} 段报告的 judgeStamp 变了`);
    else if (now.envForced) stale.push(`${mode} 段报告标了 envForced，封印不该认它`);
  }
}

const lineage = lineageProblem(seal.head);
if (lineage) {
  console.error(`[seal] 封印来历不对（${rel(SEAL)}）：\n  ${lineage}`);
  console.error("  在这条线上重跑两段 --judge → --write。");
  process.exit(EXIT.lineage);
}

if (stale.length) {
  console.error(`[seal] 封印过期（${rel(SEAL)}）：\n  ${stale.join("\n  ")}`);
  console.error("  改界面 → 重测两段 → --judge → --write；只换尺子 → 两段 --judge → --write。");
  process.exit(EXIT.stale);
}

const scope = has("--portable") ? "跨机可比部分" : "全量";
console.log(
  `[seal] 通过（${scope}）：head ${seal.head}  尺子 ${seal.yardstick}  输入 ${inp.count} 个 ` +
    MODES.map((m) => `${m} ${seal.reports[m].lineCount} 行`).join(" / "),
);
process.exit(EXIT.pass);
