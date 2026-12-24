/**
 * probe33-fhstop · 第三十四轮（1.7.1 / U-93）
 *
 * 判据（U-92 的延后部分，按同一形状铺到音频 / 图片 / 合成 / 高级四个分区）：
 *   · 点击前就成立的条件压住主按钮：button[disabled]，原因同时出现在 title 与底栏那一行（.fh-stop）；
 *   · 还没有文件时按钮身份是「加入文件」，不算阻塞，不能被前置条件误拦（挑不了文件就是新 bug）；
 *   · 条件补齐后按钮立刻回到「开始 X」，底栏回到正文。
 *
 * MUTATE=1 时摘掉 disabled 并清空 .fh-stop，验证「按钮亮着 + 底栏不报原因」这两条断言真能红。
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
  if (!btn) return { disabled: null, text: "", title: "" };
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
async function rowCount() {
  return page.locator(".tasklist .row, .tasks .row, .task-row").count();
}

if (MUTATE) {
  // 反证在同一状态上做：先摘 disabled、清掉底栏那一行，再看断言是否变红。
  await page.evaluate(() => {
    document.querySelector(".bottombar .main")?.removeAttribute("disabled");
    const stop = document.querySelector(".bottombar .fh-stop");
    if (stop) stop.textContent = "";
  });
  await page.waitForTimeout(150);
}

await page.locator('.ibtn[title="显示侧栏"]').click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(300);

const goSection = async (name) => {
  const nav = page.locator("button.grow", { hasText: name }).first();
  if (await nav.count()) await nav.click();
  await page.waitForTimeout(450);
};
const pickMethod = async (name) => {
  const m = page.locator("button.side-method", { hasText: name }).first();
  if (!(await m.count())) return false;
  await m.click();
  await page.waitForTimeout(500);
  return true;
};
const dropFiles = async (paths) => {
  await page.evaluate(
    (ps) => {
      window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths: ps, position: { x: 400, y: 300 }, names: ps.map((p) => p.split(/[\\/]/).pop()) },
      });
    },
    paths,
  );
  await page.waitForTimeout(1600);
};
/** 按 Field 的标签文字找它里面的输入框（Field 结构：label 文字 + 控件）。 */
const fieldInput = (labelText) => page.locator(".field", { hasText: labelText }).locator("input").first();

const audio = process.env.PROBE_AUDIO;
const imgA = process.env.PROBE_IMG_A;
const imgB = process.env.PROBE_IMG_B;
const video = process.env.PROBE_VIDEO;

// ===== 1) 音频·截取：区间写反 → 点之前就拦住 =====
await goSection("音频");
await pickMethod("截取");
let s = await state();
check(!s.disabled && s.text.includes("加入文件"), "1. 截取无文件时按钮是「加入文件」且可点", s.text);
await dropFiles([audio]);
const startIn = fieldInput("起点");
const endIn = fieldInput("终点");
let hasFields = (await startIn.count()) > 0 && (await endIn.count()) > 0;
check(hasFields, "1b. 找到「起点 / 终点」两个数字框");
if (hasFields) {
  await startIn.fill("5");
  await endIn.fill("3");
  await page.waitForTimeout(400);
  if (MUTATE) {
    await page.evaluate(() => {
      document.querySelector(".bottombar .main")?.removeAttribute("disabled");
      const stop = document.querySelector(".bottombar .fh-stop");
      if (stop) stop.textContent = "";
    });
    await page.waitForTimeout(150);
  }
  s = await state();
  let fh1 = await fhText();
  check(s.disabled === true, "2. 起点 5 / 终点 3 → 主按钮 disabled", `disabled=${s.disabled}`);
  check(s.title.includes("截取区间无效"), "2b. title 说清区间怎么不对", s.title);
  check(fh1.includes("截取区间无效"), "2c. 底栏那一行同口径", fh1);

  // 点不可点按钮：队列不涨、不弹 toast
  const r0 = await rowCount();
  const t0 = await toastCount();
  await main.click({ force: true }).catch(() => {});
  await page.waitForTimeout(800);
  check((await rowCount()) === r0 && (await toastCount()) === t0, "2d. 点不可点的按钮：队列不涨、不弹 toast", `rows ${r0}→${await rowCount()} toasts ${t0}→${await toastCount()}`);

  // ===== 3) 音频·截取：终点越过源时长 =====
  await startIn.fill("0");
  await endIn.fill("99");
  await page.waitForTimeout(400);
  s = await state();
  fh1 = await fhText();
  check(s.disabled === true && s.title.includes("终点不能超过源时长"), "3. 终点 99 s 越过源时长 → disabled 且 title 指出越界", `disabled=${s.disabled} title=${s.title}`);
  check(fh1.includes("终点不能超过源时长"), "3b. 底栏那一行同口径", fh1);

  // ===== 4) 区间补齐后放行 =====
  await startIn.fill("0");
  await endIn.fill("3");
  await page.waitForTimeout(500);
  s = await state();
  fh1 = await fhText();
  check(s.disabled === false && s.text.includes("开始截取"), "4. 0–3 有效区间 → 按钮回到「开始截取」且可点", `${s.text} disabled=${s.disabled}`);
  check(!fh1.includes("截取区间无效") && !fh1.includes("终点不能超过源时长"), "4b. 底栏回到正文", fh1);
}

// ===== 5) 音频·合并：只有 1 个文件 → 不足 2 不算阻塞，按钮仍是「加入文件」 =====
await pickMethod("合并");
await dropFiles([audio]);
s = await state();
check(s.text.includes("加入文件") && s.disabled === false, "5. 合并只有 1 个文件：按钮仍是可点的「加入文件」", `${s.text} disabled=${s.disabled}`);
check((await page.locator(".bottombar .fh-stop").count()) === 0, "5b. 底栏没有阻塞原因（不足 2 个不算阻塞）", await fhText());

// ===== 6) 合成·合并：没有文件时不被前置条件拦住 =====
await goSection("合成");
await pickMethod("合并");
s = await state();
check(s.text.includes("加入文件") && s.disabled === false, "6. 合成·合并无文件：按钮可点", `${s.text} disabled=${s.disabled}`);

// ===== 7) 图片·压缩：BMP 目标格式 → 点之前就拦住 =====
await goSection("图片");
await pickMethod("压缩");
await dropFiles([imgA]);
const bmpBtn = page.locator(".field", { hasText: "格式" }).locator("button", { hasText: "BMP" }).first();
const bmpOk = (await bmpBtn.count()) > 0;
check(bmpOk, "7. 找到压缩目标格式里的「BMP」");
if (bmpOk) {
  await bmpBtn.click();
  await page.waitForTimeout(500);
  if (MUTATE) {
    await page.evaluate(() => {
      document.querySelector(".bottombar .main")?.removeAttribute("disabled");
      const stop = document.querySelector(".bottombar .fh-stop");
      if (stop) stop.textContent = "";
    });
    await page.waitForTimeout(150);
  }
  s = await state();
  const fh7 = await fhText();
  check(s.disabled === true, "7b. BMP 压缩 → 主按钮 disabled", `disabled=${s.disabled} text=${s.text}`);
  check(s.title.includes("BMP / TIFF 不支持压缩"), "7c. title 说明为什么不支持", s.title);
  check(fh7.includes("BMP / TIFF 不支持压缩"), "7d. 底栏那一行同口径", fh7);

  // ===== 8) 换成 JPG：放行 =====
  const jpgBtn = page.locator(".field", { hasText: "格式" }).locator("button", { hasText: "JPG" }).first();
  if (await jpgBtn.count()) {
    await jpgBtn.click();
    await page.waitForTimeout(500);
    s = await state();
    check(s.disabled === false && !(await fhText()).includes("BMP / TIFF 不支持压缩"), "8. 换回 JPG → 按钮放行、底栏回到正文", `${s.text} disabled=${s.disabled}`);
  } else {
    check(false, "8. 找不到 JPG 选项");
  }
}

// ===== 9) 高级·拼图：有图就该放行（别被 ffmpeg 那条误拦） =====
await goSection("高级");
const advOk = await pickMethod("拼图");
if (advOk) {
  await dropFiles([imgA, imgB]);
  s = await state();
  check(s.disabled === false && s.text.includes("开始拼图"), "9. 高级·拼图有图后按钮可点（ffmpeg 在场时不拦）", `${s.text} disabled=${s.disabled}`);
} else {
  check(false, "9. 找不到高级分区里的「拼图」");
}

const bad = results.filter((r) => !r.ok).length;
console.log(`\n合计 ${results.length} 条：PASS ${results.length - bad} / FAIL ${bad}${MUTATE ? "（MUTATE 反证轮）" : ""}`);
await b.close();
process.exit(bad ? 1 : 0);
