#!/usr/bin/env node
/**
 * 两段并行跑（default 与 skins 各起一个探针进程）。
 *
 * 为什么要并行：两段串行时默认段约 190 s、皮肤段约 220 s，全量一次 7 分钟；
 * 单次命令还有 5 分钟上限，只能拆开跑。两段各用自己的报告文件、自己的随机端口、
 * 自己的 Chromium 实例，本来就没有共享状态——唯一曾经共享的是结构戳，
 * 已改成 samples/preview-structure.<mode>.json 一模式一文件。
 *
 * 用法：
 *   node scripts/run-parallel.mjs                    # 两段全量（等价 verify:preview + :skins）
 *   node scripts/run-parallel.mjs --structure        # 两段只比结构
 *   node scripts/run-parallel.mjs --gate             # 两段门禁（本来就秒级，并行无所谓）
 *
 * 输出按段加前缀，交错也能看懂。退出码取两段里非 0 的那个（都过才 0）。
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PASS_ARGS = process.argv.slice(2);
const JOBS = [
  { mode: "default", args: [] },
  { mode: "skins", args: ["--skins"] },
];

function run({ mode, args }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, "scripts", "preview-probe.cjs"), ...args, ...PASS_ARGS], {
      cwd: ROOT,
      // 单实例插件会互斥（同一 identifier 只许一份），两段并行各要一个实例：
      // 显式打开逃生阀，让探针进程能各起一个窗口。
      env: { ...process.env, TRANSMUTIO_ALLOW_MULTI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const tag = mode === "skins" ? "skins  " : "default";
    let buf = "";
    const pump = (chunk) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(`[${tag}] ${line}\n`);
    };
    child.stdout.on("data", pump);
    child.stderr.on("data", pump);
    child.on("close", (code) => {
      if (buf.trim()) process.stdout.write(`[${tag}] ${buf.trimEnd()}\n`);
      resolve({ mode, code: code ?? 1 });
    });
  });
}

const started = Date.now();
const results = await Promise.all(JOBS.map(run));
const secs = ((Date.now() - started) / 1000).toFixed(1);
const bad = results.filter((r) => r.code !== 0);
const summary = results.map((r) => `${r.mode}=${r.code}`).join(" / ");
console.log(`\n[parallel] ${summary}  用时 ${secs}s${PASS_ARGS.length ? `（参数 ${PASS_ARGS.join(" ")}）` : ""}`);
process.exit(bad.length ? bad[0].code : 0);
