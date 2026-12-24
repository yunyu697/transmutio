/**
 * probe39-trial.mjs · 「没有设备」不能再被说成「被占用或没有权限」（U-99 / 1.7.7）
 *
 * 前置：屏幕外起 1.7.7 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把 NVENC 那行小字改成已废弃的合并句「硬件设备被占用或没有权限」，
 * 1 / 3 两条必须各自变红。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const CACHE = join(process.env.APPDATA || "", "app.transmutio.desktop.gpl", "capabilities.json");
/* 界面允许出现的全部原因短语（编码侧）。新增档位必须同步这里，否则判据红。 */
const HW_REASONS = [
  "本机没有可用的硬件编码设备",
  "本机没有可用的硬件解码设备",
  "硬件设备正被其它程序占用",
  "没有访问硬件设备的权限",
  "当前 FFmpeg 构建未包含该编码器",
  "这条硬件加速路径在本平台用不了",
  "本机显卡不支持这个编码",
  "驱动或 FFmpeg 版本不支持这组参数",
  "试编未通过",
];
const STALE_MERGED = "被占用或没有权限";
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
/** 小字前半段是 `id · 硬件/软件 · 许可`，后面才是原因。 */
/* U-102 起明细分「能用 / 用不了」两组：小字只剩 `id · 硬件|软件` 或 `id · 原因`，原因从第二段开始。 */
const reasonOf = (small) => small.split(" · ").slice(1).join(" · ").trim();

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);

const detail = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
let rows = [];
if (await detail.count()) {
  await detail.click();
  await page.waitForTimeout(520);
  /* 用不了的那一组默认折起（U-102），先展开再读行。 */
  const moreBtn = page.locator('.settings-pane-body .cap-more').first();
  if (await moreBtn.count()) {
    await moreBtn.click();
    await page.waitForTimeout(320);
  }
  rows = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) => ({
      text: (el.innerText || "").replace(/\s+/g, " ").trim(),
      small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
    })),
  );
  if (MUTATE) {
    await page.evaluate((stale) => {
      const row = [...document.querySelectorAll(".settings-pane-body .cap-row")].find((el) =>
        (el.innerText || "").includes("h264_nvenc"),
      );
      const small = row?.querySelector("small");
      if (small) small.textContent = `h264_nvenc · 硬件 · lgpl · ${stale}`;
    }, STALE_MERGED);
  }
  await page.screenshot({ path: MUTATE ? "trial-class-mutate.png" : "trial-class.png" });
  rows = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) => ({
      text: (el.innerText || "").replace(/\s+/g, " ").trim(),
      small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
    })),
  );
  await detail.click();
  await page.waitForTimeout(260);
}

const rowOf = (id) => rows.find((row) => row.text.includes(id)) ?? null;
const reasonsOf = (ids) =>
  ids
    .map(rowOf)
    .filter(Boolean)
    .map((row) => reasonOf(row.small));
const allText = rows.map((row) => row.text).join(" | ");

/* 1. 本机首因是 Cannot load nvcuda.dll：这是「没有设备」，不是「被占用」 */
const nvenc = reasonsOf(["h264_nvenc", "hevc_nvenc", "av1_nvenc"]);
check(
  nvenc.length > 0 && nvenc.every((text) => text === "本机没有可用的硬件编码设备"),
  "1. 没有显卡的机器报「本机没有可用的硬件编码设备」",
  nvenc.join(" / ") || "未读到 NVENC 行",
);
/* 2. QSV 的 MFX session 建不起来，同样是「没有可用设备」 */
const qsv = reasonsOf(["h264_qsv", "hevc_qsv", "av1_qsv"]);
check(
  qsv.length === 0 || qsv.every((text) => text === "本机没有可用的硬件编码设备"),
  "2. QSV 建 session 失败也归「没有可用硬件设备」",
  qsv.join(" / ") || "这台机器的构建里没有 QSV 行",
);
/* 3. 合并句必须彻底消失：占用与没权限是两件事，动作也不同 */
check(
  !allText.includes(STALE_MERGED),
  "3. 明细里不再出现「被占用或没有权限」合并句",
  allText.includes(STALE_MERGED) ? "仍有合并句" : "0 次",
);
/* 4. 任何一条不可用的原因都必须落在固定短语集里 */
const stray = rows
  .map((row) => reasonOf(row.small))
  .filter((text) => text.length > 0 && text !== "硬件" && text !== "软件")
  .filter((text) => !HW_REASONS.includes(text));
check(stray.length === 0, "4. 不可用原因只出自固定短语集", stray.join(" / ").slice(0, 140) || "0 条例外");
/* 5. 指纹有版本前缀：缓存版本一变旧判定整份失效（本轮已到 v5） */
let cached = null;
try {
  cached = JSON.parse(readFileSync(CACHE, "utf8"));
} catch (error) {
  console.log(`  缓存读取失败：${String(error).slice(0, 80)}`);
}
const fingerprint = String(cached?.fingerprint ?? "");
check(
  /^v[0-9]+\|/.test(fingerprint),
  "5. 能力指纹带版本前缀（缓存口径一变就整份重探）",
  fingerprint || "未读到指纹",
);
/* 6. 缓存里的 reason 与界面同源，也必须落在短语集里 */
const cachedFailed = (cached?.capabilities?.videoEncoders ?? []).filter(
  (enc) => enc && enc.compiled === true && enc.allowed === true && enc.available === false,
);
const cachedStray = cachedFailed.map((enc) => String(enc.reason ?? "")).filter((text) => !HW_REASONS.includes(text));
check(
  cachedFailed.length > 0 && cachedStray.length === 0,
  "6. 缓存里的 reason 也在短语集内（界面与缓存同源）",
  cachedFailed.length ? `${cachedFailed.length} 条失败项` : "缓存里没有失败项",
);

await page.keyboard.press("Escape");
await page.waitForTimeout(320);

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  const hit = ["1.", "3."].every((prefix) => reds.some((label) => label.startsWith(prefix)));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ")}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
