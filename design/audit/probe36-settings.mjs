/**
 * probe36-settings.mjs · 设置里「同一件事不说两遍」，用不上的路径要留痕（U-96）
 *
 * 前置：屏幕外起 1.7.4 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把「仅可用于本地开发验证」注回 FFmpeg 组、往正常态挂一枚「未生效」标。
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
await page.locator(".settings-nav button").filter({ hasText: "FFmpeg" }).click();
await page.waitForTimeout(500);

const paneText = async () =>
  (await page.locator(".settings-pane-body").innerText()).replace(/\s+/g, " ").trim();

/* 1. 构建许可的结论只出现一次（kv「构建许可」或一条 note，不再各说一遍） */
const license = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  const visible = (el) => el.getClientRects().length > 0;
  return [...body.querySelectorAll(".kv, .note")]
    .filter(visible)
    .map((el) => ({
      kv: el.classList.contains("kv"),
      label: el.classList.contains("kv") ? (el.querySelector("span")?.textContent || "").trim() : "",
      text: (el.textContent || "").replace(/\s+/g, " ").trim(),
    }))
    .filter((el) => (el.kv ? /许可/.test(el.label) : /GPL|nonfree|LGPL/i.test(el.text)));
});
check(license.length === 1, "1. 构建许可结论只说一遍", JSON.stringify(license).slice(0, 160));
check(license[0]?.kv === true && /libx264/.test(license[0]?.text ?? ""), "1b. GPL 版结论是「可用」，不是「仅开发验证」", license[0]?.text ?? "无");

/* 2. 不再出现把自己说成不可分发的句子 */
const clean = await paneText();
check(!/本地开发验证|不得随默认安装包分发/.test(clean), "2. 界面不把可用构建说成仅本地开发验证", clean.slice(0, 90));

/* 3. 路径留空（自动查找生效）时不亮「未生效」 */
check(!/未生效/.test(clean), "3. 路径留空时不亮「未生效」");
const input = page.locator(".settings-pane-body input").first();
check((await input.inputValue()) === "", "3b. 输入框默认为空（真机设置没被测试污染）");
await page.screenshot({ path: "set-clean.png" });

if (MUTATE) {
  await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const note = document.createElement("div");
    note.className = "note danger";
    note.textContent =
      "当前 FFmpeg 为 GPL/nonfree 构建：仅可用于本地开发验证，不得随默认安装包分发。分发前请替换为 LGPL 构建（不含 libx264/libx265/fdk-aac/nonfree）。";
    body.appendChild(note);
    const label = document.querySelector(".settings-pane-body .field > label");
    if (label && !label.querySelector(".tag")) {
      const tag = document.createElement("span");
      tag.className = "tag warn";
      tag.textContent = "未生效";
      label.appendChild(tag);
    }
  });
  await page.waitForTimeout(300);
  const mutated = await paneText();
  check(!/本地开发验证|不得随默认安装包分发/.test(mutated), "2'. 注回 101 字红条后判据会红");
  check(!/未生效/.test(mutated), "3'. 正常态挂上「未生效」标后判据会红");
  await page.screenshot({ path: "set-mutate.png" });
  await b.close();
  const badMutate = results.filter((r) => !r.ok);
  console.log(`\n反证 ${results.length} 条：红 ${badMutate.length}（预期 2）`);
  process.exit(badMutate.length === 2 ? 0 : 1);
}

/* 4. 填一条用不上的路径：界面必须留痕，而不是只弹一次 toast 就没了 */
await input.fill("C:\\nope\\ffmpeg.exe");
await page.locator(".settings-pane-body .row-inline button").first().click();
// toast 要等 inspect + 强制重探（含试编码）跑完才弹，实测约 9.5 s；固定 sleep 或短 waitFor 都会读到空数组。
let toastTexts = [];
for (let i = 0; i < 80; i += 1) {
  await page.waitForTimeout(500);
  toastTexts = (await page.locator(".toast").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  if (toastTexts.length) break;
}
await page.waitForTimeout(300);
const badPane = await paneText();
check(/未生效/.test(badPane), "4. 路径用不上时留「未生效」标", badPane.slice(0, 90));
const tagText = await page.locator(".settings-pane-body .field > label .tag").first().innerText().catch(() => "");
check(tagText.trim() === "未生效", "4b. 标挂在路径标签上", tagText.trim() || "无");
const invalid = await input.getAttribute("aria-invalid");
check(invalid === "true", "4c. 输入框标了 aria-invalid", String(invalid));
const toastTextsAfter = toastTexts;
check(toastTextsAfter.some((t) => t.includes("这条路径用不了")), "4d. 同时弹一次「这条路径用不了」", toastTextsAfter.join(" / ") || "0 条");
await page.screenshot({ path: "set-ignored.png" });

/* 5. 清回自动查找：标与 aria-invalid 一起退场，设置复原 */
await input.fill("");
await page.locator(".settings-pane-body .row-inline button").first().click();
await page.waitForTimeout(1800);
const backPane = await paneText();
check(!/未生效/.test(backPane), "5. 清空后「未生效」退场");
check((await input.getAttribute("aria-invalid")) !== "true", "5b. aria-invalid 退回", String(await input.getAttribute("aria-invalid")));
const stored = await page.evaluate(() => {
  const raw = globalThis.localStorage.getItem("transmutio:settings") || "{}";
  try {
    return JSON.parse(raw).data?.ffmpegPath ?? "";
  } catch {
    return "parse-fail";
  }
});
check(stored === "", "5c. 持久化里的路径已复原为空（不留测试污染）", `ffmpegPath=${JSON.stringify(stored)}`);

const bad = results.filter((r) => !r.ok);
console.log(`\n合计 ${results.length} 条：PASS ${results.length - bad.length} / FAIL ${bad.length}`);
await b.close();
process.exit(bad.length ? 1 : 0);
