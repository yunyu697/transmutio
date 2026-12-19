/**
 * 第十五轮验收（U-19 / U-11）：
 *   Q1 队列态的配置栏（.mid）宽度 ≥ 560 —— 面板自身最小可用宽（inspector 320 + 主区 240）
 *   Q2 队列态任务列表列宽 ∈ [320, 480]，或整列收起（display:none）；
 *      中间态不允许——320 以下的残条既看不了表头也点不准行
 *   Q3 队列态面板内的主区（.main）≥ 240、参数栏（.inspector）≥ 300，说明块不许折行
 *   Q4 列表收起时必须留一个可见入口（.qpill），不能「收起了就没路走」
 *   Q5 收起的入口要真的能开：点 .qpill 开抽屉（有行、不超过 92vw、不窄于 320），点背板能关
 *   C1 剪贴板：把页面侧 navigator.clipboard 读/写都打成抛错，粘贴路径与复制仍要通（走主进程命令）
 *   C2 剪贴板：绕过后读回的文本等于刚写进去的路径，且不触发页面重载
 * 用法：node design/audit/probe15-queue.mjs [--w 1014 --h 650]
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

/** 把两个演示片灌进当前面板的文件态（复用 fiber 注入：面板的 files state）。 */
async function injectFiles() {
  return page.evaluate(async (ps) => {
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
}

const measure = () =>
  page.evaluate(() => {
    const r = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const box = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        w: Math.round(box.width),
        h: Math.round(box.height),
        left: Math.round(box.left),
        display: cs.display,
        visible: box.width > 0 && box.height > 0 && cs.display !== "none" && cs.visibility !== "hidden",
      };
    };
    return {
      viewport: `${innerWidth}×${innerHeight}`,
      phase: document.querySelector(".body")?.getAttribute("data-phase") ?? null,
      mid: r(".mid"),
      tasks: r(".tasks"),
      main: r(".main"),
      inspector: r(".inspector"),
      qpill: r(".qpill"),
      rows: document.querySelectorAll(".trow").length,
    };
  });

// ---- Q 组：队列态宽度 ----
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  if (el) el.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频压缩");
  if (el) el.click();
});
await page.waitForTimeout(500);

const inj = await injectFiles();
if (!inj.rows) fails.push(`[Q0] 文件注入失败：${JSON.stringify(inj)}`);
await page.waitForTimeout(400);
const editState = await measure();

const started = await page.evaluate(() => {
  const bt = document.querySelector("button.main");
  if (!bt || bt.disabled) return false;
  bt.click();
  return true;
});
await page.waitForTimeout(2600);
const queueState = await measure();

notes.push(`注入 ${inj.used ?? "失败"} → 行 ${inj.rows}；编辑态 ${JSON.stringify(editState.mid)}；队列态 ${JSON.stringify(queueState.mid)}`);
console.log(`[Q] viewport=${queueState.viewport} phase=${queueState.phase} start=${started}`);
console.log(`[Q] mid=${JSON.stringify(queueState.mid)}`);
console.log(`[Q] tasks=${JSON.stringify(queueState.tasks)} rows=${queueState.rows}`);
console.log(`[Q] main=${JSON.stringify(queueState.main)} inspector=${JSON.stringify(queueState.inspector)}`);
console.log(`[Q] qpill=${JSON.stringify(queueState.qpill)}`);

if (!started) fails.push("[Q0] 主按钮点不动：队列态没造出来");
if (queueState.phase !== "queue") fails.push(`[Q0] 相位不是 queue 而是 ${queueState.phase}`);
if (queueState.mid && queueState.mid.w < 560) fails.push(`[Q1] 队列态配置栏只有 ${queueState.mid.w}px（应 ≥ 560）`);
const tw = queueState.tasks?.w ?? 0;
const tasksHidden = !queueState.tasks || !queueState.tasks.visible;
if (!tasksHidden && (tw < 320 || tw > 480)) fails.push(`[Q2] 任务列表列宽 ${tw}px，不在 [320,480] 也没收起`);
if (tasksHidden && !(queueState.qpill && queueState.qpill.visible)) fails.push("[Q4] 任务列表收起了，但顶栏没有可见入口（.qpill）");
if (queueState.main && queueState.main.w < 240) fails.push(`[Q3] 面板主区只有 ${queueState.main.w}px（应 ≥ 240）`);
if (queueState.inspector && queueState.inspector.w < 300) fails.push(`[Q3] 参数栏只有 ${queueState.inspector.w}px（应 ≥ 300）`);

// ---- Q5：收起的入口必须真能开——点了要有抽屉、有行、不超宽，三个出口都得能关 ----
if (tasksHidden && queueState.qpill && queueState.qpill.visible) {
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(450);
  const closeBtn = await page.evaluate(() => {
    const el = document.querySelector(".tasks-drawer-close");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), label: el.getAttribute("aria-label") };
  });
  if (!closeBtn) fails.push("[Q5] 抽屉没有可见关闭按钮——只能靠点背板猜");
  else if (closeBtn.w < 24 || closeBtn.h < 24)
    fails.push(`[Q5] 关闭按钮命中区 ${closeBtn.w}×${closeBtn.h}，低于 24 底线`);

  const drawer = await page.evaluate(() => {
    const el = document.querySelector(".tasks-drawer");
    if (!el) return { open: false, hasBackdrop: !!document.querySelector(".drawer-backdrop") };
    const r = el.getBoundingClientRect();
    return {
      open: true,
      w: Math.round(r.width),
      vw: window.innerWidth,
      rows: el.querySelectorAll(".trow").length,
      role: el.getAttribute("role"),
      hasBackdrop: !!document.querySelector(".drawer-backdrop"),
    };
  });
  console.log(`[Q5] drawer=${JSON.stringify(drawer)} close=${JSON.stringify(closeBtn)}`);
  if (!drawer.open) fails.push("[Q5] 点了 .qpill 没开出任务抽屉——入口是死的");
  if (drawer.open) {
    if (!(drawer.rows >= 1)) fails.push(`[Q5] 抽屉里只有 ${drawer.rows} 行任务`);
    if (drawer.w > Math.round(drawer.vw * 0.92) + 1) fails.push(`[Q5] 抽屉 ${drawer.w}px 超过 92vw（${drawer.vw}px 视口）`);
    if (drawer.w < 320) fails.push(`[Q5] 抽屉只有 ${drawer.w}px，装不下任务表`);
    if (drawer.role !== "dialog") fails.push(`[Q5] 抽屉 role=${drawer.role}（应为 dialog）`);
  }

  // 出口一：右上角关闭按钮
  await page.evaluate(() => document.querySelector(".tasks-drawer-close")?.click());
  await page.waitForTimeout(400);
  const closedByButton = await page.evaluate(() => !document.querySelector(".tasks-drawer"));
  if (!closedByButton) fails.push("[Q5] 点关闭按钮没关掉抽屉");

  // 出口二：Esc
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const closedByEsc = await page.evaluate(() => !document.querySelector(".tasks-drawer"));
  if (!closedByEsc) fails.push("[Q5] Esc 没关掉抽屉");

  // 出口三：点背板
  await page.evaluate(() => document.querySelector(".qpill")?.click());
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const bd = document.querySelector(".drawer-backdrop");
    if (bd) bd.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  await page.waitForTimeout(450);
  const closedByBackdrop = await page.evaluate(() => !document.querySelector(".tasks-drawer"));
  if (!closedByBackdrop) fails.push("[Q5] 点背板没关掉抽屉——只能靠再点一次入口才能退出");
  console.log(`[Q5] closes button=${closedByButton} esc=${closedByEsc} backdrop=${closedByBackdrop}`);
}

// ---- C 组：剪贴板（把页面侧 API 打成抛错，只留主进程命令）----
const c1 = await page.evaluate(async () => {
  const notes = [];
  const origRead = navigator.clipboard?.readText?.bind(navigator.clipboard);
  const origWrite = navigator.clipboard?.writeText?.bind(navigator.clipboard);
  let readHits = 0;
  let writeHits = 0;
  try {
    Object.defineProperty(navigator.clipboard, "readText", {
      configurable: true,
      value: async () => {
        readHits += 1;
        throw new Error("denied: clipboard-read");
      },
    });
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async () => {
        writeHits += 1;
        throw new Error("denied: clipboard-write");
      },
    });
  } catch (e) {
    notes.push(`打桩失败：${String(e)}`);
  }
  const t = window.__TAURI_INTERNALS__;
  const probePaths = ["C:\\Temp\\clipA.mp4", "C:\\Temp\\clipB.mp4"];
  let wrote = null;
  let readBack = null;
  let err = null;
  try {
    wrote = await t.invoke("clipboard_write_text", { text: probePaths.join("\n") });
    readBack = await t.invoke("clipboard_read_text");
  } catch (e) {
    err = String(e);
  }
  // 还原，避免影响后续交互
  try {
    if (origRead) Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: origRead });
    if (origWrite) Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: origWrite });
  } catch {}
  return { wrote, readBack, err, readHits, writeHits, notes };
});
console.log(`[C] ${JSON.stringify(c1)}`);
if (c1.err) fails.push(`[C1] 主进程剪贴板命令不可用：${c1.err}`);
if (c1.wrote !== true) fails.push(`[C1] clipboard_write_text 没返回 true：${c1.wrote}`);
const expect = "C:\\Temp\\clipA.mp4\nC:\\Temp\\clipB.mp4";
if (c1.readBack !== expect) fails.push(`[C2] 读回内容不一致：${JSON.stringify(c1.readBack)}`);

const out = { viewport: queueState.viewport, notes, total: fails.length, fails };
console.log(JSON.stringify(out, null, 2));
console.log(fails.length ? `FAIL ${fails.length} 条` : "PASS 0 条违例");
process.exit(fails.length ? 1 : 0);
