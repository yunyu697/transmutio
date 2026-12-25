/* 批 N 机侧普查（P-38）：全站「常驻说明」清点
 *
 * 为什么要机侧：静态读源码分不清「常驻铺着的解释」和「随状态出现的告警」，
 * 也确实有过「代码里看着收好了、屏上还摆着一大段」的情况（U-77~U-80 那批）。
 *
 * 定义（写死在这里，避免每次换口径）
 *   常驻说明 = 可见、不在问号气泡里（.help-body / .help 外层都不算）、不是 .note.warn/.danger
 *              （那是随状态出现的告警，必须常驻可见）的文本块，≥ 6 字计入
 *   空态行   = .wb-tip 里那句「怎么把文件弄进来」，单独记：允许存在，但每屏只许一句、≤ 30 字
 *
 * 两段普查
 *   A 26 个方法屏（视频 11 / 音频 6 / 图片 9），空态
 *   B 设置弹窗各分组（左侧分组导航逐页翻）
 *
 * 用法：node design/audit/probe61-notes.mjs [--assert] [--json <文件>] [--shot <png>]
 *   不带 --assert 是普查：逐屏打印读到的块（class + 字数 + 首句），用来定基线
 *   带 --assert 才判红
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const ASSERT = argv.includes("--assert");
const JSON_OUT = argOf("--json");
const SHOT = argOf("--shot");

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(2200);

/** 在一棵子树里数可见的文本块。root 传选择器，shell 传页面上下文。 */
const readBlocks = (rootSel) =>
  page.evaluate((sel) => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const root = document.querySelector(sel);
    if (!root) return { blocks: [], tip: [] };
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return (
        r.width > 2 &&
        r.height > 2 &&
        cs.visibility !== "hidden" &&
        cs.display !== "none" &&
        Number(cs.opacity) > 0.05
      );
    };
    const all = [
      ...root.querySelectorAll(".note, .wb-tip > span, .sub, p, .hint, .field-hint, .sec-note, .cap-note"),
    ];
    const blocks = [];
    const tip = [];
    for (const el of all) {
      if (el.closest(".help")) continue; // 问号按钮与气泡都不算常驻
      if (el.closest(".note.warn") || el.closest(".note.danger")) continue; // 动态状态/告警
      if (!vis(el)) continue;
      const text = clean(el.innerText);
      if (text.length < 6) continue;
      const row = { cls: String(el.className || el.tagName.toLowerCase()), chars: text.length, text: text.slice(0, 60) };
      if (el.closest(".wb-tip")) tip.push(row);
      else blocks.push(row);
    }
    return { blocks, tip };
  }, rootSel);

const readTitle = (sel) => page.$eval(sel, (el) => (el.innerText || "").replace(/\s+/g, " ").trim()).catch(() => "");

/* ---------------- A 段：26 个方法屏 ---------------- */
const scenes = [];
const sections = await page.$$eval(".sidenav .side-group:first-child .grow", (els) => els.map((el) => el.textContent.trim()));
for (const name of sections) {
  await page.evaluate((sectionName) => {
    const btn = [...document.querySelectorAll(".sidenav .side-group:first-child .grow")].find((el) => el.textContent.trim() === sectionName);
    btn?.click();
  }, name);
  await page.waitForTimeout(240);
  const methods = await page.$$eval(".sidenav .side-method", (els) =>
    els.map((el) => ({ title: el.textContent.trim(), todo: Boolean(el.querySelector("em.todo")) })),
  );
  for (const method of methods) {
    if (method.todo) continue;
    await page.evaluate((title) => {
      const btn = [...document.querySelectorAll(".sidenav .side-method")].find((el) => el.textContent.trim() === title);
      btn?.click();
    }, method.title);
    await page.waitForTimeout(280);
    const screenX = await page.evaluate(() => Math.round(window.screenX));
    const { blocks, tip } = await readBlocks(".wb-main");
    const helpCount = await page.$$eval(".wb-head .help", (els) => els.length);
    scenes.push({ section: name, method: method.title, title: await readTitle(".wb-head h1"), helpCount, blocks, tip, screenX });
  }
}

/* ---------------- B 段：设置弹窗 ---------------- */
const panes = [];
await page.click('.ibtn[aria-label="设置"], .ibtn[title="设置"]');
await page.waitForTimeout(420);
const tabs = await page.$$eval(".settings-nav button", (els) => els.map((el, i) => ({ i, label: el.textContent.trim() })));
for (const tab of tabs) {
  await page.evaluate((idx) => {
    const btn = document.querySelectorAll(".settings-nav button")[idx];
    btn?.click();
  }, tab.i);
  await page.waitForTimeout(260);
  const { blocks, tip } = await readBlocks(".settings-pane");
  const helpCount = await page.$$eval(".settings-pane-head .help", (els) => els.length);
  panes.push({ tab: tab.label, title: await readTitle(".settings-pane-title h2"), helpCount, blocks, tip });
}
const settingsClosed = await (async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(220);
  return page.evaluate(() => !document.querySelector(".settings-modal"));
})();

if (SHOT) await page.screenshot({ path: SHOT });

/* ---------------- 输出 ---------------- */
const sum = (rows) => rows.reduce((n, r) => n + r.length, 0);
const aBlocks = sum(scenes.map((s) => s.blocks));
const aChars = scenes.reduce((n, s) => n + s.blocks.reduce((m, x) => m + x.chars, 0), 0);
const bBlocks = sum(panes.map((p) => p.blocks));
const bChars = panes.reduce((n, p) => n + p.blocks.reduce((m, x) => m + x.chars, 0), 0);

console.log(`== A 段 方法屏 ${scenes.length} 屏 ==`);
for (const s of scenes) {
  const blockText = s.blocks.map((x) => `${x.cls}(${x.chars})`).join(" + ") || "—";
  const tipText = s.tip.map((x) => `${x.chars}字`).join(" + ") || "—";
  console.log(`${s.section}/${s.method}｜「${s.title}」问号${s.helpCount}｜常驻 ${s.blocks.length} ${blockText}｜空态 ${s.tip.length} ${tipText}`);
  for (const x of s.blocks) console.log(`    · 常驻 ${x.cls}｜${x.text}`);
  for (const x of s.tip) console.log(`    · 空态 ${x.cls}｜${x.text}`);
}
console.log(`A 合计：常驻 ${aBlocks} 段 / ${aChars} 字；空态行屏数 ${scenes.filter((s) => s.tip.length).length}`);

console.log(`\n== B 段 设置分组 ${panes.length} 页（关闭=${settingsClosed}）==`);
for (const p of panes) {
  const blockText = p.blocks.map((x) => `${x.cls}(${x.chars})`).join(" + ") || "—";
  console.log(`${p.tab}｜「${p.title}」问号${p.helpCount}｜常驻 ${p.blocks.length} ${blockText}`);
  for (const x of p.blocks) console.log(`    · 常驻 ${x.cls}｜${x.text}`);
}
console.log(`B 合计：常驻 ${bBlocks} 段 / ${bChars} 字`);

if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ scenes, panes, settingsClosed }, null, 2), "utf8");

/* ---------------- 判据 ---------------- */
const fails = [];
for (const s of scenes) {
  if (s.blocks.length) fails.push(`[A] ${s.section}/${s.method}：常驻说明 ${s.blocks.length} 段（${s.blocks.map((x) => x.cls).join(",")}）`);
  if (s.tip.length > 1) fails.push(`[A] ${s.section}/${s.method}：空态行 ${s.tip.length} 段，应只有一句`);
  for (const x of s.tip) if (x.chars > 30) fails.push(`[A] ${s.section}/${s.method}：空态行 ${x.chars} 字 > 30`);
  if (!s.title) fails.push(`[A] ${s.section}/${s.method}：没读到标题`);
  if (s.helpCount === 0) fails.push(`[A] ${s.section}/${s.method}：标题区没有问号，解释无处可去`);
}
for (const p of panes) {
  if (p.blocks.length) fails.push(`[B] 设置·${p.tab}：常驻说明 ${p.blocks.length} 段（${p.blocks.map((x) => x.cls).join(",")}）`);
}
if (scenes.length !== 26) fails.push(`[A] 屏数 ${scenes.length} ≠ 26`);
if (!settingsClosed) fails.push(`[B] 设置弹窗 Esc 没关掉`);

if (ASSERT) {
  console.log(`\n${fails.length ? "FAIL" : "PASS"} A ${scenes.length} 屏 + B ${panes.length} 页 · 失败 ${fails.length}`);
  for (const f of fails) console.log(`  ${f}`);
  await b.close();
  process.exit(fails.length ? 1 : 0);
}
await b.close();
