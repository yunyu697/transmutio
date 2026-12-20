/**
 * 第十七轮验收（三条 open 收口，U-53/U-54/U-55）：
 *   H1 设置→硬件能力：点「展开明细」后，弹窗高度/顶边/摘要位置都不许动（锁高，明细在面板内滚）
 *   H2 明细可达：面板滚到底时最后一条编码器行落在面板内
 *   H3 收起后回到原状：scrollTop 回 0、弹窗高度回到展开前、摘要仍在面板内
 *   D1 抽屉（窄窗）打开后焦点在抽屉里
 *   D2 Tab 20 步 + Shift+Tab 8 步都不许跑出抽屉
 *   D3 三个出口（Esc / 关闭按钮 / 点背板）关闭后，焦点回到打开它的胶囊
 *   C1 任务行配置列（卡片 ≤560 时首列 64px）：色标 17×17 不被裁、字母不被裁、行无横向溢出
 *   C2 极窄列下配置全名有出口：`.tcfg` 的 title/aria-label 带全名（行 title 只有路径）
 * 用法：node design/audit/probe17-a11y2.mjs [--w 1014 --h 650]
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";

const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const FILES = [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"];

const argv = process.argv.slice(2);
const argOf = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? Number(argv[i + 1]) : null;
};
const emuW = argOf("--w");
const emuH = argOf("--h");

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
const out = { viewport: `${emuW ?? "native"}×${emuH ?? "native"}` };

// ============ H：硬件能力展开不许动整张弹窗 ============
await page.evaluate(() => {
  const el = document.querySelector('.sibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(700);
const navIdx = await page.evaluate(() => [...document.querySelectorAll(".settings-nav button")].findIndex((x) => /硬件能力/.test(x.innerText)));
if (navIdx < 0) fails.push("[H0] 设置里找不到「硬件能力」分组");
await page.evaluate((i) => document.querySelectorAll(".settings-nav button")[i]?.click(), navIdx);
await page.waitForTimeout(400);

const snap = () =>
  page.evaluate(() => {
    const m = document.querySelector(".settings-modal");
    const body = document.querySelector(".settings-pane-body");
    const sum = document.querySelector(".cap-sum");
    const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细|收起明细/.test(x.innerText));
    const mr = m?.getBoundingClientRect();
    const br = body?.getBoundingClientRect();
    const sr = sum?.getBoundingClientRect();
    const kr = btn?.getBoundingClientRect();
    return {
      modal: mr ? { top: Math.round(mr.top), h: Math.round(mr.height) } : null,
      scrollTop: body ? Math.round(body.scrollTop) : null,
      scrollH: body?.scrollHeight ?? null,
      clientH: body?.clientHeight ?? null,
      sumTop: sr ? Math.round(sr.top) : null,
      sumInView: sr && br ? sr.top >= br.top - 1 && sr.bottom <= br.bottom + 1 : null,
      btnInView: kr && br ? kr.top >= br.top - 1 && kr.bottom <= br.bottom + 1 : null,
      bodyTop: br ? Math.round(br.top) : null,
      bodyBottom: br ? Math.round(br.bottom) : null,
    };
  });

const before = await snap();
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细/.test(x.innerText));
  btn?.click();
});
await page.waitForTimeout(520);
const opened = await snap();
console.log(`[H] before=${JSON.stringify(before)}`);
console.log(`[H] opened=${JSON.stringify(opened)}`);

const dTop = Math.abs((opened.modal?.top ?? 0) - (before.modal?.top ?? 0));
const dH = Math.abs((opened.modal?.h ?? 0) - (before.modal?.h ?? 0));
const dSum = Math.abs((opened.sumTop ?? 0) - (before.sumTop ?? 0));
if (dTop > 1) fails.push(`[H1] 展开明细后弹窗顶边跳了 ${dTop}px（${before.modal?.top}→${opened.modal?.top}）——点的那颗按钮跟着跑`);
if (dH > 1) fails.push(`[H1] 展开明细后弹窗高度变了 ${dH}px（${before.modal?.h}→${opened.modal?.h}）——应锁高内部滚`);
if (dSum > 1) fails.push(`[H1] 展开明细后摘要块位移 ${dSum}px（${before.sumTop}→${opened.sumTop}）`);
if (!(opened.scrollH > opened.clientH + 20)) fails.push(`[H1] 展开后内容 ${opened.scrollH} 未高于面板 ${opened.clientH}——明细没进内部滚动区`);

// H2：滚到底，最后一条编码器行要在面板内
const reach = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  body.scrollTop = body.scrollHeight;
  const br = body.getBoundingClientRect();
  const rows = [...body.querySelectorAll(".cap-row")];
  const last = rows[rows.length - 1];
  const lr = last?.getBoundingClientRect();
  return {
    rows: rows.length,
    lastBottom: lr ? Math.round(lr.bottom) : null,
    bodyBottom: Math.round(br.bottom),
    scrollTop: Math.round(body.scrollTop),
  };
});
console.log(`[H2] ${JSON.stringify(reach)}`);
if (!reach.rows) fails.push("[H2] 展开后一条明细行都没有");
if (reach.lastBottom !== null && reach.lastBottom > reach.bodyBottom + 1)
  fails.push(`[H2] 滚到底最后一条明细 ${reach.lastBottom} 仍越过面板底 ${reach.bodyBottom}`);

// H3：收起 → 回到原状
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /收起明细/.test(x.innerText));
  btn?.click();
});
await page.waitForTimeout(520);
const closed = await snap();
console.log(`[H3] ${JSON.stringify(closed)}`);
if ((closed.modal?.h ?? 0) !== (before.modal?.h ?? 0)) fails.push(`[H3] 收起后弹窗高度 ${closed.modal?.h}，展开前是 ${before.modal?.h}`);
if (Math.abs((closed.modal?.top ?? 0) - (before.modal?.top ?? 0)) > 1) fails.push(`[H3] 收起后弹窗顶边 ${closed.modal?.top}，展开前 ${before.modal?.top}`);
if (closed.scrollTop !== 0) fails.push(`[H3] 收起后 scrollTop=${closed.scrollTop}（内容变矮应夹回 0）`);
if (!closed.sumInView) fails.push("[H3] 收起后摘要块不在面板可见区内");
// 换组后高度锁必须解除（别的组不该被旧高度绑住）
const groupSwitch = await page.evaluate(async () => {
  const nav = [...document.querySelectorAll(".settings-nav button")];
  nav[0]?.click();
  await new Promise((r) => setTimeout(r, 260));
  const h1 = Math.round(document.querySelector(".settings-modal").getBoundingClientRect().height);
  nav[6]?.click();
  await new Promise((r) => setTimeout(r, 260));
  const h2 = Math.round(document.querySelector(".settings-modal").getBoundingClientRect().height);
  nav[5]?.click();
  await new Promise((r) => setTimeout(r, 260));
  const h3 = Math.round(document.querySelector(".settings-modal").getBoundingClientRect().height);
  return { appearance: h1, diag: h2, preset: h3, inlineHeight: document.querySelector(".settings-modal").style.height || "" };
});
console.log(`[H4] ${JSON.stringify(groupSwitch)}`);
if (groupSwitch.inlineHeight) fails.push(`[H4] 换组后弹窗仍带着内联高度 ${groupSwitch.inlineHeight}——高度锁没解除`);
out.H = { before, opened, closed, reach, groupSwitch };

await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// ============ 队列态：注入文件并起任务 ============
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  el?.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频压缩");
  el?.click();
});
await page.waitForTimeout(500);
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
}, FILES);
await page.waitForTimeout(500);
const started = await page.evaluate(() => {
  const bt = document.querySelector("button.main");
  if (!bt || bt.disabled) return false;
  bt.click();
  return true;
});
await page.waitForTimeout(2600);
const q = await page.evaluate(() => {
  const r = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { w: Math.round(box.width), visible: box.width > 0 && box.height > 0 };
  };
  return { phase: document.querySelector(".body")?.getAttribute("data-phase"), tasks: r(".tasks"), qpill: r(".qpill"), rows: document.querySelectorAll(".trow").length };
});
console.log(`[Q] inject=${JSON.stringify(inj)} started=${started} ${JSON.stringify(q)}`);
if (!inj.rows) fails.push(`[Q0] 文件注入失败：${JSON.stringify(inj)}`);
if (q.phase !== "queue") fails.push(`[Q0] 相位不是 queue 而是 ${q.phase}`);
out.queueState = q;

// ============ C：配置列（内联态，卡片窄 → 64px 首列）============
if (q.tasks?.visible) {
  const c = await page.evaluate(() => {
    const row = document.querySelector(".trow");
    const cfg = row?.querySelector(".tcfg");
    const cd = cfg?.querySelector(".cd");
    const em = cfg?.querySelector("em");
    const card = row?.closest(".tasks-card");
    const dr = cd?.getBoundingClientRect();
    const er = em?.getBoundingClientRect();
    const out = {
      cardW: card ? Math.round(card.getBoundingClientRect().width) : null,
      cols: row ? getComputedStyle(row).gridTemplateColumns : null,
      cdW: dr ? Math.round(dr.width) : null,
      cdH: dr ? Math.round(dr.height) : null,
      letter: cd?.textContent,
      letterClipped: cd ? cd.scrollWidth > cd.clientWidth + 1 || cd.scrollHeight > cd.clientHeight + 1 : null,
      emW: er ? Math.round(er.width) : null,
      rowScroll: row?.scrollWidth,
      rowClient: row?.clientWidth,
      cfgTitle: cfg?.getAttribute("title"),
      cfgAria: cfg?.getAttribute("aria-label"),
      rowTitleHasCfg: /配置/.test(row?.getAttribute("title") || ""),
    };
    // 真长名：把名字换长，看 CSS 截断后全名还在不在出口里
    if (em) {
      const keep = em.textContent;
      em.textContent = "H.265 硬解 10bit";
      out.longEmW = Math.round(em.getBoundingClientRect().width);
      out.longTruncated = em.scrollWidth > em.clientWidth + 1;
      em.textContent = keep;
    }
    return out;
  });
  console.log(`[C] ${JSON.stringify(c)}`);
  if (c.cdW !== 17 || c.cdH !== 17) fails.push(`[C1] 色标 ${c.cdW}×${c.cdH}（应为 17×17）`);
  if (c.letterClipped) fails.push(`[C1] 色标里的字母被裁：${c.letter}`);
  if ((c.rowScroll ?? 0) > (c.rowClient ?? 0) + 1) fails.push(`[C1] 配置标把行撑宽：${c.rowScroll} > ${c.rowClient}`);
  if (!c.cfgTitle || !/配置/.test(c.cfgTitle)) fails.push("[C2] 配置列没有 title —— 极窄列下名字截断后全名无处可查");
  if (c.cfgAria && !/配置/.test(c.cfgAria)) fails.push("[C2] 配置列 aria-label 没带「配置」");
  out.C = c;
} else {
  notes.push("当前是抽屉态，配置列在内联列里量不到（另跑宽窗档）");
}

// ============ D：抽屉焦点 ============
if (!q.tasks?.visible) {
  await page.evaluate(() => {
    const pill = document.querySelector(".qpill");
    pill?.focus();
    pill?.click();
  });
  await page.waitForTimeout(520);
  const d0 = await page.evaluate(() => {
    const drawer = document.querySelector(".tasks-drawer");
    const el = document.activeElement;
    const r = drawer?.getBoundingClientRect();
    return {
      open: !!drawer,
      w: r ? Math.round(r.width) : null,
      rows: drawer?.querySelectorAll(".trow").length ?? 0,
      ariaModal: drawer?.getAttribute("aria-modal"),
      activeInDrawer: !!(drawer && el && drawer.contains(el)),
      active: el ? (el.getAttribute("title") || el.className || el.tagName) : "null",
    };
  });
  console.log(`[D0] ${JSON.stringify(d0)}`);
  if (!d0.open) fails.push("[D0] 点 qpill 没开出抽屉");
  if (!d0.activeInDrawer) fails.push(`[D0] 抽屉开了但焦点还在 ${d0.active}——没搬进来`);
  if (d0.ariaModal !== "true") fails.push(`[D0] 抽屉 aria-modal=${d0.ariaModal}（模态要声明）`);

  const seq = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(55);
    seq.push(await page.evaluate(() => {
      const drawer = document.querySelector(".tasks-drawer");
      const el = document.activeElement;
      return { inside: !!(drawer && el && drawer.contains(el)), sel: el ? (el.getAttribute("title") || (el.className || "").toString().split(" ")[0]) : "null" };
    }));
  }
  const esc1 = seq.filter((s) => !s.inside).length;
  const seq2 = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Shift+Tab");
    await page.waitForTimeout(55);
    seq2.push(await page.evaluate(() => !!(document.querySelector(".tasks-drawer")?.contains(document.activeElement))));
  }
  const esc2 = seq2.filter((v) => !v).length;
  console.log(`[D2] Tab 出逃 ${esc1}/20，Shift+Tab 出逃 ${esc2}/8；前 8 步：${seq.slice(0, 8).map((s) => s.sel).join(" → ")}`);
  if (esc1) fails.push(`[D2] Tab 20 步有 ${esc1} 步跑到抽屉外`);
  if (esc2) fails.push(`[D2] Shift+Tab 8 步有 ${esc2} 步跑到抽屉外`);

  // 出口一：Esc
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  const e1 = await page.evaluate(() => {
    const el = document.activeElement;
    return { closed: !document.querySelector(".tasks-drawer"), isQpill: !!el?.classList?.contains("qpill"), active: el ? (el.className || el.tagName) : "null" };
  });
  console.log(`[D3a] ${JSON.stringify(e1)}`);
  if (!e1.closed) fails.push("[D3] Esc 没关掉抽屉");
  if (!e1.isQpill) fails.push(`[D3] Esc 关闭后焦点在 ${e1.active}（应回到 .qpill）`);

  // 出口二：关闭按钮
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(450);
  await page.evaluate(() => document.querySelector(".tasks-drawer-close")?.click());
  await page.waitForTimeout(450);
  const e2 = await page.evaluate(() => {
    const el = document.activeElement;
    return { closed: !document.querySelector(".tasks-drawer"), isQpill: !!el?.classList?.contains("qpill"), active: el ? (el.className || el.tagName) : "null" };
  });
  console.log(`[D3b] ${JSON.stringify(e2)}`);
  if (!e2.closed) fails.push("[D3] 点关闭按钮没关掉抽屉");
  if (!e2.isQpill) fails.push(`[D3] 关闭按钮关闭后焦点在 ${e2.active}（应回到 .qpill）`);

  // 出口三：点背板
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(450);
  await page.evaluate(() => document.querySelector(".drawer-backdrop")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await page.waitForTimeout(500);
  const e3 = await page.evaluate(() => {
    const el = document.activeElement;
    return { closed: !document.querySelector(".tasks-drawer"), isQpill: !!el?.classList?.contains("qpill"), active: el ? (el.className || el.tagName) : "null" };
  });
  console.log(`[D3c] ${JSON.stringify(e3)}`);
  if (!e3.closed) fails.push("[D3] 点背板没关掉抽屉");
  if (!e3.isQpill) fails.push(`[D3] 点背板关闭后焦点在 ${e3.active}（应回到 .qpill）`);
  out.D = { d0, esc1, esc2, e1, e2, e3 };
} else {
  notes.push("宽窗档任务列是常驻列，不是抽屉——抽屉焦点用例在窄窗档跑");
}

const result = { viewport: out.viewport, notes, total: fails.length, fails };
console.log(JSON.stringify(result, null, 2));
console.log(fails.length ? `FAIL ${fails.length} 条` : "PASS 0 条违例");
process.exit(fails.length ? 1 : 0);
