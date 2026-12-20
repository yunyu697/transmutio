/**
 * 第十六轮验收（三条 open 的真身）：
 *   S1 设置弹窗在 1400×880 与 1014×650 两档都要装得下：矩形在视口内，且自身有滚动区
 *   S2 滚动可达：内容高于面板时，滚到底能看到最后一个分组（底边落在面板内）
 *   S3 焦点陷阱：Tab / Shift+Tab 连按 24 次，焦点不许跑到弹窗外面（背景控件/地址栏）
 *   S4 Esc 关闭后，焦点回到触发它的按钮（不是掉到 body）
 *   K1 主界面键盘 Tab 走一遍：每一步焦点都必须可见、在视口内、有可见焦点环；不许连续停在同一处
 *   T1 超长文件名：任务行名字要省略号截断，行自身不许横向溢出，title 里留着全名
 *   T2 超长预设名：预设列表名字要省略号截断，行不许横向溢出
 * 用法：node design/audit/probe16-a11y.mjs [--w 1014 --h 650] [--phase queue]
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const LONG = "这是一个特别特别长的视频文件名用来测试任务行在窄列里到底会不会把别的东西挤出去-2026年终总结素材-最终版-导出版-真最终版-不要再改了.mp4";
const LONG_PATH = MEDIA + LONG;

const argv = process.argv.slice(2);
const argOf = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? Number(argv[i + 1]) : null;
};
const emuW = argOf("--w");
const emuH = argOf("--h");

// 造一个超长文件名的副本（同内容，只换名）
if (!fs.existsSync(LONG_PATH)) fs.copyFileSync(MEDIA + "演示片A.mp4", LONG_PATH);

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
if (emuW && emuH) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", { width: emuW, height: emuH, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(700);
}

const fails = [];
const notes = [];
/* 焦点环可能画在贴边控件的父级上（搜索框的 ring 就在 .searchbox 上，
   见 styles.css「搜索框自身 outline:0，焦点环画在外层 label 上」）。
   所以判「有没有肉眼可见的环」要看元素自己与最近 3 层祖先。 */
const ring = () =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { tag: "BODY" };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const visible = r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0.05;
    let host = el;
    let hasRing = false;
    for (let d = 0; host && d < 4; d++, host = host.parentElement) {
      const s = getComputedStyle(host);
      if ((s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== "none")) {
        hasRing = true;
        break;
      }
    }
    const inView = r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
    const label =
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      (el.innerText || "").trim().split("\n")[0].slice(0, 24) ||
      el.className.toString().slice(0, 30);
    const sel = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.className ? "." + el.className.toString().split(" ")[0] : ""}`;
    return { tag: el.tagName, sel, label, visible, hasRing, inView, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  });

// ---- K1：主界面 Tab 顺序（设置弹窗未打开时）----
await page.evaluate(() => document.activeElement?.blur?.());
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
const k1 = [];
let stuck = 0;
for (let i = 0; i < 30; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(70);
  const st = await ring();
  k1.push(st);
}
console.log(`[K1] 前 12 步：` + k1.slice(0, 12).map((s) => `${s.sel}:${s.label}`).join(" → "));
const badRing = k1.filter((s) => s.tag !== "BODY" && (!s.visible || !s.hasRing));
const offView = k1.filter((s) => s.tag !== "BODY" && !s.inView);
for (let i = 1; i < k1.length; i++) if (k1[i].sel && k1[i].sel === k1[i - 1].sel && k1[i].label === k1[i - 1].label) stuck++;
if (badRing.length) fails.push(`[K1] ${badRing.length} 步焦点不可见或没有焦点环：` + badRing.slice(0, 4).map((s) => `${s.sel}/${s.label} vis=${s.visible} ring=${s.hasRing}`).join("; "));
if (offView.length) fails.push(`[K1] ${offView.length} 步焦点停在视口外：` + offView.slice(0, 3).map((s) => `${s.sel}@${s.x},${s.y}`).join("; "));
if (stuck > 1) fails.push(`[K1] Tab 连续 ${stuck} 次停在同一处（键盘路走到死点）`);

// ---- S1~S4：设置弹窗 ----
const opener = await page.evaluate(() => {
  const el = document.querySelector('.side-foot .sibtn[title="设置"]') || document.querySelector('.sibtn[title="设置"]');
  if (!el) return false;
  el.focus();
  el.click();
  return true;
});
await page.waitForTimeout(700);
if (!opener) fails.push("[S0] 找不到设置入口");

const s1 = await page.evaluate(() => {
  const m = document.querySelector(".settings-modal");
  if (!m) return null;
  const r = m.getBoundingClientRect();
  const body = document.querySelector(".settings-pane-body");
  const br = body.getBoundingClientRect();
  const cs = getComputedStyle(body);
  return {
    vw: innerWidth,
    vh: innerHeight,
    modal: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) },
    body: { h: Math.round(br.height), bottom: Math.round(br.bottom), scrollH: body.scrollHeight, clientH: body.clientHeight, overflowY: cs.overflowY, scrollW: body.scrollWidth, clientW: body.clientWidth },
    groups: [...document.querySelectorAll(".settings-nav button")].map((b) => b.innerText.trim()),
  };
});
console.log(`[S1] ${JSON.stringify(s1)}`);
if (!s1) fails.push("[S1] 设置弹窗没开出来");
if (s1) {
  if (s1.modal.y < -1 || s1.modal.x < -1 || s1.modal.right > s1.vw + 1 || s1.modal.bottom > s1.vh + 1)
    fails.push(`[S1] 弹窗越界：${JSON.stringify(s1.modal)} 视口 ${s1.vw}×${s1.vh}`);
  notes.push(`pane-body overflowY=${s1.body.overflowY} scrollH=${s1.body.scrollH} clientH=${s1.body.clientH}`);
  if (s1.body.scrollH > s1.body.clientH + 1 && s1.body.overflowY !== "auto" && s1.body.overflowY !== "scroll")
    fails.push(`[S1] 内容 ${s1.body.scrollH}px 高于面板 ${s1.body.clientH}px，但 overflowY=${s1.body.overflowY}——滚不动`);
  if (s1.body.scrollW > s1.body.clientW + 1) fails.push(`[S1] 面板横向溢出：${s1.body.scrollW} > ${s1.body.clientW}`);

  // S2 逐组检查：内容超高时滚到底，最后一块必须落在可见区内；任何组都不许把弹窗撑破
  for (let gi = 0; gi < s1.groups.length; gi++) {
    await page.evaluate((i) => document.querySelectorAll(".settings-nav button")[i]?.click(), gi);
    await page.waitForTimeout(260);
    const g = await page.evaluate(() => {
      const bodyEl = document.querySelector(".settings-pane-body");
      const m = document.querySelector(".settings-modal").getBoundingClientRect();
      const before = { scrollH: bodyEl.scrollHeight, clientH: bodyEl.clientHeight };
      bodyEl.scrollTop = bodyEl.scrollHeight;
      const last = bodyEl.lastElementChild;
      const br = bodyEl.getBoundingClientRect();
      const lr = last ? last.getBoundingClientRect() : null;
      const outOfModal = [...bodyEl.querySelectorAll("*")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.bottom > m.bottom + 1 || r.right > m.right + 1 || r.top < m.top - 1 || r.left < m.left - 1);
      }).length;
      return {
        scrollH: before.scrollH,
        clientH: before.clientH,
        scrolled: Math.round(bodyEl.scrollTop),
        lastBottom: lr ? Math.round(lr.bottom) : null,
        bodyBottom: Math.round(br.bottom),
        modalBottom: Math.round(m.bottom),
        outOfModal,
      };
    });
    if (g.scrollH > g.clientH + 1 && g.scrolled === 0) fails.push(`[S2] 第 ${gi + 1} 组内容 ${g.scrollH}>${g.clientH}，但 scrollTop 推不动`);
    if (g.lastBottom !== null && g.lastBottom > g.bodyBottom + 1) fails.push(`[S2] 第 ${gi + 1} 组滚到底最后一块 ${g.lastBottom} 越过面板底 ${g.bodyBottom}`);
    if (g.outOfModal > 0) fails.push(`[S2] 第 ${gi + 1} 组有 ${g.outOfModal} 个元素跑到弹窗外面`);
  }
  notes.push(`逐组滚动检查 ${s1.groups.length} 组完成`);
  // 回到第一组，后续焦点用例从固定起点开始
  await page.evaluate(() => document.querySelectorAll(".settings-nav button")[0]?.click());
  await page.waitForTimeout(260);
}

// S3 焦点陷阱
const s3 = [];
for (let i = 0; i < 24; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(60);
  s3.push(
    await page.evaluate(() => {
      const m = document.querySelector(".settings-modal");
      const el = document.activeElement;
      return {
        inside: !!(m && el && m.contains(el)),
        onBody: el === document.body,
        sel: el ? (el.id ? `#${el.id}` : el.tagName.toLowerCase() + (el.className ? "." + el.className.toString().split(" ")[0] : "")) : "null",
      };
    }),
  );
}
const escaped = s3.filter((s) => !s.inside);
console.log(`[S3] Tab 24 步，跑出弹窗 ${escaped.length} 次：` + escaped.map((s) => s.sel || "BODY").join(","));
if (escaped.length) fails.push(`[S3] 焦点跑到弹窗外面 ${escaped.length} 次（第一次：${escaped[0].sel}）——没有焦点陷阱`);

const s3b = [];
for (let i = 0; i < 8; i++) {
  await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(60);
  s3b.push(await page.evaluate(() => !!(document.querySelector(".settings-modal")?.contains(document.activeElement))));
}
const escapedBack = s3b.filter((v) => !v).length;
if (escapedBack) fails.push(`[S3] Shift+Tab 反向 ${escapedBack} 次跑出弹窗`);

// S4 Esc 关闭 + 焦点归还
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
const s4 = await page.evaluate(() => {
  const open = !!document.querySelector(".settings-modal");
  const el = document.activeElement;
  return {
    closed: !open,
    focus: el ? (el.getAttribute("title") || el.className.toString().split(" ")[0] || el.tagName) : "null",
    onBody: el === document.body,
    isTrigger: !!(el && el.matches?.('.sibtn[title="设置"]')),
  };
});
console.log(`[S4] ${JSON.stringify(s4)}`);
if (!s4.closed) fails.push("[S4] Esc 没关掉设置弹窗");
if (!s4.isTrigger) fails.push(`[S4] 关闭后焦点在 ${s4.focus}（应回到设置按钮）`);

// ---- T1：超长文件名 ----
const inj = await page.evaluate(async (ps) => {
  const t = window.__TAURI_INTERNALS__;
  const files = await t.invoke("probe_files", { paths: ps });
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
  const targets = [];
  const walk = (f, d) => {
    if (!f || d > 90) return;
    if (typeof f.type === "function" && f.memoizedState) {
      let h = f.memoizedState, i = 0;
      while (h && i < 80) {
        const arr = h.memoizedState;
        const isFileArr = Array.isArray(arr) && (arr.length === 0 || (arr[0] && typeof arr[0].path === "string" && typeof arr[0].name === "string" && !("params" in arr[0])));
        if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ hook: i, dispatch: h.queue.dispatch, name: f.type.name || "anon" });
        h = h.next; i++;
      }
    }
    walk(f.child, d + 1); walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  for (const tg of targets) {
    tg.dispatch(files);
    await new Promise((r) => setTimeout(r, 420));
    const rows = document.querySelectorAll(".fl-scroll tbody tr").length;
    if (rows > 0) return { used: `${tg.name}#${tg.hook}`, rows };
    tg.dispatch([]);
    await new Promise((r) => setTimeout(r, 150));
  }
  return { used: null, rows: 0 };
}, [LONG_PATH]);
await page.waitForTimeout(500);
const t1 = await page.evaluate(() => {
  const tr = document.querySelector(".fl-scroll tbody tr");
  if (!tr) return null;
  const cell = tr.querySelector("td.name");
  const nameEl = tr.querySelector(".fl-name");
  const cs = nameEl ? getComputedStyle(nameEl) : null;
  return {
    rowScroll: tr.scrollWidth,
    rowClient: tr.clientWidth,
    nameW: nameEl ? Math.round(nameEl.getBoundingClientRect().width) : null,
    truncated: nameEl ? nameEl.scrollWidth > nameEl.clientWidth + 1 : null,
    ellipsis: cs?.textOverflow,
    nowrap: cs?.whiteSpace,
    title: cell?.getAttribute("title")?.slice(-24) ?? null,
  };
});
console.log(`[T1] inject=${JSON.stringify(inj)} ${JSON.stringify(t1)}`);
if (!t1) fails.push("[T1] 注入后输入清单没有行");
if (t1) {
  if (t1.rowScroll > t1.rowClient + 1) fails.push(`[T1] 超长文件名把行撑宽：scroll ${t1.rowScroll} > client ${t1.rowClient}`);
  if (t1.ellipsis !== "ellipsis") fails.push(`[T1] 文件名没走省略号（text-overflow=${t1.ellipsis}）`);
  if (!t1.title) fails.push("[T1] 行 title 没留全名");
}

// ---- T2：超长预设名（直接改写文案，只量 CSS 截断）----
const t2 = await page.evaluate(() => {
  // 两套预设入口：面板顶栏的 .preset-name，与参数栏里的 .ps .pn（PresetBlock）
  const el = document.querySelector(".preset-name") || document.querySelector(".ps .pn");
  if (!el) return null;
  const before = el.textContent;
  el.textContent = "超长预设名测试-4K高码率保画质-批量压缩-最终命名规则-不要再改-2026年终版";
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const parent = el.closest(".ps, .pbar, .preset-row") || el.parentElement;
  const out = {
    which: el.className,
    w: Math.round(r.width),
    scrollW: el.scrollWidth,
    clientW: el.clientWidth,
    truncated: el.scrollWidth > el.clientWidth + 1,
    ellipsis: cs.textOverflow,
    nowrap: cs.whiteSpace,
    parentScroll: parent.scrollWidth,
    parentClient: parent.clientWidth,
  };
  el.textContent = before;
  return out;
});
console.log(`[T2] ${JSON.stringify(t2)}`);
if (!t2) notes.push("当前面板没有预设列表，T2 未覆盖");
if (t2) {
  if (t2.ellipsis !== "ellipsis") fails.push(`[T2] 预设名没走省略号（text-overflow=${t2.ellipsis}）`);
  if (t2.parentScroll > t2.parentClient + 1) fails.push(`[T2] 超长预设名把行撑宽：${t2.parentScroll} > ${t2.parentClient}`);
}

// 收尾：清掉注入的长名文件，别留在清单里
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button, .linkbtn")].find((e) => /清空|移除全部/.test(e.innerText || ""));
  if (el) el.click();
});
await page.waitForTimeout(500);

const out = { viewport: `${emuW ?? "native"}×${emuH ?? "native"}`, notes, total: fails.length, fails };
console.log(JSON.stringify(out, null, 2));
console.log(fails.length ? `FAIL ${fails.length} 条` : "PASS 0 条违例");
process.exit(fails.length ? 1 : 0);
