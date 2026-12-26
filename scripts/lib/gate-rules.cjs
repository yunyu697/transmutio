#!/usr/bin/env node
/**
 * 提交前门禁（preview-probe --gate）的判定层：纯函数，不碰文件系统、不启浏览器。
 *
 * 为什么抽出来：`--gate` 有 11 个出口，全内联在探针本体里，判定**顺序**没有任何东西守着。
 * 把 `env` 挪到 `envForced` 之后、把 `pass` 挪到 `drift` 之后，行为就从「先报环境不符」
 * 变成「先报基线漂移」——报告照样能过，只是下次排错方向全错。抽成纯函数后才能对每个出口
 * 断言「具体是哪一条」，并对「两条同时成立时报前者」做顺序反证。
 *
 * 三阶段：读文件层（报告 / 基线）→ 取时间戳（源码判据、dist）→ 算漂移与注册表。
 * 纯函数不自己 stat，走到需要时间戳的关卡时返回 `{deferred}`，由调用方补齐再来。
 *
 * 用法：node scripts/lib/gate-rules.cjs --self-test
 */

"use strict";

const GATE_EXIT = {
  pass: 0,
  drift: 1,
  missing: 2,
  staleReport: 3,
  staleDist: 4,
  mode: 5,
  registry: 6,
  env: 7,
};

/** 出口登记表：rule → 退出码。顺序表见 judgeGate 内的注释（就是判定的先后）。 */
const RULES = {
  "no-report": GATE_EXIT.missing,
  "mode-mismatch": GATE_EXIT.mode,
  "no-baseline": GATE_EXIT.missing,
  "env-mismatch": GATE_EXIT.env,
  "env-forced": GATE_EXIT.env,
  "stale-report": GATE_EXIT.staleReport,
  "stale-judge": GATE_EXIT.staleReport,
  "stale-dist": GATE_EXIT.staleDist,
  registry: GATE_EXIT.registry,
  pass: GATE_EXIT.pass,
  drift: GATE_EXIT.drift,
};

const iso = (ms) => new Date(ms).toISOString();
const judgeScript = (mode) => `npm run verify:preview:judge${mode === "skins" ? ":skins" : ""}`;

/**
 * 判定一次 gate。
 * @param {object} s 状态
 * @returns {{deferred:"stamps"|"dist"|"diff"}|{rule:string, code:number, lines:{stream:"out"|"err", text:string}[]}}
 */
function judgeGate(s) {
  const mode = s.mode ?? "default";
  // 环境戳被强制忽略时，原门禁会先打一条「按明确放行处理」的提示，后续任何出口都带着它。
  const noted = (lines) => {
    if (!(s.envForced && s.envAllowed)) return lines;
    const diff = (s.envAllowedDiff ?? []).join("；") || "未记录差异";
    return [
      { stream: "out", text: `[gate] 注意：这份报告的环境戳是强制忽略的（${diff}），本次 gate 也带了同一个开关，按「明确放行」处理。` },
      ...lines,
    ];
  };
  const out = (rule, texts, stream = "err") => ({
    rule,
    code: RULES[rule],
    lines: noted(texts.map((text) => ({ stream, text }))),
  });

  // 顺序表（改动必须同步改 --self-test 里的顺序反证）：
  //   无报告 → 模式不符 → 无基线 → 环境不符 → 强制忽略未确认 → 报告旧 → 判据旧 → dist 旧
  //   → 注册表 → 通过 → 漂移
  if (!s.hasReport) {
    return out("no-report", [
      `[gate] 没有报告：${s.reportPath}`,
      `[gate] 先跑 npm run build && ${mode === "skins" ? "npm run verify:preview:skins" : "npm run verify:preview"}。`,
    ]);
  }
  if (s.savedMode && s.savedMode !== mode) {
    return out("mode-mismatch", [
      `[gate] 报告是 mode=${s.savedMode}，本次是 mode=${mode}；两份报告不能混判（default 用 npm run verify:preview，skins 用 :skins）。`,
    ]);
  }
  if (!s.hasBaseline) {
    return out("no-baseline", [
      `[gate] 基线缺失：mode=${mode} 还没有基线。`,
      "[gate] 先跑 npm run verify:preview -- --update 生成基线。",
    ]);
  }
  if (s.envDiff && s.envDiff.length) {
    return out("env-mismatch", [
      `[gate] 这份报告与基线不是同一个环境产的：${s.envDiff.join("；")}`,
      "[gate] 几何/颜色只在同环境内可比。要么在基线那台机上重跑，要么在本机重建基线：",
      `[gate]   npm run verify:preview:update${mode === "skins" ? "  （或 :accept:skins）" : ""}`,
      "[gate] 确实要比（例如临时换浏览器排查）：PROBE_ALLOW_ENV_MISMATCH=1 npm run verify:preview:gate",
    ]);
  }
  if (s.envForced && !s.envAllowed) {
    const diff = (s.envAllowedDiff ?? []).join("；") || "（未记录差异）";
    return out("env-forced", [
      `[gate] 这份报告是「强制忽略环境戳」产出的：${diff}`,
      "[gate] 它只能当排障线索，不能当合格证。按以下之一处理：",
      "[gate]   ① 回到基线那台环境重跑并重建基线：npm run verify:preview:update",
      `[gate]   ② 确实要在本机放行这一次：PROBE_ALLOW_ENV_MISMATCH=1 npm run verify:preview:gate${mode === "skins" ? "（skins 用 --skins）" : ""}`,
    ]);
  }

  if (s.stampUi == null || s.stampAll == null) return { deferred: "stamps" };
  if (!(s.reportGeneratedAt >= s.stampUi)) {
    return out("stale-report", [
      `[gate] 报告早于源码：报告 ${s.savedGeneratedAt}，最新源码改动 ${iso(s.stampUi)}`,
      "[gate] 旧报告不能判合格：先 npm run build && npm run verify:preview 重跑。",
    ]);
  }
  if (!(s.judgeStampAt >= s.stampAll)) {
    return out("stale-judge", [
      `[gate] 报告是按旧判据判的：判据 ${iso(s.stampAll)}，报告判于 ${s.savedJudgeStamp || "（无记录）"}`,
      `[gate] 界面没变、只是尺子变了：${judgeScript(mode)}（秒级，不启浏览器）`,
    ]);
  }

  if (s.distStamp == null) return { deferred: "dist" };
  if (s.distStamp < s.stampUi) {
    return out("stale-dist", [
      `[gate] dist 早于源码：dist ${iso(s.distStamp)}，源码 ${iso(s.stampUi)}`,
      "[gate] 量的是旧界面：先 npm run build 再跑 verify:preview。",
    ]);
  }

  if (s.diffs == null || s.registryIssues == null) return { deferred: "diff" };

  if (s.registryIssues.length) {
    return out("registry", [
      `[gate] 预览卡注册表不通过 ${s.registryIssues.length} 处：`,
      ...s.registryIssues.slice(0, 20).map((t) => `  ${t}`),
      "[gate] 新卡要同时写上三样：根节点 data-pv、scripts/preview-cards.json 登记、至少一条采集行。",
    ]);
  }
  if (!s.diffs.length && !(s.errs ?? []).length) {
    return out("pass", ["[gate] 通过：报告比源码新、基线一致、无页面报错。可以提交。"], "out");
  }
  const lines = [];
  if (s.diffs.length) {
    lines.push(`[gate] 基线漂移 ${s.diffs.length} 处（mode=${mode}）：`);
    lines.push(...s.diffs.slice(0, 60).map((d) => `  ${d}`));
    if (s.diffs.length > 60) lines.push(`  …还有 ${s.diffs.length - 60} 处`);
    lines.push("[gate] 逐条确认都是自己改的，再选一条：");
    lines.push("  ① 只动了已确认的文案 / 几何 / 颜色   → npm run verify:preview:accept（拿这份报告刷基线，不重跑）");
    lines.push("  ② 改了采集或增删字段，或想重跑确认   → npm run verify:preview:update（重跑后刷）");
    lines.push("  ③ 不想接受这些变化                   → 改代码，回到 npm run verify:preview");
  }
  return out("drift", lines, "out");
}

// ---------------------------------------------------------------- 自证
function selfTest() {
  const base = {
    mode: "default",
    reportPath: "samples/preview-probe.default.json",
    hasReport: true,
    savedMode: "default",
    hasBaseline: true,
    envAllowed: false,
    envDiff: null,
    envForced: false,
    envAllowedDiff: [],
    savedGeneratedAt: "2026-01-01T00:00:00.000Z",
    reportGeneratedAt: Date.parse("2026-01-01T00:00:00.000Z"),
    savedJudgeStamp: "2026-01-01T00:00:00.000Z",
    judgeStampAt: Date.parse("2026-01-01T00:00:00.000Z"),
    stampUi: Date.parse("2025-12-31T00:00:00.000Z"),
    stampAll: Date.parse("2025-12-31T00:00:00.000Z"),
    distStamp: Date.parse("2025-12-31T12:00:00.000Z"),
    errs: [],
    diffs: [],
    registryIssues: [],
  };

  // 每条用例：名字 → [补丁, 期望 rule, 期望码]
  const cases = [
    ["无报告 → missing", { hasReport: false }, "no-report", 2],
    ["报告 mode=skins 而本次 default → mode", { savedMode: "skins" }, "mode-mismatch", 5],
    ["无基线 → missing", { hasBaseline: false }, "no-baseline", 2],
    ["环境不符 → env", { envDiff: ["平台 win32 ≠ darwin"] }, "env-mismatch", 7],
    ["强制忽略环境戳但本次没带开关 → env", { envForced: true }, "env-forced", 7],
    ["报告早于源码 → staleReport", { reportGeneratedAt: Date.parse("2025-12-30T00:00:00.000Z") }, "stale-report", 3],
    ["判据比报告新 → staleReport", { judgeStampAt: Date.parse("2025-12-30T00:00:00.000Z") }, "stale-judge", 3],
    ["dist 早于源码 → staleDist", { distStamp: Date.parse("2025-12-30T00:00:00.000Z") }, "stale-dist", 4],
    ["注册表不通过 → registry", { registryIssues: ["x 卡没登记"] }, "registry", 6],
    ["有漂移 → drift", { diffs: ["a.mid[0]: 1 → 2"] }, "drift", 1],
    ["有页面报错 → drift", { errs: ["TypeError: x"] }, "drift", 1],
    ["全干净 → pass", {}, "pass", 0],
    // 顺序反证：两条同时成立时必须报前者
    ["报告与 dist 都旧 → 先报 staleReport", { reportGeneratedAt: 0, distStamp: 0 }, "stale-report", 3],
    ["环境不符且报告旧 → 先报 env", { envDiff: ["x"], reportGeneratedAt: 0 }, "env-mismatch", 7],
    ["注册表问题且漂移 → 先报 registry", { registryIssues: ["x"], diffs: ["y"] }, "registry", 6],
    ["强制忽略 + 带了开关 → 不报 env，按 pass 放行", { envForced: true, envAllowed: true }, "pass", 0],
  ];

  const bad = [];
  for (const [name, patch, wantRule, wantCode] of cases) {
    const v = judgeGate({ ...base, ...patch });
    if (v.deferred) {
      bad.push(`${name}：判定被推迟（${v.deferred}），期望 ${wantRule}`);
      continue;
    }
    if (v.rule !== wantRule || v.code !== wantCode) {
      bad.push(`${name}：期望 ${wantRule}/${wantCode}，实际 ${v.rule}/${v.code}`);
    }
  }

  // 三阶段推迟：没给时间戳时必须 deferred，不许拿 0 当「都新」
  const d1 = judgeGate({ ...base, stampUi: null, stampAll: null });
  if (d1.deferred !== "stamps") bad.push(`缺时间戳时应 deferred=stamps，实际 ${JSON.stringify(d1)}`);
  const d2 = judgeGate({ ...base, distStamp: null });
  if (d2.deferred !== "dist") bad.push(`缺 dist 戳时应 deferred=dist，实际 ${JSON.stringify(d2)}`);
  const d3 = judgeGate({ ...base, diffs: null });
  if (d3.deferred !== "diff") bad.push(`缺漂移读数时应 deferred=diff，实际 ${JSON.stringify(d3)}`);

  // 每条出口的文案都必须有 stream，且 stream 只有两种（打印通道不能被写歪）
  const streams = new Set();
  for (const [name, patch] of cases) {
    const v = judgeGate({ ...base, ...patch });
    for (const l of v.lines) {
      streams.add(l.stream);
      if (typeof l.text !== "string" || !l.text.startsWith("[gate]") && !l.text.startsWith("  ") && !l.text.startsWith("  ①") && !l.text.startsWith("  ②") && !l.text.startsWith("  ③")) {
        bad.push(`${name}：文案不合格式「${l.text}」`);
      }
    }
  }
  for (const s of streams) if (s !== "out" && s !== "err") bad.push(`出现了第三种打印通道：${s}`);

  if (bad.length) {
    for (const b of bad) console.error(`  ✗ ${b}`);
    console.error(`[gate-rules] 自证不通过 ${bad.length} / ${cases.length + 4}`);
    process.exit(1);
  }
  console.log(
    `[gate-rules] 自证通过：${cases.length} 种状态各自落到自己那条出口（含 4 条顺序反证）、3 种推迟、通道只有 out/err`,
  );
  process.exit(0);
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) {
    selfTest();
  } else {
    console.error("[gate-rules] 由 scripts/preview-probe.cjs 的 --gate 调用；自证用 --self-test");
    process.exit(2);
  }
}

module.exports = { judgeGate, GATE_EXIT, RULES };
