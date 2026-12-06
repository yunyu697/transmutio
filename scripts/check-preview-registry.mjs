/**
 * 预览卡注册表的静态自检（不启浏览器、秒级）：
 *
 *   1. 清单自身：keyLines ⊆ lines、每条关键档位都有 must、must 里的关系断言写得出来
 *   2. 源码里有 data-pv 的卡，清单里必须登记；清单里登记的卡，源码里必须有 data-pv
 *   3. 每张卡至少一条采集行（lines 非空）
 *
 * 它比探针早一步：探针要 190 s 才能发现「新卡没有登记」，这里 0.2 s 就报。
 * 它管不到「登记了但没渲染」「登记的行报告里没有」——那两条只有真跑页面才知道。
 *
 * 用法：node scripts/check-preview-registry.mjs [--json]
 * 退出码：0 通过 / 6 不通过
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// PREVIEW_SELFTEST_ROOT 只给 scripts/selftest-preview-gates.mjs 用：换一个根目录喂假输入，
// 才能证明「检查本身坏掉」也会红（否则它永远对着真仓库说通过）。
const ROOT = process.env.PREVIEW_SELFTEST_ROOT
  ? path.resolve(process.env.PREVIEW_SELFTEST_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = path.join(ROOT, "scripts", "preview-cards.json");
const SRC = path.join(ROOT, "src");
const EXIT = { pass: 0, issues: 6 };
// 机器可读出口：scripts/check-preview-docs.mjs 用它校对 README 里的退出码表
if (process.argv.includes("--exit-codes")) {
  console.log(JSON.stringify({ registry: EXIT }, null, 2));
  process.exit(0);
}

const { loadRegistry, registrySelfIssues } = require("./preview-registry.cjs");

/** 扫源码里的 data-pv，返回 id → 文件:行 */
function cardsInSource(dir) {
  const found = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name.startsWith(".")) continue;
        walk(p);
        continue;
      }
      if (!/\.(tsx|ts|jsx|js)$/.test(e.name)) continue;
      const text = fs.readFileSync(p, "utf8");
      const re = /data-pv="([a-z0-9-]+)"/g;
      let m;
      while ((m = re.exec(text))) {
        const before = text.slice(0, m.index);
        const line = before.split("\n").length;
        if (!found.has(m[1])) found.set(m[1], `${path.relative(ROOT, p)}:${line}`);
      }
    }
  };
  walk(dir);
  return found;
}

/** 收集 src 下所有文本，供「清单声明的命名空间是否真的存在」用（颜色门禁的扫描面靠它落地） */
function allSourceText(dir) {
  const parts = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name.startsWith(".")) continue;
        walk(p);
        continue;
      }
      if (!/\.(tsx|ts|jsx|js|css)$/.test(e.name)) continue;
      parts.push(fs.readFileSync(p, "utf8"));
    }
  };
  walk(dir);
  return parts.join("\n");
}

const reg = loadRegistry(REGISTRY);
const issues = [...registrySelfIssues(reg)];

const declared = Object.keys(reg.cards ?? {});
const inSource = cardsInSource(SRC);
const sourceText = allSourceText(SRC);

for (const [id, where] of inSource) {
  if (!declared.includes(id)) {
    issues.push(`源码里有 data-pv="${id}"（${where}），但清单里没登记：加一张卡要同时写三样——根节点 data-pv、清单登记、至少一条采集行`);
  }
}
for (const id of declared) {
  const card = reg.cards[id];
  if (!inSource.has(id)) {
    issues.push(`清单登记了 ${id}（${card.name}），但源码里找不到 data-pv="${id}"：卡被删了或标记被改掉了`);
  }
  if (!(card.lines ?? []).length) issues.push(`清单登记了 ${id}（${card.name}），但没有采集行：它永远不会被量`);
  for (const p of card.prefixes ?? []) {
    // CSS 里写 .zz-，TSX 里写 className="zz-*"：两种都算这个命名空间存在
    const used = sourceText.includes(`.${p}-`) || sourceText.includes(`"${p}-`) || sourceText.includes(` ${p}-`);
    if (!used) {
      issues.push(`清单声明了 ${id}（${card.name}）用 .${p}- 命名空间，但源码里找不到 .${p}- 或 "${p}- 的类名：前缀写错，或颜色门禁会扫一个空命名空间`);
    }
  }
}
for (const id of declared) {
  for (const line of reg.cards[id].keyLines ?? []) {
    if (!(reg.cards[id].lines ?? []).includes(line)) {
      issues.push(`清单自身：${id} 的关键档位「${line}」不在 lines 里`);
    }
  }
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ cards: declared.length, inSource: inSource.size, issues }, null, 2));
} else if (issues.length) {
  console.error(`预览卡注册表不通过 ${issues.length} 处：`);
  for (const s of issues) console.error(`  ${s}`);
} else {
  const keyLines = declared.reduce((n, id) => n + (reg.cards[id].keyLines ?? []).length, 0);
  const must = declared.reduce((n, id) => n + Object.values(reg.cards[id].must ?? {}).reduce((k, v) => k + v.length, 0), 0);
  console.log(`预览卡注册表通过：${declared.length} 张卡（源码 data-pv ${inSource.size} 个）、${keyLines} 条关键档位、${must} 条 must、清单 v${reg.version}`);
}
process.exit(issues.length ? EXIT.issues : EXIT.pass);
