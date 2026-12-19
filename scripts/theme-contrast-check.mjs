/**
 * 配色对比度校验：把设计令牌里的 palettes 转译后逐一算 WCAG 对比度。
 * 目标：每套配色 × 浅色/深色两种基调下，正文与背景都可读，不出现浅字浅底。
 *   - 主文字 / 背景、卡片 ≥ 7
 *   - 次要文字 / 卡片 ≥ 5
 *   - 弱化文字 / 卡片 ≥ 4.5
 *   - 强调色、成功/警告/错误 / 卡片 ≥ 4.5
 * 用法：node scripts/theme-contrast-check.mjs
 */
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const source = await readFile(path.join(root, "packages/design-tokens/src/index.ts"), "utf8");
// 只做语法转译（去类型 / 枚举），不解析依赖：令牌文件本身无运行时依赖。
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const outDir = path.join(tmpdir(), "transmutio-token-check");
await mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, "tokens.mjs");
await writeFile(outFile, outputText, "utf8");
const { palettes, higColors } = await import(pathToFileURL(outFile).href);
await rm(outFile, { force: true });

function channel(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** 支持 #rgb / #rrggbb / rgba(r,g,b,a)：HIG 皮肤的 kit 色值本身带透明度。 */
function parseColor(value) {
  const text = String(value).trim();
  if (text.startsWith("#")) {
    const raw = text.slice(1);
    const full = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }
  const m = text.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`无法解析颜色：${text}`);
  const parts = m[1].split(",").map((x) => parseFloat(x));
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

function luminance(color) {
  const c = typeof color === "string" ? parseColor(color) : color;
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** 前景若带透明度，先合成到背景上再算，否则 rgba 色会被当成纯色。 */
function ratio(fg, bg) {
  const base = parseColor(bg);
  const top = parseColor(fg);
  const composed =
    top.a >= 0.999
      ? top
      : {
          r: top.r * top.a + base.r * (1 - top.a),
          g: top.g * top.a + base.g * (1 - top.a),
          b: top.b * top.a + base.b * (1 - top.a),
          a: 1,
        };
  const a = luminance(composed);
  const b = luminance(base);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const CHECKS = [
  { key: "fg", against: "bg", min: 7, label: "主文字/页面背景" },
  { key: "fg", against: "surf", min: 7, label: "主文字/卡片" },
  { key: "fg2", against: "surf", min: 5, label: "次要文字/卡片" },
  { key: "fg2", against: "bg", min: 5, label: "次要文字/页面背景" },
  { key: "fg3", against: "surf", min: 4.5, label: "弱化文字/卡片" },
  // 弱化文字会落在三档表面上（卡片 / 卡片-2 / 卡片-3），取最不利的那一档才算数：
  // 旧判据只看 surf，于是 fg3 在 surf3 上只有 4.3~4.4:1 也判绿（U-02 的原形）。
  { key: "fg3", against: "surf2", min: 4.5, label: "弱化文字/卡片-2" },
  { key: "fg3", against: "surf3", min: 4.5, label: "弱化文字/卡片-3" },
  { key: "fg3", against: "bg", min: 4.5, label: "弱化文字/页面背景" },
  { key: "accent", against: "surf", min: 4.5, label: "强调色/卡片" },
  // 强调底上的文字：以前写死 #fff / #04110f，浅强调色（琥珀 #F0AE55）上白字只有 1.9:1。
  { key: "onAccent", against: "accent", min: 4.5, label: "强调底文字/强调色" },
  { key: "ok", against: "surf", min: 4.5, label: "成功色/卡片" },
  { key: "warn", against: "surf", min: 4.5, label: "警告色/卡片" },
  { key: "danger", against: "surf", min: 4.5, label: "错误色/卡片" },
];

// 状态底上的文字：品牌皮肤深色基调用深墨（状态色是亮色），浅色基调用白；
// HIG 皮肤两种基调都是 kit 亮状态色，一律深墨。与 styles.css 的 --ds-color-on-status 对齐。
const ON_STATUS = { "brand/dark": "#0D0D0D", "brand/light": "#FFFFFF", "hig/dark": "#0D0D0D", "hig/light": "#0D0D0D" };

const rows = [];
let failures = 0;
const pushRow = (palette, pair, value, min, colors) => {
  const pass = value >= min;
  if (!pass) failures += 1;
  rows.push({ palette, pair, value: Number(value.toFixed(2)), min, pass, colors });
};

for (const [id, definition] of Object.entries(palettes)) {
  for (const mode of ["dark", "light"]) {
    const colors = definition[mode];
    for (const check of CHECKS) {
      pushRow(
        `${id}/${mode}`,
        check.label,
        ratio(colors[check.key], colors[check.against]),
        check.min,
        `${colors[check.key]} on ${colors[check.against]}`,
      );
    }
    // 状态底上的文字（成功 / 警告 / 错误三块）
    const onStatus = ON_STATUS[`brand/${mode}`];
    for (const key of ["ok", "warn", "danger"]) {
      pushRow(
        `${id}/${mode}`,
        `状态底文字/${key}`,
        ratio(onStatus, colors[key]),
        4.5,
        `${onStatus} on ${colors[key]}`,
      );
    }
  }
}

// HIG 皮肤：色值来自 kit，不走 palettes；文字压在 accent2（= --ds-color-accent-fill）上。
for (const mode of ["dark", "light"]) {
  const colors = higColors[mode];
  pushRow(`hig/${mode}`, "强调底文字/填充底", ratio(colors.onAccent, colors.accent2), 4.5, `${colors.onAccent} on accent2 ${colors.accent2}`);
  for (const key of ["ok", "warn", "danger"]) {
    pushRow(`hig/${mode}`, `状态底文字/${key}`, ratio(ON_STATUS[`hig/${mode}`], colors[key]), 4.5, `${ON_STATUS[`hig/${mode}`]} on ${colors[key]}`);
  }
  // HIG 的弱化文字槽在 styles.css 里被指到可读的那一档（深色→二级文字、浅色→一级文字），
  // 这里校验实际生效的那一对：kit 三级 25% 与浅色二级 50% 黑都过不了 AA。
  const muted = mode === "light" ? colors.fg : colors.fg2;
  pushRow(`hig/${mode}`, "弱化文字槽/card", ratio(muted, colors.surf), 4.5, `${muted} on ${colors.surf}`);
  // 芯片底（.kbd / .tag = surface-3）上的字：styles.css 在 HIG 下把它指到一级文字
  pushRow(`hig/${mode}`, "芯片文字/card-3", ratio(colors.fg, colors.surf3), 4.5, `${colors.fg} on ${colors.surf3}`);
  // 「当文字用的警告色」：HIG 浅色把亮橙换成一级文字，深色仍用 kit 的橙
  const warnInk = mode === "light" ? colors.fg : colors.warn;
  pushRow(`hig/${mode}`, "警告色文字/card", ratio(warnInk, colors.surf), 4.5, `${warnInk} on ${colors.surf}`);
  // 浅色基调的二级文字被提到一级（kit 50% 黑只有 3.98:1）
  if (mode === "light") {
    pushRow("hig/light", "二级文字槽/card", ratio(colors.fg, colors.surf), 4.5, `${colors.fg} on ${colors.surf}`);
  }
}

const width = Math.max(...rows.map((row) => row.palette.length));
for (const row of rows) {
  const flag = row.pass ? "PASS" : "FAIL";
  console.log(
    `${row.palette.padEnd(width)}  ${flag}  ${String(row.value).padStart(5)} / ${row.min}  ${row.pair}  (${row.colors})`,
  );
}
console.log(`\n${rows.filter((row) => row.pass).length} PASS / ${failures} FAIL · ${Object.keys(palettes).length} 套配色 × 2 种亮度 + HIG 皮肤 2 种亮度`);
process.exitCode = failures ? 1 : 0;
