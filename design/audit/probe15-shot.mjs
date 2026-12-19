/**
 * 第十五轮证据图：队列态（宽窗列 + 窄窗抽屉）。
 * 状态固定为 品牌皮肤 / 暖砂配色 / 深色，两档视口都用 Emulation 覆盖，跟窗口实际大小无关。
 * 用法：node design/audit/probe15-shot.mjs
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const cdp = await page.context().newCDPSession(page);

await page.reload({ waitUntil: "load" });
await page.waitForTimeout(2500);

// 1 配色：走设置弹窗真实控件（品牌 / 暖砂 / 深色）
await page.evaluate(() => document.querySelector('.side-foot .sibtn[title="设置"]')?.click());
await page.waitForTimeout(700);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".segmented button")].find((b) => /深色/.test(b.innerText));
  btn?.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => document.querySelectorAll(".palette")[2]?.click());
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector('button[aria-label="关闭设置"]')?.click());
await page.waitForTimeout(500);
const theme = await page.evaluate(() => ({
  theme: document.documentElement.getAttribute("data-theme"),
  skin: document.documentElement.getAttribute("data-skin"),
  palette: document.documentElement.getAttribute("data-palette"),
}));

// 2 造队列：视频转码 + 两个文件
await page.evaluate(() => {
  [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频")?.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码")?.click();
});
await page.waitForTimeout(500);
const injected = await page.evaluate(async (media) => {
  const t = window.__TAURI_INTERNALS__;
  const files = await t.invoke("probe_files", {
    paths: [`${media}\\演示片A.mp4`, `${media}\\演示片B.mp4`],
  });
  const root = document.getElementById("root");
  const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
  const targets = [];
  const walk = (f, d) => {
    if (!f || d > 90) return;
    if (typeof f.type === "function" && f.memoizedState) {
      let h = f.memoizedState;
      let i = 0;
      while (h && i < 80) {
        const a = h.memoizedState;
        if (
          h.queue &&
          typeof h.queue.dispatch === "function" &&
          Array.isArray(a) &&
          (a.length === 0 || (a[0] && typeof a[0].path === "string" && typeof a[0].name === "string"))
        )
          targets.push(h.queue.dispatch);
        h = h.next;
        i++;
      }
    }
    walk(f.child, d + 1);
    walk(f.sibling, d);
  };
  walk(root[key], 0);
  for (const d of targets) {
    d(files);
    await new Promise((r) => setTimeout(r, 420));
    if (document.querySelectorAll(".fl-scroll tbody tr").length > 0) break;
    d([]);
  }
  return document.querySelectorAll(".fl-scroll tbody tr").length;
}, MEDIA);

// 3 宽窗 1400×880：列表作为列
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 880, deviceScaleFactor: 1, mobile: false });
await page.waitForTimeout(400);
await page.evaluate(() => document.querySelector("button.main")?.click());
await page.waitForTimeout(2600);
const wide = await page.evaluate(() => {
  const box = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.height)];
  };
  return {
    phase: document.querySelector(".body")?.getAttribute("data-phase"),
    grid: getComputedStyle(document.querySelector(".body")).gridTemplateColumns,
    mid: box(".mid"),
    tasks: box(".tasks"),
    rows: document.querySelectorAll(".trow").length,
  };
});
await page.screenshot({ path: `${OUT}/r15-queue-wide.png` });

// 4 窄窗 1014×650：抽屉
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1014, height: 650, deviceScaleFactor: 1, mobile: false });
await page.waitForTimeout(600);
const narrowBefore = await page.evaluate(() => ({
  tasks: !!document.querySelector(".body .tasks"),
  qpill: (() => {
    const el = document.querySelector(".qpill");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.left)];
  })(),
}));
await page.evaluate(() => document.querySelector(".qpill")?.click());
await page.waitForTimeout(700);
const narrow = await page.evaluate(() => {
  const el = document.querySelector(".tasks-drawer");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: Math.round(r.width), left: Math.round(r.left), vw: innerWidth, rows: el.querySelectorAll(".trow").length };
});
await page.screenshot({ path: `${OUT}/r15-queue-narrow.png` });
await page.evaluate(() => {
  const bd = document.querySelector(".drawer-backdrop");
  if (bd) bd.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
});
await page.waitForTimeout(400);

await cdp.send("Emulation.clearDeviceMetricsOverride");
console.log(JSON.stringify({ theme, injected, wide, narrowBefore, narrow }, null, 1));
await browser.close();
process.exit(0);
