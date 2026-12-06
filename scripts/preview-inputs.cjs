// 「会进 dist 的输入」的单一出处：探针的 sourceStamps 与 check-preview-inputs 都读这里。
//
// 为什么要有这个文件：这份清单原本手写在 sourceStamps() 里（index.html / package.json /
// 几个 config），漏掉 public/**、package-lock.json 这类真会改变产物的东西。改一张 public
// 里的图，dist 变了但 stamp.ui 不动 → gate 全绿，推上去的界面和任何人看过的都不同。
//
// 规则：按「文件会怎么进 dist」来派生，而不是按当时记得住的名字来枚举。
//   1. src/**             —— 源码，全部
//   2. public/**          —— 静态资源，全部（存在才收）
//   3. index.html         —— 入口
//   4. package.json / package-lock.json —— 依赖与脚本
//   5. 根目录的构建配置：*.config.{ts,js,mjs,cjs}、tsconfig*.json、vite.config.*、postcss/tailwind/eslint
// 不进来的是 src-tauri（Rust 侧不打进 dist）、tests、scripts、samples、日志与文档。
const fs = require("fs");
const path = require("path");

const ROOT_FILES = ["index.html", "package.json", "package-lock.json"];
const ROOT_CONFIG_RE = /^(vite|postcss|tailwind|eslint|tsup|rollup|webpack)\.config\.(ts|js|mjs|cjs)$|^tsconfig.*\.json$/;

/** 「看着像构建输入」的扩展名：根目录出现这类文件却没被收进来，就要显式说清为什么。 */
const BUILDISH_RE = /\.(ts|tsx|js|jsx|mjs|cjs|json|html|css|scss|svg|png|jpg|jpeg|webp|avif|woff2?|ttf|otf)$/i;

/** 已知不进 dist 的根文件：写清理由，别让人以后靠猜。 */
const EXCLUDED = new Map([
  ["package.json.bak", "编辑器备份文件"],
]);

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
}

/** 会进 dist 的输入（绝对路径，已去重） */
function uiInputs(root) {
  const out = new Set();
  const collected = [];
  walk(path.join(root, "src"), collected);
  walk(path.join(root, "public"), collected);
  for (const p of collected) out.add(p);
  for (const f of ROOT_FILES) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) out.add(p);
  }
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    if (e.name.startsWith(".")) continue;
    if (ROOT_CONFIG_RE.test(e.name)) out.add(path.join(root, e.name));
  }
  return [...out].sort();
}

/** 根目录里「像构建输入却没被收进来」的文件：返回 [{ file, why }] */
function uncoveredInputs(root) {
  const covered = new Set(uiInputs(root));
  const out = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isFile() || e.name.startsWith(".")) continue;
    const p = path.join(root, e.name);
    if (covered.has(p)) continue;
    if (!BUILDISH_RE.test(e.name)) continue; // 日志 / md / license 本来就不进 dist
    if (EXCLUDED.has(e.name)) continue;
    out.push({ file: e.name, why: "看着像构建输入，但不在 uiInputs 里：要么加进规则，要么在 EXCLUDED 里写清为什么不进 dist" });
  }
  return out;
}

module.exports = { uiInputs, uncoveredInputs, ROOT_CONFIG_RE, EXCLUDED };
