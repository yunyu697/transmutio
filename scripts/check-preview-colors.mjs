#!/usr/bin/env node
/**
 * 预览卡色源自检：预览命名空间里不许出现「非中性色字面量」。
 *
 * 背景：九张预览卡是分八轮加的，每轮照当时那张卡抄一个颜色，于是同一个语义
 * （提醒 / 阻断 / 通过）在卡与卡之间变成了两个橙、三种红、一个孤儿绿。收敛之后
 * 这些颜色只能来自 :root 的 --pv-warn-* / --pv-danger-* / --pv-ok-*（全部
 * color-mix 自 --ds-color-*），卡片自己只决定几何。
 *
 * 判据（客观、不看人脸色）：
 *   1. 扫描面**由清单派生**：每张卡在 preview-cards.json 里声明 prefixes，
 *      加上公共的 .pv-。硬编码前缀列表曾漏掉 .fm- / .lv- 两个命名空间
 *      （57 条规则的颜色没人看），新卡换个前缀也能整片逃出去。
 *   2. 声明值里的颜色字面量（#hex / rgb() / rgba()）必须是中性灰（r==g==b），
 *      或者落在 ALLOWED 里并写明理由（预览画布底色、时间轴片段底色这类内容色）。
 *   3. 其余一律报错，并指到 file:line + 选择器 + 字面量。
 *
 * 用法：node scripts/check-preview-colors.mjs
 */

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 自证在 selftest-preview-colors.mjs（三条反证，秒级）。这里只做转发：门禁本体没有独立
// 判定逻辑可抽（判据就是「扫 styles.css 找非中性色」），反证只能靠「换一份假 CSS 再跑一遍本体」。
if (process.argv.includes("--self-test")) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = spawnSync(process.execPath, [join(here, "selftest-preview-colors.mjs")], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}

const root = process.env.PREVIEW_SELFTEST_ROOT ? process.env.PREVIEW_SELFTEST_ROOT : process.cwd();
const CSS = join(root, "src", "styles.css");
const CARDS = join(root, "scripts", "preview-cards.json");

function derivePrefixes() {
  const reg = JSON.parse(readFileSync(CARDS, "utf8"));
  const bare = new Set(["pv"]); // 所有预览卡共用 .pv- 基座
  const missing = [];
  for (const [id, card] of Object.entries(reg.cards ?? {})) {
    const ps = card.prefixes ?? [];
    if (!ps.length) missing.push(id);
    for (const p of ps) bare.add(p);
  }
  if (missing.length) {
    console.error(`FAIL 清单里有卡没声明 prefixes：${missing.join(", ")}——颜色门禁不知道要扫哪个命名空间`);
    process.exit(1);
  }
  return { prefixes: [...bare].sort().map((p) => `.${p}-`), cards: Object.keys(reg.cards ?? {}).length };
}

const { prefixes: PREVIEW_PREFIXES, cards: CARD_COUNT } = derivePrefixes();

/** 明确放行的字面量：不是状态色，而是「模拟画面 / 内容」的固定底色。 */
const ALLOWED = new Map([
  ["#0a0c0b", "预览画布底色：模拟视频画面，固定深色不跟皮肤"],
  ["#0d100f", "时间轴底板底色"],
  ["#151a18", "序列缩略图底色"],
  ["#48525f", "时间轴片段底色（内容色，示意轨道上的素材）"],
  ["#2b343e", "时间轴片段底色（渐变另一端）"],
  ["#3d4a46", "时间轴音轨片段底色（内容色）"],
  ["#26302d", "时间轴音轨片段底色（渐变另一端）"],
]);

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\)/g;

function isPreviewSelector(selector) {
  return selector
    .split(",")
    .map((s) => s.trim())
    .some((s) => PREVIEW_PREFIXES.some((p) => s.startsWith(p)));
}

/** 颜色字面量是否中性灰（#rgb / #rrggbb；rgb()/rgba()）。解析不了就当非中性。 */
function isNeutral(literal) {
  const hex = literal.match(/^#([0-9a-fA-F]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return false;
    const [r, g, b] = [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)].map((v) => parseInt(v, 16));
    return r === g && g === b;
  }
  const rgb = literal.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgb) {
    const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map((v) => Math.round(Number(v)));
    return r === g && g === b;
  }
  return false;
}

const lines = readFileSync(CSS, "utf8").split(/\r?\n/);
let selector = "";
let rulesChecked = 0;
const problems = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  // 只在「选择器行」上更新当前块：以 { 结尾、不是 @ 规则、不是属性声明
  if (/\{\s*$/.test(line) && !/^\s*@/.test(line) && !/^\s*--/.test(line) && !/^\s*[a-zA-Z-]+\s*:/.test(line)) {
    const s = line.replace(/\{\s*$/, "").trim();
    if (s) selector = s;
  }
  if (!isPreviewSelector(selector)) continue;
  if (/^\s*(\/\*|\*)/.test(line)) continue;
  const found = line.match(COLOR_RE);
  if (!found) continue;
  rulesChecked += 1;
  for (const literal of found) {
    const key = literal.replace(/\s+/g, "").toLowerCase();
    if (isNeutral(literal)) continue;
    if (ALLOWED.has(key)) continue;
    problems.push({ line: i + 1, selector, literal });
  }
}

console.log(`预览色源自检：${CSS}`);
console.log(`扫描 ${rulesChecked} 条带颜色的预览规则；命名空间取自清单 ${CARD_COUNT} 张卡：${PREVIEW_PREFIXES.join(" ")}`);

if (problems.length === 0) {
  console.log("PASS 预览块内无非中性色字面量；状态色只来自 --pv-warn-* / --pv-danger-* / --pv-ok-*");
  process.exit(0);
}

console.error(`FAIL ${problems.length} 处硬编码状态色，请改用 --pv-* 变量：`);
for (const p of problems) {
  console.error(`  styles.css:${p.line}  ${p.selector}  → ${p.literal}`);
}
console.error("提示：提醒用 var(--pv-warn-line|-fill|-ink)，阻断用 var(--pv-danger-*)，通过用 var(--pv-ok-dot)。");
process.exit(1);
