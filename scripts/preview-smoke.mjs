#!/usr/bin/env node
/**
 * 冒烟：在一个干净的克隆里，照 README 从零走一遍。
 *
 * 为什么要有它：八道门禁只在本机这份工作树上绿过。那份树有 dist/、有 samples/、
 * 装好依赖、钩子跑过无数遍——绿的一部分来自这些不在仓库里的东西。
 * 上一轮手工走一遍就抓到三处「只在本机能跑」（DT-392 / DT-393），但那条路径是一次性的。
 *
 * 它不碰本仓工作树：默认在系统临时目录里 clone，跑完删掉（不可逆，不进回收站）。
 *
 * 用法：
 *   node scripts/preview-smoke.mjs                    # 全流程（含 npm ci），约 40 s
 *   node scripts/preview-smoke.mjs --skip-install     # 复用已有 node_modules 的快查
 *   node scripts/preview-smoke.mjs --with-structure   # 再跑两段结构比对，约 +165 s
 *   node scripts/preview-smoke.mjs --from <git-url|本地路径> --keep
 *
 * 退出码：0 全部符合预期 / 1 有一步不符。
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valueOf = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : null;
};

const KEEP = has("--keep");
const SKIP_INSTALL = has("--skip-install");
const WITH_STRUCTURE = has("--with-structure");
const EXIT_CODES = { pass: 0, fail: 1 };

// 门禁对账入口（check-preview-docs 会这样问一句），不建目录、不碰网络
if (has("--exit-codes")) {
  console.log(JSON.stringify({ smoke: EXIT_CODES }));
  process.exit(0);
}

// 代理：本机直连不通，必须显式给 git。git for Windows 不认 https_proxy 环境变量（实测
// schannel 直接走直连，报 failed to receive handshake），只认 -c http.proxy / -c https.proxy。
const PROXY = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const gitArgs = (args) => (PROXY ? ["-c", `http.proxy=${PROXY}`, "-c", `https.proxy=${PROXY}`, ...args] : args);
const git = (args, opts) => run("git", gitArgs(args), opts);

function gitOrigin() {
  const r = spawnSync("git", gitArgs(["-C", REPO, "config", "--get", "remote.origin.url"]), { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

const FROM = valueOf("--from") || gitOrigin() || REPO;
// --dir 给了但不存在时，clone 的 cwd 会是不存在的路径，Node 只报「spawn git ENOENT」，
// 看着像没装 git。所以先建出来。
let TMP_ROOT = path.resolve(valueOf("--dir") || fs.mkdtempSync(path.join(os.tmpdir(), "preview-smoke-")));
fs.mkdirSync(TMP_ROOT, { recursive: true });
// 临时目录会带 8.3 短名（C:\Users\TYLERZ~1\...）。vite 的 html-inline-proxy 用路径做
// 模块键，短名和长名对不上，build 会报 "No matching HTML proxy module found"。
// 展开成长路径再往下走。
TMP_ROOT = fs.realpathSync.native(TMP_ROOT);
const WORK = path.join(TMP_ROOT, "transmutio");

const results = [];
function step(name, expect, fn) {
  const t0 = Date.now();
  const out = fn();
  const ms = Date.now() - t0;
  const ok = out.code === expect;
  results.push({ name, expect, got: out.code, ms, tail: out.tail });
  console.log(
    `${ok ? "  ✓" : "  ✗"} ${name} → ${out.code}（期望 ${expect}）  ${(ms / 1000).toFixed(1)} s` +
      (ok ? "" : `\n      ${out.tail}`),
  );
  return ok;
}

const run = (cmd, args, opts = {}) => {
  // clone 之前 WORK 还不存在，cwd 指过去会直接 ENOENT（而错误信息是空的，看不出原因）
  const cwd = opts.cwd ?? (fs.existsSync(WORK) ? WORK : TMP_ROOT);
  // Windows 上 .cmd（npm.cmd）不能直接 spawn，Node 20+ 会抛 EINVAL；只有 npm 走 shell
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: process.env, shell: cmd.endsWith(".cmd"), timeout: opts.timeout ?? 600000 });
  const text = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `spawn ${cmd}: ${r.error.message}` : ""}`.trim().split("\n");
  return { code: r.status ?? 1, tail: text.slice(-2).join(" | ") };
};
const node = (script, args = []) => run(process.execPath, [path.join(WORK, "scripts", script), ...args]);
const npm = (args) => run(process.platform === "win32" ? "npm.cmd" : "npm", args);

console.log(`[smoke] 干净克隆：${FROM}\n[smoke] 跑到：${TMP_ROOT}${KEEP ? "（保留）" : "（跑完删）"}\n`);

let gate = true;
gate = step("git clone --depth 1", 0, () => git(["clone", "--depth", "1", FROM, WORK])) && gate;

if (gate && !SKIP_INSTALL) gate = step("npm ci", 0, () => npm(["ci"])) && gate;
if (gate) gate = step("npm run build（含色源自检 + tsc + vite）", 0, () => npm(["run", "build"])) && gate;

if (gate) {
  // 顺序即 pre-push 的顺序；这里断言的是「干净树上也成立」
  for (const [script, expect] of [
    ["selftest-preview-gates.mjs", 0],
    ["check-preview-registry.mjs", 0],
    ["check-preview-inputs.mjs", 0],
    ["check-preview-baseline.mjs", 0],
    ["check-preview-docs.mjs", 0],
  ["check-preview-gates.mjs", 0],
  ]) {
    gate = step(script, expect, () => node(script)) && gate;
  }
  // 封印必须能在别人 clone 出来的空目录里复现：这条会在 Windows 的 CRLF 检出上真的红过
  // （内容哈希没归一换行，54 个输入全「变了」），所以它本身就是「跨机成立」的回归。
  gate = step("preview-seal --portable（封印里的哈希要在这个空目录里复现）", 0, () => node("preview-seal.mjs", ["--portable"])) && gate;
}

if (gate) {
  // 还没采集，报告不存在 → 2 是预期；这里问的是「它有没有干净地说『没有报告』」
  gate = step("--gate（还没有报告，预期 2）", 2, () => node("preview-probe.cjs", ["--gate"])) && gate;
  // 结构戳第一次跑之前一定是 8：这条专门锁「它说的是『没跑过』，不是『结构不对』」
  gate = step("check-preview-structure（还没跑过，预期 8）", 8, () => node("check-preview-structure.mjs")) && gate;
}

if (gate && WITH_STRUCTURE) {
  gate = step("run-parallel --structure（两段，约 165 s）", 0, () => node("run-parallel.mjs", ["--structure"])) && gate;
  gate = step("check-preview-structure（跑过之后，预期 0）", 0, () => node("check-preview-structure.mjs")) && gate;
}

if (gate) gate = step("hooks:install", 0, () => npm(["run", "hooks:install"])) && gate;

// 钩子能不能被 exec：这条在 Windows 上永远「看起来正常」（DT-393）
if (gate) {
  gate =
    step("pre-push 索引位是 100755", 0, () => {
      const r = git(["ls-files", "-s", "scripts/hooks/pre-push"]);
      const mode = (r.tail.match(/^(\d{6})/) || [])[1] ?? "??????";
      return { code: mode === "100755" ? 0 : 1, tail: `实际 ${mode}（644 时 macOS / Linux 会静默跳过钩子）` };
    }) && gate;
}

// 「装了」和「跑的就是仓库那份」是两件事：core.hooksPath 指歪／留着旧副本时，
// 推送一道门都不跑，而所有静态门照绿。这条是那道判据在干净克隆里的唯一实证。
if (gate) gate = step("check-preview-hooks（装完真的指对）", 0, () => node("check-preview-hooks.mjs")) && gate;

const bad = results.filter((r) => r.got !== r.expect);
console.log(
  bad.length
    ? `\n[smoke] 不通过 ${bad.length} / ${results.length}：${bad.map((r) => `${r.name}=${r.got}`).join("、")}`
    : `\n[smoke] 通过 ${results.length} 步：干净克隆能从零走到钩子装好`,
);

if (!KEEP) {
  // 不可逆删除，不进回收站；Windows 上偶尔会有进程短暂占着 .git 里的 pack 文件，重试两次
  for (let i = 0; i < 3; i++) {
    try {
      fs.rmSync(TMP_ROOT, { recursive: true, force: true });
      break;
    } catch (e) {
      if (i === 2) console.log(`[smoke] 临时目录没删掉（${e.code ?? e.message}）：${TMP_ROOT}`);
      else spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1500)"]);
    }
  }
}
process.exit(bad.length ? 1 : 0);
