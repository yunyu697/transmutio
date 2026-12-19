/**
 * 第九轮断言：U-34 右键覆盖主区/参数栏、U-23 焦点环、U-31 `/` 与 Ctrl+K 聚焦搜索。
 * 全部走真实鼠标与键盘事件（CDP 连实机包），不注入 React fiber。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
};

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
  await page.waitForTimeout(620);
}

async function pointIn(page, selector, fx, fy) {
  return page.evaluate(
    ({ selector, fx, fy }) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * fx), y: Math.round(r.top + r.height * fy) };
    },
    { selector, fx, fy },
  );
}

async function rightClick(page, selector, fx, fy) {
  const pt = await pointIn(page, selector, fx, fy);
  if (!pt) return null;
  await page.mouse.click(pt.x, pt.y, { button: "right" });
  await page.waitForTimeout(220);
  return pt;
}

const menuState = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].map((el) => ({
      label: (el.querySelector(".ctx-label")?.textContent || "").trim(),
      disabled: el.classList.contains("disabled"),
      danger: el.classList.contains("danger"),
      checked: !!el.querySelector(".ctx-check"),
      hint: (el.querySelector(".ctx-hint")?.textContent || "").trim() || null,
    })),
  );

const clickMenu = async (page, label) => {
  const ok = await page.evaluate((label) => {
    const el = [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].find(
      (e) => (e.querySelector(".ctx-label")?.textContent || "").trim() === label,
    );
    if (!el) return false;
    el.click();
    return true;
  }, label);
  await page.waitForTimeout(320);
  return ok;
};

const dropFiles = async (page, selector, paths) => {
  const target = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  }, selector);
  if (!target) return false;
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: target },
  );
  return true;
};

// U-44 之后文件行在 main 的 FileTable 里（.ds-drop 只是那条 38px 窄条），按 tbody tr 取。
const rows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".filetable tbody tr")].map((tr) =>
      (tr.querySelector(".fl-name")?.textContent || "").trim(),
    ),
  );

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(400);

// ---------- U-34 主区 ----------
await openScreen(page, "视频", "视频转码");
await page.waitForTimeout(400);

await rightClick(page, ".wb-main", 0.5, 0.92);
let mainMenu = await menuState(page);
check("主区右键出菜单", mainMenu.length >= 4, mainMenu.map((m) => m.label).join(" | "));
const labels = mainMenu.map((m) => m.label);
check("主区含「加入文件…」", labels.includes("加入文件…"), labels.join("|"));
check("主区含「按文件名排序」", labels.includes("按文件名排序"), labels.join("|"));
check("主区含「恢复添加顺序」", labels.includes("恢复添加顺序"), labels.join("|"));
check("主区含「清空清单」", labels.includes("清空清单"), labels.join("|"));
check(
  "0 条时「清空清单」禁用",
  (mainMenu.find((m) => m.label === "清空清单") || {}).disabled === true,
  JSON.stringify(mainMenu.find((m) => m.label === "清空清单")),
);
check(
  "无排序时「恢复添加顺序」禁用",
  (mainMenu.find((m) => m.label === "恢复添加顺序") || {}).disabled === true,
  JSON.stringify(mainMenu.find((m) => m.label === "恢复添加顺序")),
);
check(
  "不足 2 条时「按文件名排序」禁用并说明",
  (mainMenu.find((m) => m.label === "按文件名排序") || {}).disabled === true &&
    (mainMenu.find((m) => m.label === "按文件名排序") || {}).hint === "清单不足 2 条",
  JSON.stringify(mainMenu.find((m) => m.label === "按文件名排序")),
);
await page.screenshot({ path: `${OUT}/r9-main-menu.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(160);

// 有文件后再右键：排序可用
await dropFiles(page, ".ds-drop", [MEDIA + "演示片B.mp4", MEDIA + "演示片A.mp4"]);
await page.waitForTimeout(1600);
const beforeSort = await rows(page);
check("投放后清单有 2 行", beforeSort.length === 2, JSON.stringify(beforeSort));
await rightClick(page, ".wb-main", 0.5, 0.04);
const filledMenu = await menuState(page);
check(
  "有文件时「清空清单」可用",
  (filledMenu.find((m) => m.label === "清空清单") || {}).disabled === false,
  JSON.stringify(filledMenu.find((m) => m.label === "清空清单")),
);
const u34sort = await clickMenu(page, "按文件名排序");
const afterSort = await rows(page);
check("点「按文件名排序」执行", u34sort, `before=${JSON.stringify(beforeSort)} after=${JSON.stringify(afterSort)}`);
check("排序后顺序变化", JSON.stringify(beforeSort) !== JSON.stringify(afterSort), JSON.stringify(afterSort));
await rightClick(page, ".wb-main", 0.5, 0.04);
const sortedMenu = await menuState(page);
check(
  "排序后「按文件名排序」打勾",
  (sortedMenu.find((m) => m.label === "按文件名排序") || {}).checked === true,
  JSON.stringify(sortedMenu.find((m) => m.label === "按文件名排序")),
);
await page.screenshot({ path: `${OUT}/r9-main-menu-sorted.png` });
await clickMenu(page, "恢复添加顺序");
const restored = await rows(page);
check("恢复添加顺序生效", JSON.stringify(restored) === JSON.stringify(beforeSort), JSON.stringify(restored));

// 行内右键仍然是行自己的菜单（不能被主区菜单吃掉，也不能叠两层）
const rowPt = await page.evaluate(() => {
  const el = document.querySelector(".filetable tbody tr");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width * 0.4), y: Math.round(r.top + r.height / 2) };
});
if (rowPt) {
  await page.mouse.click(rowPt.x, rowPt.y, { button: "right" });
  await page.waitForTimeout(220);
  const panels = await page.evaluate(() => document.querySelectorAll(".ctx-panel").length);
  const rowMenu = await menuState(page);
  check("文件行右键只有一层菜单", panels === 1, `panels=${panels} labels=${rowMenu.map((m) => m.label).join("|")}`);
  check("文件行右键是行操作而非主区动作", !rowMenu.some((m) => m.label === "清空清单"), rowMenu.map((m) => m.label).join("|"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(160);
} else {
  check("文件行右键只有一层菜单", false, "找不到文件行");
}

// ---------- U-34 参数栏 ----------
const presetsBefore = await page.evaluate(() => document.querySelectorAll(".ps").length);
await rightClick(page, ".inspector", 0.012, 0.5);
const inspMenu = await menuState(page);
const inspLabels = inspMenu.map((m) => m.label);
check("参数栏右键出菜单", inspMenu.length >= 2, inspLabels.join(" | "));
check(
  "参数栏首行是当前预设信息",
  inspLabels[0] === "当前：手动调参" || inspLabels[0].startsWith("当前预设："),
  inspLabels[0],
);
check("参数栏含「把当前参数存为预设」", inspLabels.includes("把当前参数存为预设"), inspLabels.join("|"));
await page.screenshot({ path: `${OUT}/r9-inspector-menu.png` });
const saved = await clickMenu(page, "把当前参数存为预设");
const presetsAfter = await page.evaluate(() => document.querySelectorAll(".ps").length);
check("参数栏「存为预设」真的加了一条", saved && presetsAfter === presetsBefore + 1, `before=${presetsBefore} after=${presetsAfter}`);

// 再右键：出现「删除当前预设」，点它把刚存的删掉
await rightClick(page, ".inspector", 0.012, 0.5);
const inspMenu2 = await menuState(page);
const insp2 = inspMenu2.map((m) => m.label);
check("自建预设生效时出现「删除当前预设」", insp2.includes("删除当前预设"), insp2.join("|"));
check("首行显示刚存的预设名", (insp2[0] || "").startsWith("当前预设："), insp2[0]);
await page.screenshot({ path: `${OUT}/r9-inspector-menu-custom.png` });
await clickMenu(page, "删除当前预设");
const presetsFinal = await page.evaluate(() => document.querySelectorAll(".ps").length);
check("「删除当前预设」真的删掉", presetsFinal === presetsBefore, `before=${presetsBefore} final=${presetsFinal}`);

// 预设 chip 自己的右键仍在（单层）
const chipPt = await page.evaluate(() => {
  const el = document.querySelector(".ps");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
});
if (chipPt) {
  await page.mouse.click(chipPt.x, chipPt.y, { button: "right" });
  await page.waitForTimeout(220);
  const panels = await page.evaluate(() => document.querySelectorAll(".ctx-panel").length);
  const chipMenu = (await menuState(page)).map((m) => m.label);
  check("预设 chip 右键只有一层菜单", panels === 1, `panels=${panels}`);
  check(
    "预设 chip 右键是预设自身菜单",
    chipMenu.includes("删除这个预设") || chipMenu.includes("内置预设不能删除"),
    chipMenu.join("|"),
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(160);
} else {
  check("预设 chip 右键只有一层菜单", false, "找不到 .ps");
}

// ---------- U-23 焦点环 ----------
await page.mouse.click(700, 60); // 点空白处清掉焦点
await page.waitForTimeout(120);
await page.keyboard.press("Tab");
await page.waitForTimeout(160);
const focusRing = await page.evaluate(() => {
  const el = document.activeElement;
  if (!el) return null;
  const s = getComputedStyle(el);
  return {
    tag: el.tagName,
    cls: (el.className || "").toString().slice(0, 40),
    width: s.outlineWidth,
    color: s.outlineColor,
    style: s.outlineStyle,
    offset: s.outlineOffset,
  };
});
check("Tab 后焦点元素有可见描边", focusRing && focusRing.style !== "none" && parseFloat(focusRing.width) >= 2, JSON.stringify(focusRing));
check(
  "焦点环不是近黑色",
  focusRing && focusRing.color !== "rgb(0, 0, 0)" && focusRing.color !== "rgba(0, 0, 0, 0)",
  focusRing?.color,
);
await page.screenshot({ path: `${OUT}/r9-focus-ring.png` });

// ---------- U-31 / 与 Ctrl+K ----------
await page.mouse.click(700, 60);
await page.waitForTimeout(120);
await page.keyboard.press("Control+KeyK");
await page.waitForTimeout(360);
const ctrlK = await page.evaluate(() => ({
  focused: document.activeElement?.matches(".searchbox input") === true,
  cls: document.activeElement?.className,
}));
check("Ctrl+K 聚焦侧栏搜索", ctrlK.focused, JSON.stringify(ctrlK));
await page.keyboard.type("视频");
await page.waitForTimeout(260);
const typed = await page.evaluate(() => document.querySelector(".searchbox input")?.value || "");
check("Ctrl+K 后可输入", typed === "视频", typed);
await page.keyboard.press("Escape");
await page.waitForTimeout(180);
await page.keyboard.press("Escape");
await page.waitForTimeout(220);
const afterEsc = await page.evaluate(() => ({
  value: document.querySelector(".searchbox input")?.value || "",
  focused: document.activeElement?.matches(".searchbox input") === true,
}));
check("Esc 清空搜索", afterEsc.value === "", JSON.stringify(afterEsc));
check("第二个 Esc 交出焦点", afterEsc.focused === false, JSON.stringify(afterEsc));
await page.screenshot({ path: `${OUT}/r9-search-ctrlk.png` });

await page.keyboard.press("Slash");
await page.waitForTimeout(320);
const slash = await page.evaluate(() => ({
  focused: document.activeElement?.matches(".searchbox input") === true,
  value: document.querySelector(".searchbox input")?.value || "",
}));
check("/ 再次聚焦搜索", slash.focused, JSON.stringify(slash));
await page.keyboard.press("Escape");
await page.waitForTimeout(160);

// 在输入框里打斜杠不能被抢走
await page.evaluate(() => {
  const box = document.querySelector(".mtools input, .inspector input");
  if (box) box.focus();
});
await page.keyboard.type("/");
await page.waitForTimeout(220);
const slashInField = await page.evaluate(() => ({
  inSearch: document.activeElement?.matches(".searchbox input") === true,
  tag: document.activeElement?.tagName,
  value: document.activeElement?.value,
}));
check("/ 在别的输入框里不抢焦点", slashInField.inSearch === false, JSON.stringify(slashInField));

// 侧栏收起态：Ctrl+K 先展开再聚焦
const collapsedOk = await page.evaluate(() => {
  const btn = document.querySelector('button[title="隐藏侧栏"]');
  if (!btn) return "no-toggle";
  btn.click();
  return "clicked";
});
await page.waitForTimeout(400);
const railState = await page.evaluate(() => ({
  rail: document.querySelector(".body.rail") !== null,
  hasSearch: document.querySelector(".searchbox input") !== null,
}));
await page.keyboard.press("Control+KeyK");
await page.waitForTimeout(520);
const afterExpand = await page.evaluate(() => ({
  rail: document.querySelector(".body.rail") !== null,
  focused: document.activeElement?.matches(".searchbox input") === true,
}));
check("收起态 Ctrl+K 会先展开侧栏", collapsedOk === "clicked" && railState.rail && !railState.hasSearch, JSON.stringify({ collapsedOk, railState }));
check("展开后焦点进搜索框", afterExpand.focused === true, JSON.stringify(afterExpand));
await page.screenshot({ path: `${OUT}/r9-search-collapsed.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(160);

const bad = results.filter((r) => !r.ok);
console.log(
  JSON.stringify(
    {
      total: results.length,
      pass: results.length - bad.length,
      fail: bad.length,
      results,
    },
    null,
    1,
  ),
);
await b.close();
process.exit(0);



