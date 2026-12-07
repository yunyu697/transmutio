#!/usr/bin/env node
/**
 * 「钩子这次真的在跑吗」——已装的那份必须存在、且与仓库那份同字节（exit 18）。
 *
 * 为什么要这道：其余十一门判的都是**仓库里**的 `scripts/hooks/pre-push`，
 * 而推送时真正被 git 执行的是「有效 hooks 目录」里的那份。这两者可以不相等：
 *   · 新克隆 / 换机器：`core.hooksPath` 没设，git 去 `.git/hooks/` 找，那里没有 pre-push
 *     —— 推送时一道门都不跑，而 `check-preview-gates` 照样全绿（它只看仓库那份文件）；
 *   · 有人把 `core.hooksPath` 指到别处、或留了一份旧副本：跑的是旧清单，
 *     少掉的正是新加的那几道（比如第 11 道 Rust、第 12 道本门自己）。
 * 两种都不尖叫、不报错，只是「门在，但没跑」。所以这道门断言的是**有效路径上的实体**：
 * 存在 + 与仓库那份归一换行后同哈希 + POSIX 上可执行。
 *
 * 它只能在本机跑（CI 的 checkout 没有 core.hooksPath，装了也白装），所以不进 ci.yml；
 * 反过来由 preview-smoke 在干净克隆里 `hooks:install` 之后跑一次，证明「装完真的指对」。
 *
 * 退出码：0 通过 / 18 不通过（没装、指歪、内容不同、不可执行，都算 18：缺件不能当通过）
 *
 * 用法：
 *   node scripts/check-preview-hooks.mjs
 *   node scripts/check-preview-hooks.mjs --exit-codes
 *   HOOKS_DIR=<临时目录> node scripts/check-preview-hooks.mjs    # 只给自检用
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXIT = { pass: 0, mismatch: 18 };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "pre-push";
const REPO_HOOK = path.join(ROOT, "scripts", "hooks", NAME);

if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ hooksInstalled: EXIT }));
  process.exit(0);
}

/** 换行不参与比较：Windows 上检出是 CRLF，POSIX 上是 LF，同一份钩子。 */
function norm(text) {
  return text.replace(/\r\n/g, "\n");
}
function sha8(text) {
  return crypto.createHash("sha256").update(norm(text), "utf8").digest("hex").slice(0, 8);
}

function fail(msg, hint) {
  console.error(`[hooks] ${msg}`);
  if (hint) console.error(`[hooks] ${hint}`);
  console.error("[hooks] 缺件/指歪不能当成通过：门在那儿没跑，比门不存在更危险");
  process.exit(EXIT.mismatch);
}

if (!fs.existsSync(REPO_HOOK)) fail(`仓库里没有 scripts/hooks/${NAME}`, "先把它提交进来，再谈装没装");

// 有效 hooks 目录：能被 core.hooksPath 改掉，所以问 git 本身，而不是硬编码 .git/hooks
let hooksDir;
if (process.env.HOOKS_DIR) {
  hooksDir = path.resolve(process.env.HOOKS_DIR); // 自检缝
} else {
  const r = spawnSync("git", ["rev-parse", "--git-path", "hooks"], { cwd: ROOT, encoding: "utf8" });
  if (r.error || r.status !== 0) fail(`问不出 hooks 目录（git rev-parse exit ${r.status}）：${(r.error && r.error.message) || ""}`.trim());
  hooksDir = path.resolve(ROOT, r.stdout.trim());
}
const installed = path.join(hooksDir, NAME);

const hooksPathCfg = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd: ROOT, encoding: "utf8" });
const cfg = (hooksPathCfg.stdout || "").trim() || "(未设，git 默认 .git/hooks)";

if (!fs.existsSync(installed)) {
  fail(`有效 hooks 目录里没有 ${NAME}：${installed}`, "跑 npm run hooks:install（它设 core.hooksPath=scripts/hooks），别用 --no-verify 当日常");
}

const repoText = fs.readFileSync(REPO_HOOK, "utf8");
const instText = fs.readFileSync(installed, "utf8");
if (sha8(repoText) !== sha8(instText)) {
  fail(
    `跑的不是仓库里那份：仓库 ${sha8(repoText)} / 实际 ${sha8(instText)}（${installed}）`,
    "多半是 core.hooksPath 指到了旧副本，或者钩子被手工改过；重跑 npm run hooks:install 后确认已装的那份与 scripts/hooks/pre-push 同字节",
  );
}

if (process.platform !== "win32") {
  const mode = fs.statSync(installed).mode;
  if ((mode & 0o111) === 0) fail(`已装的 ${NAME} 不可执行（mode ${(mode & 0o777).toString(8)}）`, `chmod +x ${installed}`);
}

console.log(`[hooks] 通过：有效 hooks 目录 ${path.relative(ROOT, hooksDir) || "."}，跑的就是仓库那份（${sha8(repoText)}），core.hooksPath=${cfg}`);
process.exit(EXIT.pass);
