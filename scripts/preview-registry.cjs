// 预览卡注册表：清单加载 + 双向校验。
// 单独成一个模块是为了能脱离浏览器单独验：probe 顶层有副作用，require 进来等于跑整轮。
const fs = require("fs");
const path = require("path");

const getPath = (obj, p) => p.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);

/** 有值：存在、不是 null、不是空串、不是 NaN。空数组 / 空对象算「有」，但加了 `!` 就不算。 */
function hasValue(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === "number") return !Number.isNaN(v);
  if (typeof v === "string") return v.trim().length > 0;
  return true;
}
function nonEmpty(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object" && v) return Object.keys(v).length > 0;
  return hasValue(v);
}

/**
 * must 里的一条「关系断言」：`a≈b`（数值相等，容差 1）、`a=b` / `a>=b` / `a<=b` / `a>b` / `a<b`。
 * 两边都可以是点号路径（数组下标也走点号，如 `cells.length`），右边也可以是数字或 true/false。
 * 之所以要它：只查字段在不在，`padLeft:239 / padRight:600` 也算「量到了」——几何已经不成立了，门禁却全绿。
 */
const OPS = ["≈", ">=", "<=", "=", ">", "<"];
function parseExpr(raw) {
  for (const op of OPS) {
    const at = raw.indexOf(op);
    if (at > 0 && at < raw.length - op.length) return { left: raw.slice(0, at).trim(), op, right: raw.slice(at + op.length).trim() };
  }
  return null;
}
function literal(text) {
  if (text === "true") return { ok: true, value: true };
  if (text === "false") return { ok: true, value: false };
  if (/^-?\d+(\.\d+)?$/.test(text)) return { ok: true, value: Number(text) };
  // 字符串字面量必须带引号：`ngRole="warn"`。不带引号的按路径解析，否则 `a=b` 里 b 是人名还是路径说不清。
  const quoted = text.match(/^"([^"]*)"$/) || text.match(/^'([^']*)'$/);
  if (quoted) return { ok: true, value: quoted[1] };
  return { ok: false };
}
function evalExpr(expr, payload) {
  const { left, op, right } = expr;
  const lv = getPath(payload, left);
  const asLit = literal(right);
  const rv = asLit.ok ? asLit.value : getPath(payload, right);
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (op === "≈" || (op !== "=" && typeof rv !== "boolean")) {
    const a = num(lv);
    const b = num(rv);
    if (a === null || b === null) return { ok: false, detail: `两边都要是数（${left}=${JSON.stringify(lv)} / ${right}=${JSON.stringify(rv)}）` };
    const pass = op === "≈" ? Math.abs(a - b) <= 1 : op === ">=" ? a >= b : op === "<=" ? a <= b : op === ">" ? a > b : a < b;
    return { ok: pass, detail: `${left}=${a} / ${right}=${b}` };
  }
  const pass = op === "=" && lv === rv;
  return { ok: pass, detail: `${left}=${JSON.stringify(lv)} / ${right}=${JSON.stringify(rv)}` };
}

/** 注册表结构自检：keyLines ⊆ lines；每条关键档位都要写 must，且 must 里的名不能是空。 */
function registrySelfIssues(reg) {
  const issues = [];
  for (const [id, card] of Object.entries(reg.cards ?? {})) {
    const lines = card.lines ?? [];
    const keys = card.keyLines ?? [];
    const must = card.must ?? {};
    const prefixes = card.prefixes ?? [];
    // 颜色门禁的扫描面按这张清单派生：卡不声明命名空间，等于它的颜色没人看。
    if (!prefixes.length) {
      issues.push(`清单自身：${id} 没声明 prefixes（颜色门禁按它决定扫哪个命名空间，不写就等于这张卡的颜色不受检）`);
    }
    for (const p of prefixes) {
      if (!/^[a-z][a-z0-9]*$/.test(p)) issues.push(`清单自身：${id} 的 prefix「${p}」不是小写字母开头的裸名（写成 "sq"，不要带点或短横）`);
    }
    if (!lines.length) issues.push(`清单自身：${id} 一条 lines 都没有`);
    if (!keys.length) issues.push(`清单自身：${id} 没标关键档位（keyLines），等于这张卡可以整段被删掉而门禁不知道`);
    for (const k of keys) {
      if (!lines.includes(k)) issues.push(`清单自身：${id} 的 keyLines 里有「${k}」，但它不在 lines 里`);
      const fields = must[k];
      if (!fields || !fields.length) issues.push(`清单自身：${id} 的关键档位「${k}」没写 must，等于只要求这行存在、不要求量到东西`);
      for (const f of fields ?? []) {
        if (!f.replace(/!$/, "").trim()) issues.push(`清单自身：${id} 的关键档位「${k}」有空的 must 字段名`);
        if (/[≈<>=]/.test(f) && !parseExpr(f)) issues.push(`清单自身：${id} 的关键档位「${k}」的关系断言写坏了：「${f}」`);
      }
    }
    for (const k of Object.keys(must)) {
      if (!keys.includes(k)) issues.push(`清单自身：${id} 的 must 里写了「${k}」，但它不在 keyLines 里`);
    }
  }
  return issues;
}

/**
 * 双向校验：
 *  1) DOM 里渲染过、清单没登记 —— 新卡偷偷上线；
 *  2) 清单登记了、这一轮没渲染 —— 卡坏了或没走到；
 *  3) 关键档位缺行，或行在但 must 里的字段被删空 —— 量过 ≠ 量到位；
 *  4) 普通采集行缺失。
 */
function registryIssues(captures, reg, opts = {}) {
  const declared = Object.keys(reg.cards ?? {});
  const seen = captures["卡片注册"]?.cards;
  const issues = registrySelfIssues(reg);
  if (!seen) return ["报告里没有「卡片注册」这行：探针没装观察器，或上一份报告是旧版探针出的", ...issues];
  for (const id of seen) {
    if (!declared.includes(id)) issues.push(`没登记的预览卡：data-pv="${id}" 渲染过，但 scripts/preview-cards.json 里没有它`);
  }
  // coverage=false：这一段只负责切皮肤，不走全部方法，卡覆盖与关键档位交给 default 段判。
  if (opts.coverage === false) return issues;
  for (const id of declared) {
    const card = reg.cards[id];
    if (!seen.includes(id)) issues.push(`登记了但没渲染过：${id}（${card.name}）—— 卡没挂出来，或这一轮没走到它`);
    for (const line of card.keyLines ?? []) {
      const payload = captures[line];
      if (!payload) {
        issues.push(`少了关键档位：${id}（${card.name}）必须量到「${line}」，报告里没有`);
        continue;
      }
      for (const raw of card.must?.[line] ?? []) {
        const expr = parseExpr(raw);
        if (expr) {
          const r = evalExpr(expr, payload);
          if (!r.ok) {
            issues.push(`关键档位关系不成立：${id}（${card.name}）的「${line}」${raw} —— ${r.detail}`);
          }
          continue;
        }
        const wantNonEmpty = raw.endsWith("!");
        const field = wantNonEmpty ? raw.slice(0, -1) : raw;
        const value = getPath(payload, field);
        const ok = wantNonEmpty ? nonEmpty(value) : hasValue(value);
        if (!ok) {
          issues.push(
            `关键档位量不到东西：${id}（${card.name}）的「${line}」少了 ${field}${wantNonEmpty ? "（要求非空）" : ""}——这行还在，但该量的数没了`,
          );
        }
      }
    }
    for (const line of card.lines ?? []) {
      if (!(line in captures)) issues.push(`缺采集行：${id}（${card.name}）要求「${line}」，报告里没有`);
    }
  }
  return issues;
}

function loadRegistry(file) {
  if (!fs.existsSync(file)) throw new Error(`注册表缺失：${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** 判据文件的最大 mtime：报告只证明「量过」，还得分清「按哪把尺子量的」。 */
function judgeStamp(scriptsDir) {
  let max = 0;
  for (const e of fs.readdirSync(scriptsDir, { withFileTypes: true })) {
    if (!e.isFile() || !/^preview-.*\.(cjs|mjs|json)$/.test(e.name)) continue;
    // 基线不是尺子，是「量出来的期望」。它由 --update / --accept 写；算进判据的话，
    // 刷新基线那一刻就把 judgeStamp 顶旧，刚刚重测出来的报告也会被判成「按旧判据判的」。
    if (e.name === "preview-probe.expect.json") continue;
    max = Math.max(max, Math.floor(fs.statSync(path.join(scriptsDir, e.name)).mtimeMs));
  }
  return max;
}

/**
 * 结构戳要记「当时用的哪把尺子」：结构比对拿基线里的行名清单当期望，
 * 所以基线也算尺子的一部分。只记 dist mtime 的话，改完探针不重跑，
 * 旧戳照样通过——那一版 dist 从没按新行名清单比过。
 */
/**
 * 内容哈希一律先把 CRLF 归一成 LF 再算。
 * 封印要拿到别的机器上比，而 Windows 的 core.autocrlf=true 检出会把仓库里的 LF 写成 CRLF：
 * 同一份代码，本机是 LF、同事克隆出来是 CRLF，哈希就不同——门禁会在别人机器上假红
 * （实测：干净克隆的 --portable 直接 13，还点了 54 个「输入内容变了」）。
 * 换行符是检出的产物，不是代码的内容，不该进哈希。
 */
function normalizeEol(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return b.toString("binary").replace(/\r\n/g, "\n");
}

function sha256Text(buf) {
  const crypto = require("crypto");
  return crypto.createHash("sha256").update(normalizeEol(buf), "binary").digest("hex");
}

/**
 * dist 的内容指纹：index.html 与 assets 下每个文件的相对路径 + 内容一起算（16 位）。
 * 为什么不只比 mtime：`tauri build` 的 beforeBuildCommand 会重跑一次 vite build，
 * 把 dist 整个重写一遍——内容一模一样、mtime 全新。按 mtime 比就把「同一份前端」
 * 判成「戳作废」，逼人白跑四分钟结构比对（第十三轮 push 就是被这条假红拦下的）。
 * 内容真变（改源码、换依赖）时指纹必然变，照样作废。
 */
function distFingerprint(dir) {
  const crypto = require("crypto");
  const files = [];
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else files.push(full);
    }
  })(dir);
  if (!files.length) return null;
  const h = crypto.createHash("sha256");
  for (const f of files.sort()) {
    h.update(path.relative(dir, f).replace(/\\/g, "/"));
    h.update("\0");
    h.update(normalizeEol(fs.readFileSync(f)), "binary");
  }
  return h.digest("hex").slice(0, 16);
}

function yardstickHash(files) {
  const crypto = require("crypto");
  const h = crypto.createHash("sha256");
  for (const f of [...files].sort()) {
    h.update(path.basename(f));
    h.update(fs.existsSync(f) ? normalizeEol(fs.readFileSync(f)) : "missing", "binary");
  }
  return h.digest("hex").slice(0, 16);
}

module.exports = { loadRegistry, registryIssues, registrySelfIssues, judgeStamp, yardstickHash, distFingerprint, normalizeEol, sha256Text };
