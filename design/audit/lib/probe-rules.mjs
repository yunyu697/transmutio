/* 探针判据的纯函数层（批 T / P-59、P-60）
 *
 * 为什么单拆一层：判据原来内联在探针脚本末尾，脚本只能跑真实界面、喂不进坏截面，
 * 于是没人能回答一个问题——**这条判据会不会红**。判据自己写错（阈值放宽、过滤条件写松、
 * 把互斥判反），跑起来一样全绿，和没写没区别。
 *
 * 抽成纯函数后，`--self-test` 就能对构造数据判真假：每种坏输入必须由对应那条判据抓到，
 * 好输入必须 0 命中。自证进 `npm run build`，与 check-shutdown-watchdog 同口径。
 *
 * 自证：node design/audit/lib/probe-rules.mjs --self-test
 */

/** 底栏不许再出现「催人点开始」的拎句（批 Q 的 fh-push 口径，机侧同一条） */
export const PUSH = /(?:后点「开始|后开始|再点「?开始)/;

/**
 * 窄窗矩阵判据（probe69 的四类 + 批 Q/S 的两条）。
 * 输入只认读数，不碰 DOM：每行形如 { g, m, docOverX, overRight[], clipped[], notes[], fh, fhH }。
 */
export function judgeNarrow(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const tag = (r) => `${r.g}/${r.m}`;
  const badDocOver = list.filter((r) => (r.docOverX ?? 0) > 0).map((r) => `${tag(r)}:${r.docOverX}`);
  const badOverRight = list.filter((r) => (r.overRight ?? []).length).map((r) => `${tag(r)}:${(r.overRight ?? []).length}`);
  const badClip = list.filter((r) => (r.clipped ?? []).length).map((r) => `${tag(r)}:${(r.clipped ?? []).length}`);
  // 底栏读数与高度互斥：空串时高度必须 0（`.fh:empty` 不占位），有文本时高度必须 > 0
  const badFh = list
    .filter((r) => (r.fh === "" ? r.fhH !== 0 : !(r.fhH > 0)))
    .map((r) => `${tag(r)}:fh="${(r.fh ?? "").slice(0, 16)}" h=${r.fhH}`);
  const badPush = list.filter((r) => PUSH.test(r.fh ?? "")).map((r) => `${tag(r)}:${(r.fh ?? "").slice(0, 24)}`);
  const noteTotal = list.reduce((a, r) => a + (r.notes ?? []).length, 0);
  const fhEmpty = list.filter((r) => !r.fh).length;
  return {
    badDocOver,
    badOverRight,
    badClip,
    badFh,
    badPush,
    noteTotal,
    fhEmpty,
    red: badDocOver.length + badOverRight.length + badClip.length + badFh.length + badPush.length,
  };
}

/**
 * 跟随系统判据（probe70）。
 * steps: [{ label, dataTheme, sysDark, expectTheme, expectSysDark }]
 *   · expectTheme   渲染层应当变成的主题
 *   · expectSysDark 媒体模拟应当给出的系统值（不给则按 expectTheme 推：light→false）
 * stillOpen: 收尾时设置弹窗是否还开着
 */
export function judgeFollow(steps, stillOpen, expectSteps = 4) {
  const list = Array.isArray(steps) ? steps : [];
  const checks = [];
  for (const s of list) {
    const wantSys = s.expectSysDark ?? s.expectTheme === "dark";
    checks.push({ label: `${s.label} · 主题`, ok: s.dataTheme === s.expectTheme });
    checks.push({ label: `${s.label} · 系统媒体模拟`, ok: s.sysDark === wantSys });
  }
  checks.push({ label: `步数应为 ${expectSteps}`, ok: list.length === expectSteps });
  checks.push({ label: "收尾：设置弹窗已关闭", ok: !stillOpen });
  const fail = checks.filter((c) => !c.ok).map((c) => c.label);
  return { checks, fail };
}

// ---------------------------------------------------------------- 自证
// 每种坏输入只许被**它对应的那条**判据抓到；好输入必须 0 命中。
// 换行无关：这里全是构造对象，不读源码文件（对照 DT-2418）。
function selfTest() {
  let bad = 0;
  const say = (msg) => {
    console.error(`[probe-rules] 自证失败：${msg}`);
    bad++;
  };

  const goodRow = {
    g: "视频", m: "视频转码",
    docOverX: 0, overRight: [], clipped: [], notes: [],
    fh: "", fhH: 0,
  };
  const goodPanel = judgeNarrow([goodRow]);
  if (goodPanel.red !== 0) say(`好 row 应当 0 命中，实际 ${goodPanel.red}`);

  const narrowCases = [
    ["docOverX", { docOverX: 1 }, "badDocOver"],
    ["overRight", { overRight: [{ c: "x", t: "y", right: 1068, w: 40 }] }, "badOverRight"],
    ["clipped", { clipped: [{ c: "x", t: "y", sw: 120, cw: 80 }] }, "badClip"],
    ["fh 有字但高度 0", { fh: "共 3 张", fhH: 0 }, "badFh"],
    ["fh 空但有高度", { fh: "", fhH: 17 }, "badFh"],
    ["fh 催人点开始", { fh: "确认参数后点「开始转换」", fhH: 17 }, "badPush"],
  ];
  for (const [name, patch, key] of narrowCases) {
    const got = judgeNarrow([{ ...goodRow, ...patch }]);
    if (!got[key].length) say(`坏输入「${name}」没被 ${key} 抓到`);
    // 交叉污染：只该命中那一条
    const others = ["badDocOver", "badOverRight", "badClip", "badFh", "badPush"].filter(
      (k) => k !== key && got[k].length,
    );
    if (others.length) say(`坏输入「${name}」连带命中了 ${others.join(",")}`);
  }

  const goodSteps = [
    { label: "跟随 · 浅色", dataTheme: "light", sysDark: false, expectTheme: "light" },
    { label: "跟随 · 深色", dataTheme: "dark", sysDark: true, expectTheme: "dark" },
    { label: "手选深色", dataTheme: "dark", sysDark: true, expectTheme: "dark" },
    { label: "回跟随 · 浅色", dataTheme: "light", sysDark: false, expectTheme: "light" },
  ];
  if (judgeFollow(goodSteps, false).fail.length) {
    say(`好 steps 应当全通过，实际 ${judgeFollow(goodSteps, false).fail.join("；")}`);
  }

  const followCases = [
    ["第 2 步仍浅色", goodSteps.map((s, i) => (i === 1 ? { ...s, dataTheme: "light" } : s)), false],
    ["第 4 步被钉住", goodSteps.map((s, i) => (i === 3 ? { ...s, dataTheme: "dark" } : s)), false],
    ["媒体模拟没生效", goodSteps.map((s, i) => (i === 1 ? { ...s, sysDark: false } : s)), false],
    ["缺一步", goodSteps.slice(0, 3), false],
    ["收尾弹窗没关", goodSteps, true],
  ];
  for (const [name, steps, stillOpen] of followCases) {
    if (!judgeFollow(steps, stillOpen).fail.length) say(`坏输入「${name}」没判红`);
  }

  if (bad > 0) process.exit(1);
  console.log("[probe-rules] 通过：窄窗 5 类判据 + 跟随 4 步判据的纯函数层已就位");
  console.log(
    `[probe-rules] 自证通过：窄窗 ${narrowCases.length} 种坏 row 各自判红（且不连带）、跟随 ${followCases.length} 种坏输入各自判红；两组好输入 0 命中`,
  );
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}
