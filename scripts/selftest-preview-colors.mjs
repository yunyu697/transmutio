#!/usr/bin/env node
/**
 * 颜色门禁的自证：三条反证，秒级，不启浏览器。
 *
 * 为什么单独成文件而不是塞在 selftest-preview-gates.mjs 里：那份自检跑一次要 50 秒
 * （70 条用例，几十次 spawn），进不了 `npm run build`。颜色门禁坏掉的表现是「命名空间
 * 里全是硬编码橙却全绿」——这种病必须在构建就红，不能等到 pre-push 第 3 道才发现。
 *
 * 三条断言（都断言**具体退出码**）：
 *   1. 新卡命名空间里有硬编码橙 → 1（扫描面真的由清单派生）
 *   2. 中性灰 → 0（放行规则没被收紧成永远红）
 *   3. 卡没声明 prefixes → 1（拒绝在盲区上跑）
 *
 * 用法：node scripts/selftest-preview-colors.mjs
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SELFTEST_COLORS_EXIT = { pass: 0, fail: 1 };
if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ selftestColors: SELFTEST_COLORS_EXIT }));
  process.exit(SELFTEST_COLORS_EXIT.pass);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "colors-selftest-"));
const results = [];

const write = (file, body) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, "utf8");
};

function run(target, env) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", target)], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

function expect(name, got, want, hint) {
  const ok = got.code === want;
  results.push({ name, ok });
  if (!ok) console.log(`  ✗ ${name}：期望 ${want}，实际 ${got.code}\n    ${got.out.split("\n").slice(0, 3).join("\n    ")}`);
}

const root = path.join(TMP, "colors");
const cards = (prefixes) =>
  JSON.stringify({ version: "selftest", cards: { x: { name: "自检卡", prefixes, lines: ["x 行"], keyLines: ["x 行"], must: { "x 行": ["a"] } } } });
const env = { PREVIEW_SELFTEST_ROOT: root };

write(path.join(root, "scripts", "preview-cards.json"), cards(["zz"]));
write(path.join(root, "src", "styles.css"), ".zz-warn {\n  color: #ff6a3d;\n}\n");
expect("colors: 新卡的命名空间里有硬编码橙 → 1", run("check-preview-colors.mjs", env), 1, "扫描面真的由清单派生");

write(path.join(root, "src", "styles.css"), ".zz-warn {\n  color: #2b343e;\n}\n");
expect("colors: 中性灰 → 0", run("check-preview-colors.mjs", env), 0, "放行规则没被收紧成永远红");

write(path.join(root, "scripts", "preview-cards.json"), cards([]));
expect("colors: 卡没声明 prefixes → 1", run("check-preview-colors.mjs", env), 1, "拒绝在盲区上跑");

fs.rmSync(TMP, { recursive: true, force: true });
const bad = results.filter((r) => !r.ok);
for (const r of results) if (r.ok) console.log(`  ✓ ${r.name}`);
console.log(
  bad.length
    ? `[colors-selftest] 不通过 ${bad.length} / ${results.length}：颜色门禁没按预期返回`
    : `[colors-selftest] 通过 ${results.length} 项：橙 →1、灰 →0、无前缀 →1`,
);
process.exit(bad.length ? SELFTEST_COLORS_EXIT.fail : SELFTEST_COLORS_EXIT.pass);
