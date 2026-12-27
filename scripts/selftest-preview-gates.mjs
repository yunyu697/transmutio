#!/usr/bin/env node
/**
 * 门禁自检：证明「检查本身坏掉」也会红。
 *
 * 为什么要有它：五个检查现在能拦别人，但没人拦得住它们自己。
 * 如果 check-preview-docs 的比较判反了、check-preview-structure 忘了比指纹、
 * registry 的双向遍历漏了一边，它们的表现和「一切正常」完全一样——全绿。
 * 这不是假设：DT-61 就是靠手工注入缺陷才发现「全绿只证明尺子插了电」。
 *
 * 做法：在临时目录造一套小到能一眼看穿的假输入，逐个喂给检查，
 * 断言它返回**预期**的码（不只是非 0），好输入 0、坏输入各自那道码。
 * 全部纯静态、不启浏览器，约 1 秒。
 *
 * 退出码：0 全部符合预期 / 1 有检查没按预期返回。
 *
 * 用法：node scripts/selftest-preview-gates.mjs
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { yardstickHash } = require("./preview-registry.cjs");

// ---- 元自证：自证自己也得有账（--self-test，秒级，不创建临时目录、不跑任何用例）----
// 为什么要有它：本文件是其他十几道门的反证，但它自己没有任何东西守着。有人把 70 条
// expect 删掉一半、把某条的期望从「具体码」改成「非 0 就行」、或者漏掉一道门的 run()，
// 表现与现在完全一样——全绿。这里只做静态核对（本文件自己的文本），不 spawn 任何东西。
if (process.argv.includes("--self-test")) {
  const self = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
  const problems = [];
  const expects = [...self.matchAll(/^expect\(/gm)].length;
  const checks = [...self.matchAll(/^check\(/gm)].length;
  const driven = new Set([...self.matchAll(/run\("([\w.-]+)"/g)].map((m) => m[1]));
  if (expects < 60) problems.push(`expect() 只剩 ${expects} 条（下限 60）：有人删了用例`);
  if (checks > 6) problems.push(`check() 有 ${checks} 条（上限 6）：它在断言「看着对」，没有具体期望码`);
  if (driven.size < 11) problems.push(`run("…") 只驱动了 ${driven.size} 个脚本（下限 11）：有门禁被漏掉`);
  for (const [i, line] of self.split(/\r?\n/).entries()) {
    if (!/^expect\(/.test(line)) continue;
    if (!line.slice("expect(".length).trim()) continue; // 跨行写法：参数在下一行，跳过（只会少报，不会假红）
    if (!/, \d+, /.test(line)) problems.push(`第 ${i + 1} 行 expect 的期望值不是具体退出码：${line.slice(0, 70)}`);
  }
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    console.error(`[selftest-meta] 不通过 ${problems.length} 处：自证自己退化了`);
    process.exit(1);
  }
  console.log(
    `[selftest-meta] 自证通过：expect ${expects} 条（≥60）、check ${checks} 条（≤6）、驱动 ${driven.size} 个脚本（≥11），单行 expect 都写了具体退出码`,
  );
  process.exit(0);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "preview-selftest-"));
const results = [];

function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, "utf8");
}
const read_utf8 = (file) => fs.readFileSync(file, "utf8");
const PROBE = path.join(ROOT, "scripts", "preview-probe.cjs");

function run(script, env, args = []) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

function check(name, ok, hint) {
  results.push({ name, ok, got: ok ? 0 : 1, want: 0, hint });
  if (!ok) console.log(`  ✗ ${name}\n    ${hint}`);
}

function expect(name, got, want, hint) {
  const ok = got.code === want;
  results.push({ name, ok, got: got.code, want, hint });
  if (!ok) console.log(`  ✗ ${name}：期望 ${want}，实际 ${got.code}\n    ${got.out.split("\n").slice(0, 4).join("\n    ")}`);
}

// ---------- 假根：注册表 ----------
const regRoot = path.join(TMP, "registry");
const goodCards = {
  version: "selftest",
  cards: {
    x: { name: "自检卡", prefixes: ["zz"], lines: ["x 行"], keyLines: ["x 行"], must: { "x 行": ["a", "a≈b"] } },
  },
};
write(path.join(regRoot, "scripts", "preview-cards.json"), JSON.stringify(goodCards, null, 2));
write(path.join(regRoot, "src", "Fake.tsx"), `export const A = () => <div data-pv="x" className="zz-stage" />;\n`);

const regEnv = { PREVIEW_SELFTEST_ROOT: regRoot };
expect("registry: 卡与源码对齐 → 0", run("check-preview-registry.mjs", regEnv), 0, "好输入必须通过");
// 坏输入一：源码删了 data-pv（登记了但源码里没有）
write(path.join(regRoot, "src", "Fake.tsx"), `export const A = () => <div />;\n`);
expect("registry: 源码少了 data-pv → 6", run("check-preview-registry.mjs", regEnv), 6, "双向核对的那一向");
// 坏输入二：源码多出一个没登记的卡
write(path.join(regRoot, "src", "Fake.tsx"), `export const A = () => <div data-pv="x" className="zz-stage" />;\n`);
write(path.join(regRoot, "src", "Extra.tsx"), `export const B = () => <div data-pv="y" />;\n`);
expect("registry: 源码多出未登记的卡 → 6", run("check-preview-registry.mjs", regEnv), 6, "双向核对的另一向");
// 坏输入三：关键档位没写 must（清单自检）
fs.rmSync(path.join(regRoot, "src", "Extra.tsx"), { force: true });
write(
  path.join(regRoot, "scripts", "preview-cards.json"),
  JSON.stringify({ version: "selftest", cards: { x: { name: "自检卡", prefixes: ["zz"], lines: ["x 行"], keyLines: ["x 行"] } } }),
);
expect("registry: 关键档位没写 must → 6", run("check-preview-registry.mjs", regEnv), 6, "清单自检没被绕过");
// 坏输入四：卡没声明 prefixes（颜色门禁会少扫一个命名空间却无人知）
write(
  path.join(regRoot, "scripts", "preview-cards.json"),
  JSON.stringify({ version: "selftest", cards: { x: { name: "自检卡", lines: ["x 行"], keyLines: ["x 行"], must: { "x 行": ["a"] } } } }),
);
expect("registry: 卡没声明 prefixes → 6", run("check-preview-registry.mjs", regEnv), 6, "颜色扫描面必须有出处");
// 坏输入五：prefixes 写了源码里不存在的命名空间（颜色门禁会扫一片空气）
write(
  path.join(regRoot, "scripts", "preview-cards.json"),
  JSON.stringify({ version: "selftest", cards: { x: { name: "自检卡", prefixes: ["qq"], lines: ["x 行"], keyLines: ["x 行"], must: { "x 行": ["a"] } } } }),
);
expect("registry: prefixes 指向不存在的命名空间 → 6", run("check-preview-registry.mjs", regEnv), 6, "前缀写错要红");

// ---------- 颜色门禁：三条反证已独立成 scripts/selftest-preview-colors.mjs ----------
// 搬家的理由：颜色门禁坏掉的表现是「命名空间里全是硬编码橙却全绿」，这种病必须在
// `npm run build` 就红；而本文件跑一次 50 秒（70 条用例，几十次 spawn），进不了构建。
// 这里只验「那份自证真的会跑通」——它的三条断言（橙 →1 / 灰 →0 / 无前缀 →1）在它自己那儿。
expect("colors: 独立自证脚本（selftest-preview-colors）通过 → 0", run("selftest-preview-colors.mjs"), 0, "颜色门禁的自证已经在构建链里跑");

// ---------- 假根：结构戳 ----------
const stRoot = path.join(TMP, "structure");
for (const f of ["preview-probe.cjs", "preview-registry.cjs", "preview-probe.expect.json"]) {
  write(path.join(stRoot, "scripts", f), `// ${f}\n`);
}
write(path.join(stRoot, "scripts", "preview-cards.json"), `{"cards":{}}\n`);
write(path.join(stRoot, "dist", "index.html"), "<html></html>\n");
const yard = ["preview-probe.cjs", "preview-registry.cjs", "preview-cards.json", "preview-probe.expect.json"].map((f) =>
  path.join(stRoot, "scripts", f),
);
const than = yardstickHash(yard);
const distMs = Math.floor(fs.statSync(path.join(stRoot, "dist", "index.html")).mtimeMs);
for (const mode of ["default", "skins"]) {
  write(
    path.join(stRoot, "samples", `preview-structure.${mode}.json`),
    JSON.stringify({ version: 2, mode, dist: distMs, at: "2026-01-01T00:00:00.000Z", lines: 1, objects: 1, chrome: "selftest", than }, null, 2),
  );
}
const stEnv = { PREVIEW_SELFTEST_ROOT: stRoot };
expect("structure: dist 与指纹都对 → 0", run("check-preview-structure.mjs", stEnv), 0, "好输入必须通过");
// 坏输入一：改了尺子（清单内容）但戳没重跑
write(path.join(stRoot, "scripts", "preview-cards.json"), `{"cards":{"z":{}}}\n`);
expect("structure: 尺子变了戳没重跑 → 8", run("check-preview-structure.mjs", stEnv), 8, "than 比较真的在跑");
// 坏输入二：重建了 dist 但没重跑
write(path.join(stRoot, "scripts", "preview-cards.json"), `{"cards":{}}\n`);
fs.utimesSync(path.join(stRoot, "dist", "index.html"), new Date(), new Date(Date.now() + 5000));
expect("structure: dist 重建过 → 8", run("check-preview-structure.mjs", stEnv), 8, "dist mtime 比较没被指纹顶掉");
// 坏输入三：少一段戳
fs.utimesSync(path.join(stRoot, "dist", "index.html"), new Date(), new Date(distMs));
fs.rmSync(path.join(stRoot, "samples", "preview-structure.skins.json"), { force: true });
expect("structure: 缺 skins 段 → 8", run("check-preview-structure.mjs", stEnv), 8, "两段都要跑过");

// ---------- 假根：构建输入的派生 ----------
// 要防的正是「漏一个目录」这种静默：漏掉 public 时 gate 不会红，它会把过期的 dist 当新的。
const inRoot = path.join(TMP, "inputs");
write(path.join(inRoot, "src", "App.tsx"), "export default 1;\n");
write(path.join(inRoot, "src", "styles.css"), ".a{color:#000}\n");
write(path.join(inRoot, "package.json"), "{}\n");
write(path.join(inRoot, "package-lock.json"), "{}\n");
write(path.join(inRoot, "vite.config.ts"), "export default {};\n");
write(path.join(inRoot, "tsconfig.json"), "{}\n");
write(path.join(inRoot, "public", "logo.svg"), "<svg/>\n");
write(path.join(inRoot, "README.md"), "# x\n");
write(path.join(inRoot, "build.log"), "x\n");
const inEnv = { PREVIEW_SELFTEST_ROOT: inRoot };
expect("inputs: src + 根配置 + 锁文件 + public 都收 → 0", run("check-preview-inputs.mjs", inEnv), 0, "日志与 md 不该被当成输入");
const inFacts = JSON.parse(run("check-preview-inputs.mjs", inEnv, ["--json"]).out).facts;
check("inputs: 派生结果里真有 public 与锁文件（共 7 个）", inFacts.count === 7 && inFacts.hasPublic && inFacts.hasLock, `实际 ${inFacts.count} 个，public=${inFacts.hasPublic}，lock=${inFacts.hasLock}`);
write(path.join(inRoot, "theme.css"), ".b{color:#fff}\n");
expect("inputs: 根目录多一个没人收的 theme.css → 9", run("check-preview-inputs.mjs", inEnv), 9, "像构建输入就要被顶出来");
fs.rmSync(path.join(inRoot, "theme.css"), { force: true });
fs.rmSync(path.join(inRoot, "public"), { recursive: true, force: true });
fs.mkdirSync(path.join(inRoot, "public"), { recursive: true });
write(path.join(inRoot, "public", "logo.svg"), "<svg/>\n");
write(path.join(inRoot, "src-tauri", "Cargo.toml"), "[package]\n");
expect("inputs: src-tauri 不算 dist 输入 → 0", run("check-preview-inputs.mjs", inEnv), 0, "Rust 侧不该被算进来");

// 引用图那一层：目录约定管不到「放在 src 外、但被 import 进来」的资产
write(path.join(inRoot, "assets", "mark.svg"), "<svg/>\n");
write(path.join(inRoot, "src", "App.tsx"), 'import mark from "../assets/mark.svg";\nimport React from "react";\nimport("../assets/missing.svg");\nexport default mark;\n');
const refFacts = JSON.parse(run("check-preview-inputs.mjs", inEnv, ["--json"]).out).facts;
check(
  "inputs: src 引 ../assets/mark.svg → 被补进来（裸包名与缺文件不算）",
  refFacts.external === 1 && refFacts.count === 8 && refFacts.externalList[0] === "assets/mark.svg ← src/App.tsx",
  `external=${refFacts.external} count=${refFacts.count} list=${JSON.stringify(refFacts.externalList)}`,
);
write(path.join(inRoot, "index.html"), '<script type="module" src="/vendor/vendor.js"></script>\n');
write(path.join(inRoot, "vendor", "vendor.js"), "console.log(1);\n");
const htmlFacts = JSON.parse(run("check-preview-inputs.mjs", inEnv, ["--json"]).out).facts;
check(
  "inputs: index.html 引 /vendor/vendor.js → 也被补进来",
  htmlFacts.external === 2 && htmlFacts.externalList.includes("vendor/vendor.js ← index.html"),
  `external=${htmlFacts.external} list=${JSON.stringify(htmlFacts.externalList)}`,
);
expect("inputs: 补进引用图后仍通过 → 0", run("check-preview-inputs.mjs", inEnv), 0, "补入不应引入新告警");

// ---------- 假根：基线的「接受留痕」 ----------
// 要防的是「一条 accept 把红灯变绿、还没人看得出漂了什么」：留痕被手改掉时必须有地方能红。
const blRoot = path.join(TMP, "baseline");
const blEntry = {
  at: "2026-01-01T00:00:00.000Z",
  mode: "default",
  via: "accept",
  head: "abc1234",
  env: null,
  changeCount: 1,
  changes: ["初始.mid[0]: 1200 → 1201"],
  note: null,
};
const goodBaseline = {
  version: 2,
  updatedAt: blEntry.at,
  modes: { default: { a: 1 }, skins: { a: 2 } },
  history: [blEntry],
};
const blWrite = (o) => write(path.join(blRoot, "scripts", "preview-probe.expect.json"), JSON.stringify(o, null, 2));
const blEnv = { PREVIEW_SELFTEST_ROOT: blRoot };
blWrite(goodBaseline);
expect("baseline: 留痕齐全 → 0", run("check-preview-baseline.mjs", blEnv), 0, "好输入必须通过");
blWrite({ ...goodBaseline, history: [] });
expect("baseline: history 被清空 → 11", run("check-preview-baseline.mjs", blEnv), 11, "手改掉留痕必须红");
blWrite({ ...goodBaseline, history: [{ ...blEntry, changeCount: 3, changes: [] }] });
expect("baseline: 说接受了 3 处但 changes 是空数组 → 11", run("check-preview-baseline.mjs", blEnv), 11, "只留个壳子不算留痕");
blWrite({ ...goodBaseline, history: [{ ...blEntry, via: "skip" }] });
expect("baseline: via 写成 skip → 11", run("check-preview-baseline.mjs", blEnv), 11, "来源必须只有 accept / update 两种");
blWrite({ ...goodBaseline, updatedAt: "2026-02-02T00:00:00.000Z" });
expect("baseline: updatedAt 与最后一条 at 不一致 → 11", run("check-preview-baseline.mjs", blEnv), 11, "防止两处各写一遍");
blWrite({ ...goodBaseline, history: [{ ...blEntry, envForced: true, envDiff: [] }] });
expect("baseline: 标了 envForced 却没写 envDiff → 11", run("check-preview-baseline.mjs", blEnv), 11, "强制忽略环境戳也要说清放过了什么");
blWrite(goodBaseline);

// ---------- 假 README：退出码对账 ----------
function readmeBlock(body) {
  return `# 假 README\n\n${body}\n\n正文略。\n`;
}
// 块内容**不手抄**：批 W 吃过一次——check-preview-docs 的退出码表扩到 15 条，真 README 补了，
// 这里手抄的 13 条没补，自检假红、push 被自己挡下。改成从真 README 抽块：
// 扩 key 只改真 README，自检自动跟随；真 README 缺块则当场报错（那是真坏了，不该被当成夹具问题）。
const REAL_README = read_utf8(path.join(ROOT, "scripts", "preview-README.md"));
function blockOf(name) {
  const m = REAL_README.match(new RegExp(`<!--\\s*${name}\\s*([\\s\\S]*?)-->`));
  return m ? `<!-- ${name}${m[1]}-->` : "";
}
const goodBlock = blockOf("exit-codes");
const goodModes = blockOf("modes");
const goodOverview = blockOf("overview");
if (!goodBlock || !goodModes || !goodOverview) {
  console.log("[selftest] 真 README 缺 exit-codes / modes / overview 机器块之一，假 README 无从派生");
  process.exit(1);
}
// 坏样本改成「取真块、把一个数字加一」：比手写一份错块更抗漂移，也证明比对真在比
function bumpLastNumber(block) {
  return block.replace(/^(\s*[a-z-]+\s*:\s*)([\d ]+)$/m, (m, head, nums) => {
    const parts = nums.trim().split(/\s+/);
    parts[parts.length - 1] = String(Number(parts[parts.length - 1]) + 1);
    return head + parts.join(" ");
  });
}
const docGood = path.join(TMP, "readme-good.md");
const docBad = path.join(TMP, "readme-bad.md");
const docNone = path.join(TMP, "readme-none.md");
const docGone = path.join(TMP, "readme-gone.md");
const docBadModes = path.join(TMP, "readme-bad-modes.md");
write(docGood, readmeBlock(`${goodBlock}\n\n${goodModes}\n\n${goodOverview}`));
write(docBad, readmeBlock(`${bumpLastNumber(goodBlock)}\n\n${goodModes}\n\n${goodOverview}`));
write(docNone, readmeBlock("没有机器可读块"));
const docNoOverview = path.join(TMP, "readme-no-overview.md");
write(docNoOverview, readmeBlock(`${goodBlock}\n\n${goodModes}`));
const docBadOverview = path.join(TMP, "readme-bad-overview.md");
write(docBadOverview, readmeBlock(`${goodBlock}\n\n${goodModes}\n\n${goodOverview.replace(/cards: (\d+)/, (m, n) => `cards: ${Number(n) + 1}`)}`));
// 少写一栏：--judge 实际会重写报告，文档说它不改文件
write(docBadModes, readmeBlock(`${goodBlock}\n\n${goodModes.replace("--judge: report", "--judge: -")}\n\n${goodOverview}`));
expect("docs: 块与代码一致 → 0", run("check-preview-docs.mjs", { PREVIEW_README: docGood }), 0, "好输入必须通过");
expect("docs: 码写错 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docBad }), 1, "比对逻辑真的在比");
expect("docs: 没有块 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docNone }), 1, "缺块不能被当成「没声明要查」");
expect("docs: README 不存在 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docGone }), 1, "文件没了也得红");
expect("docs: 入口表少写「--judge 会改报告」→ 1", run("check-preview-docs.mjs", { PREVIEW_README: docBadModes }), 1, "会改文件的入口不能在文档里写成不改");
expect("docs: 缺 overview 块 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docNoOverview }), 1, "当前规模的数字也得机器可读");
expect("docs: overview 数字写错 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docBadOverview }), 1, "数字漂了要红，不能只提醒一句");

// 假探针：源码里多一个没登记的开关（真加 --force 却没进 MODES 时的样子）
const fakeProbe = path.join(TMP, "probe-extra-flag.cjs");
write(fakeProbe, read_utf8(PROBE) + '\nif (ARGS.has("--force")) { /* 谁也没登记它 */ }\n');
expect("docs: 源码多了没登记的开关 → 1", run("check-preview-docs.mjs", { PREVIEW_README: docGood, PREVIEW_PROBE: fakeProbe }), 1, "新开关不登记就必须红");
// ---------- Rust 侧两道 CI 门：用假 cargo 代替真编（真跑 10 s 的 clippy 不该进自检） ----------
// 假的可执行两边都要能跑：Windows 是 .cmd，Linux/macOS 是带 shebang 的脚本。
// 只写 .cmd 会让这条自检在 ubuntu 的 frontend 作业里假红——正是这一轮修的那个病。
const WIN = process.platform === "win32";
function fakeCargo(name, code, msg) {
  const file = path.join(TMP, WIN ? `${name}.cmd` : name);
  write(file, WIN
    ? `@echo off\r\n${msg ? `echo ${msg} 1>&2\r\n` : ""}exit /b ${code}\r\n`
    : `#!/bin/sh\n${msg ? `echo "${msg}" >&2\n` : ""}exit ${code}\n`);
  if (!WIN) fs.chmodSync(file, 0o755);
  return file;
}
expect("rust-style: 假 cargo 全通过 → 0", run("check-rust-style.mjs", { CARGO: fakeCargo("cargo-ok", 0) }), 0, "好输入必须通过");
expect("rust-style: 假 cargo 报错 → 17", run("check-rust-style.mjs", { CARGO: fakeCargo("cargo-bad", 101, "error: expected one of") }), 17, "CI 那两条命令红了，本机也得红");
expect("rust-style: cargo 不在 → 17", run("check-rust-style.mjs", { CARGO: path.join(TMP, "no-such-cargo") }), 17, "缺件不能当通过");

// ---------- 钩子实体：有效 hooks 目录里跑的是不是仓库那份 ----------
// 真钩子拷进临时目录当「装好的那份」；HOOKS_DIR 是这道门的自检缝，
// 这样不用碰本机 core.hooksPath 也能造出「没装」「装的是旧版」两种情形。
const hookSrc = read_utf8(path.join(ROOT, "scripts", "hooks", "pre-push"));
function hooksDir(name, body) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  if (body !== null) {
    const file = path.join(dir, "pre-push");
    write(file, body);
    if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  }
  return dir;
}
expect("hooks: 装的就是仓库那份 → 0", run("check-preview-hooks.mjs", { HOOKS_DIR: hooksDir("hooks-ok", hookSrc) }), 0, "好输入必须通过");
expect("hooks: 目录里没有 pre-push（没装） → 18", run("check-preview-hooks.mjs", { HOOKS_DIR: hooksDir("hooks-empty", null) }), 18, "一道门都不跑时不能算绿");
expect("hooks: 装的是旧副本 → 18", run("check-preview-hooks.mjs", { HOOKS_DIR: hooksDir("hooks-stale", `${hookSrc}# 旧副本\n`) }), 18, "少跑新加的门同样是漏");

// ------- 决定的钉子（20）：三条拍过板的，谁改回去都不能绿 -------
// 用 DECISIONS_ROOT 指到 src 的一份拷贝上做反证，不碰真仓库（碰了要还原字节与 mtime，容易忘）
const decisionsRoot = (name, mutate) => {
  const dir = path.join(TMP, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, "src"), path.join(dir, "src"), { recursive: true });
  if (mutate) mutate(dir);
  return dir;
};
const dRead = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");
const dWrite = (dir, rel, text) => fs.writeFileSync(path.join(dir, rel), text);
expect("decisions: 原样 → 0", run("check-decisions.mjs", { DECISIONS_ROOT: decisionsRoot("dec-ok") }), 0, "好输入必须通过");
expect(
  "decisions: 序列转视频挪到图片分区 → 20",
  run("check-decisions.mjs", {
    DECISIONS_ROOT: decisionsRoot("dec-entry", (dir) => {
      const rel = "src/catalog.ts";
      dWrite(dir, rel, dRead(dir, rel).replace(/(m\(\s*)"video"(\s*,\s*"image-seq-video")/, '$1"image"$2'));
    }),
  }),
  20,
  "入口挂错分区就是第二种说法，必须红",
);
expect(
  "decisions: 序列卡被第二处渲染 → 20",
  run("check-decisions.mjs", {
    DECISIONS_ROOT: decisionsRoot("dec-second", (dir) => {
      const rel = "src/App.tsx";
      dWrite(dir, rel, `${dRead(dir, rel)}\nexport const Dup = () => <SeqPlanCard files={[]} plan={null as never} />;\n`);
    }),
  }),
  20,
  "第二个渲染点就是第二个入口",
);
expect(
  "decisions: 注脚写回字面量 → 20",
  run("check-decisions.mjs", {
    DECISIONS_ROOT: decisionsRoot("dec-literal", (dir) => {
      const rel = "src/styles.css";
      dWrite(dir, rel, dRead(dir, rel).replace(/(\.cb-note \{[\s\S]*?)line-height: var\(--pv-note-lh\);/, "$1line-height: 1.6;"));
    }),
  }),
  20,
  "四张卡当初就是各写一份才分叉的",
);
expect(
  "decisions: 包里塞了字体 → 20",
  run("check-decisions.mjs", {
    DECISIONS_ROOT: decisionsRoot("dec-font", (dir) => fs.writeFileSync(path.join(dir, "src", "subset.woff2"), "")),
  }),
  20,
  "自托管字体改的是排版度量，不是样式偏好",
);

// ---------- 封印：写一份能过、再逐项破坏 ----------
// 用真仓库的现状盖一份临时封印（PREVIEW_SEAL 指到 TMP），所以不依赖仓库里那份是否新鲜；
// 随后只改这一个文件，看它认不认得出。
//
// 报告要自己造（PREVIEW_SAMPLES 指到 TMP）：干净克隆里 samples/ 不存在（gitignore），
// 而 --write 的前置是「两段报告都在」。第一版没造，结果这条自检只在有报告的机器上过，
// smoke 一跑就 selftest=1——自检自己变成了「只在本机能跑」。
const sealTmp = path.join(TMP, "seal", "preview-seal.json");
const sealSamples = path.join(TMP, "seal", "samples");
for (const mode of ["default", "skins"]) {
  write(path.join(sealSamples, `preview-probe.${mode}.json`), JSON.stringify({ generatedAt: "2026-01-01T00:00:00.000Z", judgeStamp: 1, mode, lineCount: 1, errors: [] }));
}
const sealEnv = { PREVIEW_SEAL: sealTmp, PREVIEW_SAMPLES: sealSamples };
expect("seal: 盖一份临时封印 → 0", run("preview-seal.mjs", sealEnv, ["--write"]), 0, "现状盖不出封印，后面几条就没意义");
expect("seal: 盖完立刻校验 → 0", run("preview-seal.mjs", sealEnv, ["--portable"]), 0, "跨机可比部分必须自洽");
// 换行符是检出的产物，不是内容：Windows 的 core.autocrlf=true 会把仓库里的 LF 写成 CRLF，
// 别人克隆出来必须跟本机算出同一个哈希，否则封印在别人机器上第一个 --portable 就假红
// （实测过：干净克隆 13，点了 54 个「输入内容变了」）。
{
  // 同名文件、同内容，只差检出时的换行符（yardstickHash 会带上文件基名，所以必须同名）
  const lf = path.join(TMP, "eol", "lf", "same.json");
  const crlf = path.join(TMP, "eol", "crlf", "same.json");
  write(lf, '{\n  "a": 1\n}\n');
  write(crlf, '{\r\n  "a": 1\r\n}\r\n');
  check("seal: 同一份文件 LF / CRLF 检出哈希相同", yardstickHash([lf]) === yardstickHash([crlf]), "换行符进了哈希 → 别人 autocrlf 克隆出来必假红");
}
const sealGood = read_utf8(sealTmp);
const sealBadDigest = path.join(TMP, "seal", "digest-tampered.json");
write(sealBadDigest, sealGood.replace(/"digest": "[0-9a-f]{64}"/, `"digest": "${"0".repeat(64)}"`)); // 第一处 digest 是总输入哈希
expect("seal: 输入哈希对不上 → 13", run("preview-seal.mjs", { PREVIEW_SEAL: sealBadDigest }, ["--portable"]), 13, "换了内容却照样过 = 没在比");
const sealBadShape = path.join(TMP, "seal", "version-2.json");
write(sealBadShape, sealGood.replace('"version": 1', '"version": 2'));
expect("seal: 形态不对 → 14", run("preview-seal.mjs", { PREVIEW_SEAL: sealBadShape }, ["--portable"]), 14, "凭据本身不可信要单独一道码，不能混进「过期」");
expect("seal: 没有封印 → 12", run("preview-seal.mjs", { PREVIEW_SEAL: path.join(TMP, "seal", "nope.json") }, ["--portable"]), 12, "缺凭据不能当成通过");
const sealBrokenJson = path.join(TMP, "seal", "broken.json");
write(sealBrokenJson, "{ not json");
expect("seal: 封印不是 JSON → 14", run("preview-seal.mjs", { PREVIEW_SEAL: sealBrokenJson }, ["--portable"]), 14, "解析失败也是「不可信」，不是「过期」");
// 封印记的 head 在本地不存在（CI 的 depth-1 检出就是这样）：判不了就跳过，不能判红。
// 上一轮刚被「本机绿、别人红」咬过，这条锁住「不要用假红替代判不了」。
const sealAbsentHead = path.join(TMP, "seal", "head-absent.json");
write(sealAbsentHead, sealGood.replace(/"head": "[0-9a-f]+"/, '"head": "abc1234"'));
expect("seal: head 不在本地（浅克隆）→ 跳过而不判红 0", run("preview-seal.mjs", { PREVIEW_SEAL: sealAbsentHead }, ["--portable"]), 0, "浅克隆里判不了就必须跳过；判红等于让 CI 永远绿不了");

// ---------- 门禁清单：hook ↔ 登记簿 ↔ 快照 三方 ----------
// 这道门防的是「把钩子里的一道门删掉」：删了不会有任何症状，所以它自己必须也验一遍。
const gTmp = path.join(TMP, "gates");
const gHook = path.join(gTmp, "pre-push");
const gReadme = path.join(gTmp, "README.md");
const gSnap = path.join(gTmp, "preview-gates.json");
const gCi = path.join(gTmp, "ci.yml");
const gRel = path.join(gTmp, "release.yml");
const gLines = ["check-preview-gates.mjs", "selftest-preview-gates.mjs"];
const gCiLines = ["check-preview-gates.mjs", "preview-seal.mjs --portable"];
const gRelLines = ["check-preview-gates.mjs", "preview-seal.mjs --portable"];
const hookOf = (lines) => lines.map((l) => `node scripts/${l}`).join("\n") + "\n";
const readmeOf = (lines, ciLines = gCiLines, relLines = gRelLines) =>
  `# 假 README\n\n<!-- gate-list -->\n${lines.map((l) => `- ${l}`).join("\n")}\n<!-- /gate-list -->\n\n` +
  `<!-- ci-gates -->\n- frontend: ${ciLines.join(", ")}\n<!-- /ci-gates -->\n\n` +
  `<!-- release-gates -->\n- guard: ${relLines.join(", ")}\n<!-- /release-gates -->\n`;
const ciOf = (lines, job = "frontend") =>
  `jobs:\n  ${job}:\n    runs-on: windows-latest\n    steps:\n` +
  lines.map((l) => `      - name: ${l}\n        run: node scripts/${l}\n`).join("");
// 发版那份故意写成「多行 run: | 块」的形状，让自检也覆盖 releaseGates 与 ciGates 唯一不同的那处解析差异：
// 步骤里的命令是块内单独一行（带缩进），不是 `run: node ...` 一行。
const relOf = (lines) =>
  `jobs:\n  guard:\n    runs-on: ubuntu-latest\n    steps:\n` +
  lines
    .map((l) => {
      const [file, ...flags] = l.split(/\s+/);
      return `      - name: ${file}\n        shell: bash\n        run: |\n          set -e\n          node scripts/${file} ${flags.map((f) => `"${f}"`).join(" ")}\n`;
    })
    .join("");
write(gCi, ciOf(gCiLines));
write(gRel, relOf(gRelLines));
write(gHook, `#!/bin/sh\nfail=0\n${hookOf(gLines)}exit $fail\n`);
write(gReadme, readmeOf(gLines));
// build 链与 hook 的对账要拿**假 package.json**，不能落到仓库那份：真实 build 有十几道门，
// 假 hook 只有 cLines 两道，拿真 package.json 必然全红——自检就变成了「验真仓库」而不是「验这道门」。
const gPkg = path.join(gTmp, "package.json");
const pkgOf = (lines) =>
  JSON.stringify({ name: "preview-selftest", version: "0.0.0", scripts: { build: lines.map((l) => `node scripts/${l}`).join(" && ") } }, null, 2) + "\n";
write(gPkg, pkgOf(gLines));
const gArgs = ["--hook", gHook, "--readme", gReadme, "--ci", gCi, "--release", gRel, "--snapshot", gSnap, "--pkg", gPkg];
expect("gates: 先盖一份快照 → 0", run("check-preview-gates.mjs", {}, [...gArgs, "--write", "--note", "自检"]), 0, "盖不出快照，后面几条就没意义");
expect("gates: 清单与快照都一致 → 0", run("check-preview-gates.mjs", {}, gArgs), 0, "好输入必须通过");
write(gHook, `#!/bin/sh\nfail=0\n${hookOf(gLines.slice(0, 1))}exit $fail\n`);
expect("gates: hook 少了一道 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "删掉一道门不能不留痕");
write(gHook, `#!/bin/sh\nfail=0\n${hookOf([...gLines].reverse())}exit $fail\n`);
expect("gates: 顺序调换 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "顺序也是承诺的一部分（自检要排在第一道之前）");
write(gHook, `#!/bin/sh\nfail=0\n${hookOf(gLines)}exit $fail\n`);
{
  // 判据规模缩水：快照说 13 张卡，实际只剩 12 张——「少登记一张卡」比删一道门更隐蔽
  const snap = JSON.parse(read_utf8(gSnap));
  snap.counts.cards += 1;
  write(gSnap, JSON.stringify(snap, null, 2));
}
expect("gates: 判据规模比快照少 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "卡/关键档位/must 变少必须 --write 并写理由");
write(gCi, ciOf(gCiLines.slice(0, 1)));
expect("gates: CI 少一步 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "CI 里删掉一步同样没有任何症状：这一侧才是拦得住「本地手快」的那边");
write(gCi, ciOf(gCiLines, "frontend") + "  extra:\n    steps:\n      - run: node scripts/check-preview-docs.mjs\n");
expect("gates: CI 多一个没登记的作业 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "新加的 CI 作业也要登记，否则它的步骤没人看着");
write(gCi, ciOf(["check-preview-gates.mjs", "preview-seal.mjs"]));
expect("gates: CI 步骤丢了开关 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "「--portable」这类开关是承诺的一部分，丢了等于换了个更弱的检查");
write(gCi, ciOf(gCiLines));
write(gRel, relOf(["check-preview-gates.mjs"]));
expect("gates: 发版少一步 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "tag 可以打在一个没走过 CI 的提交上：发版这侧少一步，发出去的包就没有判据背书");
write(gRel, relOf(gRelLines));
write(gReadme, readmeOf(gLines).replace(/<!-- release-gates -->[\s\S]*?<!-- \/release-gates -->\n/, ""));
expect("gates: 没有 release-gates 登记块 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "缺登记块不是「不用比」，是不比也说不出话");
// 整条作业连同登记一起删：两侧的循环都只看「现在有哪些作业」，只有快照还记得它
write(gRel, "jobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n");
write(gReadme, readmeOf(gLines).replace(/- guard: .*\n/, ""));
expect("gates: 发版整条作业被删 → 16", run("check-preview-gates.mjs", {}, gArgs), 16, "作业名和登记行一起消失时，快照是唯一还记得它的人");
write(gRel, relOf(gRelLines));
write(gReadme, readmeOf(gLines));
expect("gates: 没有快照 → 16", run("check-preview-gates.mjs", {}, ["--hook", gHook, "--readme", gReadme, "--ci", gCi, "--release", gRel, "--snapshot", path.join(gTmp, "nope.json")]), 16, "缺快照不能当成通过（清单本身对齐，否则这条就不是在验快照）");

// ---------- 发版来历：这个提交绿过没有 ----------
// 这道门本身要联网，所以自检换掉那一次请求（PROVENANCE_API 指向一份假响应），
// 断言的是「判定逻辑」：三条都绿才放行，缺一条 / 还在跑 / 取不到都算没证。
const rpTmp = path.join(TMP, "prov");
const rpApi = path.join(rpTmp, "check-runs.json");
const rpEnv = { GITHUB_REPOSITORY: "owner/repo", GITHUB_SHA: "abcdef1234567890", PROVENANCE_API: rpApi };
const runOf = (name, id, status, conclusion) => ({ id, name, status, conclusion, started_at: "2026-01-01T00:00:00Z", completed_at: "2026-01-01T00:05:00Z" });
const rpGreen = [runOf("backend", 1, "completed", "success"), runOf("frontend", 2, "completed", "success"), runOf("ui-headless", 3, "completed", "success")];
write(rpApi, JSON.stringify({ total_count: 3, check_runs: rpGreen }));
expect("provenance: 三条都绿 → 0", run("check-release-provenance.mjs", rpEnv), 0, "好输入必须通过");
write(rpApi, JSON.stringify({ check_runs: [runOf("backend", 1, "completed", "failure"), runOf("backend", 9, "completed", "success"), runOf("frontend", 2, "completed", "success"), runOf("ui-headless", 3, "completed", "success")] }));
expect("provenance: 同一作业重跑成功 → 0", run("check-release-provenance.mjs", rpEnv), 0, "取 id 最大那次：重跑成功应当放过，不然红了就只能删 tag");
write(rpApi, JSON.stringify({ check_runs: [runOf("frontend", 2, "completed", "success"), runOf("ui-headless", 3, "completed", "success")] }));
expect("provenance: 少了 backend → 19", run("check-release-provenance.mjs", rpEnv), 19, "三条里少一条就是没证；「没记录」不能当「没问题」");
write(rpApi, JSON.stringify({ check_runs: [runOf("backend", 1, "completed", "success"), runOf("frontend", 2, "completed", "success"), runOf("ui-headless", 3, "in_progress", null)] }));
expect("provenance: 还有作业在跑 → 19", run("check-release-provenance.mjs", rpEnv), 19, "没跑完就发，等于发一个没人看过的包");
write(rpApi, JSON.stringify({ message: "Not Found" }));
expect("provenance: 响应不是 check-runs → 19", run("check-release-provenance.mjs", rpEnv), 19, "形态不对按判不了算");
expect("provenance: 取不到（文件不存在）→ 19", run("check-release-provenance.mjs", { ...rpEnv, PROVENANCE_API: path.join(rpTmp, "nope.json") }), 19, "网络/权限问题同样不放行");
expect("provenance: 没有 repo/sha → 19", run("check-release-provenance.mjs", { PROVENANCE_API: rpApi }), 19, "不在 CI 里跑就是「判不了」，不许静默通过");

// ---------- 收尾 ----------
fs.rmSync(TMP, { recursive: true, force: true });
const bad = results.filter((r) => !r.ok);
for (const r of results) if (r.ok) console.log(`  ✓ ${r.name}`);
console.log(
  bad.length
    ? `[selftest] 不通过 ${bad.length} / ${results.length}：有检查没按预期返回，门禁自己坏了`
    : `[selftest] 通过 ${results.length} 项：好输入 0、坏输入各自那道码`,
);
process.exit(bad.length ? 1 : 0);
