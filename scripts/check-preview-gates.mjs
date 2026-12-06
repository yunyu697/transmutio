#!/usr/bin/env node
/**
 * 门禁清单的两道对账：**hook 里跑了哪些道** 与 **判据规模有没有缩水**。
 *
 * 为什么需要这道：其他八道全写在 scripts/hooks/pre-push 里，删一行、注释掉一行、
 * 把两次 --gate 合成一次，本地照样绿、CI 也不管（CI 只判封印）。「删掉一道门」
 * 恰恰是最省事的绕过——比 --no-verify 更隐蔽，因为推送记录看不出异常。
 *
 * 三份东西互相对：
 *   1. scripts/hooks/pre-push                         事实：实际跑了哪几道、什么顺序
 *   2. scripts/preview-README.md 的 gate-list 块  登记簿：对外承诺的清单
 *   3. preview-gates.json（仓库根，入库）              棘轮：判据规模的快照 + 每次改动的理由
 *
 * 1 与 2 不一致 → 红（少了、多了、顺序变了都点名）。1 的条数与 3 相比变少 → 也红：
 * 想真删一道门，必须 `--write --note "为什么"`，于是删除在 diff 里必然伴随一句理由，
 * 而不是一次静默的瘦身。判据规模一并快照（卡数 / keyLines / must 关系数 / 基线场景数），
 * 免得「少登记一张卡」这种更隐蔽的削弱从旁边溜过去。
 *
 * 退出码：0 一致 / 16 不一致
 *
 * 用法：
 *   node scripts/check-preview-gates.mjs
 *   node scripts/check-preview-gates.mjs --write --note "为什么这道门变了"
 *   node scripts/check-preview-gates.mjs --exit-codes
 *   node scripts/check-preview-gates.mjs --hook <p> --readme <p> --snapshot <p>   # 自检用
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXIT = { pass: 0, mismatch: 16 };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : "";
};

if (argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ gatesCheck: EXIT }));
  process.exit(0);
}

const HOOK = path.resolve(argOf("--hook") || path.join(HERE, "hooks", "pre-push"));
const README = path.resolve(argOf("--readme") || path.join(HERE, "preview-README.md"));
// CI 也在算：删一行 CI 步骤同样没有症状，而 CI 是我们唯一拦得住「本地手快」的那一侧
const CI = path.resolve(argOf("--ci") || path.join(ROOT, ".github", "workflows", "ci.yml"));
// 快照放仓库根，不放 scripts/：那一层所有 preview-* 都算判据，写快照会把自己的判据改旧（同封印那次）
const SNAPSHOT = path.resolve(argOf("--snapshot") || path.join(ROOT, "preview-gates.json"));
const WRITE = argv.includes("--write");
const NOTE = argOf("--note");

/** hook 里的 `node scripts/xxx` 调用 → 「文件名 + 开关」，顺序保留。 */
function gatesOfHook(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("node scripts/")) continue;
    const m = line.match(/^node\s+scripts\/([^\s]+)(.*)$/);
    if (!m) continue;
    const flags = (m[2].match(/--[a-z][a-z-]*/g) || []).join(" ");
    out.push(flags ? `${m[1]} ${flags}` : m[1]);
  }
  return out;
}

/** README 的 gate-list 块：一行一道，`- xxx`。 */
function gatesOfReadme(text) {
  const m = text.match(/<!--\s*gate-list\s*-->([\s\S]*?)<!--\s*\/gate-list\s*-->/);
  if (!m) return null;
  return m[1]
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("-"))
    .map((s) => s.replace(/^-\s*/, "").replace(/`/g, "").trim())
    .filter(Boolean);
}

/** ci.yml 里每个作业跑了哪些 `node scripts/…`，按出现顺序。（只收带门禁的作业） */
function ciGates(text) {
  const out = {};
  let job = null;
  for (const raw of text.split(/\r?\n/)) {
    const jobM = raw.match(/^ {2}([a-z][\w-]*):\s*$/);
    if (jobM) {
      job = jobM[1];
      if (!out[job]) out[job] = [];
      continue;
    }
    const m = raw.match(/^\s*run:\s*node\s+scripts\/([^\s]+)(.*)$/);
    if (!m || !job) continue;
    const flags = (m[2].match(/--[a-z][a-z-]*/g) || []).join(" ");
    out[job].push(flags ? `${m[1]} ${flags}` : m[1]);
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  return out;
}

/** README 的 <!-- ci-gates --> 块：一行一个作业，`- 作业名: 门禁, 门禁`。 */
function ciOfReadme(text) {
  const m = text.match(/<!--\s*ci-gates\s*-->([\s\S]*?)<!--\s*\/ci-gates\s*-->/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith("-")) continue;
    const mm = s.replace(/^-\s*/, "").match(/^([a-z][\w-]*)\s*:\s*(.*)$/);
    if (!mm) continue;
    out[mm[1]] = mm[2]
      .split(",")
      .map((x) => x.trim().replace(/`/g, ""))
      .filter(Boolean);
  }
  return out;
}

/** 判据规模：只数「不读浏览器就能数」的东西，全部来自入库的判据文件。 */
function countsNow() {
  const cards = JSON.parse(fs.readFileSync(path.join(HERE, "preview-cards.json"), "utf8")).cards;
  const keys = Object.keys(cards);
  let must = 0;
  let keyLines = 0;
  for (const k of keys) {
    const c = cards[k];
    keyLines += (c.keyLines ?? []).length;
    const m = c.must ?? {};
    if (Array.isArray(m)) must += m.length;
    else for (const a of Object.keys(m)) must += Array.isArray(m[a]) ? m[a].length : 1;
  }
  const expect = JSON.parse(fs.readFileSync(path.join(HERE, "preview-probe.expect.json"), "utf8"));
  const out = { cards: keys.length, keyLines, must };
  for (const mode of Object.keys(expect.modes ?? {})) out[`scenarios.${mode}`] = Object.keys(expect.modes[mode]).length;
  return out;
}

function diffList(registered, actual, who = "hook") {
  const problems = [];
  const max = Math.max(registered.length, actual.length);
  for (let i = 0; i < max; i += 1) {
    const r = registered[i];
    const a = actual[i];
    if (r === a) continue;
    if (r === undefined) problems.push(`第 ${i + 1} 道：${who} 新加了「${a}」，登记簿没写`);
    else if (a === undefined) problems.push(`第 ${i + 1} 道：登记簿有「${r}」，${who} 里没有（被删或被注释了？）`);
    else problems.push(`第 ${i + 1} 道：登记簿「${r}」≠ ${who}「${a}」（顺序变了或换了实现）`);
  }
  return problems;
}

function head() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function main() {
  for (const [label, p] of [["pre-push", HOOK], ["README", README]]) {
    if (!fs.existsSync(p)) {
      console.error(`[gates] 找不到 ${label}：${p}`);
      return EXIT.mismatch;
    }
  }
  const actual = gatesOfHook(fs.readFileSync(HOOK, "utf8"));
  const readmeText = fs.readFileSync(README, "utf8");
  const registered = gatesOfReadme(readmeText);
  if (!registered) {
    console.error("[gates] preview-README.md 里没有 <!-- gates --> 登记块");
    return EXIT.mismatch;
  }
  const ciActual = fs.existsSync(CI) ? ciGates(fs.readFileSync(CI, "utf8")) : {};
  const ciRegistered = ciOfReadme(readmeText);
  if (!ciRegistered) {
    console.error("[gates] preview-README.md 里没有 <!-- ci-gates --> 登记块");
    return EXIT.mismatch;
  }
  const ciProblems = [];
  for (const job of [...new Set([...Object.keys(ciRegistered), ...Object.keys(ciActual)])].sort()) {
    const reg = ciRegistered[job] ?? [];
    const act = ciActual[job] ?? [];
    if (reg.length !== act.length) ciProblems.push(`ci.yml/${job}：登记簿 ${reg.length} 步 / 实际 ${act.length} 步`);
    for (const p of diffList(reg, act, "ci.yml 实际")) ciProblems.push(`ci.yml/${job} ${p}`);
  }
  const counts = countsNow();
  for (const job of Object.keys(ciActual)) counts[`ciSteps.${job}`] = ciActual[job].length;

  if (WRITE) {
    if (!NOTE) {
      console.error('[gates] --write 必须带 --note "为什么改"：这条理由会跟着快照入库，是删除判据的唯一说明');
      return EXIT.mismatch;
    }
    const drift = [...diffList(registered, actual), ...ciProblems];
    if (drift.length) {
      console.error("[gates] hook / CI 与登记簿还不一致，先改齐再盖快照：");
      for (const p of drift) console.error(`  · ${p}`);
      return EXIT.mismatch;
    }
    const prev = fs.existsSync(SNAPSHOT) ? JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) : { history: [] };
    const history = [...(prev.history ?? []), { at: new Date().toISOString(), head: head(), note: NOTE, gates: actual.length }].slice(-20);
    const next = { version: 1, note: "门禁清单与判据规模的快照（棘轮）。少了必须 --write 并写理由。", updatedAt: new Date().toISOString(), gates: actual, ci: ciActual, counts, history };
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    const ciTotal = Object.values(ciActual).reduce((a, v) => a + v.length, 0);
    console.log(`[gates] 已写快照：${path.relative(ROOT, SNAPSHOT)}  钩子 ${actual.length} 道 / CI ${ciTotal} 步 / 卡 ${counts.cards} / keyLines ${counts.keyLines} / must ${counts.must}`);
    console.log(`[gates] 理由：${NOTE}`);
    return EXIT.pass;
  }

  const problems = [...diffList(registered, actual), ...ciProblems];
  if (registered.length !== actual.length) {
    problems.unshift(`道数对不上：登记簿 ${registered.length} 道 / hook ${actual.length} 道`);
  }
  if (!fs.existsSync(SNAPSHOT)) {
    problems.push(`没有快照 ${path.relative(ROOT, SNAPSHOT)}：先 node scripts/check-preview-gates.mjs --write --note "初次快照"`);
  } else {
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));
    if (JSON.stringify(snap.gates ?? []) !== JSON.stringify(actual)) {
      const d = diffList(snap.gates ?? [], actual);
      for (const p of d) problems.push(`与快照不符：${p}`);
      if (!d.length) problems.push("与快照不符：门禁清单变了（条数相同但内容不同）");
    }
    for (const job of Object.keys(ciActual)) {
      const was = (snap.ci ?? {})[job];
      if (!was) problems.push(`快照里没有 CI 作业 ${job}：新作业要 --write 进快照`);
      else if (JSON.stringify(was) !== JSON.stringify(ciActual[job])) {
        const d = diffList(was, ciActual[job]);
        for (const p of d.slice(0, 3)) problems.push(`与快照不符：ci.yml/${job} ${p}`);
        if (!d.length) problems.push(`与快照不符：ci.yml/${job} 的步骤变了（条数相同但内容不同）`);
      }
    }
    for (const k of Object.keys(counts)) {
      const was = (snap.counts ?? {})[k];
      if (was === undefined) problems.push(`快照里没有判据 ${k}（现在 ${counts[k]}）：新判据要 --write 进快照`);
      else if (counts[k] < was) problems.push(`判据缩水：${k} 从 ${was} 降到 ${counts[k]}（真要删就 --write --note "为什么"）`);
      else if (counts[k] > was) problems.push(`判据变多：${k} 从 ${was} 升到 ${counts[k]}（跑 --write --note "加了什么" 更新快照）`);
    }
  }

  if (problems.length === 0) {
    console.log(`[gates] 通过：pre-push ${actual.length} 道 + CI ${Object.values(ciActual).reduce((a, v) => a + v.length, 0)} 步与登记簿一致，判据规模与快照一致（卡 ${counts.cards} / keyLines ${counts.keyLines} / must ${counts.must}）`);
    return EXIT.pass;
  }
  console.error(`[gates] 不通过 ${problems.length} 处（登记簿 ${registered.length} 道 / hook ${actual.length} 道）：`);
  for (const p of problems) console.error(`  · ${p}`);
  console.error("  改门禁就同时改 scripts/preview-README.md 的 gate-list / ci-gates 块；改判据规模就 --write --note \"为什么\"");
  return EXIT.mismatch;
}

process.exit(main());
