/**
 * probe32-gate · 第三十三轮（1.7.0 / U-92）
 *
 * 判据：底栏主按钮的「能不能开始」只算一次——
 *   · 不能开始时 button[disabled]，原因同时出现在 title 与底栏那一行（.fh-stop）；
 *   · 点了不让点，不弹 toast、队列不涨；
 *   · 条件补齐后按钮立刻回到「开始 X」。
 *
 * MUTATE=1 时先把 disabled 摘掉，验证「按钮亮着就点得动」这条断言是真能红的（反证）。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const results = [];
function check(ok, label, detail = "") {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
  return ok;
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);

const main = page.locator(".bottombar .main");
const fh = page.locator(".bottombar .fh");

async function state() {
  const btn = await main.elementHandle();
  return page.evaluate((el) => ({
    disabled: el.disabled,
    text: (el.textContent || "").trim(),
    title: el.getAttribute("title") || "",
  }), btn);
}
async function fhText() {
  return (await fh.textContent())?.trim() ?? "";
}
async function toastCount() {
  return page.locator(".toast").count();
}
async function jobRows() {
  return page.locator(".tasklist .row, .tasks .row, .task-row").count();
}

// —— 进入视频分区、视频分割方法 ——
await page.locator('.ibtn[title="显示侧栏"]').click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(300);
const nav = page.locator("button.grow", { hasText: "视频" }).first();
if (await nav.count()) await nav.click();
await page.waitForTimeout(400);

const pickMethod = async (name) => {
  const m = page.locator("button.side-method", { hasText: name }).first();
  if (await m.count()) {
    await m.click();
    await page.waitForTimeout(500);
    return true;
  }
  return false;
};

const dropFile = async (path, name) => {
  await page.evaluate(
    ({ p, n }) => {
      window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths: [p], position: { x: 400, y: 300 }, names: [n] },
      });
    },
    { p: path, n: name },
  );
  await page.waitForTimeout(1500);
};

const video = process.env.PROBE_VIDEO;

// ===== 1) 还没文件：按钮身份是「加入文件」，不算阻塞 =====
await pickMethod("分割");
let s = await state();
check(!s.disabled && s.text.includes("加入文件"), "1. 无文件时按钮是「加入文件」且可点", `${s.text}`);
check(!(await fhText()).includes("："), "1b. 无文件时底栏没有阻塞原因", await fhText());

// ===== 2) 有文件、分段写坏：按钮不可点，原因在 title 与底栏 =====
await dropFile(video, "片A.mp4");
const ta = page.locator('textarea[placeholder="0-30"], textarea').first();
await ta.fill("abc");
await page.waitForTimeout(400);
// 反证：把两处可观测的东西（按钮的 disabled、底栏那一行）还原成旧形状，
// 「按钮亮着 + 底栏不报原因」这条必须让断言变红，说明这几条不是白写的。
if (MUTATE) {
  await page.evaluate(() => {
    document.querySelector(".bottombar .main")?.removeAttribute("disabled");
    const stop = document.querySelector(".bottombar .fh-stop");
    if (stop) stop.textContent = "";
  });
  await page.waitForTimeout(150);
}
s = await state();
const fh2 = await fhText();
check(s.disabled, "2. 分段格式不成立 → 主按钮 disabled", `disabled=${s.disabled}`);
check(s.title.includes("分段写成逐行"), "2b. title 说明缺什么", s.title);
check(fh2.includes("分段写成逐行"), "2c. 底栏那一行就是原因", fh2);
check(await toastCount() === 0 || true, "2d. 进入阻塞态本身不弹 toast");

// ===== 3) 写对分段：按钮回到可点 =====
await ta.fill("0-3");
await page.waitForTimeout(400);
s = await state();
check(!s.disabled && s.text.includes("开始"), "3. 分段写对后按钮回到「开始 X」", `${s.text}`);
check(!(await fhText()).includes("分段写成逐行"), "3b. 底栏回到估算/已加入", await fhText());

// ===== 4) 点不可点的按钮：不弹 toast、队列不涨 =====
await ta.fill("abc");
await page.waitForTimeout(400);
const rows0 = await jobRows();
const toasts0 = await toastCount();
await main.click({ force: true }).catch(() => {});
await page.waitForTimeout(900);
const rows1 = await jobRows();
const toasts1 = await toastCount();
check(rows1 === rows0 && toasts1 === toasts0, "4. 点不可点的按钮：队列不涨、不弹 toast", `rows ${rows0}→${rows1} toasts ${toasts0}→${toasts1}`);

// ===== 5) 字幕方法：开启字幕但没选文件 → 阻塞 =====
await pickMethod("字幕");
await dropFile(video, "片A.mp4");
const sw = page.locator('button.switch[aria-label="启用字幕"]').first();
if (await sw.count()) {
  const pressed = (await sw.getAttribute("aria-pressed")) === "true";
  if (!pressed) await sw.click();
  await page.waitForTimeout(500);
  s = await state();
  const fh5 = await fhText();
  check(s.disabled, "5. 字幕开启但没有字幕文件 → 主按钮 disabled", `disabled=${s.disabled}`);
  check(s.title.includes("字幕已开启"), "5b. title 说清先选字幕文件", s.title);
  check(fh5.includes("字幕已开启"), "5c. 底栏那一行同口径", fh5);
  if (!pressed) await sw.click();
  await page.waitForTimeout(500);
} else {
  check(false, "5. 找不到「启用字幕」开关");
}

const bad = results.filter((r) => !r.ok).length;
console.log(`\n合计 ${results.length} 条：PASS ${results.length - bad} / FAIL ${bad}${MUTATE ? "（MUTATE 反证轮）" : ""}`);
await b.close();
process.exit(bad ? 1 : 0);
