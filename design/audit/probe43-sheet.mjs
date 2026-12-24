/**
 * probe43-sheet.mjs · 明细里的搜索与三档状态（U-105 / 1.7.11）
 *
 * 前置：屏幕外起 1.7.11 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把搜索过滤整个摘掉（只留控件不生效），判据 3 必须变红。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const read = () =>
  page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const modal = document.querySelector(".settings-modal");
    if (!body) return null;
    const rows = [...body.querySelectorAll(".cap-row")];
    return {
      rows: rows.map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
      bad: rows.filter((el) => el.querySelector(".enc-dot.bad")).length,
      ok: rows.filter((el) => el.querySelector(".enc-dot.ok")).length,
      small: rows.filter((el) => el.querySelector("small")).length,
      more: (body.querySelector(".cap-more")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      empty: (body.querySelector(".cap-empty")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      filterText: (body.querySelector(".cap-filter")?.textContent ?? "").replace(/\s+/g, ""),
      seg: [...body.querySelectorAll(".cap-filter .segmented button")].map((el) => el.textContent.trim()),
      bottom: modal ? Math.round(modal.getBoundingClientRect().bottom) : 0,
      vh: window.innerHeight,
    };
  });

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first().click();
await page.waitForTimeout(560);

const base = await read();
check(
  base?.seg.join("/") === "全部/可用/用不了" && base?.filterText === "全部可用用不了",
  "1. 明细顶部一行搜索 + 三档状态，控件之外没有说明句",
  base ? `档位=${base.seg.join("/")} 过滤区文字=「${base.filterText}」` : "没读到明细",
);

/* 反证：把全部行先缓存起来，搜索后再原样塞回去 —— 模拟「控件在、过滤不生效」。 */
if (MUTATE) {
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll(".settings-pane-body .cap-filter .segmented button")].find(
      (el) => el.textContent.trim() === "用不了",
    );
    chip?.click();
  });
  await page.waitForTimeout(240);
  await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    window.__all = [...body.querySelectorAll(".cap-row")].map((el) => el.cloneNode(true));
    const all = [...document.querySelectorAll(".settings-pane-body .cap-filter .segmented button")].find(
      (el) => el.textContent.trim() === "全部",
    );
    all?.click();
  });
  await page.waitForTimeout(240);
}

const search = page.locator(".settings-pane-body .cap-search input").first();
await search.fill("nvenc");
await page.waitForTimeout(220);
if (MUTATE) {
  await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    (window.__all ?? []).forEach((node) => body.appendChild(node.cloneNode(true)));
  });
  await page.waitForTimeout(220);
}
const searched = await read();
/* 全部行数 = 默认可见的可用项 + 折起来的不可用项。 */
const foldedCount = Number((base?.more.match(/另有 (\d+) 项/) ?? [])[1] ?? 0);
const allCount = (base?.rows.length ?? 0) + foldedCount;
check(
  searched !== null && searched.rows.length > 0 && searched.rows.every((row) => /nvenc/i.test(row)) && searched.more === "",
  "2. 输入搜索词只留命中的行，命中的不可用项直接摊开（不再折）",
  searched ? `${searched.rows.length} 行：${searched.rows.join(" | ").slice(0, 90)}` : "没读到明细",
);
check(
  searched !== null && searched.rows.length < allCount,
  "3. 搜索真的收窄了列表",
  searched ? `全部 ${allCount} 行 → 搜索 ${searched.rows.length} 行` : "缺读数",
);

await search.fill("");
await page.waitForTimeout(180);
const chip = (label) => page.locator(".settings-pane-body .cap-filter .segmented button").filter({ hasText: label }).first();
await chip("用不了").click();
await page.waitForTimeout(240);
const blockedOnly = await read();
check(
  blockedOnly !== null && blockedOnly.rows.length > 0 && blockedOnly.ok === 0 && blockedOnly.bad === blockedOnly.rows.length && blockedOnly.small === blockedOnly.rows.length,
  "4. 「用不了」只留不可用项，每项都带原因",
  blockedOnly ? `${blockedOnly.rows.length} 行、bad=${blockedOnly.bad}、带原因 ${blockedOnly.small}` : "没读到明细",
);

await chip("可用").click();
await page.waitForTimeout(240);
const readyOnly = await read();
check(
  readyOnly !== null && readyOnly.bad === 0 && readyOnly.ok === readyOnly.rows.length && readyOnly.rows.length === base.rows.length,
  "5. 「可用」只留可用项，与默认视图行数一致",
  readyOnly && base ? `${readyOnly.rows.length} 行（默认 ${base.rows.length}）、ok=${readyOnly.ok}` : "缺读数",
);

await search.fill("zzzz");
await page.waitForTimeout(240);
const noHit = await read();
check(
  noHit !== null && noHit.rows.length === 0 && noHit.empty === "没有匹配的项" && noHit.bottom <= noHit.vh - 4,
  "6. 查不到只给一行话，不留大片空白、也不越视口底",
  noHit ? `行 ${noHit.rows.length}、提示「${noHit.empty}」、bottom=${noHit.bottom} vh=${noHit.vh}` : "没读到明细",
);

await search.fill("");
await chip("全部").click();
await page.waitForTimeout(240);
const restored = await read();
check(
  restored !== null && restored.rows.length === base.rows.length && /另有 \d+ 项目前用不了/.test(restored.more),
  "7. 清掉搜索与筛选回到默认视图",
  restored ? `${restored.rows.length} 行、折叠入口「${restored.more}」` : "没读到明细",
);

await page.locator(".settings-pane-body button").filter({ hasText: /收起明细/ }).first().click();
await page.waitForTimeout(420);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(520);
const reopened = await read();
check(
  reopened !== null && reopened.rows.length === base.rows.length && /另有 \d+ 项目前用不了/.test(reopened.more),
  "8. 收起再展开，搜索词与筛选不残留",
  reopened ? `${reopened.rows.length} 行、折叠入口「${reopened.more}」` : "没读到明细",
);

await page.keyboard.press("Escape");
await page.waitForTimeout(280);

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  /* 锚点取「搜索只剩命中的行」：它直接量这条能力，不依赖行数基线。 */
  const hit = reds.some((label) => label.startsWith("2."));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ") || "无"}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
