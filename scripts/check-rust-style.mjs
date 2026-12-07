#!/usr/bin/env node
/**
 * Rust 侧的两道 CI 门，搬到本机（exit 17）。
 *
 * 为什么要这道：CI 的 backend 作业第 6、7 步是
 *   cargo fmt --check
 *   cargo clippy --all-targets --features dev-tools
 * 而这两条在本机**从来没有跑过**，它们能红的东西默认 feature 的 `cargo test` 一条都看不见：
 *   · `cargo fmt` 的换行差异（实测 216 行，全是长调用该断行没断）；
 *   · 只有 `dev-tools` 才编译的 bin（`src-tauri/src/bin/p2-check.rs`）里的真编译错误（E0063）。
 * 于是「本机十道全绿」与「CI backend 必红」可以长期同时成立——不是环境差异，是本地没跑那道门。
 *
 * 这道门不发明新判据：原封不动跑 CI 的那两条命令，谁红就谁红。
 *
 * 退出码：0 通过 / 17 不通过（cargo 找不到、src-tauri 不在也算 17：缺件不能当通过）
 *
 * 用法：
 *   node scripts/check-rust-style.mjs
 *   node scripts/check-rust-style.mjs --exit-codes
 *   CARGO=<cargo 路径|假的 .cmd> node scripts/check-rust-style.mjs    # 只给自检用
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXIT = { pass: 0, mismatch: 17 };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAP = 24; // 失败时最多印这么多行，够定位、不淹没钩子输出

if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ rustStyle: EXIT }));
  process.exit(0);
}

// 默认找 PATH 里的 cargo；CARGO 只给自检换成一个假的可执行（不设它就是真跑）
const CARGO = process.env.CARGO || "cargo";
const IS_BATCH = /\.(cmd|bat)$/i.test(CARGO); // Windows 的 .cmd 必须经 shell 起
const MANIFEST = path.join("src-tauri", "Cargo.toml");

function cargo(args) {
  return spawnSync(CARGO, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: IS_BATCH,
    env: process.env,
  });
}

function tail(text, n = CAP) {
  const lines = `${text ?? ""}`.replace(/\s+$/, "").split(/\r?\n/).filter(Boolean);
  return lines.slice(-n).join("\n");
}

const steps = [
  {
    name: "格式检查",
    argv: ["fmt", "--manifest-path", MANIFEST, "--check"],
    hint: "本地直接修：cargo fmt --manifest-path src-tauri/Cargo.toml（不要用 --no-verify 绕）",
  },
  {
    name: "Clippy（CI 口径：--all-targets --features dev-tools）",
    argv: ["clippy", "--manifest-path", MANIFEST, "--all-targets", "--features", "dev-tools"],
    hint: "dev-tools 才编译的 bin 平时看不见：这条红了先看是不是 p2-check 这类只在 CI 编到的东西",
  },
];

if (!fs.existsSync(path.join(ROOT, MANIFEST))) {
  console.error(`[rust-style] 找不到 ${MANIFEST}：缺件不能当成通过`);
  process.exit(EXIT.mismatch);
}

console.log(`[rust-style] 按 CI 口径跑 ${steps.length} 条（cargo=${CARGO}；首次没有 target 缓存会慢到几分钟）`);
for (const step of steps) {
  const t0 = Date.now();
  const r = cargo(step.argv);
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.error) {
    console.error(`[rust-style] ${step.name} 起不来：${r.error.message}`);
    console.error("[rust-style] cargo 不在 PATH 上就当失败——检查不跑完，不能算通过");
    process.exit(EXIT.mismatch);
  }
  if (r.status !== 0) {
    console.error(`[rust-style] ${step.name} 不通过（exit ${r.status}，${sec} s）：`);
    console.error(tail(`${r.stdout ?? ""}${r.stderr ?? ""}`));
    console.error(`[rust-style] ${step.hint}`);
    process.exit(EXIT.mismatch);
  }
  console.log(`[rust-style] ${step.name} ✓ ${sec} s`);
}
console.log("[rust-style] 通过：fmt 无差异、clippy 按 CI 口径无错误（warning 不阻断，与 ci.yml 一致）");
process.exit(EXIT.pass);
