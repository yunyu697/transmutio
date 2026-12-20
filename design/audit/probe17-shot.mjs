/**
 * 第十七轮取证：两张原图（不给对照板）。
 *   1) 设置→硬件能力，明细已展开、弹窗高度没变（摘要与按钮还在原位），焦点环停在「收起明细」上
 *   2) 窄窗队列态任务抽屉打开，焦点在抽屉内（关闭按钮带焦点环），遮罩背后主界面未被选中
 * 用法：node design/audit/probe17-shot.mjs [--w 1014 --h 650]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\shots17\\";
fs.mkdirSync(OUT, { recursive: true });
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
await page.waitForTimeout(2800);
if (emuW && emuH) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", { width: emuW, height: emuH, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(700);
}

// 1) 设置 → 硬件能力 → 展开明细（高度锁住），焦点落在展开/收起按钮上出环
if (!argv.includes("--skip1")) {
await page.evaluate(() => {
  const el = document.querySelector('.side-foot .sibtn[title="设置"]') || document.querySelector('.sibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(700);
await page.evaluate(() => {
  const nav = [...document.querySelectorAll(".settings-nav button")];
  nav.find((x) => /硬件能力/.test(x.innerText))?.click();
});
await page.waitForTimeout(400);
const shot1 = await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /展开明细/.test(x.innerText));
  const before = document.querySelector(".settings-modal").getBoundingClientRect();
  btn?.click();
  return { modalH: Math.round(before.height), modalTop: Math.round(before.top) };
});
await page.waitForTimeout(500);
// 用键盘把焦点落到「收起明细」上（Tab 到它），出焦点环
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".settings-sec button")].find((x) => /收起明细/.test(x.innerText));
  btn?.focus();
});
await page.waitForTimeout(200);
const after1 = await page.evaluate(() => {
  const m = document.querySelector(".settings-modal").getBoundingClientRect();
  const b = document.querySelector(".settings-pane-body");
  return {
    modalH: Math.round(m.height),
    modalTop: Math.round(m.top),
    scrollH: b.scrollHeight,
    clientH: b.clientHeight,
    rows: document.querySelectorAll(".cap-row").length,
    focus: document.activeElement?.innerText?.trim(),
  };
});
await page.screenshot({ path: OUT + "r17-caps-expanded.png" });
console.log(`[shot1] before=${JSON.stringify(shot1)} after=${JSON.stringify(after1)}`);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
}

// 2) 窄窗队列态 → 抽屉 → 焦点在抽屉里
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
await page.evaluate(async (ps) => {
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
        if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ hook: i, dispatch: h.queue.dispatch });
        h = h.next; i++;
      }
    }
    walk(f.child, d + 1); walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  for (const tg of targets) {
    tg.dispatch(files);
    await new Promise((r) => setTimeout(r, 420));
    if (document.querySelectorAll(".fl-scroll tbody tr").length > 0) return;
    tg.dispatch([]);
    await new Promise((r) => setTimeout(r, 150));
  }
}, FILES);
await page.waitForTimeout(500);
await page.evaluate(() => document.querySelector("button.main")?.click());
await page.waitForTimeout(2600);
await page.evaluate(() => {
  const pill = document.querySelector(".qpill");
  pill?.focus();
  pill?.click();
});
await page.waitForTimeout(600);
// Tab 两下：关闭按钮 → 抽屉里第一颗控件，证明焦点在抽屉内部循环
for (let i = 0; i < 2; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(120);
}
const shot2 = await page.evaluate(() => {
  const drawer = document.querySelector(".tasks-drawer");
  const el = document.activeElement;
  return {
    open: !!drawer,
    focusInDrawer: !!(drawer && el && drawer.contains(el)),
    focus: el?.getAttribute("title") || el?.className || el?.tagName,
    rows: drawer?.querySelectorAll(".trow").length,
  };
});
await page.screenshot({ path: OUT + "r17-drawer-focus.png" });
console.log(`[shot2] ${JSON.stringify(shot2)}`);
console.log(JSON.stringify({ out: OUT }, null, 2));
process.exit(shot2.open && shot2.focusInDrawer ? 0 : 1);
