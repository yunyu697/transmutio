import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);

// 回到默认面：如果侧栏是收起的，先展开
await page.evaluate(() => {
  const btn = document.querySelector("button[aria-label='显示侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(400);

const grab = () => page.evaluate(() => {
  const svgOf = (e) => {
    const s = e.querySelector("svg");
    if (!s) return null;
    const u = s.querySelector("use");
    if (u) return { kind: "use", href: u.getAttribute("href") || u.getAttribute("xlink:href") };
    const ps = [...s.querySelectorAll("path")].map((p) => p.getAttribute("d")).filter(Boolean);
    return { kind: "path", d: ps.join("|").slice(0, 260) };
  };
  const info = (e, tag) => {
    if (!e) return { tag, missing: true };
    const r = e.getBoundingClientRect();
    const k = Object.getOwnPropertyNames(e).find((x) => x.startsWith("__reactProps$"));
    const props = k ? e[k] : null;
    const oc = props && props.onClick;
    return {
      tag,
      cls: (e.className || "").toString(),
      aria: e.getAttribute("aria-label"),
      title: e.getAttribute("title"),
      pressed: e.getAttribute("aria-expanded") ?? e.getAttribute("aria-pressed"),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      area: Math.round(r.width * r.height),
      visible: e.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
      insideTopbar: !!e.closest(".top"),
      insideSidenav: !!e.closest(".sidenav"),
      svg: svgOf(e),
      hasOnClick: typeof oc === "function",
      handlerSrc: typeof oc === "function" ? Function.prototype.toString.call(oc).replace(/\s+/g, " ").slice(0, 220) : null,
    };
  };
  const top = document.querySelector(".top [aria-label='隐藏侧栏']") || document.querySelector(".top [aria-label='显示侧栏']");
  const side = document.querySelector(".sidenav [aria-label='收起侧栏']") || document.querySelector(".sidenav [aria-label='展开侧栏']");
  const allAria = [...document.querySelectorAll("[aria-label]")].map((e) => ({
    aria: e.getAttribute("aria-label"),
    tag: e.tagName,
    cls: (e.className || "").toString().slice(0, 24),
    top: !!e.closest(".top"), side: !!e.closest(".sidenav"),
    bar: !!e.closest(".statusbar"),
    vis: e.checkVisibility({ visibilityProperty: true }),
  }));
  return { top: info(top, "顶栏"), side: info(side, "侧栏"), allAria };
});

const before = await grab();

// A. 点顶栏「隐藏侧栏」
await page.evaluate(() => {
  const btn = document.querySelector(".top [aria-label='隐藏侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(500);
const afterTopClick = await grab();

// 恢复
await page.evaluate(() => {
  const btn = document.querySelector(".top [aria-label='显示侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(500);

// B. 点侧栏「收起侧栏」
await page.evaluate(() => {
  const btn = document.querySelector(".sidenav [aria-label='收起侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(500);
const afterSideClick = await grab();

// 恢复
await page.evaluate(() => {
  const btn = document.querySelector(".top [aria-label='显示侧栏']");
  if (btn) btn.click();
});
await page.waitForTimeout(400);

// C. 全量：同一 svg 图形出现在两个不同区域
const crossSameIcon = await page.evaluate(() => {
  const svgSig = (e) => {
    const s = e.querySelector && e.querySelector("svg");
    if (!s) return null;
    const u = s.querySelector("use");
    if (u) return "use:" + (u.getAttribute("href") || u.getAttribute("xlink:href") || "");
    const ps = [...s.querySelectorAll("path")].map((p) => p.getAttribute("d") || "").join("");
    return ps.length > 12 ? "path:" + ps.slice(0, 200) : null;
  };
  const zone = (e) => {
    if (e.closest(".top")) return "顶栏";
    if (e.closest(".sidenav")) return "侧栏";
    if (e.closest(".statusbar")) return "底栏";
    if (e.closest(".insp")) return "右栏";
    if (e.closest(".main")) return "主区";
    return "其它";
  };
  const items = [];
  for (const e of document.querySelectorAll("button, [role='button']")) {
    if (!e.checkVisibility({ visibilityProperty: true })) continue;
    const sig = svgSig(e);
    if (!sig) continue;
    items.push({ sig, zone: zone(e), aria: e.getAttribute("aria-label") || "", t: (e.innerText || "").trim().slice(0, 14), cls: (e.className || "").toString().slice(0, 18) });
  }
  const bySig = new Map();
  for (const it of items) {
    if (!bySig.has(it.sig)) bySig.set(it.sig, []);
    bySig.get(it.sig).push(it);
  }
  const cross = [];
  for (const [sig, arr] of bySig) {
    const zones = [...new Set(arr.map((a) => a.zone))];
    if (zones.length >= 2) cross.push({ sig: sig.slice(0, 90), hits: arr.map((a) => `${a.zone}/${a.aria || a.t || a.cls}`) });
  }
  return { totalIcons: items.length, cross };
});

const res = { before, afterTopClick, afterSideClick, crossSameIcon };
writeFileSync(`${OUT}/probe-toggle.json`, JSON.stringify(res, null, 1), "utf8");

const brief = (o) => o && !o.missing ? `${o.aria} | ${o.cls} | ${o.rect.w}x${o.rect.h} @(${o.rect.x},${o.rect.y}) | vis=${o.visible} | ariaExpanded=${o.pressed}` : "缺失";
console.log("== 初始 ==");
console.log("顶栏:", brief(before.top));
console.log("  svg:", JSON.stringify(before.top.svg), " handler:", before.top.handlerSrc);
console.log("侧栏:", brief(before.side));
console.log("  svg:", JSON.stringify(before.side.svg), " handler:", before.side.handlerSrc);
console.log("== 点顶栏「隐藏侧栏」后 ==");
console.log("顶栏:", brief(afterTopClick.top));
console.log("侧栏:", brief(afterTopClick.side));
console.log("== 点侧栏「收起侧栏」后 ==");
console.log("顶栏:", brief(afterSideClick.top));
console.log("侧栏:", brief(afterSideClick.side));
console.log("== 同图形跨区 ==");
console.log("图标总数:", crossSameIcon.totalIcons);
console.log(JSON.stringify(crossSameIcon.cross, null, 1).slice(0, 1200));
await b.close();
process.exit(0);
