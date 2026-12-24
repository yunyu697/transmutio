/**
 * probe42-sheet.mjs · 展开明细时钉顶边、让面板往下长（U-103 / 1.7.10）
 *
 * 前置：屏幕外起 1.7.10 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：展开后把面板高度压回展开前（上一版的做法），判据 4 必须变红。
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

const box = () =>
  page.evaluate(() => {
    const modal = document.querySelector(".settings-modal");
    if (!modal) return null;
    const r = modal.getBoundingClientRect();
    const pane = document.querySelector(".settings-pane-body");
    const pr = pane ? pane.getBoundingClientRect() : null;
    const rows = [...document.querySelectorAll(".settings-pane-body .cap-row")];
    const visible = rows.filter((el) => {
      const rr = el.getBoundingClientRect();
      return pr && rr.top >= pr.top - 1 && rr.bottom <= pr.bottom + 1;
    }).length;
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      h: Math.round(r.height),
      pinned: document.querySelector(".settings-backdrop")?.getAttribute("data-pinned"),
      detail: modal.getAttribute("data-detail-open"),
      pid: "n/a",
      rows: rows.length,
      visible,
      vh: window.innerHeight,
    };
  });

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);

const before = await box();
check(
  before?.detail === "0" && before?.pinned === "0",
  "1. 未展开时面板不钉顶边（默认居中、高度随内容）",
  before ? `top=${before.top} h=${before.h} pinned=${before.pinned}` : "没读到弹窗",
);

const detailBtn = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
await detailBtn.click();
await page.waitForTimeout(560);

let after = await box();
if (MUTATE) {
  await page.evaluate((h) => {
    const modal = document.querySelector(".settings-modal");
    if (modal) modal.style.maxHeight = `${h}px`;
  }, before.h);
  await page.waitForTimeout(320);
  after = await box();
}

check(after?.pinned === "1" && after?.detail === "1", "2. 展开后进入钉顶边状态", after ? `pinned=${after.pinned}` : "没读到弹窗");
check(
  before && after && Math.abs(after.top - before.top) <= 2,
  "3. 顶边不动：刚点的按钮不会被顶跑",
  before && after ? `${before.top} → ${after.top}（差 ${after.top - before.top}）` : "缺读数",
);
check(
  before && after && after.h >= before.h + 40,
  "4. 面板往下长（至少多出 40）",
  before && after ? `${before.h} → ${after.h}（+${after.h - before.h}）` : "缺读数",
);
check(
  after && after.visible >= 8,
  "5. 一屏看得到 ≥8 项可用（上一版只有 3 项多）",
  after ? `${after.visible} / ${after.rows} 行在可视区内` : "缺读数",
);
check(
  after && after.bottom <= after.vh - 4,
  "6. 面板底边没长到屏幕外",
  after ? `bottom=${after.bottom} vh=${after.vh}` : "缺读数",
);

await page.screenshot({ path: MUTATE ? "sheet-tall-mutate.png" : "sheet-tall.png" });

await detailBtn.click();
await page.waitForTimeout(520);
const closed = await box();
check(
  closed?.pinned === "0" && before && Math.abs(closed.h - before.h) <= 8,
  "7. 收起后解除钉住，弹窗回到收起前高度",
  closed && before ? `h=${closed.h}（收起前 ${before.h}）pinned=${closed.pinned}` : "缺读数",
);

await page.locator(".settings-nav button").filter({ hasText: "外观" }).first().click();
await page.waitForTimeout(360);
const other = await box();
check(other?.pinned === "0", "8. 换组不会留着上一组的顶边", other ? `pinned=${other.pinned}` : "缺读数");

await page.keyboard.press("Escape");
await page.waitForTimeout(320);

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  const hit = reds.some((label) => label.startsWith("5."));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ") || "无"}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
