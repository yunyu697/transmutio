/**
 * 第十八轮第二批取证（底栏并一行 / 去加号 / 图标全 SVG / 删品牌徽标 / 队列开关各一个入口）
 *   S1 左栏底部不再有「任务中心」按钮（编辑态与收起态都没有）
 *   S2 顶栏品牌只有字：没有 .mk「T」方块，DOM 里也没有 .brandmark/.appmark
 *   S3 底栏一行：.bottombar 是 grid，输出条与加入文件同一行（top 差 <4），状态行在下一行
 *   S4 加入文件按钮上没有加号（无文件时按钮内 svg 数 = 0）
 *   S5 界面里没有字形图标：没有只含 ×✕▸▾＋✓✗ 的可见元素
 *   S6 队列开关：胶囊开 → 列表出现；列表页签行 × 关 → 列表收起且胶囊回来；胶囊再开 → 又出现
 *   S7 窄窗 1014×650：胶囊开出右侧抽屉，抽屉里不重复给 ×（抽屉自带出口）
 * 用法：node design/audit/probe19-shot.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.TEMP + "\\sums152\\shots19\\";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const fails = [];
const notes = [];
const out = {};
const check = (label, ok, detail) => {
  out[label] = { ok, detail };
  if (!ok) fails.push(`[${label}] ${detail}`);
  else console.log(`[${label}] OK ${detail}`);
};

/* ---------- S1 左栏没有底栏，设置并入顶栏右侧 ---------- */
const nav = await page.evaluate(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
  };
  const top = document.querySelector(".top");
  const btns = top ? [...top.querySelectorAll("button")] : [];
  const named = btns.map((b) => (b.getAttribute("title") || b.getAttribute("aria-label") || b.textContent || "").trim());
  const theme = btns.find((b) => /主题|外观|深色|浅色/.test(b.getAttribute("title") || b.getAttribute("aria-label") || ""));
  const set = btns.find((b) => (b.getAttribute("title") || "") === "设置");
  const inFoot = [...document.querySelectorAll("button")].filter((b) => /任务中心|设置/.test(b.getAttribute("title") || "") && !b.closest(".top"));
  return {
    sideFoot: document.querySelectorAll(".side-foot, .rail-foot, .iconrow").length,
    queueBtns: btns.filter((b) => /任务中心|队列/.test(b.getAttribute("title") || "")).length,
    topNamed: named,
    theme: box(theme),
    set: box(set),
    outsideTop: inFoot.length,
  };
});
check(
  "S1 左栏无底栏·设置进顶栏",
  nav.sideFoot === 0 && nav.queueBtns === 0 && nav.set && nav.theme && nav.set.x > nav.theme.x && nav.outsideTop === 0,
  JSON.stringify(nav),
);

/* ---------- S2 顶栏品牌只有字 ---------- */
const brand = await page.evaluate(() => ({
  text: document.querySelector(".top .brand")?.textContent?.trim() ?? null,
  mk: document.querySelectorAll(".top .brand .mk").length,
  marks: document.querySelectorAll(".brandmark, .appmark").length,
  imgs: [...document.querySelectorAll(".top .brand img")].length,
}));
check("S2 品牌无徽标", brand.mk === 0 && brand.marks === 0 && brand.imgs === 0 && brand.text === "Transmutio", JSON.stringify(brand));

/* ---------- S3 底栏一行 ---------- */
const bar = await page.evaluate(() => {
  const bb = document.querySelector(".bottombar");
  if (!bb) return { found: false };
  const cs = getComputedStyle(bb);
  const of = bb.querySelector(".ofield");
  const add = bb.querySelector(".addrow") ?? bb.querySelector(".add");
  const fh = bb.querySelector(".fh");
  const r = (el) => (el ? el.getBoundingClientRect() : null);
  const sum = bb.querySelector(".ofield > summary");
  return {
    found: true,
    display: cs.display,
    gap: cs.columnGap,
    of: r(of) && { top: Math.round(r(of).top), h: Math.round(r(of).height), w: Math.round(r(of).width) },
    add: r(add) && { top: Math.round(r(add).top), h: Math.round(r(add).height), w: Math.round(r(add).width), cls: add.className },
    sum: r(sum) && { h: Math.round(r(sum).height) },
    fh: r(fh) && { top: Math.round(r(fh).top), h: Math.round(r(fh).height) },
    bar: { h: Math.round(r(bb).height) },
  };
});
if (!bar.found) fails.push("[S3] 没找到 .bottombar");
else {
  const sameRow = Math.abs(bar.of.top - bar.add.top) < 4;
  const fhBelow = bar.fh.top >= bar.of.top + bar.of.h - 2;
  check("S3 底栏一行", bar.display === "grid" && sameRow && fhBelow, JSON.stringify(bar));
}

/* ---------- S4 加入文件没有加号 ---------- */
const plus = await page.evaluate(() => {
  const main = document.querySelector(".bottombar .add .main");
  if (!main) return { found: false };
  const r = main.getBoundingClientRect();
  const add = main.closest(".add").getBoundingClientRect();
  return {
    found: true,
    svgs: main.querySelectorAll("svg").length,
    text: main.textContent.trim(),
    // 主按钮不能被右列挤没：文字「加入文件」在 13px 下约 56px，留 48 兜底
    mainW: Math.round(r.width),
    addW: Math.round(add.width),
    clipped: main.scrollWidth > main.clientWidth + 1,
  };
});
if (!plus.found) fails.push("[S4] 没找到加入文件按钮");
else {
  check("S4 加入文件无加号", plus.svgs === 0, JSON.stringify(plus));
  // 主按钮文字要完整：曾被右列压扁成「入文」（U-64），所以除了宽度还要比 scrollWidth。
  check(
    "S4b 主按钮文字不被压扁",
    plus.mainW >= 48 && !plus.clipped && plus.text === "加入文件",
    `mainW=${plus.mainW} addW=${plus.addW} clipped=${plus.clipped} text=${plus.text}`,
  );
}

/* ---------- S5 没有字形图标 ---------- */
const glyph = await page.evaluate(() => {
  const set = new Set(["×", "✕", "▸", "▾", "＋", "✓", "✗", "▴", "◂", "▪"]);
  const hits = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("script, style, textarea")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (own && own.length <= 2 && [...own].every((ch) => set.has(ch))) {
      hits.push({ tag: el.tagName.toLowerCase(), cls: (el.className || "").toString().slice(0, 40), text: own });
    }
  }
  return hits;
});
check("S5 无字形图标", glyph.length === 0, glyph.length ? JSON.stringify(glyph.slice(0, 6)) : "0 处");

await page.screenshot({ path: OUT + "r19-bottombar.png" });

/* ---------- S6 队列开关 ---------- */
const openFromPill = async () => {
  const r = await page.evaluate(() => {
    const q = document.querySelector(".qpill");
    q?.click();
    return !!q;
  });
  await page.waitForTimeout(650);
  return r;
};
const state = () =>
  page.evaluate(() => {
    const tasks = document.querySelector(".tasks");
    const cs = tasks ? getComputedStyle(tasks) : null;
    return {
      phase: document.querySelector(".body")?.getAttribute("data-phase"),
      tasksShown: !!tasks && cs.display !== "none",
      close: document.querySelectorAll(".tasks .tasks-close").length,
      pill: !!document.querySelector(".qpill"),
      backdrop: !!document.querySelector(".drawer-backdrop"),
    };
  });

const s0 = await state();
if (!s0.pill) notes.push("[S6] 起始态没有胶囊（可能已在队列态且列表展开）");
if (s0.pill) await openFromPill();
const s1 = await state();
check("S6a 胶囊开列表", s1.tasksShown && s1.close === 1 && !s1.pill, JSON.stringify(s1));
await page.screenshot({ path: OUT + "r19-queue.png" });

await page.evaluate(() => document.querySelector(".tasks .tasks-close")?.click());
await page.waitForTimeout(650);
const s2 = await state();
check("S6b ×关列表", !s2.tasksShown && s2.pill, JSON.stringify(s2));
await page.screenshot({ path: OUT + "r19-queue-closed.png" });

await openFromPill();
const s3 = await state();
check("S6c 胶囊再开", s3.tasksShown && s3.close === 1 && !s3.pill, JSON.stringify(s3));

/* ---------- S7 窄窗：胶囊开抽屉 ---------- */
const session = await page.context().newCDPSession(page);
await session.send("Emulation.setDeviceMetricsOverride", { width: 1014, height: 650, deviceScaleFactor: 2, mobile: false });
await page.waitForTimeout(900);
const n0 = await state();
if (!n0.pill) notes.push("[S7] 窄窗下没有胶囊（预期列表收起→胶囊出现）");
if (n0.pill) await openFromPill();
const n1 = await page.evaluate(() => ({
  drawer: !!document.querySelector(".tasks-drawer"),
  drawerClose: document.querySelectorAll(".tasks-drawer .tasks-drawer-close").length,
  innerClose: document.querySelectorAll(".tasks-drawer .tasks .tasks-close").length,
  drawerTasks: !!document.querySelector(".tasks-drawer .tasks"),
}));
check("S7 窄窗抽屉", n1.drawer && n1.drawerTasks && n1.drawerClose === 1 && n1.innerClose === 0, JSON.stringify(n1));
await page.screenshot({ path: OUT + "r19-narrow.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await session.send("Emulation.clearDeviceMetricsOverride");
await page.waitForTimeout(400);

console.log("\n===== 第十八轮第二批 =====");
console.log(JSON.stringify(out, null, 2));
if (fails.length) {
  console.log("\nFAIL 共 " + fails.length + " 条");
  for (const f of fails) console.log("  " + f);
  process.exitCode = 1;
} else {
  console.log("\nPASS 全部断言通过，截图在 " + OUT);
}
if (notes.length) for (const n of notes) console.log("  备注 " + n);

await b.close();
