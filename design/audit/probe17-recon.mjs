/**
 * 第十七轮取证（三条 open 的真身，只量不改）：
 *   H1 设置→硬件能力：展开明细前后的滚动位置、按钮与摘要块相对面板的位置
 *   H2 展开后滚到底再收起：滚动位置是否被夹回、摘要是否被顶出面板
 *   D1 队列态抽屉打开后 Tab 20 步：焦点是否留在抽屉里
 *   D2 抽屉关闭（Esc / 关闭按钮）后焦点回到哪里
 *   C1 任务行配置标（色标+字母标）在 64/72 列宽下的可读性：圆点尺寸、字母是否被裁、名字剩余宽
 * 用法：node design/audit/probe17-recon.mjs [--w 1014 --h 650]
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

const out = { viewport: `${emuW ?? "native"}×${emuH ?? "native"}` };

// ---- H：硬件能力展开/收起 ----
await page.evaluate(() => {
  const el = document.querySelector('.sibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(700);
const navIdx = await page.evaluate(() => {
  const btns = [...document.querySelectorAll(".settings-nav button")];
  return btns.findIndex((x) => /硬件能力/.test(x.innerText));
});
await page.evaluate((i) => document.querySelectorAll(".settings-nav button")[i]?.click(), navIdx);
await page.waitForTimeout(400);

const hBase = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细|收起明细/.test(x.innerText));
  const sum = document.querySelector(".cap-sum");
  const br = body.getBoundingClientRect();
  const btnR = btn?.getBoundingClientRect();
  const sumR = sum?.getBoundingClientRect();
  return {
    scrollTop: Math.round(body.scrollTop),
    scrollH: body.scrollHeight,
    clientH: body.clientHeight,
    bodyTop: Math.round(br.top),
    bodyBottom: Math.round(br.bottom),
    btn: btnR ? { top: Math.round(btnR.top), bottom: Math.round(btnR.bottom), inView: btnR.top >= br.top - 1 && btnR.bottom <= br.bottom + 1 } : null,
    sum: sumR ? { top: Math.round(sumR.top), bottom: Math.round(sumR.bottom) } : null,
    btnText: btn?.innerText.trim(),
  };
});
console.log(`[H1a] ${JSON.stringify(hBase)}`);

await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细|收起明细/.test(x.innerText));
  btn?.click();
});
await page.waitForTimeout(500);
const hAfterOpen = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细|收起明细/.test(x.innerText));
  const sum = document.querySelector(".cap-sum");
  const br = body.getBoundingClientRect();
  const btnR = btn?.getBoundingClientRect();
  const sumR = sum?.getBoundingClientRect();
  return {
    scrollTop: Math.round(body.scrollTop),
    scrollH: body.scrollHeight,
    clientH: body.clientHeight,
    btnInView: btnR ? btnR.top >= br.top - 1 && btnR.bottom <= br.bottom + 1 : null,
    sumInView: sumR ? sumR.top >= br.top - 1 && sumR.bottom <= br.bottom + 1 : null,
    sumTop: sumR ? Math.round(sumR.top) : null,
    bodyTop: Math.round(br.top),
    detailRows: document.querySelectorAll(".cap-row").length,
  };
});
console.log(`[H1b] ${JSON.stringify(hAfterOpen)}`);

// 滚到底再收起
const hCollapse = await page.evaluate(async () => {
  const body = document.querySelector(".settings-pane-body");
  body.scrollTop = body.scrollHeight;
  await new Promise((r) => setTimeout(r, 220));
  const before = Math.round(body.scrollTop);
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细|收起明细/.test(x.innerText));
  btn?.click();
  await new Promise((r) => setTimeout(r, 400));
  const sum = document.querySelector(".cap-sum");
  const br = body.getBoundingClientRect();
  const sumR = sum?.getBoundingClientRect();
  const btnR = btn?.getBoundingClientRect();
  return {
    scrollBefore: before,
    scrollAfter: Math.round(body.scrollTop),
    scrollH: body.scrollHeight,
    clientH: body.clientHeight,
    sumTop: sumR ? Math.round(sumR.top) : null,
    bodyTop: Math.round(br.top),
    sumInView: sumR ? sumR.top >= br.top - 1 && sumR.bottom <= br.bottom + 1 : null,
    btnInView: btnR ? btnR.top >= br.top - 1 && btnR.bottom <= br.bottom + 1 : null,
  };
});
console.log(`[H2] ${JSON.stringify(hCollapse)}`);
out.H = { base: hBase, opened: hAfterOpen, collapsed: hCollapse };
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// ---- 队列态：注入文件 + 起任务 ----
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
console.log(`[Q] inject=${JSON.stringify(inj)} started=${started}`);
out.queue = { inject: inj, started };

const q = await page.evaluate(() => {
  const r = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { w: Math.round(box.width), h: Math.round(box.height), visible: box.width > 0 && box.height > 0 };
  };
  return {
    phase: document.querySelector(".body")?.getAttribute("data-phase"),
    tasks: r(".tasks"),
    qpill: r(".qpill"),
    rows: document.querySelectorAll(".trow").length,
  };
});
console.log(`[Q] ${JSON.stringify(q)}`);
out.queueState = q;

// ---- D：抽屉焦点 ----
if (!q.tasks || !q.tasks.visible) {
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(500);
}
const drawer0 = await page.evaluate(() => {
  const d = document.querySelector(".tasks-drawer") || document.querySelector(".tasks");
  const r = d?.getBoundingClientRect();
  return {
    which: document.querySelector(".tasks-drawer") ? "drawer" : "inline",
    w: r ? Math.round(r.width) : null,
    active: document.activeElement ? (document.activeElement.getAttribute("title") || document.activeElement.className || document.activeElement.tagName) : null,
  };
});
console.log(`[D0] ${JSON.stringify(drawer0)}`);

const tabs = [];
for (let i = 0; i < 20; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(60);
  tabs.push(
    await page.evaluate(() => {
      const scope = document.querySelector(".tasks-drawer") || document.querySelector(".tasks");
      const el = document.activeElement;
      return {
        inScope: !!(scope && el && scope.contains(el)),
        sel: el ? (el.getAttribute("title") || (el.className || "").toString().split(" ")[0] || el.tagName) : "null",
        row: !!el?.closest?.(".trow"),
      };
    }),
  );
}
const outside = tabs.filter((t) => !t.inScope);
console.log(`[D1] Tab 20 步，跑出 ${outside.length}：` + tabs.map((t) => t.sel).join(" → ").slice(0, 600));
out.D1 = { outside: outside.length, seq: tabs.map((t) => t.sel) };

// ---- C：配置标（必须在抽屉开着时量，收起后行宽为 0）----
const c = await page.evaluate(() => {
  const row = document.querySelector(".trow");
  if (!row) return null;
  const cfg = row.querySelector(".tcfg");
  const cd = cfg?.querySelector(".cd");
  const em = cfg?.querySelector("em");
  const card = row.closest(".tasks-card");
  const cr = cfg?.getBoundingClientRect();
  const dr = cd?.getBoundingClientRect();
  const er = em?.getBoundingClientRect();
  const cardW = card ? Math.round(card.getBoundingClientRect().width) : null;
  const cols = row ? getComputedStyle(row).gridTemplateColumns : null;
  return {
    cardW,
    cols,
    cfgW: cr ? Math.round(cr.width) : null,
    cfgScroll: cfg?.scrollWidth,
    cfgClient: cfg?.clientWidth,
    cd: dr ? { w: Math.round(dr.width), h: Math.round(dr.height), text: cd.innerText } : null,
    cdFont: cd ? getComputedStyle(cd).fontSize : null,
    cdTrunc: cd ? cd.scrollWidth > cd.clientWidth + 1 || cd.scrollHeight > cd.clientHeight + 1 : null,
    emW: er ? Math.round(er.width) : null,
    emTrunc: em ? em.scrollWidth > em.clientWidth + 1 : null,
    emText: em?.innerText,
    rowH: row ? Math.round(row.getBoundingClientRect().height) : null,
  };
});
console.log(`[C1] ${JSON.stringify(c)}`);
out.C1 = c;

// C2：把配置名换成真实长名，看 64px 列里剩几个字、全名有没有别的出口（title）
const c2 = await page.evaluate(() => {
  const row = document.querySelector(".trow");
  const cfg = row?.querySelector(".tcfg");
  const em = cfg?.querySelector("em");
  if (!em) return null;
  const before = em.textContent;
  em.textContent = "H.265 硬解 10bit";
  const er = em.getBoundingClientRect();
  const st = getComputedStyle(em);
  const chars = Math.max(0, Math.round(er.width / parseFloat(st.fontSize || "11")));
  const out = {
    emW: Math.round(er.width),
    emScroll: em.scrollWidth,
    truncated: em.scrollWidth > em.clientWidth + 1,
    approxChars: chars,
    cfgTitle: cfg.getAttribute("title"),
    cfgAria: cfg.getAttribute("aria-label"),
    rowTitleHead: row.getAttribute("title")?.slice(0, 40),
  };
  em.textContent = before;
  return out;
});
console.log(`[C2] ${JSON.stringify(c2)}`);
out.C2 = c2;

// 关闭抽屉看焦点归还（Esc）—— 先把焦点挪进抽屉，否则测的是「本来就在外面」
const hadDrawer = await page.evaluate(() => !!document.querySelector(".tasks-drawer"));
if (hadDrawer) {
  await page.evaluate(() => {
    const el = document.querySelector(".tasks-drawer .tasks-drawer-close") || document.querySelector(".tasks-drawer button, .tasks-drawer [tabindex]");
    el?.focus();
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
}
const afterEsc = await page.evaluate(() => {
  const closed = !document.querySelector(".tasks-drawer");
  const el = document.activeElement;
  return {
    closed,
    active: el ? (el.getAttribute("title") || (el.className || "").toString().split(" ")[0] || el.tagName) : "null",
    isQpill: !!el?.classList?.contains("qpill"),
    onBody: el === document.body,
  };
});
console.log(`[D2] ${JSON.stringify(afterEsc)}`);
out.D2 = afterEsc;

console.log("\n" + JSON.stringify(out, null, 2));
process.exit(0);
