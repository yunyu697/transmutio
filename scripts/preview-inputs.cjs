// 「会进 dist 的输入」的单一出处：探针的 sourceStamps 与 check-preview-inputs 都读这里。
//
// 为什么要有这个文件：这份清单原本手写在 sourceStamps() 里（index.html / package.json /
// 几个 config），漏掉 public/**、package-lock.json 这类真会改变产物的东西。改一张 public
// 里的图，dist 变了但 stamp.ui 不动 → gate 全绿，推上去的界面和任何人看过的都不同。
//
// 规则分两层：
//   一、按目录约定收（这是绝大多数情况）
//     1. src/**             —— 源码，全部
//     2. public/**          —— 静态资源，全部（存在才收）
//     3. index.html         —— 入口
//     4. package.json / package-lock.json —— 依赖与脚本
//     5. 根目录的构建配置：*.config.{ts,js,mjs,cjs}、tsconfig*.json、vite.config.*、postcss/tailwind/eslint
//   二、按真实引用图补（目录约定管不到的地方）
//     从 index.html 的 src/href、src/** 里的 import/from/require/import()/url() 解析相对路径，
//     落在仓库内、又不在 src/public 下的文件一并收进来。典型漏网：把 logo 放 assets/ 再
//     `import "../assets/logo.svg"` —— 它进 dist，却不在上面任何一条约定里，改它依旧假绿。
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
  ["preview-seal.json", "入库的门禁凭据（封印），不进 dist；见 scripts/preview-seal.mjs"],
  ["preview-gates.json", "入库的门禁清单快照（棘轮），不进 dist；见 scripts/check-preview-gates.mjs"],
]);

const SCRIPT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|css|scss)$/i;
const REF_RES = [
  /\bfrom\s+["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\bimport\s+["']([^"']+)["']/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\burl\(\s*["']?([^"')\s]+)["']?\s*\)/g,
];
const HTML_REF_RE = /\b(?:src|href)\s*=\s*["']([^"']+)["']/g;
const EXT_CANDIDATES = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".scss", ".svg", ".png", ".webp", ".woff2"];

/** 把一条引用解析成磁盘上的文件；解析不出返回 null（裸包名、外链、data:、缺文件都算解析不出）。 */
function resolveRef(root, fromFile, spec) {
  const raw = spec.split("?")[0].split("#")[0].trim();
  if (!raw) return null;
  if (/^(https?:|data:|blob:|mailto:|tel:|\/\/)/i.test(raw)) return null;
  if (!raw.startsWith(".") && !raw.startsWith("/")) return null; // 裸包名：node_modules 不归这里管
  const baseDir = raw.startsWith("/") ? root : path.dirname(fromFile);
  const stem = raw.startsWith("/") ? raw.slice(1) : raw;
  for (const ext of EXT_CANDIDATES) {
    const p = path.resolve(baseDir, stem + ext);
    if (!p.startsWith(root + path.sep)) return null; // 出仓库了，不收
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  // 目录引用（如 "./assets"）→ 收目录下的入口文件
  for (const idx of ["index.ts", "index.tsx", "index.js", "index.css"]) {
    const p = path.resolve(baseDir, stem, idx);
    if (p.startsWith(root + path.sep) && fs.existsSync(p)) return p;
  }
  return null;
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
}

/** 按目录约定收的那一层（不含引用图） */
function baseInputs(root) {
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
  return out;
}

/** 相对路径的短名，只用于打印 */
function rel(root, p) {
  return path.relative(root, p).split(path.sep).join("/");
}

/**
 * 引用图补进来的文件（已去重、已排除 baseInputs 里已有的）：返回 [{ file, path, from }]。
 * `from` 是「谁引的」，这样报告里能直接说「assets/logo.svg ← src/components/Header.tsx」。
 */
function externalRefs(root) {
  const base = baseInputs(root);
  const found = new Map();
  const scan = (file) => {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return;
    }
    const isHtml = /\.html$/i.test(file);
    const res = isHtml ? [HTML_REF_RE] : REF_RES;
    for (const re of res) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        const abs = resolveRef(root, file, m[1]);
        if (!abs || base.has(abs) || found.has(abs)) continue;
        if (abs.includes(`${path.sep}node_modules${path.sep}`)) continue; // 第三方包不归这里管
        found.set(abs, { file: rel(root, abs), path: abs, from: rel(root, file) });
      }
    }
  };
  for (const p of base) if (SCRIPT_RE.test(p) || /\.html$/i.test(p)) scan(p);
  return [...found.values()].sort((a, b) => a.file.localeCompare(b.file));
}

/** 会进 dist 的输入（绝对路径，已去重、已排序） */
function uiInputs(root) {
  const out = baseInputs(root);
  for (const r of externalRefs(root)) out.add(r.path);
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

module.exports = { uiInputs, baseInputs, externalRefs, uncoveredInputs, ROOT_CONFIG_RE, EXCLUDED };
