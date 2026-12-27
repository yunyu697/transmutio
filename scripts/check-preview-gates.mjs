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
 * 「钩子」只是三道执行侧之一。第 4、5 份事实是两张工作流：ci.yml（每次推送）与
 * release.yml（`v*` 标签）。前者防「本地手快」，后者防「tag 指到一个从没走过 CI 的提交」——
 * 那时发出去的安装包没有任何判据背书，而 tag 的推送同样没有症状。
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
// 发版也在算：tag 可以指到一个从没走过 CI 的提交（本地打 tag 直接 push、或在分支上打 tag），
// 那时发出去的安装包没有任何判据背书。所以 release.yml 也算第五份事实。
const RELEASE = path.resolve(argOf("--release") || path.join(ROOT, ".github", "workflows", "release.yml"));
// 快照放仓库根，不放 scripts/：那一层所有 preview-* 都算判据，写快照会把自己的判据改旧（同封印那次）
const SNAPSHOT = path.resolve(argOf("--snapshot") || path.join(ROOT, "preview-gates.json"));
const PKG = path.resolve(argOf("--pkg") || path.join(ROOT, "package.json"));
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

/** ci.yml / release.yml 每行 `run: node scripts/…` 或（多行块里）单独一行的 `node scripts/…`。 */
function stepOf(line) {
  const s = line.trim().replace(/^run:\s*/, "");
  if (!s.startsWith("node scripts/")) return null;
  const m = s.match(/^node\s+scripts\/([^\s]+)(.*)$/);
  if (!m) return null;
  const flags = (m[2].match(/--[a-z][a-z-]*/g) || []).join(" ");
  return flags ? `${m[1]} ${flags}` : m[1];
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
    const step = stepOf(raw);
    if (!step || !job) continue;
    out[job].push(step);
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  return out;
}

/**
 * release.yml：同样是「作业 → 步骤」，但它有两个不一样的地方，都别按 ci 的写法硬套：
 *   · 步骤可能是多行 `run: |` 块（`node scripts/...` 在块里单独一行，还带缩进与变量）；
 *   · `build` 作业是矩阵，同一条命令会因 BIN/GBIN 出现两次——出现了两次就记两条。
 */
function releaseGates(text) {
  const out = {};
  let job = null;
  for (const raw of text.split(/\r?\n/)) {
    const jobM = raw.match(/^ {2}([a-z][\w-]*):\s*$/);
    if (jobM) {
      job = jobM[1];
      if (!out[job]) out[job] = [];
      continue;
    }
    const step = stepOf(raw);
    if (!step || !job) continue;
    out[job].push(step);
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  return out;
}

/** README 的 <!-- release-gates --> 块：一行一个作业，`- 作业名: 门禁, 门禁`。 */
function releaseOfReadme(text) {
  const m = text.match(/<!--\s*release-gates\s*-->([\s\S]*?)<!--\s*\/release-gates\s*-->/);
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

/** 钩子里所有 `node <路径>` 命令（含 `design/` 下的设计脚本），归一化成「文件 + 开关」。 */
function commandsOfHook(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(/^node\s+((?:scripts|design)\/[^\s]+)(.*)$/);
    if (!m) continue;
    const flags = (m[2].match(/--[a-z][a-z-]*/g) || []).join(" ");
    out.push({ file: m[1], cmd: flags ? `${m[1]} ${flags}` : m[1] });
  }
  return out;
}

/**
 * `npm run build` 链里的门：按 `&&` 切开取 `node <路径>`，`npm run <脚本>` 展开成它实际跑的
 * 那几条（`check:colors` 就是这么进来的）。`tsc` / `vite` 不是门，直接跳过。
 */
function commandsOfBuild(pkgText) {
  const pkg = JSON.parse(pkgText);
  const scripts = pkg.scripts ?? {};
  const out = [];
  const push = (piece) => {
    const m = piece.trim().match(/^node\s+((?:scripts|design)\/[^\s]+)(.*)$/);
    if (!m) return;
    const flags = (m[2].match(/--[a-z][a-z-]*/g) || []).join(" ");
    out.push({ file: m[1], cmd: flags ? `${m[1]} ${flags}` : m[1] });
  };
  for (const part of String(scripts.build ?? "").split("&&")) {
    const run = part.trim().match(/^npm run ([\w:-]+)$/);
    if (run) {
      for (const piece of String(scripts[run[1]] ?? "").split("&&")) push(piece);
      continue;
    }
    push(part);
  }
  return out;
}

/**
 * 两套清单同源：CI 跑的 `build` 链里每一道，都必须在 `pre-push` 里也跑一次。
 * 粒度是「文件 + 开关」——`xxx.mjs --self-test` 与 `xxx.mjs` 是两道不同的门（自证绿 ≠ 现状绿），
 * 同文件两种形态缺一即红。方向是单向包含：build 少了不算问题（钩子门集的快照棘轮盯着），
 * build 多了而钩子没跟上才是「本地推上去绿、CI 才红」的那道缝。
 */
function buildProblemsOf(buildCmds, hookCmds) {
  const have = new Set(hookCmds.map((c) => c.cmd));
  const out = [];
  const seen = new Set();
  for (const c of buildCmds) {
    if (seen.has(c.cmd)) continue;
    seen.add(c.cmd);
    if (!have.has(c.cmd)) out.push(`build 链里的「${c.cmd}」不在 pre-push 钩子里：CI 会红的事，本地推之前拦不住`);
  }
  return out;
}

function diffList(registered, actual, who = "hook", regLabel = "登记簿") {
  const problems = [];
  const max = Math.max(registered.length, actual.length);
  for (let i = 0; i < max; i += 1) {
    const r = registered[i];
    const a = actual[i];
    if (r === a) continue;
    if (r === undefined) problems.push(`第 ${i + 1} 道：${who} 新加了「${a}」，${regLabel}没写`);
    else if (a === undefined) problems.push(`第 ${i + 1} 道：${regLabel}有「${r}」，${who} 里没有（被删或被注释了？）`);
    else problems.push(`第 ${i + 1} 道：${regLabel}「${r}」≠ ${who}「${a}」（顺序变了或换了实现）`);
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
  for (const [label, p] of [["pre-push", HOOK], ["README", README], ["release.yml", RELEASE]]) {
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
  const relActual = fs.existsSync(RELEASE) ? releaseGates(fs.readFileSync(RELEASE, "utf8")) : {};
  const relRegistered = releaseOfReadme(readmeText);
  if (!relRegistered) {
    console.error("[gates] preview-README.md 里没有 <!-- release-gates --> 登记块");
    return EXIT.mismatch;
  }
  const ciProblems = [];
  for (const job of [...new Set([...Object.keys(ciRegistered), ...Object.keys(ciActual)])].sort()) {
    const reg = ciRegistered[job] ?? [];
    const act = ciActual[job] ?? [];
    if (reg.length !== act.length) ciProblems.push(`ci.yml/${job}：登记簿 ${reg.length} 步 / 实际 ${act.length} 步`);
    for (const p of diffList(reg, act, "ci.yml")) ciProblems.push(`ci.yml/${job} ${p}`);
  }
  const relProblems = [];
  for (const job of [...new Set([...Object.keys(relRegistered), ...Object.keys(relActual)])].sort()) {
    const reg = relRegistered[job] ?? [];
    const act = relActual[job] ?? [];
    if (reg.length !== act.length) relProblems.push(`release.yml/${job}：登记簿 ${reg.length} 步 / 实际 ${act.length} 步`);
    for (const p of diffList(reg, act, "release.yml")) relProblems.push(`release.yml/${job} ${p}`);
  }
  const counts = countsNow();
  // 两套清单的同源对账：build 链（CI 那条）里每一道都要在钩子里跑（见 buildProblemsOf 注释）。
  const hookCmds = commandsOfHook(fs.readFileSync(HOOK, "utf8"));
  const buildCmds = fs.existsSync(PKG) ? commandsOfBuild(fs.readFileSync(PKG, "utf8")) : [];
  const buildProblems = buildProblemsOf(buildCmds, hookCmds);
  for (const job of Object.keys(ciActual)) counts[`ciSteps.${job}`] = ciActual[job].length;
  for (const job of Object.keys(relActual)) counts[`releaseSteps.${job}`] = relActual[job].length;

  if (WRITE) {
    if (!NOTE) {
      console.error('[gates] --write 必须带 --note "为什么改"：这条理由会跟着快照入库，是删除判据的唯一说明');
      return EXIT.mismatch;
    }
    const drift = [...diffList(registered, actual), ...ciProblems, ...relProblems, ...buildProblems];
    if (drift.length) {
      console.error("[gates] hook / CI / release 与登记簿还不一致，先改齐再盖快照：");
      for (const p of drift) console.error(`  · ${p}`);
      return EXIT.mismatch;
    }
    const prev = fs.existsSync(SNAPSHOT) ? JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) : { history: [] };
    const history = [...(prev.history ?? []), { at: new Date().toISOString(), head: head(), note: NOTE, gates: actual.length }].slice(-20);
    const next = { version: 1, note: "门禁清单与判据规模的快照（棘轮）。少了必须 --write 并写理由。", updatedAt: new Date().toISOString(), gates: actual, ci: ciActual, release: relActual, counts, history };
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    const ciTotal = Object.values(ciActual).reduce((a, v) => a + v.length, 0);
    const relTotal = Object.values(relActual).reduce((a, v) => a + v.length, 0);
    console.log(`[gates] 已写快照：${path.relative(ROOT, SNAPSHOT)}  钩子 ${actual.length} 道 / CI ${ciTotal} 步 / 发版 ${relTotal} 步 / 卡 ${counts.cards} / keyLines ${counts.keyLines} / must ${counts.must}`);
    console.log(`[gates] 理由：${NOTE}`);
    return EXIT.pass;
  }

  const problems = [...diffList(registered, actual), ...ciProblems, ...relProblems, ...buildProblems];
  if (registered.length !== actual.length) {
    problems.unshift(`道数对不上：登记簿 ${registered.length} 道 / hook ${actual.length} 道`);
  }
  if (!fs.existsSync(SNAPSHOT)) {
    problems.push(`没有快照 ${path.relative(ROOT, SNAPSHOT)}：先 node scripts/check-preview-gates.mjs --write --note "初次快照"`);
  } else {
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));
    if (JSON.stringify(snap.gates ?? []) !== JSON.stringify(actual)) {
      const d = diffList(snap.gates ?? [], actual, "hook", "快照");
      for (const p of d) problems.push(`与快照不符：${p}`);
      if (!d.length) problems.push("与快照不符：门禁清单变了（条数相同但内容不同）");
    }
    for (const job of Object.keys(ciActual)) {
      const was = (snap.ci ?? {})[job];
      if (!was) problems.push(`快照里没有 CI 作业 ${job}：新作业要 --write 进快照`);
      else if (JSON.stringify(was) !== JSON.stringify(ciActual[job])) {
        const d = diffList(was, ciActual[job], "ci.yml", "快照");
        for (const p of d.slice(0, 3)) problems.push(`与快照不符：ci.yml/${job} ${p}`);
        if (!d.length) problems.push(`与快照不符：ci.yml/${job} 的步骤变了（条数相同但内容不同）`);
      }
    }
    for (const job of Object.keys(relActual)) {
      const was = (snap.release ?? {})[job];
      if (!was) problems.push(`快照里没有发版作业 ${job}：新作业要 --write 进快照`);
      else if (JSON.stringify(was) !== JSON.stringify(relActual[job])) {
        const d = diffList(was, relActual[job], "release.yml", "快照");
        for (const p of d.slice(0, 3)) problems.push(`与快照不符：release.yml/${job} ${p}`);
        if (!d.length) problems.push(`与快照不符：release.yml/${job} 的步骤变了（条数相同但内容不同）`);
      }
    }
    // 整条作业被删掉是最省事的一种「绕过」：作业没了、登记簿里那行也跟着删掉，
    // 两边的循环都只看「现在有哪些作业」，于是什么都不说。快照是唯一还记得它存在过的人。
    for (const job of Object.keys(snap.ci ?? {})) {
      if (!(job in ciActual)) problems.push(`作业消失：ci.yml 里没有 ${job} 了（快照里还有 ${(snap.ci[job] ?? []).length} 步）`);
    }
    for (const job of Object.keys(snap.release ?? {})) {
      if (!(job in relActual)) problems.push(`作业消失：release.yml 里没有 ${job} 了（快照里还有 ${(snap.release[job] ?? []).length} 步）`);
    }
    for (const k of Object.keys(counts)) {
      const was = (snap.counts ?? {})[k];
      if (was === undefined) problems.push(`快照里没有判据 ${k}（现在 ${counts[k]}）：新判据要 --write 进快照`);
      else if (counts[k] < was) problems.push(`判据缩水：${k} 从 ${was} 降到 ${counts[k]}（真要删就 --write --note "为什么"）`);
      else if (counts[k] > was) problems.push(`判据变多：${k} 从 ${was} 升到 ${counts[k]}（跑 --write --note "加了什么" 更新快照）`);
    }
    for (const k of Object.keys(snap.counts ?? {})) {
      if (!(k in counts)) problems.push(`判据消失：${k} 快照里有、现在算不出来了（整个作业或整类判据被删？真要删就 --write --note "为什么"）`);
    }
  }

  if (problems.length === 0) {
    const ciTotal = Object.values(ciActual).reduce((a, v) => a + v.length, 0);
    const relTotal = Object.values(relActual).reduce((a, v) => a + v.length, 0);
    console.log(`[gates] 通过：pre-push ${actual.length} 道 + CI ${ciTotal} 步 + 发版 ${relTotal} 步与登记簿一致，判据规模与快照一致（卡 ${counts.cards} / keyLines ${counts.keyLines} / must ${counts.must}）`);
    return EXIT.pass;
  }
  console.error(`[gates] 不通过 ${problems.length} 处（登记簿 ${registered.length} 道 / hook ${actual.length} 道）：`);
  for (const p of problems) console.error(`  · ${p}`);
  console.error('  改门禁就同时改 scripts/preview-README.md 的 gate-list / ci-gates / release-gates 块；改判据规模就 --write --note "为什么"');
  return EXIT.mismatch;
}

/**
 * 自证：这五条任意一条写错，对账都会变成「永远绿」——那是比没有对账更糟的状态。
 * 全部用内存字符串，不碰磁盘。
 */
function selfTest() {
  const hook = (cmds) => cmds.map((c) => `node ${c}`).join("\n");
  const pkg = (build) => JSON.stringify({ scripts: { build, "check:colors": "node scripts/check-preview-colors.mjs" } });
  const bad = [];
  const baseHook = hook(["scripts/a.mjs", "scripts/b.mjs --self-test"]);

  // ① 好输入：build 与钩子同一套 → 0 缺
  const ok = buildProblemsOf(commandsOfBuild(pkg("node scripts/a.mjs && node scripts/b.mjs --self-test")), commandsOfHook(baseHook));
  if (ok.length !== 0) bad.push(`好输入：0 缺，实际 ${JSON.stringify(ok)}`);

  // ② build 多一道、钩子没跟上 → 红且点名
  const r1 = buildProblemsOf(
    commandsOfBuild(pkg("node scripts/a.mjs && node scripts/b.mjs --self-test && node scripts/c.mjs")),
    commandsOfHook(baseHook)
  );
  if (r1.length !== 1 || !r1[0].includes("scripts/c.mjs")) bad.push(`漏拦没点名：${JSON.stringify(r1)}`);

  // ③ 同文件不同开关算两道：钩子只有自证、build 还要现状 → 红
  const r2 = buildProblemsOf(commandsOfBuild(pkg("node scripts/a.mjs")), commandsOfHook(hook(["scripts/a.mjs --self-test"])));
  if (r2.length !== 1) bad.push(`开关不同没分开算：${JSON.stringify(r2)}`);

  // ④ `npm run xxx` 要展开成它实际跑的脚本
  const r3 = buildProblemsOf(commandsOfBuild(pkg("npm run check:colors")), commandsOfHook(hook(["scripts/check-preview-colors.mjs"])));
  if (r3.length !== 0) bad.push(`npm run 没展开：${JSON.stringify(r3)}`);
  const r4 = buildProblemsOf(commandsOfBuild(pkg("npm run check:colors")), commandsOfHook(hook(["scripts/a.mjs"])));
  if (r4.length !== 1) bad.push(`展开后缺了却没红：${JSON.stringify(r4)}`);

  // ⑤ `design/` 下的设计脚本也要抓得到
  const r5 = buildProblemsOf(
    commandsOfBuild(pkg("node design/audit/lib/x.mjs --self-test")),
    commandsOfHook(hook(["scripts/a.mjs"]))
  );
  if (r5.length !== 1 || !r5[0].includes("design/audit/lib/x.mjs")) bad.push(`design/ 没抓到：${JSON.stringify(r5)}`);

  if (bad.length) {
    console.error(`[gates] 自证不通过 ${bad.length} / 5：`);
    for (const b of bad) console.error(`  · ${b}`);
    return 1;
  }
  console.log("[gates] 自证通过：5 种情形（好输入 0 缺 / build 多一道点名 / 同文件不同开关分开算 / npm run 展开 / design 路径可抓）");
  return 0;
}

if (argv.includes("--self-test")) process.exit(selfTest());
process.exit(main());
