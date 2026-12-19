/**
 * 第八轮：U-38（预设只留右栏一个入口）+ U-39（配色卡不再挂「被覆盖」）。
 * 26 屏全量扫底栏，再进设置点四套配色与 HIG，断言 data-palette / data-skin 真跟着走。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];

const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

async function openScreen(g, m) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1600);
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, g);
  await page.waitForTimeout(240);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, m);
  await page.waitForTimeout(480);
}

const scan = () =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const sw = document.querySelector(".add .sw");
    return {
      swSelects: document.querySelectorAll(".add .sw select, .sw select").length,
      swText: clean(sw?.innerText),
      swx: document.querySelectorAll(".sw .swx").length,
      chips: document.querySelectorAll(".ps-list .ps").length,
      chipOn: clean(document.querySelector(".ps.on")?.innerText),
      chipEntryBesideSelect: document.querySelectorAll(".sw option").length,
      head: clean(document.querySelector(".wb-head h1")?.innerText),
    };
  });

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1700);
const groups = await page.evaluate(() =>
  [...document.querySelectorAll("button.grow")].map((e) => e.innerText.trim()).filter(Boolean),
);
const matrix = [];
for (const g of groups) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, g);
  await page.waitForTimeout(240);
  const ms = await page.evaluate(() => [...document.querySelectorAll("button.side-method")].map((e) => e.innerText.trim()));
  matrix.push([g, ms]);
}

const rows = [];
for (const [g, methods] of matrix) {
  for (const m of methods) {
    await openScreen(g, m);
    const s = await scan();
    rows.push({
      g,
      m,
      ...s,
      ok: s.swSelects === 0 && s.swx === (s.chipOn ? 1 : 0),
    });
  }
}
const bad = rows.filter((r) => !r.ok);
console.log("SCREENS", rows.length, "BAD", bad.length);
if (bad.length) console.log("BAD-ROWS", JSON.stringify(bad, null, 1));
console.log("SAMPLE", JSON.stringify(rows.slice(0, 4), null, 0));

// 底栏特写：先选一套预设，再点 ✕ 回到手动
await openScreen("视频", "视频转码");
await page.evaluate(() => {
  const chip = [...document.querySelectorAll(".ps")].find((e) => !e.classList.contains("on"));
  if (chip) chip.click();
});
await page.waitForTimeout(500);
const withPreset = await scan();
await page.screenshot({ path: `${OUT}/r8-sw-with-preset.png` });
await page.evaluate(() => document.querySelector(".sw .swx")?.click());
await page.waitForTimeout(500);
const cleared = await scan();
console.log("CLEAR", JSON.stringify({ withPreset, cleared }, null, 1));
await page.screenshot({ path: `${OUT}/r8-sw-cleared.png` });

// U-39：设置页五张卡
await page.evaluate(() => {
  const el = document.querySelector('button[aria-label="设置"]');
  if (el) el.click();
});
await page.waitForTimeout(700);
const cards = await page.evaluate(() => {
  const dlg = document.querySelector(".settings-backdrop");
  const all = [...(dlg || document).querySelectorAll(".palette")];
  return {
    count: all.length,
    dim: all.filter((e) => e.classList.contains("dim")).length,
    items: all.map((e) => ({
      t: (e.innerText || "").replace(/\s+/g, " ").trim().slice(0, 30),
      on: e.classList.contains("on"),
      aria: e.getAttribute("aria-pressed"),
      coveredText: /被覆盖/.test(e.innerText || ""),
    })),
    coveredInSheet: /被覆盖/.test((dlg || document).innerText || ""),
  };
});
console.log("CARDS", JSON.stringify(cards, null, 1));

const clickPalette = (name) =>
  page.evaluate((name) => {
    const el = [...document.querySelectorAll(".palette")].find((e) => (e.innerText || "").includes(name));
    if (!el) return null;
    el.click();
    return el.innerText.replace(/\s+/g, " ").trim().slice(0, 24);
  }, name);

const state = () =>
  page.evaluate(() => ({
    palette: document.documentElement.getAttribute("data-palette"),
    skin: document.documentElement.getAttribute("data-skin"),
    theme: document.documentElement.getAttribute("data-theme"),
    bg: getComputedStyle(document.documentElement).getPropertyValue("--ff-bg").trim(),
    accent: getComputedStyle(document.documentElement).getPropertyValue("--ds-color-accent").trim(),
  }));

const trail = [];
for (const name of ["苔原", "暖砂", "深海", "HIG"]) {
  const clicked = await clickPalette(name);
  await page.waitForTimeout(600);
  trail.push({ name, clicked, ...(await state()) });
}
console.log("PALETTE-TRAIL", JSON.stringify(trail, null, 1));
await page.screenshot({ path: `${OUT}/r8-settings-palette.png` });

await b.close();
process.exit(0);
