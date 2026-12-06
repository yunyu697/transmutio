#!/usr/bin/env node
/**
 * 构建输入的覆盖率自检（0 ms，不启浏览器）。
 *
 * 为什么要有它：`sourceStamps()` 判断「报告够不够新」用的输入集，原先手写在探针里。
 * 漏掉 `public/**` 或 `package-lock.json` 的后果不是红，而是**假绿**——改一张 public
 * 里的图，dist 变了，stamp.ui 不动，gate 说「报告比源码新」，于是推上去的界面和任何
 * 人看过的都不同。这类漏项不会自己暴露，只能靠一条静态检查把它顶出来。
 *
 * 判据：
 *   1. 根目录里「看着像构建输入」（见 preview-inputs.cjs 的 BUILDISH_RE）却没被
 *      uiInputs 收进来、也没在 EXCLUDED 里写理由的文件 → 报错，并指到具体文件名。
 *   2. 顺带把派生结果打出来（收了多少、public 有没有、锁文件在不在），
 *      这样「它到底扫了哪些东西」是可以被人看见的，而不是只能信。
 *
 * 退出码：0 通过 / 9 有未登记输入
 * 机器可读：--exit-codes（供 check-preview-docs 对账）、--json
 *
 * 用法：node scripts/check-preview-inputs.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = process.env.PREVIEW_SELFTEST_ROOT
  ? path.resolve(process.env.PREVIEW_SELFTEST_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXIT = { pass: 0, uncovered: 9 };
if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ inputs: EXIT }, null, 2));
  process.exit(0);
}

const { uiInputs, baseInputs, externalRefs, uncoveredInputs } = require("./preview-inputs.cjs");
const inputs = uiInputs(ROOT);
const bad = uncoveredInputs(ROOT);
const ext = externalRefs(ROOT);

const facts = {
  count: inputs.length,
  base: baseInputs(ROOT).size,
  external: ext.length,
  externalList: ext.map((r) => `${r.file} ← ${r.from}`),
  hasPublic: fs.existsSync(path.join(ROOT, "public")),
  hasLock: inputs.some((p) => path.basename(p) === "package-lock.json"),
  rootConfigs: inputs.filter((p) => path.dirname(p) === ROOT).map((p) => path.basename(p)).sort(),
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ok: !bad.length, facts, uncovered: bad }, null, 2));
} else {
  console.log(
    `构建输入：${facts.count} 个文件 = 目录约定 ${facts.base} + 引用图 ${facts.external}（public ${facts.hasPublic ? "在" : "无"}、锁文件 ${facts.hasLock ? "在" : "无"}）`,
  );
  console.log(`根目录配置：${facts.rootConfigs.join(" ") || "（无）"}`);
  for (const r of facts.externalList) console.log(`  引用图补入：${r}`);
  if (bad.length) {
    console.log(`[inputs] 不通过 ${bad.length} 处：`);
    for (const b of bad) console.log(`  ${b.file}：${b.why}`);
    console.log("[inputs] 改的是 scripts/preview-inputs.cjs：能进 dist 就加进规则，不能进就进 EXCLUDED 并写理由。");
  } else {
    console.log("[inputs] 通过：根目录没有「像构建输入却没人收」的文件。");
  }
}
process.exit(bad.length ? EXIT.uncovered : EXIT.pass);
