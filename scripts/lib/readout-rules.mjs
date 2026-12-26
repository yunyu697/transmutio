#!/usr/bin/env node
/**
 * 界面读数判据的纯函数层（批 U / P-62）
 *
 * 五道源码判据（placeholder-units / px-readout / pct-readout / head-line /
 * measure-imports）的判定原本内联在各自脚本的行循环里，阈值、豁免正则、
 * 注释跳过、`head-lead` 的 8 行窗口全写死在真实源码上。改坏任何一处，
 * 源码现状照样跑绿——批 T 修的是探针层的同一个病，这里是源码层的五分之四。
 *
 * 所以把判定搬到这里：函数只吃字符串、只吐 `{ line, rule, text }`，
 * 取文件 / 报读数 / 退出码留在各自脚本里。每个函数配自证（`--self-test`），
 * 自证的硬要求是**每条坏输入只命中自己那一条**：判据互相兜住时，写坏一条
 * 自证照样过（DT-2427）。
 *
 * 用法：
 *   node scripts/lib/readout-rules.mjs --self-test          # 五道全跑
 *   node scripts/lib/readout-rules.mjs --self-test px       # 只跑一道
 */
import { pathToFileURL } from "node:url";

/* ------------------------------------------------------------------ *
 * 一、破折号不许贴单位（placeholder-units / U-138）
 * ------------------------------------------------------------------ */

const UNIT_OR_JOIN = String.raw`(?:\/|·|%|px|Hz|kHz|dB|dBFS|ms|秒|次|声道|张|帧)`;
const DASH_UNIT = new RegExp(String.raw`"—"\s*\}\s*${UNIT_OR_JOIN}`);

/** 整行注释不判：注释里写反例是说明，不是代码。 */
function isCommentLine(line) {
  const head = line.trimStart();
  return head.startsWith("//") || head.startsWith("/*") || head.startsWith("*");
}

export function judgePlaceholderUnits(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (isCommentLine(line)) return;
    if (!DASH_UNIT.test(line)) return;
    hits.push({ line: i + 1, rule: "dash-with-unit", text: line.trim().slice(0, 120) });
  });
  return hits;
}

/* ------------------------------------------------------------------ *
 * 二、尺寸与像素读数只有两种写法（px-readout / U-140）
 * ------------------------------------------------------------------ */

// 占位符：模板 `${…}` 或 JSX `{…}`（内部不许跨花括号，够用）
const PH = String.raw`(?:\$\{[^{}]*\}|\{[^{}]*\})`;

const PX_RULES = [
  {
    id: "pair-unit",
    // `${w}×${h} px` / `{w}x{h} px`
    re: new RegExp(String.raw`[×x]\s*${PH}\s*px`),
    cssExempt: false,
  },
  {
    id: "ascii-x",
    // `${a}x${b}` —— ASCII x 当乘号
    re: new RegExp(String.raw`${PH}x${PH}`),
    cssExempt: false,
  },
  {
    id: "glued-px",
    // `${n}px` 贴死无空格
    re: new RegExp(String.raw`${PH}px`),
    cssExempt: true,
  },
];

// CSS 值豁免：本项目所有 CSS px 都写在 style 对象里，同行必带 style 或 CSS 属性名
const PX_CSS_HINT =
  /(?:style=|(?:width|height|left|top|right|bottom|maxHeight|minHeight|maxWidth|minWidth|fontSize|gap|cap)\s*:)/;

export function judgePxReadout(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (isCommentLine(line)) return;
    for (const rule of PX_RULES) {
      if (!rule.re.test(line)) continue;
      if (rule.cssExempt && PX_CSS_HINT.test(line)) continue;
      hits.push({ line: i + 1, rule: rule.id, text: line.trim().slice(0, 140) });
      break;
    }
  });
  return hits;
}

/* ------------------------------------------------------------------ *
 * 三、百分比读数只有一个定义（pct-readout / U-145）
 * ------------------------------------------------------------------ */

// 手拼百分号：`{x}%`（JSX 文本）或 `)%`（模板里 Math.round(...)%）。
// 后面紧跟标识符/数字/左括号的是**取模运算符**（`(a + b) % 4`），不是百分号 —— 首版没排除，一次误伤 10 处。
const HAND_PCT = /[\})]%(?!\s*[A-Za-z0-9_$(])/;
// 局部 `pct` 声明：与格式器同名，读代码时会误以为已经格式化过
const LOCAL_PCT = /(?:const|let|var)\s+pct\s*=|\bfunction\s+pct\s*\(|^\s*pct\?:\s*\(/;

// CSS 值豁免：本项目的 CSS 百分比都写在 style 对象或 calc 里，同行必带 style 或 CSS 属性名
const PCT_CSS_HINT =
  /(?:style=|calc\(|(?:width|height|left|top|right|bottom|maxWidth|minWidth|maxHeight|minHeight|fontSize|gap|transform|maskImage|background)\s*:|\$\{[^}]*\}\s*%(?:`|\s*[,}])|%`)/;

export function judgePctReadout(text, { isTsx = true, isFormatter = false } = {}) {
  if (isFormatter) return [];
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (isCommentLine(line)) return;

    if (LOCAL_PCT.test(line)) {
      hits.push({ line: i + 1, rule: "local-pct", text: line.trim().slice(0, 140) });
      return;
    }

    if (!isTsx) return;
    if (!HAND_PCT.test(line)) return;
    if (PCT_CSS_HINT.test(line)) return;
    hits.push({ line: i + 1, rule: "hand-pct", text: line.trim().slice(0, 140) });
  });
  return hits;
}

/* ------------------------------------------------------------------ *
 * 四、标题区一行 + 底栏只报读数（head-line / 批 L · 批 Q）
 * ------------------------------------------------------------------ */

const HEAD_WINDOW = 8;
// fh-push：`后点「开始`（确认预算后点「开始压缩」）、`后开始`（至少添加 2 个文件后开始合并）、
// `再点开始` / `再点「开始`（看过校验再点开始）。要求「点」字，好让「改成整数再开始」这类阻断句过关。
const PUSH = /(?:后点「开始|后开始|再点「?开始)/;
const FH_LEAD = /拖(图片|文件|视频|音频)进来/;

// 注释剥离：整段 `/* … *\/` 与行尾 `// …` 换成等长空白（换行保留，行号不变）。
// head-lead / fh-lead 沿用行首判断的老做法；fh-push 要判正文里的字符串模板，
// 注释里本来就写了反例（「以前这里还跟一句…」），必须先把注释抹掉再判。
function stripComments(src) {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return noBlock.replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

export function judgeHeadLine(text) {
  const lines = text.split(/\r?\n/);
  const codeLines = stripComments(text).split(/\r?\n/);
  const hits = [];

  lines.forEach((line, index) => {
    // 注释行不判：本批就在注释里写了「底栏别再写『拖图片进来』」，首版把它自己判红了
    // （同类第五次：U-139 注释行 / U-142 真乘法 / 批 K 的取模运算符）。
    const bare = line.trim();
    if (
      bare.startsWith("//") ||
      bare.startsWith("/*") ||
      bare.startsWith("*") ||
      bare.startsWith("{/*")
    )
      return;

    // head-lead：从 `className="wb-head"` 起向后数 8 行，出现 `<p>` 即红。
    if (/className="wb-head"/.test(line)) {
      const window = lines.slice(index, index + HEAD_WINDOW).join("\n");
      if (/<p[\s>]/.test(window)) {
        hits.push({
          line: index + 1,
          rule: "head-lead",
          text: line.trim(),
          why: `标题区里出现第二个文本块（第 ${index + 1} 行起 ${HEAD_WINDOW} 行内找到 <p>）`,
        });
      }
    }
    // fh-lead：面板源码里不许再手写底栏空态句（「拖…进来」这一种写法）。
    // 另一半「把视频拖到窗口任意位置」在源码级判不了——主区与底栏都可能有「拖…窗口」，
    // 无法只靠行内上下文区分，交由机侧 probe58 的 A4 在真渲染上拦。
    if (FH_LEAD.test(line)) {
      hits.push({
        line: index + 1,
        rule: "fh-lead",
        text: line.trim(),
        why: "底栏又在说主区空态已经说过的那句「拖…进来」",
      });
    }
    // fh-push：底栏读数后面不许粘「…后点「开始 X」／…后开始 X」。只判代码（注释已抹掉）。
    const code = codeLines[index] ?? "";
    if (PUSH.test(code)) {
      hits.push({
        line: index + 1,
        rule: "fh-push",
        text: line.trim(),
        why: "底栏读数后面粘了一句催人去点「开始…」的叮嘱；读数归底栏、出口是那颗按钮",
      });
    }
  });

  return hits;
}

/* ------------------------------------------------------------------ *
 * 五、量的写法只有一个出口（measure-imports / U-90）
 * ------------------------------------------------------------------ */

const FORBIDDEN = ["formatBytes", "formatDuration"];

/** 从一条 import/export 语句里取出具名导入的标识符。 */
function namesOf(statement) {
  const brace = statement.match(/\{([\s\S]*?)\}/);
  if (!brace) return [];
  return brace[1]
    .split(",")
    .map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim())
    .filter(Boolean);
}

/** `export { formatDuration as timecode }` 里真正对外暴露的名字（`as` 右边）。 */
function exportedNamesOf(statement) {
  const brace = statement.match(/\{([\s\S]*?)\}/);
  if (!brace) return [];
  return brace[1]
    .split(",")
    .map((s) => {
      const parts = s.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      return (parts[1] || parts[0] || "").trim();
    })
    .filter(Boolean);
}

export function judgeMeasureImports(text, { isMeasure = false } = {}) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!/^\s*(import|export)\b/.test(line)) return;
    if (isMeasure) {
      // measure 是唯一允许直连 design-tokens 的地方；但对外只能暴露自家名字
      // （`formatDuration as timecode` 可以，`formatBytes` 原样再导出不行）。
      if (/^\s*export\s*\{/.test(line)) {
        const leaked = exportedNamesOf(line).filter((n) => FORBIDDEN.includes(n));
        if (leaked.length)
          hits.push({
            line: i + 1,
            rule: "measure-leak",
            what: `measure 原样再导出 ${leaked.join(" / ")}`,
            text: line.trim(),
          });
      }
      return;
    }
    if (!/@transmutio\/design-tokens/.test(line)) return;
    const bad = namesOf(line).filter((n) => FORBIDDEN.includes(n));
    if (bad.length) {
      const use = bad.map((n) => (n === "formatBytes" ? "bytes" : "dur")).join(" / ");
      hits.push({
        line: i + 1,
        rule: "tokens-direct",
        what: `从 design-tokens 直连 ${bad.join(" / ")}（改用 measure 的 ${use}）`,
        text: line.trim(),
      });
    }
  });
  return hits;
}

/* ------------------------------------------------------------------ *
 * 六、自证：每条坏输入只许红自己那一条
 * ------------------------------------------------------------------ */

const CASES = [
  // --- placeholder-units ---
  {
    judge: "placeholder-units",
    name: "破折号贴中间点",
    expect: "dash-with-unit",
    input: `        <span>{size ?? "—"} · {name}</span>`,
  },
  {
    // 用「秒」而不是 px / %：`—}px` 与 `—}%` 会同时被 px-readout / pct-readout 抓到，
    // 那是跨判据的真重叠（同一行确实违反两条），不是本条要验的东西。
    judge: "placeholder-units",
    name: "破折号贴中文单位",
    expect: "dash-with-unit",
    input: `        <span>{dur ?? "—"} 秒</span>`,
  },

  // --- px-readout ---
  {
    judge: "px-readout",
    name: "成对尺寸带 px",
    expect: "pair-unit",
    input: `        <span>{w}×{h} px</span>`,
  },
  {
    judge: "px-readout",
    name: "ASCII x 当乘号",
    expect: "ascii-x",
    input: `        <span>{cols}x{rows}</span>`,
  },
  {
    judge: "px-readout",
    name: "像素贴死无空格",
    expect: "glued-px",
    input: `        <span>宽 {n}px</span>`,
  },

  // --- pct-readout ---
  {
    judge: "pct-readout",
    name: "JSX 里手拼百分号",
    expect: "hand-pct",
    input: `        <span>{progress}%</span>`,
  },
  {
    judge: "pct-readout",
    name: "组件里定义同名 pct",
    expect: "local-pct",
    input: `  const pct = (db) => db * 100;`,
  },

  // --- head-line ---
  {
    judge: "head-line",
    name: "标题区第二个文本块",
    expect: "head-lead",
    input: [
      `      <div className="wb-head">`,
      `        <h1>图片压缩</h1>`,
      `        <p>这一行不该在</p>`,
      `      </div>`,
    ].join("\n"),
  },
  {
    judge: "head-line",
    name: "底栏重写空态句",
    expect: "fh-lead",
    input: `        <span className="fh">拖图片进来</span>`,
  },
  {
    judge: "head-line",
    name: "底栏读数粘催促",
    expect: "fh-push",
    input: `        <span className="fh">共 6 张 · 确认预算后点「开始压缩」</span>`,
  },

  // --- measure-imports ---
  {
    judge: "measure-imports",
    name: "组件直连 design-tokens",
    expect: "tokens-direct",
    input: `import { bytes, formatBytes } from "@transmutio/design-tokens";`,
  },
  {
    judge: "measure-imports",
    name: "measure 原样再导出",
    expect: "measure-leak",
    input: `export { formatDuration };`,
    opts: { isMeasure: true },
  },
];

const GOOD_CASES = [
  // --- placeholder-units ---
  { judge: "placeholder-units", name: "整格孤立的破折号", input: `        <span>{size ?? "—"}</span>` },
  { judge: "placeholder-units", name: "注释里的反例", input: `        // 反例：{size ?? "—"}%` },
  // --- px-readout ---
  { judge: "px-readout", name: "成对走 dims()", input: `        <span>{dims(w, h)}</span>` },
  { judge: "px-readout", name: "CSS 值里的 px 豁免", input: "        <div style={{ width: `${n}px` }} />" },
  { judge: "px-readout", name: "注释里的反例", input: "        // 反例：{w}×{h} px" },
  // --- pct-readout ---
  { judge: "pct-readout", name: "走 pctInt()", input: `        <span>{pctInt(progress)}</span>` },
  { judge: "pct-readout", name: "取模运算符不是百分号", input: `  const m = (a + b) % 4;` },
  { judge: "pct-readout", name: "位置函数改名", input: `  const ratioOf = (db) => db * 100;` },
  { judge: "pct-readout", name: "注释里的反例", input: `        // 反例：{progress}%` },
  // --- head-line ---
  {
    judge: "head-line",
    name: "标题区只有一行 + 问号",
    input: [`      <div className="wb-head">`, `        <h1>图片压缩</h1>`, `      </div>`].join("\n"),
  },
  { judge: "head-line", name: "阻断句不是催促", input: `        <span className="fh-stop">改成整数再开始，否则后端会拒单</span>` },
  { judge: "head-line", name: "注释里的反例", input: `        // 以前这里还跟一句「确认预算后点「开始压缩」」` },
  // --- measure-imports ---
  { judge: "measure-imports", name: "从 measure 导入", input: `import { bytes, dur } from "../lib/measure";` },
  { judge: "measure-imports", name: "measure 改名再导出", input: `export { formatDuration as timecode };`, opts: { isMeasure: true } },
];

const JUDGES = {
  "placeholder-units": (text) => judgePlaceholderUnits(text),
  "px-readout": (text) => judgePxReadout(text),
  "pct-readout": (text, opts = {}) => judgePctReadout(text, { isTsx: opts.isTsx ?? true, isFormatter: false }),
  "head-line": (text) => judgeHeadLine(text),
  "measure-imports": (text, opts = {}) => judgeMeasureImports(text, { isMeasure: opts.isMeasure ?? false }),
};

export function selfTest({ only = "" } = {}) {
  const fails = [];
  const pick = (list) => (only ? list.filter((c) => c.judge === only) : list);

  for (const c of pick(CASES)) {
    const hits = JUDGES[c.judge] ? JUDGES[c.judge](c.input, c.opts) : null;
    if (!hits) {
      fails.push(`[${c.judge}] 没有这个判据`);
      continue;
    }
    const rules = hits.map((h) => h.rule);
    // 硬要求：只命中自己那一条。多一条就是判据互相兜住，少一条是判据没抓住。
    if (rules.length !== 1 || rules[0] !== c.expect) {
      fails.push(
        `[${c.judge}] 坏输入「${c.name}」期望只红 ${c.expect}，实际 ${rules.length ? rules.join(" / ") : "全绿"}`,
      );
    }
  }

  for (const c of pick(GOOD_CASES)) {
    const hits = JUDGES[c.judge] ? JUDGES[c.judge](c.input, c.opts) : null;
    if (!hits) continue;
    if (hits.length) {
      fails.push(
        `[${c.judge}] 好输入「${c.name}」不该红，实际命中 ${hits.map((h) => h.rule).join(" / ")}`,
      );
    }
  }

  return { fails, bad: pick(CASES).length, good: pick(GOOD_CASES).length };
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isMain) {
  if (process.argv.includes("--self-test")) {
    const only = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "";
    const { fails, bad, good } = selfTest({ only });
    if (fails.length) {
      console.error(`[readout-rules] 自证不通过：${fails.length} 条`);
      for (const f of fails) console.error(`  - ${f}`);
      process.exit(1);
    }
    console.log(
      `[readout-rules] 自证通过：${bad} 种坏输入各自只红自己那条、${good} 组好输入 0 命中${only ? `（仅 ${only}）` : ""}`,
    );
    process.exit(0);
  }
  console.error("[readout-rules] 这是判据纯函数层，不单独跑源码；要用 --self-test，或由五个 check-*.mjs 调用。");
  process.exit(2);
}
