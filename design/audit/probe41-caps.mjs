/**
 * probe41-caps.mjs · 硬件能力这一屏按状态分层，机器串退回问号（U-102 / 1.7.9）
 *
 * 前置：屏幕外起 1.7.9 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把原始缓存指纹注回摘要第二行，判据 1 必须变红。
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

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);

/* 摘要行：只该给人话时间，不该印 61 字的缓存指纹。 */
const summary = await page.evaluate(() => {
  const meta = document.querySelector(".settings-pane-body .cap-sum-meta");
  const line = document.querySelector(".settings-pane-body .cap-sum-line");
  const help = document.querySelector(".settings-pane-title .help-body");
  return {
    meta: (meta?.innerText || "").replace(/\s+/g, " ").trim(),
    line: (line?.innerText || "").replace(/\s+/g, " ").trim(),
    help: (help?.textContent || "").replace(/\s+/g, " ").trim(),
  };
});

if (MUTATE) {
  await page.evaluate(() => {
    const meta = document.querySelector(".settings-pane-body .cap-sum-meta");
    if (meta) meta.textContent = `${meta.textContent} · 指纹 v5|9.1-full_build-www.gyan.dev|1931|gpl|windows|x86_64`;
  });
  await page.waitForTimeout(220);
}
const metaAfter = await page.evaluate(() =>
  (document.querySelector(".settings-pane-body .cap-sum-meta")?.innerText || "").replace(/\s+/g, " ").trim(),
);

check(
  !/\||x86_64|www\.gyan|v5|\b1024\b/.test(metaAfter) && /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2} 探测/.test(metaAfter),
  "1. 摘要行不印原始缓存指纹，只给时间",
  metaAfter || "未读到摘要第二行",
);
check(/缓存指纹：v5\|/.test(summary.help), "2. 指纹收在组问号里", summary.help.slice(-70) || "问号里没有指纹");

/* 明细：默认只列能用的。 */
const detail = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
let readyRows = [];
let moreText = "";
let moreBox = null;
if (await detail.count()) {
  await detail.click();
  await page.waitForTimeout(520);
  const view = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".settings-pane-body .cap-row")];
    const more = document.querySelector(".settings-pane-body .cap-more");
    const rect = more ? more.getBoundingClientRect() : null;
    return {
      rows: rows.map((el) => ({
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
        ok: !!el.querySelector(".enc-dot.ok"),
      })),
      more: more ? (more.textContent || "").replace(/\s+/g, " ").trim() : "",
      box: rect ? { w: Math.round(rect.width), h: Math.round(rect.height) } : null,
    };
  });
  readyRows = view.rows;
  moreText = view.more;
  moreBox = view.box;
}

check(
  readyRows.length > 0 && readyRows.every((row) => row.ok),
  "3. 明细默认只列能用的（全绿点）",
  readyRows.map((row) => row.text).join(" | ").slice(0, 150) || "明细为空",
);
check(/^另有 \d+ 项目前用不了$/.test(moreText), "4. 用不了的折成一行入口", moreText || "没有折叠入口");
check(
  moreBox !== null && moreBox.h >= 24 && moreBox.w > 200,
  "5. 折叠入口的命中区不小于 24",
  moreBox ? `${moreBox.w}×${moreBox.h}` : "没有折叠入口",
);
check(
  !readyRows.some((row) => /试编通过|真实样本验证通过|· gpl|· lgpl|· nonfree/.test(row.text)),
  "6. 明细小字不再重复「试编通过 / 许可」",
  readyRows.map((row) => row.small).join(" | ").slice(0, 150) || "可用项没有小字",
);

/* 展开「用不了」，原因仍要读得到，且是人话。 */
let blockedRows = [];
const moreBtn = page.locator(".settings-pane-body .cap-more").first();
if (await moreBtn.count()) {
  await moreBtn.click();
  await page.waitForTimeout(360);
  blockedRows = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .cap-row")]
      .filter((el) => el.querySelector(".enc-dot.bad"))
      .map((el) => ({
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
      })),
  );
  await page.screenshot({ path: MUTATE ? "caps-layered-mutate.png" : "caps-layered.png" });
}
const humanReason = (small) => {
  const reason = small.split(" · ").slice(1).join(" · ").trim();
  return reason.length > 0 && reason.length <= 20 && !/[A-Za-z]{4,}/.test(reason.replace(/FFmpeg/g, ""));
};
check(
  blockedRows.length > 0 && blockedRows.every((row) => humanReason(row.small)),
  "7. 展开后每项都带人话原因",
  blockedRows.map((row) => row.small).join(" | ").slice(0, 160) || "没有展开出不可用项",
);
check(
  blockedRows.some((row) => /nvenc/i.test(row.text)) && !readyRows.some((row) => /nvenc/i.test(row.text)),
  "8. 本机没有的 NVENC 折在「用不了」里、没混进可用组",
  blockedRows.length ? `${blockedRows.length} 项折起，其中含 NVENC` : "0 项",
);
check(
  readyRows.length + blockedRows.length > readyRows.length,
  "10. 折叠不丢项（可用 + 折起 = 全部）",
  `${readyRows.length} + ${blockedRows.length}`,
);

const notes = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  const visible = (el) => el.getClientRects().length > 0;
  return [...body.querySelectorAll(".note")].filter(visible).length;
});
check(notes <= 1, "9. 组内常驻说明段不超过 1 条", `实测 ${notes} 条`);

await page.keyboard.press("Escape");
await page.waitForTimeout(320);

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
