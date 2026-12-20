/**
 * 第十八轮第四批取证：投放区不占位，整窗可拖
 *   V1 面板里没有任何投放区容器（.ds-drop / .dropzone / .dz 均 0）
 *   V2 五个方法面板的可用高度没有被「虚线大格子」占掉：主区里没有高度 >120 的虚线框
 *   V3 播报真 → .dropveil 出现，fixed 全窗覆盖、提示文案在、不拦截指针（pointer-events none）
 *   V4 播报假 → .dropveil 消失
 *   V5 空清单文案已改成「把文件拖到窗口任意位置…」
 * 用法：node design/audit/probe19-veil.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.TEMP + "\\sums152\\shots19\\";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

const fails = [];
const check = (label, ok, detail) => {
  if (!ok) fails.push(`[${label}] ${detail}`);
  else console.log(`[${label}] OK ${detail}`);
};

/* V1 无投放区容器 */
const v1 = await page.evaluate(() => ({
  dsDrop: document.querySelectorAll(".ds-drop").length,
  dropzone: document.querySelectorAll(".dropzone").length,
  dz: document.querySelectorAll(".dz").length,
}));
check("V1 无投放区容器", v1.dsDrop + v1.dropzone + v1.dz === 0, JSON.stringify(v1));

/* V2 主区没有大块虚线框（去掉假区域后不再白占） */
const v2 = await page.evaluate(() => {
  const hits = [];
  for (const el of document.querySelectorAll(".workbench *, .stage *, main *")) {
    const cs = getComputedStyle(el);
    if (cs.borderStyle !== "dashed") continue;
    const r = el.getBoundingClientRect();
    if (r.height > 120) hits.push({ cls: el.className?.toString?.().slice(0, 40), h: Math.round(r.height) });
  }
  return hits;
});
check("V2 无高>120 的虚线框", v2.length === 0, JSON.stringify(v2));

/* V3 播报真 → 浮层出现 */
const v3 = await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent("transmutio:drop-hover", { detail: true }));
  return new Promise((res) =>
    setTimeout(() => {
      const el = document.querySelector(".dropveil");
      if (!el) return res({ found: false });
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      res({
        found: true,
        pos: cs.position,
        pe: cs.pointerEvents,
        z: cs.zIndex,
        w: Math.round(r.width),
        h: Math.round(r.height),
        text: el.textContent?.trim(),
      });
    }, 200),
  );
});
check(
  "V3 播报真→浮层出现",
  v3.found && v3.pos === "fixed" && v3.pe === "none" && v3.w > 900 && v3.h > 500,
  JSON.stringify(v3),
);
await page.screenshot({ path: OUT + "r19-dropveil.png" });

/* V4 播报假 → 浮层消失 */
const v4 = await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent("transmutio:drop-hover", { detail: false }));
  return new Promise((res) => setTimeout(() => res(document.querySelectorAll(".dropveil").length), 200));
});
check("V4 播报假→浮层消失", v4 === 0, `count=${v4}`);

/* V5 空态文案（编辑相位主区的 wb-tip 就在眼前，一句操作语指整窗拖入，解释收进问号）
   应用会记住上次选的方法，所以先显式回到「视频 · 转码与压缩」，不然上一支探针留在哪屏就查哪屏。 */
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "视频");
  if (g) g.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (m) m.click();
});
await page.waitForTimeout(700);
const v5 = await page.evaluate(() => {
  // 空态从 .wb-blank 改成 .wb-tip（一句话 + 问号），文案也改成指「拖进窗口」。
  const el = document.querySelector(".wb-tip");
  const t = el?.innerText ?? "";
  const q = el?.querySelector(".help-q") ?? null;
  const body = el?.querySelector(".help-body") ?? null;
  const bodyH = body ? body.getBoundingClientRect().height : -1;
  return {
    found: Boolean(el),
    hit: /拖进窗口/.test(t),
    q: Boolean(q),
    bodyH,
    text: t.replace(/\n+/g, " | ").slice(0, 90),
  };
});
check(
  "V5 空态指整窗拖入·解释收进问号",
  v5.found && v5.hit && v5.q && v5.bodyH === 0,
  JSON.stringify(v5),
);

if (fails.length) {
  console.log("FAIL\n" + fails.join("\n"));
  process.exit(1);
}
console.log("PASS 全部断言通过，截图在 " + OUT);
await b.close();
