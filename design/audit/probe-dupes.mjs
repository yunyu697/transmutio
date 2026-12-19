import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (el) el.click();
});
await page.waitForTimeout(350);

const r = await page.evaluate(() => {
  // 1 props 可取性诊断 + 同 handler 多入口
  const sample = [...document.querySelectorAll("button")].slice(0, 3).map((e) => {
    const ks = Object.getOwnPropertyNames(e).filter((k) => k.startsWith("__react"));
    const p = ks.length ? e[ks[0]] : null;
    return { keys: ks.slice(0, 2), hasProps: !!p, propKeys: p ? Object.keys(p).slice(0, 8) : [] };
  });

  const handlers = new Map();
  for (const e of document.querySelectorAll("*")) {
    const k = Object.getOwnPropertyNames(e).find((x) => x.startsWith("__reactProps$"));
    if (!k) continue;
    const oc = e[k] && e[k].onClick;
    if (typeof oc !== "function") continue;
    if (!handlers.has(oc)) handlers.set(oc, []);
    handlers.get(oc).push({
      tag: e.tagName,
      t: (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 18) || e.getAttribute("aria-label") || "",
      cls: (e.className || "").toString().slice(0, 20),
      x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y),
    });
  }
  const dups = [];
  for (const [, els] of handlers) {
    const uniq = [...new Set(els.map((e) => `${e.tag}|${e.cls}|${e.t}|${e.x},${e.y}`))].map((s) => {
      const parts = s.split("|");
      return { tag: parts[0], cls: parts[1], t: parts[2], at: parts[3] };
    });
    if (uniq.length >= 2) dups.push(uniq.slice(0, 5));
  }

  // 2 已知重复入口核对
  const has = (sel, label) => {
    const els = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility({ visibilityProperty: true }));
    return { label, count: els.length, texts: els.map((e) => (e.innerText || e.getAttribute("aria-label") || e.placeholder || "").trim().slice(0, 18)).slice(0, 4) };
  };
  const entries = [
    has("button[aria-label='切换到浅色模式'], button[aria-label='切换到深色模式']", "顶栏明暗切换"),
    has(".searchbox input, input[placeholder*='搜索']", "侧栏搜索框"),
    has("button.pill:not(.qpill)", "顶栏 pill（含全部功能）"),
    has("button[aria-label='任务中心']", "侧栏任务中心图标"),
    has("button.main", "底栏主按钮"),
    has(".dz", "右栏拖放区"),
    has("button.qpill, .qpill", "顶栏队列 pill"),
  ];

  return { sample, dupCount: dups.length, dups, entries };
});
console.log(JSON.stringify(r, null, 1).slice(0, 3500));
await b.close();
process.exit(0);
