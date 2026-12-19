/**
 * 第十二轮·开工复核（只取证、不改状态）：把台账里还挂 open 的几项逐条量一遍，
 * 看哪些是真身、哪些描述已经过时。输出 JSON 到 %TEMP%\sums152\recon12.json。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";

const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
const rect = (r) => (r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null);
const hit = (a, b) =>
  a && b ? !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y) : null;

async function openScreen(page, group, method) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(560);
}

async function dropOn(page, selector, paths) {
  const target = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  }, selector);
  if (!target) return "no-target";
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: target },
  );
  return "emitted";
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);

const out = {};

// ---------- U-07 / U-08 / U-17：底栏、状态栏、队列 pill ----------
await openScreen(page, "视频", "视频转码");
out.idle = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return {
    bottom: clean(document.querySelector(".bottombar")?.innerText),
    main: clean(document.querySelector(".wb-main")?.innerText).slice(0, 220),
    drop: clean(document.querySelector(".ds-drop")?.innerText).slice(0, 120),
    status: clean(document.querySelector(".statusbar")?.innerText),
    statusLen: clean(document.querySelector(".statusbar")?.innerText).length,
    qpill: clean(document.querySelector(".qpill")?.innerText),
  };
});

// ---------- U-05 / U-20：带「撤销」的 toast 与底栏主按钮的几何关系 ----------
// 先点一个内置预设（记下 last preset），再切走切回，触发「已载入上次预设」的撤销 toast。
await page.evaluate(() => document.querySelectorAll(".ps")[0]?.click());
await page.waitForTimeout(320);
await openScreen(page, "视频", "视频压缩");
await openScreen(page, "视频", "视频转码");
await page.waitForTimeout(200);
out.toast = await page.evaluate(() => {
  const t = document.querySelector(".toast");
  const act = document.querySelector(".toast-action");
  const main = document.querySelector(".add .main");
  const r = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) };
  };
  const at = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    const hitEl = document.elementFromPoint(cx, cy);
    return {
      cx: Math.round(cx),
      cy: Math.round(cy),
      hit: hitEl ? `${hitEl.tagName.toLowerCase()}.${(hitEl.className || "").toString().split(" ")[0]}` : null,
      isAction: hitEl === el,
      actionPE: el ? getComputedStyle(el).pointerEvents : null,
    };
  };
  return {
    text: (t?.innerText || "").replace(/\s+/g, " ").trim(),
    toast: r(t),
    action: r(act),
    mainBtn: r(main),
    toastPE: t ? getComputedStyle(t).pointerEvents : null,
    toastsPE: (() => {
      const ts = document.querySelector(".toasts");
      return ts ? getComputedStyle(ts).pointerEvents : null;
    })(),
    probeToastCenter: at(t),
    probeActionCenter: at(act),
  };
});
out.toastIntersectMain = hit(out.toast?.toast, out.toast?.mainBtn);
out.toastIntersectAction = hit(out.toast?.action, out.toast?.mainBtn);
await page.screenshot({ path: `${OUT}/r12-toast.png` });

// ---------- U-18 / U-19：任务行的「配置」列 + 抽屉压主区 ----------
await dropOn(page, ".ds-drop", [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"]);
await page.waitForTimeout(1200);
const mainW0 = await page.evaluate(() => Math.round(document.querySelector(".wb-main")?.getBoundingClientRect().width ?? 0));
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim().startsWith("开始"));
  btn?.click();
});
await page.waitForTimeout(900);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(600);
out.tasks = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const aside = document.querySelector("aside.tasks");
  const row = document.querySelector(".trow");
  const main = document.querySelector(".wb-main");
  const insp = document.querySelector(".inspector");
  const b = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  };
  return {
    asideW: aside ? Math.round(aside.getBoundingClientRect().width) : null,
    aside: b(aside),
    main: b(main),
    inspector: b(insp),
    rows: document.querySelectorAll(".trow").length,
    cfg: clean(row?.querySelector(".tcfg")?.innerText),
    cell: clean(row?.innerText).slice(0, 120),
    pill: clean(document.querySelector(".qpill")?.innerText),
    foot: clean(document.querySelector(".tfoot-sum")?.innerText),
  };
});
out.mainWidthBefore = mainW0;
await page.screenshot({ path: `${OUT}/r12-drawer.png` });
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(400);

// ---------- U-21：参数栏内容溢出到底栏下方 ----------
out.clip = {};
for (const m of ["图片压缩", "图片批量裁剪", "图片加水印"]) {
  await openScreen(page, "图片", m);
  await page.waitForTimeout(520);
  out.clip[m] = await page.evaluate(() => {
    const insp = document.querySelector(".inspector");
    const body = document.querySelector(".inspector-body");
    const bottom = document.querySelector(".bottombar");
    const fields = [...document.querySelectorAll(".inspector .field, .inspector .group")];
    const last = fields[fields.length - 1];
    const cut = [];
    for (const el of fields) {
      const r = el.getBoundingClientRect();
      if (r.height && r.bottom > window.innerHeight - 2) continue;
      cut.push(null);
    }
    const ir = insp?.getBoundingClientRect();
    const br = bottom?.getBoundingClientRect();
    const lr = last?.getBoundingClientRect();
    // 有没有元素真的画到底栏区域内
    let overBottom = 0;
    const names = [];
    for (const el of document.querySelectorAll(".inspector .field, .inspector .group, .inspector label, .inspector .seg, .inspector button")) {
      const r = el.getBoundingClientRect();
      if (!r.height) continue;
      if (!br) continue;
      if (r.top < br.bottom && r.bottom > br.top && r.left < br.right && r.right > br.left) {
        overBottom += 1;
        if (names.length < 3) names.push((el.innerText || el.textContent || "").trim().slice(0, 22));
      }
    }
    return {
      inspH: ir ? Math.round(ir.height) : null,
      bodyScroll: body ? { h: body.clientHeight, sh: body.scrollHeight } : null,
      lastFieldBottom: lr ? Math.round(lr.bottom) : null,
      inspBottom: ir ? Math.round(ir.bottom) : null,
      bottomTop: br ? Math.round(br.top) : null,
      overBottom,
      names,
      cut,
    };
  });
}

// ---------- U-22：画面裁剪的硬件编码器「看着禁用其实能点」 ----------
await openScreen(page, "视频", "画面裁剪");
await page.waitForTimeout(520);
out.encoders = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const rows = [...document.querySelectorAll(".inspector button, .inspector .seg button, .inspector label")];
  const cand = rows.filter((el) => /硬件|QSV|NVENC|AMF|VideoToolbox|VAAPI/.test(el.innerText || ""));
  return {
    count: cand.length,
    items: cand.slice(0, 8).map((el) => ({
      text: clean(el.innerText).slice(0, 24),
      cursor: getComputedStyle(el).cursor,
      disabled: el.disabled ?? null,
      ariaDisabled: el.getAttribute("aria-disabled"),
      pointerEvents: getComputedStyle(el).pointerEvents,
    })),
  };
});
await page.screenshot({ path: `${OUT}/r12-crop.png` });

console.log(JSON.stringify(out, null, 1));
await b.close();
process.exit(0);
