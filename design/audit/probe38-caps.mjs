/**
 * probe38-caps.mjs · 编码器不可用只报人话，原始日志留在诊断缓存（U-98 / 1.7.6）
 *
 * 前置：屏幕外起 1.7.6 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把 NVENC 那行的小字改回原始 ffmpeg 报错，
 * 1 / 3 两条必须各自变红。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const CACHE = join(
  process.env.APPDATA || "",
  "app.transmutio.desktop.gpl",
  "capabilities.json",
);
const RAW = "[vost#0:0/h264_nvenc @ 000001205a89da00] Terminating thread with error: Invalid argument";
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
/** 中文短语的界线：不出现连续 4 个拉丁字母、不出现 ffmpeg 日志特征。
    小字前半段是 `id · 硬件/软件 · 许可`，只有后面才是「原因」，判据只认原因那一段。 */
/* U-102 起明细分两组：小字只剩 `id · 硬件|软件` 或 `id · 原因`，原因从第二段开始。 */
const reasonOf = (small) => small.split(" · ").slice(1).join(" · ");
const looksHuman = (text) =>
  !/[A-Za-z]{4,}/.test(text.replace(/FFmpeg/g, "")) &&
  !/\[out#|\[vost#|\[h264|Invalid argument|Nothing was written|@ 0000/.test(text);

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
let prints = null;
if (await detail.count()) {
  await detail.click();
  await page.waitForTimeout(520);
  /* 用不了的那一组默认折起（U-102），先展开再读行。 */
  const moreBtn = page.locator(".settings-pane-body .cap-more").first();
  if (await moreBtn.count()) {
    await moreBtn.click();
    await page.waitForTimeout(360);
  }
  rows = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) => ({
      text: (el.innerText || "").replace(/\s+/g, " ").trim(),
      small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
    })),
  );
  prints = await page.evaluate(
    () => ((document.querySelector(".settings-pane-body").innerText || "").match(/指纹/g) || []).length,
  );
  if (MUTATE) {
    await page.evaluate((raw) => {
      const row = [...document.querySelectorAll(".settings-pane-body .cap-row")].find((el) =>
        (el.innerText || "").includes("h264_nvenc"),
      );
      const small = row?.querySelector("small");
      if (small) small.textContent = `h264_nvenc · 硬件 · lgpl · 试编失败：${raw}`;
      [...document.querySelectorAll(".settings-pane-body .note")].forEach((el) => el.remove());
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = `试解失败：${raw}`;
      document.querySelector(".settings-pane-body .cap-detail")?.appendChild(note);
    }, RAW);
  }
  await page.screenshot({ path: MUTATE ? "caps-human-mutate.png" : "caps-human.png" });
  /* 截图之后重新读一次：反证注入的内容也要进读数，否则反证是假的。 */
  rows = await page.evaluate(() =>
    [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) => ({
      text: (el.innerText || "").replace(/\s+/g, " ").trim(),
      small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
    })),
  );
  await detail.click();
  await page.waitForTimeout(260);
}

const nvenc = rows.find((row) => row.text.includes("h264_nvenc")) ?? { text: "", small: "" };
/* 硬解这里取仍不可用的那一档（CUDA / NVDEC）：D3D11VA、DXVA2 在本机已验可通过，会落进「能用」组、没有小字。 */
const d3d = rows.find((row) => row.text.includes("CUDA")) ?? { text: "", small: "" };
const allRows = rows.map((row) => row.text).join(" | ");

/* 1. 不可用的编码器只报分类短语 */
const nvencReason = reasonOf(nvenc.small);
check(
  nvencReason.length > 0 && looksHuman(nvencReason) && nvencReason.length <= 20,
  "1. NVENC 不可用只报人话短语",
  nvencReason || "未读到 NVENC 行",
);
/* 2. 硬解同理：小字第二段起才是原因（U-102 起前面还带 `id · `） */
const decodeReason = reasonOf(d3d.small);
check(
  decodeReason.length > 0 && looksHuman(decodeReason),
  "2. 硬解不可用只报人话短语（CUDA / NVDEC 那档）",
  decodeReason || "未读到 CUDA 硬解行",
);
/* 3. 整个明细里没有 ffmpeg 原始日志的痕迹 */
check(
  !/\[out#|\[vost#|\[h264|Invalid argument|Nothing was written|@ 0000/.test(allRows),
  "3. 明细里没有 ffmpeg 原始日志",
  allRows.slice(0, 150) || "明细为空",
);
/* 4. 原始日志没有丢：它留在能力缓存里当诊断证据 */
let cacheNote = "";
let cached = null;
try {
  cached = JSON.parse(readFileSync(CACHE, "utf8"));
} catch (error) {
  cacheNote = String(error).slice(0, 80);
}
const cachedEncoders = cached?.capabilities?.videoEncoders ?? [];
/* 只看「真跑过试编却失败」的那些：未编译 / 许可禁用的本来就没有试编日志。 */
const failed = cachedEncoders.filter(
  (enc) => enc && enc.compiled === true && enc.allowed === true && enc.available === false,
);
const withDetail = failed.filter((enc) => typeof enc.detail === "string" && enc.detail.length > 0);
check(
  failed.length > 0 && withDetail.length === failed.length,
  "4. 原始试编日志留在能力缓存里（诊断证据）",
  failed.length
    ? `${withDetail.length}/${failed.length} 条带 detail，例：${(withDetail[0]?.detail ?? "").slice(0, 70)}`
    : `没有失败的编码器（缓存 ${CACHE}）${cacheNote}`,
);
check(
  failed.every((enc) => looksHuman(String(enc.reason ?? ""))),
  "4b. 缓存里的 reason 也是人话（界面与缓存同一份）",
  failed.map((enc) => enc.reason).join(" / ").slice(0, 120) || "无失败项",
);
/* 5. 指纹仍然只出现一次（上一轮的判据不回归） */
check(prints === 0, "5. 明细里不再印缓存指纹（已收进组问号）", `实测 ${prints} 次`);

/* 6. 组内常驻说明段不超过 1 条 */
const notes = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  const visible = (el) => el.getClientRects().length > 0;
  return [...body.querySelectorAll(".note")].filter(visible).length;
});
check(notes <= 1, "6. 硬件能力组常驻说明段不超过 1 条", `实测 ${notes} 条`);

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
