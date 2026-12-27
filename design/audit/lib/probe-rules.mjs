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
 * 「看得见」的唯一口径（批 AC / P-90，DT-2532 的正解）。
 *
 * 为什么不能各写一遍：批 AB 的探针用 `rect>0` 判可见，可状态条在 1080 档被抽屉祖先
 * `display:none` 收走，`getBoundingClientRect()` 给的是 `0×0`——那一版恰好绿了；
 * 另一版只用 `textContent` 有字就断言，屏幕上同样一个像素都没有。
 * 两种写法都能「通过」，等于没有判据。这里把两条合成一条：
 *   · 尺寸必须真的占位（宽高都 > 0）
 *   · 浏览器自己的 `checkVisibility()` 必须为真（祖先 display:none / visibility:hidden、
 *     自身 visibility:hidden 都会让它为假）
 * 采集端（浏览器里）只负责给读数，判定只在这一个函数里。
 *
 * @param {{w:number,h:number,visible:boolean}|null} x
 * @returns {string[]} 空数组 = 可见
 */
export function judgeVisible(x) {
  if (!x) return ["(没有读数)"];
  const problems = [];
  if (!(x.w > 0) || !(x.h > 0)) problems.push(`零尺寸 ${x.w ?? "?"}x${x.h ?? "?"}`);
  if (x.visible === false) problems.push("浏览器判不可见");
  return problems;
}

/**
 * 定位型选择器必须**恰好命中一个**元素（批 AC / P-89，DT-2533 的正解）。
 *
 * 为什么不用「源码里这个属性名只能出现一处」的静态对账：实测 5 处命中全是误报——
 * 预览卡族共用 `data-pv`（`[data-pv="pc"]` 本来就是族标记）、`data-mutate`/`data-zz`
 * 是探针自己注入的坏输入标记、`data-palette` 只出现在注释里。给这些合法用法加豁免，
 * 等于把判据写成一张例外表（这个不该发生的错误不该靠工事兜）。
 *
 * 真正的毛病在 `querySelector` 本身：命中多个时它静默取第一个，于是探针「测的还是
 * 那个东西」，只是换成另一元素——判据不会红，只会测错。所以采集端一律用
 * `querySelectorAll(...).length` + 第一元素读数，判定落在这里：0 个是没找到，
 * 多于 1 个是被同属性元素抢占，两种都不是「看见了一个」。
 *
 * @param {string} selector 探针里的选择器原文（只用于报错定位）
 * @param {number} hits `querySelectorAll(selector).length`
 * @returns {string[]} 空数组 = 恰好一个
 */
export function judgeSingle(selector, hits) {
  if (hits === 1) return [];
  if (hits === 0) return [`${selector} 命中 0 个（元素不在或属性变了）`];
  return [`${selector} 命中 ${hits} 个（被同属性元素抢占，测的可能不是它）`];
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

  // 可见性：三组各判对（批 AC / P-90）
  if (judgeVisible({ w: 661, h: 40, visible: true }).length) say("好读数应当可见，实际被判不可见");
  if (!judgeVisible({ w: 0, h: 0, visible: true }).length) say("零尺寸没被 judgeVisible 抓到");
  if (!judgeVisible({ w: 661, h: 40, visible: false }).length) say("浏览器判不可见时没判红");
  // 半截尺寸（只有一边为 0）也算不可见：被压扁的元素一样看不见
  if (!judgeVisible({ w: 661, h: 0, visible: true }).length) say("高度 0 没被 judgeVisible 抓到");
  if (!judgeVisible(null).length) say("没有读数时没判红");

  // 定位型选择器必须恰好一个（批 AC / P-89）
  if (judgeSingle("[data-paused]", 1).length) say("恰好命中一个时被判红");
  if (!judgeSingle("[data-paused]", 0).length) say("命中 0 个时没判红");
  if (!judgeSingle("[data-paused]", 2).length) say("命中 2 个（被抢占）时没判红");
  if (!judgeSingle("[data-paused]", 3).length) say("命中 3 个时没判红");

  if (bad > 0) process.exit(1);
  console.log("[probe-rules] 通过：窄窗 5 类 + 跟随 4 步 + 可见性 + 单命中 四条判据的纯函数层已就位");
  console.log(
    `[probe-rules] 自证通过：窄窗 ${narrowCases.length} 种坏 row 各自判红（且不连带）、跟随 ${followCases.length} 种坏输入各自判红、可见性 5 组各判对、单命中 4 组各判对；两组好输入 0 命中`,
  );
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}
