/**
 * 第六轮修复验证 v2：队列三处计数同源（U-35）+ 每行出口 / 清理菜单（U-36）+ 移除提示不再反向。
 * 顺序刻意先暂停再入队：只有「排队」状态才能稳定验证 ✕ 的单行出口与 pill 的「排队 · 已暂停」文案。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const VIDEOS = [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const log = [];
const step = (name, data) => log.push({ name, ...data });

const snap = () =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const pill = [...document.querySelectorAll(".pill")].map((e) => clean(e.innerText)).find((t) => /队列/.test(t)) || "";
    const foot = document.querySelector(".tasks-foot");
    const rows = [...document.querySelectorAll(".trow")];
    return {
      pill,
      foot: clean(foot?.innerText),
      rowCount: rows.length,
      statuses: rows.map((r) => r.dataset.st),
      rowButtons: rows.map((r) => [...r.querySelectorAll("button")].map((x) => x.title)),
      footButtons: foot ? [...foot.querySelectorAll("button")].map((x) => clean(x.innerText)) : [],
      toast: clean(document.querySelector("[class*=toast]")?.innerText),
    };
  });

const clickTasks = async () => {
  await page.evaluate(() => {
    const t = [...document.querySelectorAll("button")].find((e) => e.getAttribute("aria-label") === "任务中心");
    if (t) t.click();
  });
  await page.waitForTimeout(500);
};
const isOpen = () => page.evaluate(() => !!document.querySelector("aside.tasks"));
const openDrawer = async () => {
  if (!(await isOpen())) await clickTasks();
};
const closeDrawer = async () => {
  if (await isOpen()) await clickTasks();
};
const toEdit = async () => {
  // 抽屉是 queue 相位，点回当前方法才回到 edit（那里才渲染顶栏 pill）
  await page.evaluate(() => {
    const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
    if (m) m.click();
  });
  await page.waitForTimeout(500);
};
const footBtn = async (label) => {
  await page.evaluate((text) => {
    const btn = [...document.querySelectorAll(".tasks-foot button")].find((x) => (x.innerText || "").trim().startsWith(text));
    if (btn) btn.click();
  }, label);
  await page.waitForTimeout(700);
};

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  if (g) g.click();
});
await page.waitForTimeout(250);
await page.evaluate(() => {
  const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (m) m.click();
});
await page.waitForTimeout(400);

const inject = async () =>
  page.evaluate(async (ps) => {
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
          const isFileArr =
            Array.isArray(arr) &&
            (arr.length === 0 || (arr[0] && typeof arr[0].path === "string" && typeof arr[0].name === "string" && !("params" in arr[0])));
          if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ hook: i, dispatch: h.queue.dispatch, name: f.type.name || "anon" });
          h = h.next;
          i++;
        }
      }
      walk(f.child, d + 1);
      walk(f.sibling, d);
    };
    walk(rootEl[ck], 0);
    let used = null;
    for (const tg of targets) {
      tg.dispatch(files);
      await new Promise((r) => setTimeout(r, 420));
      const btn = (document.querySelector("button.main")?.innerText || "").trim();
      if (btn && !/加入文件|选择文件/.test(btn)) {
        used = `${tg.name}#${tg.hook}`;
        break;
      }
      tg.dispatch([]);
      await new Promise((r) => setTimeout(r, 200));
    }
    return used;
  }, VIDEOS);

const enqueue = async () => {
  await closeDrawer();
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector("button.main")?.click());
  await page.waitForTimeout(1400);
};

// 1) 暂停队列，保证入队后停在「排队」
await openDrawer();
const s0 = await snap();
if (s0.footButtons.includes("暂停队列")) await footBtn("暂停队列");
step("paused", await snap());

// 2) 入队 2 个，先看编辑态 pill（U-35 的原始现场）
step("inject", { used: await inject() });
await enqueue();
await toEdit();
const pillPaused = await snap();
step("pill.paused", { pill: pillPaused.pill, toast: pillPaused.toast });
await openDrawer();
const queuedState = await snap();
step("queued", { foot: queuedState.foot, rows: queuedState.rowCount, statuses: queuedState.statuses, buttons: queuedState.rowButtons });
await page.screenshot({ path: `${OUT}/r10fix-queued.png` });

// 3) 单行 ✕：移出队列
const removedQueued = await page.evaluate(() => {
  const row = [...document.querySelectorAll(".trow")].find((r) => r.dataset.st === "queued");
  const btn = row ? [...row.querySelectorAll("button")].find((x) => (x.title || "") === "移出队列") : null;
  if (!btn) return false;
  btn.click();
  return true;
});
await page.waitForTimeout(1200);
step("afterRemoveQueued", { clicked: removedQueued, ...(await snap()) });

// 4) 继续队列，等它跑完，看「完成」行的 ✕ 是否是「从列表移除」
await footBtn("继续队列");
await page.waitForTimeout(6000);
const afterRun = await snap();
step("afterRun", { foot: afterRun.foot, statuses: afterRun.statuses, buttons: afterRun.rowButtons });
const removedDone = await page.evaluate(() => {
  const row = [...document.querySelectorAll(".trow")].find((r) => r.dataset.st === "done");
  const btn = row ? [...row.querySelectorAll("button")].find((x) => (x.title || "") === "从列表移除") : null;
  if (!btn) return false;
  btn.click();
  return true;
});
await page.waitForTimeout(1200);
step("afterRemoveDone", { clicked: removedDone, ...(await snap()) });

// 5) 再入队 2 个，走清理菜单的「清空列表」，并核对提示不再是反向的
step("reinject", { used: await inject() });
await enqueue();
await openDrawer();
step("beforeClearAll", await snap());
await footBtn("清理");
const menu = await page.evaluate(() => ({
  open: !!document.querySelector("[data-ff-menu]"),
  items: [...document.querySelectorAll("[data-ff-menu] .ctx-item")].map((x) => ({
    label: (x.innerText || "").replace(/\s+/g, " ").trim(),
    disabled: x.getAttribute("aria-disabled") === "true",
  })),
}));
step("cleanMenu", menu);
await page.screenshot({ path: `${OUT}/r10fix-menu.png` });
await page.evaluate(() => {
  const item = [...document.querySelectorAll("[data-ff-menu] .ctx-item")].find((x) => (x.innerText || "").includes("清空列表"));
  if (item) item.click();
});
await page.waitForTimeout(1600);
step("afterClearAll", await snap());
await page.screenshot({ path: `${OUT}/r10fix-cleared.png` });

const q = log.find((x) => x.name === "queued") || {};
const aq = log.find((x) => x.name === "afterRemoveQueued") || {};
const ad = log.find((x) => x.name === "afterRemoveDone") || {};
const ac = log.find((x) => x.name === "afterClearAll") || {};
const pausedPill = log.find((x) => x.name === "pill.paused") || {};
const truth = {
  pausedPillText: pausedPill.pill,
  pausedPillSaysRunning: /在跑/.test(pausedPill.pill || ""),
  queuedFoot: q.foot,
  dirty: {
    singleRemoveQueued: (aq.rowCount ?? 9) === (q.rows ?? q.rowCount ?? 0) - 1,
    singleRemoveDone: ad.clicked === true && ad.rowCount === (afterRun.rowCount ?? 0) - 1,
    clearAll: ac.rowCount === 0,
    clearToast: ac.toast,
  },
};
const out = { steps: log, truth };
fs.writeFileSync(`${OUT}/round10-queuefix.json`, JSON.stringify(out, null, 1), "utf8");
console.log(JSON.stringify(out, null, 1));
await b.close();
process.exit(0);


