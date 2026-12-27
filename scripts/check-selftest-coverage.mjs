#!/usr/bin/env node
/**
 * 门禁自证的账实核对：pre-push 里每一道门，都要能指出「它的自证在哪」。
 *
 * 要防的是两件没有症状的事：
 *   1. 新加第 15 道门禁 —— 谁也不会想起给它写反证，`selftest-preview-gates.mjs`
 *      里那串 expect 不会因为缺一道而变短，红不了。
 *   2. 自证被搬走 / 改名 —— 表里写着「selftest 驱动」，实际 `run("…")` 里的名字
 *      写歪一个字母，那道门就静默变成没有自证。
 *
 * 归属只有三种，且必须是**可核对的文本事实**（不靠记忆、不靠注释）：
 *   ① 自带 `--self-test`：脚本文件里真有 `--self-test` 的 CLI 分支；
 *   ② selftest 驱动：`selftest-preview-gates.mjs` 里真有 `run("<这个脚本>")`；
 *   ③ 豁免：EXEMPT 表里登记过，且必须带理由（自检锁死「豁免 ≤1 条」）。
 *
 * 退出码：0 全部有归属 / 21 有门禁没自证，或豁免表本身不合法。
 *
 * 用法：node scripts/check-selftest-coverage.mjs
 *       node scripts/check-selftest-coverage.mjs --self-test
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = path.join(ROOT, "scripts", "hooks", "pre-push");
const SELFTEST = path.join(ROOT, "scripts", "selftest-preview-gates.mjs");
const COVERAGE_EXIT = { pass: 0, missing: 21 };

/**
 * 唯一豁免：它的判据全部依赖真浏览器渲染出的 DOM，抽纯函数等于把判据换成
 * 「对模拟输入值断言」——验的是模拟器，不是界面。取证靠它自己的 201 PASS /
 * 0 FAIL 与引导页反证（`assertSetupLayout` + 每个场景的 `判据自反证`）。
 */
const EXEMPT = {
  "setup-ui-check.mjs": "60 余条判据全部依赖真浏览器 DOM（2206 行）；抽纯函数等于验模拟器，取证靠真实渲染 201 PASS 与引导页反证",
};

/**
 * 代理自证：门禁本体没有独立判定逻辑、判定被抽到规则层时，自证在规则层里。
 * 这不是「白名单」——两条都必须核对成文本事实：本体真 require 了那个规则层，
 * 规则层真有 `--self-test` 分支。缺任何一条，这道门仍算没自证。
 */
const PROXIED = {
  "preview-probe.cjs": {
    requireText: 'require("./lib/gate-rules.cjs")',
    to: "scripts/lib/gate-rules.cjs",
    note: "--gate 的 11 个出口与其顺序全在 gate-rules 的 --self-test 里",
  },
};

/** 脚本文件里是否真有 `--self-test` 的 **CLI 分支**（只有注释里提到不算）。 */
const hasSelfTestBranch = (body) => /(includes|has|indexOf)\(\s*['"]--self-test['"]\s*\)/.test(body);

/**
 * 从钩子文本里提门禁脚本清单（保序去重）。
 * 只认真正被执行的行（trim 后以 `node scripts/` 开头）——钩子的失败提示里有
 * `echo "...：node scripts/run-parallel.mjs --structure"` 这类文案，那不是门禁。
 * 名字允许带子目录：`scripts/lib/gate-rules.cjs` → `lib/gate-rules.cjs`；不带扩展名收的话，
 * `scripts/lib/readout-rules.mjs` 会被截成 `lib`（一个目录），读它直接 EISDIR。
 */
function gateList(hookText) {
  const names = [];
  for (const line of hookText.split(/\r?\n/)) {
    const m = line.trim().match(/^node\s+scripts\/([\w./-]+\.(?:mjs|cjs|js))\b/);
    if (!m) continue;
    if (!names.includes(m[1])) names.push(m[1]);
  }
  return names;
}

/** 每道门的自证归属；返回 {rows, missing, exemptCount}。 */
function coverage({ hookText, selftestText, readScript, exempt = EXEMPT, proxied = PROXIED }) {
  const driven = new Set([...selftestText.matchAll(/run\("([\w.-]+)"/g)].map((m) => m[1]));
  const rows = [];
  const missing = [];
  for (const name of gateList(hookText)) {
    let where = null;
    const body = readScript(name);
    if (body != null && hasSelfTestBranch(body)) where = "自带 --self-test";
    else if (driven.has(name)) where = "selftest 驱动";
    else if (proxied[name]) {
      const p = proxied[name];
      const target = readScript(p.to.replace(/^scripts\//, ""));
      if (body != null && body.includes(p.requireText) && target != null && hasSelfTestBranch(target)) {
        where = `规则层自证：${p.to}（${p.note}）`;
      }
    }
    if (!where && exempt[name]) where = `豁免：${exempt[name]}`;
    if (!where) missing.push(name);
    rows.push({ name, where: where ?? "（无）", inHook: true });
  }
  const exemptNames = Object.keys(exempt);
  const exemptCount = exemptNames.length;
  // 豁免的两条硬约束：理由不能空；被豁免的脚本必须真的在钩子里（否则是给已删的门留后门）
  for (const n of exemptNames) {
    if (!String(exempt[n] ?? "").trim()) missing.push(`${n}（豁免没写理由）`);
    if (!rows.some((r) => r.name === n)) missing.push(`${n}（豁免了但钩子里没有这道门）`);
  }
  if (exemptCount > 1) missing.push(`豁免 ${exemptCount} 条：只允许一条，其余必须补自证`);
  return { rows, missing, exemptCount };
}

function readScriptIn(dir) {
  return (name) => {
    const p = path.join(dir, "scripts", name);
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
  };
}

function main() {
  const r = coverage({
    hookText: fs.readFileSync(HOOK, "utf8"),
    selftestText: fs.readFileSync(SELFTEST, "utf8"),
    readScript: readScriptIn(ROOT),
  });
  console.log(`门禁自证覆盖（钩子里的 ${r.rows.length} 个脚本，豁免 ${r.exemptCount} 条）：`);
  r.rows.forEach((row, i) => {
    const seg = row.name === "preview-probe.cjs" ? "（pre-push 两段：--gate / --skins --gate）" : "";
    console.log(`  ${String(i + 1).padStart(2)}. ${row.name.padEnd(32)} ${row.where}${seg}`);
  });
  if (r.missing.length) {
    console.error(`FAIL ${r.missing.length} 处没有自证归属：`);
    for (const m of r.missing) console.error(`  ${m}`);
    console.error("提示：新加门禁时同步补一条反证——自带 `--self-test`（纯函数式判定），或写进 selftest-preview-gates.mjs 的 run(\"…\") 用例。");
    process.exit(COVERAGE_EXIT.missing);
  }
  console.log(`PASS 每一道门都能指出自证在哪（豁免仅 ${r.exemptCount} 条，且带理由）`);
  process.exit(COVERAGE_EXIT.pass);
}

function selfTest() {
  const TMP = fs.mkdtempSync(path.join(require_tmpdir(), "coverage-selftest-"));
  const write = (rel, body) => {
    const p = path.join(TMP, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body, "utf8");
  };
  // 假仓库：a 自带 --self-test；b 由 selftest 驱动；c 两者都没有
  write("scripts/a.mjs", "if (argv.includes('--self-test')) { selfTest(); }\n");
  write("scripts/b.mjs", "console.log('b');\n");
  write("scripts/c.mjs", "console.log('c');\n");
  const read = readScriptIn(TMP);
  const hook = (list) => list.map((n) => `node scripts/${n}`).join("\n") + "\n";
  const st = (list) => list.map((n) => `expect("x", run("${n}"), 0);`).join("\n") + "\n";
  const good = { hookText: hook(["a.mjs", "b.mjs"]), selftestText: st(["b.mjs"]), readScript: read, exempt: {} };
  const bad = [];

  const r1 = coverage(good);
  if (r1.missing.length || r1.rows.length !== 2) bad.push(`好输入应 0 缺、2 行，实际 缺=${r1.missing} 行=${r1.rows.length}`);
  if (r1.rows[0].where !== "自带 --self-test" || r1.rows[1].where !== "selftest 驱动") bad.push(`归属判错：${JSON.stringify(r1.rows)}`);

  const r2 = coverage({ ...good, hookText: hook(["a.mjs", "b.mjs", "c.mjs"]) });
  if (!(r2.missing.length === 1 && r2.missing[0] === "c.mjs")) bad.push(`无自证的门必须被点名，实际 ${JSON.stringify(r2.missing)}`);

  const r3 = coverage({ ...good, selftestText: st(["b-nope.mjs"]) });
  if (!(r3.missing.length === 1 && r3.missing[0] === "b.mjs")) bad.push(`run() 里名字写歪必须让那道门变缺自证，实际 ${JSON.stringify(r3.missing)}`);

  const r4 = coverage({ ...good, exempt: { "c.mjs": "理由", "a.mjs": "理由" } });
  if (!r4.missing.some((m) => m.includes("豁免 2 条"))) bad.push(`豁免两条必须红，实际 ${JSON.stringify(r4.missing)}`);

  const r5 = coverage({ ...good, exempt: { "c.mjs": "  " } });
  if (!r5.missing.some((m) => m.includes("豁免没写理由"))) bad.push(`豁免没理由必须红，实际 ${JSON.stringify(r5.missing)}`);

  const r6 = coverage({ ...good, exempt: { "gone.mjs": "理由" } });
  if (!r6.missing.some((m) => m.includes("钩子里没有这道门"))) bad.push(`豁免已不存在的门必须红，实际 ${JSON.stringify(r6.missing)}`);

  // 代理自证：本体只 require、判定在规则层——两条事实缺一整道门就算没自证
  write("scripts/p.mjs", 'const { judgeGate } = require("./lib/rules.cjs");\n');
  write("scripts/lib/rules.cjs", "if (process.argv.includes('--self-test')) { selfTest(); }\n");
  const proxied = { "p.mjs": { requireText: 'require("./lib/rules.cjs")', to: "scripts/lib/rules.cjs", note: "判定在规则层" } };
  const r7 = coverage({ hookText: hook(["p.mjs"]), selftestText: st([]), readScript: read, exempt: {}, proxied });
  if (!(r7.missing.length === 0 && r7.rows[0].where.startsWith("规则层自证"))) bad.push(`代理自证成立时应算有归属，实际 ${JSON.stringify(r7.rows)}`);
  write("scripts/lib/rules.cjs", "console.log('no branch');\n");
  const r8 = coverage({ hookText: hook(["p.mjs"]), selftestText: st([]), readScript: read, exempt: {}, proxied });
  if (!r8.missing.includes("p.mjs")) bad.push(`规则层没有 --self-test 分支时必须算缺自证，实际 ${JSON.stringify(r8.missing)}`);

  fs.rmSync(TMP, { recursive: true, force: true });
  if (bad.length) {
    for (const b of bad) console.error(`  ✗ ${b}`);
    console.error(`[selftest-coverage] 自证不通过 ${bad.length} / 8`);
    process.exit(1);
  }
  console.log("[selftest-coverage] 自证通过：8 种情形（归属正确 / 缺自证点名 / 名字写歪 / 豁免两条 / 理由为空 / 豁免已删的门 / 代理成立 / 代理层无分支）");
  process.exit(0);
}

function require_tmpdir() {
  return process.env.TEMP || process.env.TMPDIR || "/tmp";
}

const argv = process.argv.slice(2);
if (argv.includes("--self-test")) selfTest();
else if (argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ selftestCoverage: COVERAGE_EXIT }));
  process.exit(COVERAGE_EXIT.pass);
} else main();
