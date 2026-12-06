// 预览卡注册表：清单加载 + 双向校验。
// 单独成一个模块是为了能脱离浏览器单独验：probe 顶层有副作用，require 进来等于跑整轮。
const fs = require("fs");

/** 注册表结构自检：keyLines 必须是 lines 的子集，每张卡至少一条关键档位。 */
function registrySelfIssues(reg) {
  const issues = [];
  for (const [id, card] of Object.entries(reg.cards ?? {})) {
    const lines = card.lines ?? [];
    const keys = card.keyLines ?? [];
    if (!lines.length) issues.push(`清单自身：${id} 一条 lines 都没有`);
    if (!keys.length) issues.push(`清单自身：${id} 没标关键档位（keyLines），等于这张卡可以整段被删掉而门禁不知道`);
    for (const k of keys) {
      if (!lines.includes(k)) issues.push(`清单自身：${id} 的 keyLines 里有「${k}」，但它不在 lines 里`);
    }
  }
  return issues;
}

/**
 * 双向校验：
 *  1) DOM 里渲染过、清单没登记 —— 新卡偷偷上线；
 *  2) 清单登记了、这一轮没渲染 —— 卡坏了或没走到；
 *  3) 清单要求的关键档位不在报告里 —— 这张卡最该量的状态被删了（比缺普通采集行更严重）；
 *  4) 清单要求的普通采集行不在报告里。
 */
function registryIssues(captures, reg) {
  const declared = Object.keys(reg.cards ?? {});
  const seen = captures["卡片注册"]?.cards;
  const issues = registrySelfIssues(reg);
  if (!seen) return ["报告里没有「卡片注册」这行：探针没装观察器，或上一份报告是旧版探针出的", ...issues];
  for (const id of seen) {
    if (!declared.includes(id)) issues.push(`没登记的预览卡：data-pv="${id}" 渲染过，但 scripts/preview-cards.json 里没有它`);
  }
  for (const id of declared) {
    const card = reg.cards[id];
    if (!seen.includes(id)) issues.push(`登记了但没渲染过：${id}（${card.name}）—— 卡没挂出来，或这一轮没走到它`);
    for (const line of card.keyLines ?? []) {
      if (!(line in captures)) issues.push(`少了关键档位：${id}（${card.name}）必须量到「${line}」，报告里没有`);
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

module.exports = { loadRegistry, registryIssues, registrySelfIssues };
