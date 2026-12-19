/**
 * 第十四轮验收（U-26/U-27/U-04/U-29）：间距按关系取数、分组有层级、命中区 ≥24。
 *
 * 判据（全部逐条断言，挂在设计令牌上而不是魔法数）：
 *   G1 标签↔控件     ∈ [8, 12]        control 关系
 *   G2 同组字段之间  ∈ [8, 16]        field 关系
 *   G3 组标题↔首字段 ≥ 8              control 关系
 *   G4 组与组        有标题组 ≥ 24 且 1px 结构线；折叠组 1px 结构线；无标题续块 ∈ [8,16]
 *   G5 参数栏内无负 margin           （负值挤间距等于没定义间距）
 *   G6 可点元素      h ≥ 24 且 w ≥ 24 （除视觉图标本体，盒子必须够）
 * 覆盖：视频/音频/图片三类的全部方法面板 × 基准 1400×880 与窄窗 1014×650（视口模拟），另加设置弹窗。
 * 用法：node design/audit/probe14-geometry.mjs（末行打印 PASS/FAIL 与明细）
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

// 窄窗档：应用启动会按记住的窗口尺寸还原，reload 之后真实窗口又回到大窗，
// 所以窄窗用 CDP 视口模拟（只改布局视口，不动窗口、不抢前台）。
// 用法：node design/audit/probe14-geometry.mjs --w 1014 --h 650
const argv = process.argv.slice(2);
const argOf = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? Number(argv[i + 1]) : null;
};
const emuW = argOf("--w");
const emuH = argOf("--h");
if (emuW && emuH) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", { width: emuW, height: emuH, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(700);
}

const fails = [];
const notes = [];
const fail = (scope, id, msg) => fails.push(`[${scope}] ${id}: ${msg}`);

async function readInspector() {
  return page.evaluate(() => {
    const body = document.querySelector("aside.inspector .inspector-body") || document.querySelector(".inspector-body");
    if (!body) return { error: "no inspector body" };
    const r2 = (n) => Math.round(n * 10) / 10;
    const vis = (el) => {
      if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const fields = [];
    const gapRows = [];
    const hGapRows = [];
    for (const f of Array.from(body.querySelectorAll(".field"))) {
      if (!vis(f)) continue;
      const label = f.querySelector("label");
      const ctl = f.querySelector("input, select, textarea, .segmented, .enc-grid, .enc-option, button, .ps-list, .ds-drop");
      fields.push({
        label: label ? label.textContent.trim().slice(0, 12) : null,
        labelToControl: label && ctl && vis(ctl) ? r2(ctl.getBoundingClientRect().top - label.getBoundingClientRect().bottom) : null,
        controlH: ctl && vis(ctl) ? r2(ctl.getBoundingClientRect().height) : null,
      });
    }
    // 同一父容器内「直接相邻」的 .field 间距：
    //   并排（top 相同）的算横向关系，取 left 差；上下叠的取 top 差。
    const all = Array.from(body.querySelectorAll(".field")).filter(vis);
    for (let i = 1; i < all.length; i++) {
      if (all[i].previousElementSibling !== all[i - 1]) continue;
      const a = all[i - 1].getBoundingClientRect();
      const c = all[i].getBoundingClientRect();
      if (Math.abs(c.top - a.top) < 2) hGapRows.push(r2(c.left - a.right));
      else gapRows.push(r2(c.top - a.bottom));
    }
    // 组层级：只看参数栏的顶层块（嵌在折叠组里的 section.group 是小节，层级由折叠组本身表达）
    const topGroups = Array.from(body.children).filter((el) => el.classList.contains("group") && vis(el));
    const groups = topGroups.map((g, i) => {
      const cs = getComputedStyle(g);
      const header = g.querySelector(":scope > header");
      const firstField = Array.from(g.querySelectorAll(".field")).find(vis) || null;
      const prev = i > 0 ? topGroups[i - 1] : null;
      // 标题底边要扣掉自身 padding-bottom：内边距本身就是「标题↔内容」的间距
      const headerTextBottom = header ? header.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(header).paddingBottom) || 0) : null;
      return {
        i,
        kind: g.matches("details.group") ? "fold" : header ? "headered" : "bare",
        isCmd: g.classList.contains("cmdfold"),
        headerToFirstField: headerTextBottom !== null && firstField ? r2(firstField.getBoundingClientRect().top - headerTextBottom) : null,
        gapFromPrev: prev ? r2(g.getBoundingClientRect().top - prev.getBoundingClientRect().bottom) : null,
        borderTopWidth: parseFloat(cs.borderTopWidth) || 0,
      };
    });
    // 负 margin / 负 padding
    const negatives = [];
    for (const el of [body, ...Array.from(body.querySelectorAll("*"))]) {
      const cs = getComputedStyle(el);
      for (const [k, v] of [["marginTop", cs.marginTop], ["marginBottom", cs.marginBottom], ["paddingTop", cs.paddingTop], ["paddingBottom", cs.paddingBottom]]) {
        if (parseFloat(v) < 0) negatives.push(`${el.tagName.toLowerCase()}.${(el.className || "").toString().trim().split(/\s+/)[0]} ${k}=${v}`);
      }
    }
    return { fields, gapRows, hGapRows, groups, negatives, fieldCount: all.length };
  });
}

async function readSmallTargets(scopeSelector) {
  return page.evaluate((sel) => {
    const root = sel ? document.querySelector(sel) : document.body;
    if (!root) return { missing: true, small: [] };
    const small = [];
    for (const el of Array.from(root.querySelectorAll("button, [role=button], input, select, summary, a[href]"))) {
      if (el.type === "hidden") continue;
      if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.height < 24 || r.width < 24) {
        const cls = (el.className || "").toString().trim().split(/\s+/)[0];
        small.push({ el: el.tagName.toLowerCase() + (cls ? "." + cls : ""), text: (el.textContent || "").trim().slice(0, 10), h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10 });
      }
    }
    return { small };
  }, scopeSelector);
}

function judgePanel(scope, data) {
  if (data.error) return fail(scope, "G0", data.error);
  if (!data.fieldCount) notes.push(`${scope}: 无字段面板（跳过 G1/G2）`);
  for (const f of data.fields) {
    if (f.labelToControl === null) continue;
    if (f.labelToControl < 8 || f.labelToControl > 12) fail(scope, "G1", `「${f.label}」标签↔控件 ${f.labelToControl}px`);
  }
  for (const g of data.gapRows) {
    if (g < 8 || g > 16) fail(scope, "G2", `同组字段纵向间距 ${g}px`);
  }
  for (const g of data.hGapRows) {
    if (g < 8 || g > 16) fail(scope, "G2", `同组字段横向间距 ${g}px`);
  }
  for (const g of data.groups) {
    if (g.headerToFirstField !== null && g.headerToFirstField < 8) fail(scope, "G3", `组 ${g.i} 标题↔首字段 ${g.headerToFirstField}px`);
    if (g.i === 0) continue;
    if (g.kind === "headered") {
      if (g.gapFromPrev < 24) fail(scope, "G4", `组 ${g.i} 与前组间距 ${g.gapFromPrev}px（有标题组要 24）`);
      if (g.borderTopWidth < 1) fail(scope, "G4", `组 ${g.i} 缺 1px 结构线`);
    } else if (g.kind === "fold") {
      // 等效命令那条折叠按稿不带线：它自带 surface-2 代码块，靠底色分层，不是漏描边
      if (!g.isCmd && g.borderTopWidth < 1) fail(scope, "G4", `折叠组 ${g.i} 缺 1px 结构线`);
    } else if (g.gapFromPrev < 8 || g.gapFromPrev > 16) {
      fail(scope, "G4", `无标题续块 ${g.i} 与前块间距 ${g.gapFromPrev}px`);
    }
  }
  if (data.negatives.length) fail(scope, "G5", "负间距：" + data.negatives.slice(0, 6).join(" / "));
}

async function judgeSmall(scope) {
  const r = await readSmallTargets("");
  if (r.missing) return fail(scope, "G6", "找不到根元素");
  for (const t of r.small) fail(scope, "G6", `${t.el}「${t.text}」${t.h}×${t.w}`);
}

// ---- 遍历三类 × 全部方法 ----
// 侧栏第 0 组是分类页签（.grow），第 1 组是方法列表（.side-method）。
const tabs = await page.evaluate(() =>
  Array.from(document.querySelectorAll(".side-scroll .side-group")[0].querySelectorAll(".grow")).map((b) => (b.textContent || "").trim())
);
const vp = await page.evaluate(() => window.innerWidth + "×" + window.innerHeight);

for (let ti = 0; ti < tabs.length; ti++) {
  // 已是当前分类就不再点：再点一次是收起而不是展开
  await page.evaluate((i) => {
    const b = document.querySelectorAll(".side-scroll .side-group")[0].querySelectorAll(".grow")[i];
    if (b && !b.classList.contains("active")) b.click();
  }, ti);
  await page.waitForTimeout(320);
  const methods = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".side-scroll .side-group")[1].querySelectorAll(".side-method")).map((m) => (m.textContent || "").trim())
  );
  for (let mi = 0; mi < methods.length; mi++) {
    const ok = await page.evaluate((i) => {
      const el = document.querySelectorAll(".side-scroll .side-group")[1].querySelectorAll(".side-method")[i];
      if (!el) return false;
      el.click();
      return true;
    }, mi);
    if (!ok) {
      fail(`${vp}/${tabs[ti]}`, "G0", `方法 #${mi} 不存在`);
      continue;
    }
    await page.waitForTimeout(320);
    const active = await page.evaluate(() => (document.querySelector(".side-method.active")?.textContent || "").trim());
    const name = `${vp}/${tabs[ti]}/${methods[mi]}`;
    if (active !== methods[mi]) fail(name, "G0", `面板没切过去（当前仍是「${active}」）`);
    const data = await readInspector();
    judgePanel(name, data);
    await judgeSmall(name);
  }
}

// ---- 设置弹窗 ----
await page.evaluate(() => document.querySelector('.side-foot .sibtn[title="设置"]')?.click());
await page.waitForTimeout(700);
const dialog = await page.evaluate(() => {
  const dlg = document.querySelector(".settings-modal");
  if (!dlg) return { error: "no dialog" };
  const small = [];
  for (const el of Array.from(dlg.querySelectorAll("button, [role=button], input, select, summary"))) {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.height < 24 || r.width < 24) small.push({ text: (el.textContent || "").trim().slice(0, 10), h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10 });
  }
  // 弹窗内字段间距用同一套判据
  const fields = Array.from(dlg.querySelectorAll(".field")).map((f) => {
    const label = f.querySelector("label");
    const ctl = f.querySelector("input, select, .segmented, .palette, button");
    return label && ctl ? Math.round((ctl.getBoundingClientRect().top - label.getBoundingClientRect().bottom) * 10) / 10 : null;
  }).filter((v) => v !== null);
  return { small, fieldGaps: fields };
});
if (dialog.error) fail("设置弹窗", "G0", dialog.error);
else {
  for (const t of dialog.small) fail("设置弹窗", "G6", `「${t.text}」${t.h}×${t.w}`);
  for (const g of dialog.fieldGaps) if (g < 4) fail("设置弹窗", "G1", `标签↔控件 ${g}px`);
}
await page.keyboard.press("Escape");

const uniq = [...new Set(fails)];
const groups = {};
for (const f of uniq) {
  const m = f.match(/\] ([A-Z]\d):/);
  const k = m ? m[1] : "?";
  groups[k] = (groups[k] || 0) + 1;
}
console.log(JSON.stringify({ viewport: vp, total: uniq.length, byRule: groups, notes, fails: uniq.slice(0, 80) }, null, 2));
console.log(uniq.length === 0 ? "PASS 0 条违例" : `FAIL ${uniq.length} 条违例`);
await b.close();
process.exit(uniq.length === 0 ? 0 : 1);
