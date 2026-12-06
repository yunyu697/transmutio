#!/usr/bin/env node
/**
 * 基线的「接受留痕」自检（0 ms，不启浏览器）。
 *
 * 为什么要有它：`--accept` 能把任何一次漂移一条命令变成新基线，gate 立刻全绿。
 * 这是整条链上最软的出口——如果接受这件事不留痕，前面几道门等于白立。
 * 所以 `--accept` / `--update` 现在会往基线里写一条 history：时间、模式、谁跑的（accept / update）、
 * 当时提交、当时环境、接受了哪些字段（`a.b: 1 → 2` 这样的行）。
 *
 * 本脚本校验的是「这条规矩没被绕过」：
 *   1. 基线必须是 version ≥ 2（有 history 的形态），两个模式都在；
 *   2. history 至少一条、至多 20 条，按时间升序，`updatedAt` 等于最后一条的时间；
 *   3. 每条必须有 `at`（可解析的 ISO）/ `mode` / `via`（accept|update）/ `changeCount` / `changes`；
 *      `changeCount > 0` 时 `changes` 不能是空数组（空数组 = 有人手改掉了他接受的东西）；
 *      超过 200 处时末尾必须是「…还有 N 处」。
 *
 * 退出码：0 通过 / 11 基线形态不对
 * 机器可读：--exit-codes、--json
 *
 * 用法：node scripts/check-preview-baseline.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.PREVIEW_SELFTEST_ROOT
  ? path.resolve(process.env.PREVIEW_SELFTEST_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXIT = { pass: 0, shape: 11 };
if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ baseline: EXIT }, null, 2));
  process.exit(0);
}

const FILE = path.join(ROOT, "scripts", "preview-probe.expect.json");
const problems = [];
const okObj = (v) => v && typeof v === "object" && !Array.isArray(v);

let baseline = null;
if (!fs.existsSync(FILE)) {
  problems.push("找不到基线 scripts/preview-probe.expect.json");
} else {
  try {
    baseline = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch (e) {
    problems.push(`基线不是合法 JSON：${e.message}`);
  }
}

const facts = { version: null, modes: [], history: 0, lastAt: null, lastMode: null, lastAccepted: 0 };
if (baseline) {
  facts.version = baseline.version ?? null;
  facts.modes = Object.keys(baseline.modes ?? {});
  if (!(typeof baseline.version === "number" && baseline.version >= 2)) {
    problems.push(`version=${baseline.version}：需要 ≥ 2（带 history 的形态）；跑一次 npm run verify:preview:accept 迁移`);
  }
  for (const m of ["default", "skins"]) {
    if (!okObj(baseline.modes?.[m]) || !Object.keys(baseline.modes[m]).length) problems.push(`modes.${m} 缺失或为空`);
  }
  const h = baseline.history;
  if (!Array.isArray(h) || !h.length) {
    problems.push("history 缺失或为空：说明这份基线还没被带留痕的 --accept 写过，或被人手改掉了");
  } else {
    facts.history = h.length;
    if (h.length > 20) problems.push(`history ${h.length} 条，超过 20 条上限（探针只保留最近 20 次）`);
    let prevAt = "";
    h.forEach((e, i) => {
      const tag = `history[${i}]`;
      if (!okObj(e)) return problems.push(`${tag} 不是对象`);
      if (!e.at || Number.isNaN(Date.parse(e.at))) problems.push(`${tag}.at 不是可解析时间：${JSON.stringify(e.at)}`);
      else if (prevAt && Date.parse(e.at) < Date.parse(prevAt)) problems.push(`${tag}.at 早于上一条：${e.at} < ${prevAt}`);
      if (e.at && !Number.isNaN(Date.parse(e.at))) prevAt = e.at;
      if (!["default", "skins"].includes(e.mode)) problems.push(`${tag}.mode 非法：${JSON.stringify(e.mode)}`);
      if (!["accept", "update"].includes(e.via)) problems.push(`${tag}.via 非法：${JSON.stringify(e.via)}`);
      if (!Number.isInteger(e.changeCount) || e.changeCount < 0) problems.push(`${tag}.changeCount 非法：${JSON.stringify(e.changeCount)}`);
      if (!Array.isArray(e.changes)) return problems.push(`${tag}.changes 不是数组`);
      if (e.changeCount > 0 && !e.changes.length) problems.push(`${tag} 接受了 ${e.changeCount} 处，但 changes 是空数组（有人手改掉了留痕）`);
      if (e.changeCount > 200 && !String(e.changes[e.changes.length - 1]).startsWith("…还有")) {
        problems.push(`${tag} 超过 200 处却没写「…还有 N 处」截断标记`);
      }
      if (e.changes.length && typeof e.changes[0] !== "string") problems.push(`${tag}.changes 每项必须是字符串`);
      if (e.head !== null && typeof e.head !== "string") problems.push(`${tag}.head 必须是字符串或 null`);
      // 跨机强制比对（PROBE_ALLOW_ENV_MISMATCH=1）也要留痕：标了 true 就得写清放过了哪些差异
      if ("envForced" in e && typeof e.envForced !== "boolean") problems.push(`${tag}.envForced 必须是布尔`);
      if (e.envForced === true && !(Array.isArray(e.envDiff) && e.envDiff.length)) {
        problems.push(`${tag} 标了 envForced 却没写 envDiff：强制忽略环境戳要写清放过了哪些差异`);
      }
      if (i === h.length - 1) {
        facts.lastAt = e.at ?? null;
        facts.lastMode = e.mode ?? null;
        facts.lastAccepted = e.changeCount ?? 0;
      }
    });
    if (!baseline.updatedAt || !facts.lastAt || Date.parse(baseline.updatedAt) !== Date.parse(facts.lastAt)) {
      problems.push(`updatedAt=${baseline.updatedAt} 与 history 最后一条 at=${facts.lastAt} 不一致（基线被两处各写一遍？）`);
    }
  }
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ok: !problems.length, facts, problems }, null, 2));
} else {
  console.log(
    `基线形态：version ${facts.version}、模式 [${facts.modes.join(", ")}]、history ${facts.history} 条` +
      (facts.lastAt ? `（最后一次 ${facts.lastMode} ${facts.lastAccepted} 处 @ ${facts.lastAt}）` : ""),
  );
  if (problems.length) {
    console.log(`[baseline] 不通过 ${problems.length} 处：`);
    for (const p of problems) console.log(`  ${p}`);
    console.log("[baseline] 正常路径：跑一次 npm run verify:preview:accept（和 :accept:skins）让 --accept 自己写 history，别手改基线。");
  } else {
    console.log("[baseline] 通过：每次接受漂移都留了痕，且能追到时间、模式、提交与接受了什么。");
  }
}
process.exit(problems.length ? EXIT.shape : EXIT.pass);
