/**
 * probe46-caps-single.mjs · 明细可用行压成单行（U-106 / 1.8.1）
 *
 * 前置：屏幕外起 1.8.1 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把可用行的 <small> 强制换行（回到两行），判据 1 必须变红。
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

/* 反证：拿掉「同行」这一条 CSS —— 等于回到 1.8.0 的两行版。 */
if (MUTATE) {
  await page.addStyleTag({ content: ".cap-row:not(.cap-row-blocked) small{display:block;margin-left:0;margin-top:1px;}" });
  await page.waitForTimeout(120);
}

const read = () =>
  page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    if (!body) return null;
    const rows = [...body.querySelectorAll(".cap-row")];
    const shape = (el) => {
      const nm = el.querySelector(".nm");
      const small = el.querySelector("small");
      const rEl = el.getBoundingClientRect();
      const nmTop = nm ? nm.getBoundingClientRect().top : 0;
      const smTop = small ? small.getBoundingClientRect().top : null;
      const bodyBox = body.getBoundingClientRect();
      return {
        h: Math.round(rEl.height),
        vis: rEl.bottom <= bodyBox.bottom + 1 && rEl.top >= bodyBox.top - 1,
        delta: smTop === null ? null : Math.round(smTop - nmTop),
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
      };
    };
    const ready = rows.filter((el) => !el.classList.contains("cap-row-blocked")).map(shape);
    const blocked = rows.filter((el) => el.classList.contains("cap-row-blocked")).map(shape);
    const modal = document.querySelector(".settings-modal");
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      ready,
      blocked,
      readyVisible: ready.filter((r) => r.vis).length,
      blockedVisible: blocked.filter((r) => r.vis).length,
      overflowX: body.scrollWidth - body.clientWidth,
      modalBottom: modal ? Math.round(modal.getBoundingClientRect().bottom) : 0,
    };
  });

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(600);

const base = await read();
const readyTallest = Math.max(0, ...(base?.ready ?? []).map((r) => r.h));
const readyShortest = Math.min(999, ...(base?.ready ?? []).map((r) => r.h));

check(
  (base?.ready.length ?? 0) > 0 && readyTallest <= 32 && base.ready.every((r) => r.delta === null || r.delta < 6),
  "1. 能用的项是一行：名字在左、id · 类型 跟在后面同行",
  base ? `${base.ready.length} 行，最高 ${readyTallest}px，副行偏移 ${base.ready.map((r) => r.delta ?? "无副行").join("/")}` : "没读到明细",
);
check(
  (base?.ready.length ?? 0) > 0 && readyShortest >= 24,
  "2. 单行行高仍不低于 24",
  base ? `最矮 ${readyShortest}px` : "缺读数",
);
check(
  base !== null && base.overflowX === 0,
  "3. 单行不带来横向溢出",
  base ? `scrollWidth-clientWidth=${base.overflowX}` : "缺读数",
);

/* 展开「用不了」那组：原因必须另起一行、不许挤成半句。 */
const moreBtn = page.locator(".settings-pane-body .cap-more").first();
if (await moreBtn.count()) {
  await moreBtn.click();
  await page.waitForTimeout(320);
}
const opened = await read();
check(
  (opened?.blocked.length ?? 0) > 0 &&
    opened.blocked.every((r) => r.delta !== null && r.delta >= 10 && r.h >= 36) &&
    opened.blocked.every((r) => r.text.length > 6),
  "4. 用不了的项原因另起一行（不挤成半句、也不省略）",
  opened ? `${opened.blocked.length} 行，原因偏移 ${opened.blocked.map((r) => r.delta).join("/")}、行高 ${opened.blocked.map((r) => r.h).join("/")}` : "没读到明细",
);

/* 密度：同样高度里能看到的可用行数不许比两行版更少（这条只在真机包上量，不进 mock 门禁）。 */
check(
  (opened?.readyVisible ?? 0) >= 4,
  "5. 一屏可见的可用行不少于 4 行",
  opened ? `可见 ${opened.readyVisible}/${opened.ready.length} 行、视口 ${opened.vw}×${opened.vh}` : "缺读数",
);

check(
  opened !== null && opened.modalBottom <= opened.vh - 4,
  "6. 面板不越过视口底",
  opened ? `bottom=${opened.modalBottom} vh=${opened.vh}` : "缺读数",
);

await page.keyboard.press("Escape");
await page.waitForTimeout(260);

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  const hit = reds.some((label) => label.startsWith("1."));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ") || "无"}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
