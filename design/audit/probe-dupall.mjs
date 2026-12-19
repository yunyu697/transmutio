import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

const r = await page.evaluate(() => {
  const zone = (e) => {
    if (e.closest(".top")) return "顶栏";
    if (e.closest(".sidenav")) return "侧栏";
    if (e.closest(".statusbar")) return "底栏";
    if (e.closest(".insp")) return "右栏";
    if (e.closest(".main")) return "主区";
    if (e.closest("[role='dialog'], .modal, .sheet, .drawer")) return "弹层";
    return "其它";
  };
  const label = (e) => {
    const a = e.getAttribute("aria-label");
    if (a) return "aria:" + a;
    const t = (e.innerText || "").trim().replace(/\s+/g, " ").slice(0, 16);
    if (t) return "txt:" + t;
    const ti = e.getAttribute("title");
    if (ti) return "title:" + ti;
    return "cls:" + (e.className || "").toString().slice(0, 16);
  };

  const propsOf = (e) => {
    const k = Object.getOwnPropertyNames(e).find((x) => x.startsWith("__reactProps$"));
    return k ? e[k] : null;
  };

  const byFn = new Map();   // 同一函数对象
  const bySrc = new Map();  // 同源码
  const seen = new WeakMap();

  for (const e of document.querySelectorAll("button, [role='button'], a, [onclick]")) {
    if (!e.checkVisibility({ visibilityProperty: true })) continue;
    const p = propsOf(e);
    const oc = p && p.onClick;
    if (typeof oc !== "function") continue;
    const item = {
      zone: zone(e),
      label: label(e),
      cls: (e.className || "").toString().slice(0, 22),
      parentCls: (e.parentElement && e.parentElement.className ? e.parentElement.className.toString() : "").slice(0, 22),
      at: `${Math.round(e.getBoundingClientRect().x)},${Math.round(e.getBoundingClientRect().y)}`,
      src: Function.prototype.toString.call(oc).replace(/\s+/g, " ").slice(0, 150),
    };
    if (!byFn.has(oc)) byFn.set(oc, []);
    byFn.get(oc).push(item);
    if (!bySrc.has(item.src)) bySrc.set(item.src, []);
    bySrc.get(item.src).push(item);
  }

  const pack = (map, kind) => {
    const out = [];
    for (const [, arr] of map) {
      if (arr.length < 2) continue;
      const zones = [...new Set(arr.map((a) => a.zone))];
      const sameParent = [...new Set(arr.map((a) => a.parentCls + "/" + a.cls))].length === 1;
      out.push({
        kind,
        n: arr.length,
        zones,
        sameParentListLike: sameParent,
        items: arr.slice(0, 6).map((a) => `${a.zone}｜${a.label}｜${a.cls}@${a.at}`),
        src: arr[0].src,
      });
    }
    return out;
  };

  return { fnGroups: pack(byFn, "同一函数对象"), srcGroups: pack(bySrc, "同源码") };
});

writeFileSync(`${OUT}/probe-dupall.json`, JSON.stringify(r, null, 1), "utf8");

const show = (arr, title) => {
  console.log(`\n=== ${title}：${arr.length} 组 ===`);
  for (const g of arr) {
    console.log(`\n[${g.n} 个 / 区域 ${g.zones.join("+")}${g.sameParentListLike ? " / 同父同构(疑列表)" : ""}]`);
    console.log("  src: " + g.src);
    for (const it of g.items) console.log("   - " + it);
  }
};
show(r.fnGroups, "同一函数对象多挂点");
show(r.srcGroups, "源码相同多挂点");
await b.close();
process.exit(0);
