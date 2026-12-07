#!/usr/bin/env node
/**
 * 发版来历：这个 tag 指的提交，必须有一个**绿过的 CI**。
 *
 * 为什么还要这一道：`guard` 里那五步（selftest / registry / docs / 清单对账 / 封印）只证明
 * 「这个提交的判据自洽」，证明不了「这个提交被量过」——几何判据只在本机那份报告里，
 * `samples/` 是 gitignore 的，CI 的 check-runs 里也看不到它。于是 tag 可以指到一个
 * 从没绿过、或者压根没跑过 CI 的提交（本地打 tag 直接 push），而安装包照样发出去。
 *
 * 所以这里直接问 GitHub：这个 sha 的 check-runs 里，**backend / frontend / ui-headless
 * 三条必须 completed + success**。同一作业跑过多次取 id 最大那次（重跑成功应当放过）。
 *
 * 判不了就按不过算——「查不到」不是「没问题」：
 *   · 没有 repo / sha（不在 CI 里跑）            → 19
 *   · HTTP 非 200、响应不是 check-runs            → 19
 *   · 某个 required 作业没有记录 / 还在跑 / 红了  → 19
 * 这与 check-rust-style「缺件不能当通过」是同一条规矩。
 *
 * 退出码：0 有证 / 19 没证
 *
 * 用法：
 *   node scripts/check-release-provenance.mjs                       # 读 GITHUB_REPOSITORY / GITHUB_SHA
 *   node scripts/check-release-provenance.mjs --sha <sha> --repo <owner/repo>
 *   node scripts/check-release-provenance.mjs --exit-codes
 *   PROVENANCE_API=<本地 JSON 或 URL>                                # 自检缝：换掉那一次请求
 */
import fs from "node:fs";
import path from "node:path";

const EXIT = { pass: 0, unproven: 19 };

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : "";
};

if (argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ releaseProvenance: EXIT }));
  process.exit(0);
}

// 三条都是「发出去之前必须绿过」的：backend 管 Rust 与打包、frontend 管类型与静态门、
// ui-headless 管「卡真的渲染了、结构对得上」。smoke 只报告不拦：它是抽样（手动 + 门禁脚本改动）。
const REQUIRED = ["backend", "frontend", "ui-headless"];
const REPORTED = ["smoke"];

const repo = argOf("--repo") || process.env.GITHUB_REPOSITORY || "";
const sha = argOf("--sha") || process.env.GITHUB_SHA || "";
const api = process.env.PROVENANCE_API || "";
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

const problems = [];

function done(code, lines) {
  for (const l of lines) (code === EXIT.pass ? console.log : console.error)(l);
  process.exit(code);
}

if (!repo || !sha) {
  done(EXIT.unproven, [
    "[provenance] 判不了：没有 repo / sha（本脚本要在 CI 里跑，或显式给 --repo / --sha）",
    "[provenance] 判不了就是没证——不许当通过。",
  ]);
}

async function load() {
  if (api && !/^https?:/i.test(api)) return JSON.parse(fs.readFileSync(path.resolve(api), "utf8"));
  const url = api && /^https?:/i.test(api) ? api : `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "transmutio-release-guard" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

let data;
try {
  data = await load();
} catch (e) {
  done(EXIT.unproven, [
    `[provenance] 取不到 ${repo}@${sha.slice(0, 7)} 的 check-runs：${String(e.message || e).split("\n")[0]}`,
    "[provenance] 没证就是不能发：要么先把 CI 跑绿，要么确认 token 有 checks:read。",
  ]);
}

const runs = Array.isArray(data?.check_runs) ? data.check_runs : Array.isArray(data) ? data : null;
if (!runs) {
  done(EXIT.unproven, [
    `[provenance] 响应里没有 check_runs 数组（拿到的是：${Object.keys(data ?? {}).join(", ") || "空"}）`,
    "[provenance] 形态不对按「判不了」算，不当通过。",
  ]);
}

// 同一作业可能跑了多次（重跑）：取 id 最大的那次，晚的那次说了算。
const latest = new Map();
for (const r of runs) {
  if (!r || typeof r.name !== "string") continue;
  const prev = latest.get(r.name);
  if (!prev || Number(r.id ?? 0) >= Number(prev.id ?? 0)) latest.set(r.name, r);
}

const lines = [`[provenance] ${repo}@${sha.slice(0, 7)} 共 ${runs.length} 条 check-run`];
for (const name of REQUIRED) {
  const r = latest.get(name);
  if (!r) {
    problems.push(`${name}：这个提交上没有任何记录（没推过 CI？tag 打在别的分支上了？）`);
    lines.push(`  ✗ ${name.padEnd(12)} 无记录`);
    continue;
  }
  const state = r.status === "completed" ? String(r.conclusion ?? "null") : String(r.status);
  const ok = r.status === "completed" && r.conclusion === "success";
  lines.push(`  ${ok ? "✓" : "✗"} ${name.padEnd(12)} ${state}${r.completed_at && r.started_at ? `（${Math.max(1, Math.round((Date.parse(r.completed_at) - Date.parse(r.started_at)) / 60000))} min）` : ""}`);
  if (!ok) {
    if (r.status !== "completed") problems.push(`${name}：还在 ${r.status}，没跑完不能发（等它跑完再打 tag / 重跑 guard）`);
    else problems.push(`${name}：结论是 ${state}，不是 success（点进去看是哪一步红的）`);
  }
}
for (const name of REPORTED) {
  const r = latest.get(name);
  const state = !r ? "无记录" : r.status === "completed" ? String(r.conclusion ?? "null") : String(r.status);
  lines.push(`  · ${name.padEnd(12)} ${state}（只报告，不拦）`);
}

if (problems.length) {
  done(EXIT.unproven, [...lines, "[provenance] 没证，不能发：", ...problems.map((p) => `  · ${p}`)]);
}
done(EXIT.pass, [...lines, `[provenance] 通过：${REQUIRED.join(" / ")} 三条都 completed + success`]);
