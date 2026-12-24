/**
 * probe34-ffmpeg · 第三十五轮（1.7.2 / U-94）
 *
 * 判据：
 *   · 填一条用不了的 ffmpeg 路径时，程序不能静默回退——要立刻说「这条路径用不了：已回退到 X」；
 *   · 回退成功后主区不能跟着变暗（缺 ffmpeg 由整屏引导页接管，面板里不再重复压按钮）；
 *   · 图片面板按钮 title 只有一种形状「状态：出口」：缺东西时说清缺什么、去哪补，不再各写一整句；
 *   · 真正走得到的阻塞（BMP 压缩）仍然点之前就压住按钮，并在底栏那一行同口径；
 *   · 把路径改回自动查找后，不弹报错 toast。
 *
 * MUTATE=1 时摘掉 disabled 并清空 .fh-stop，验证「按钮暗着 + 底栏报原因」这两条断言真能红。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const BAD_PATH = "C:\\nope\\ffmpeg.exe";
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
await page.waitForTimeout(1500);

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
const fhText = async () => (await fh.textContent())?.trim() ?? "";
const stopCount = () => page.locator(".bottombar .fh-stop").count();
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
const fieldInput = (labelText) => page.locator(".field", { hasText: labelText }).locator("input").first();
const mutate = async () => {
  if (!MUTATE) return;
  await page.evaluate(() => {
    document.querySelector(".bottombar .main")?.removeAttribute("disabled");
    const stop = document.querySelector(".bottombar .fh-stop");
    if (stop) stop.textContent = "";
  });
  await page.waitForTimeout(150);
};

const audio = process.env.PROBE_AUDIO;
const video = process.env.PROBE_VIDEO;
const video2 = process.env.PROBE_VIDEO2;
const imgA = process.env.PROBE_IMG_A;

// ===== A) 填一条用不了的路径：必须有回退说明 =====
await page.locator('.ibtn[aria-label="设置"]').first().click({ timeout: 8000 });
await page.waitForTimeout(600);
check((await page.locator(".settings-modal").count()) > 0, "A. 顶栏设置按钮能打开设置弹窗");
await page.locator("#settings-tab-ffmpeg").click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(400);
const pathIn = fieldInput("可执行文件路径");
check((await pathIn.count()) > 0, "A2. 找到 FFmpeg「可执行文件路径」");
const originalPath = await pathIn.inputValue().catch(() => "");
console.log(`      原路径：${originalPath || "（空，自动查找）"}`);

await pathIn.fill(BAD_PATH);
await page.locator(".settings-pane button.btn", { hasText: "应用并探测" }).first().click({ timeout: 5000 });
const toastText = await page
  .locator(".toast")
  .first()
  .textContent({ timeout: 20000 })
  .catch(() => "");
check(!!toastText && toastText.includes("这条路径用不了"), "A3. 回退时弹出「这条路径用不了」", (toastText || "").trim());
check(!!toastText && toastText.includes("回退"), "A3b. 同时说清现在实际用的是哪条", (toastText || "").trim());
const paneText = await page.locator(".settings-pane").first().innerText().catch(() => "");
check(paneText.includes("路径不存在"), "A4. 能力表里同时留下「设置的 ffmpeg 路径不存在」", paneText.includes("路径不存在") ? "ok" : paneText.slice(0, 60));
await page.locator('[aria-label="关闭设置"]').click({ timeout: 5000 });
await page.waitForTimeout(600);

// ===== 1) 图片·压缩：BMP 这条真判据仍然压按钮 =====
await page.locator('.ibtn[title="显示侧栏"]').click({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(300);
await goSection("图片");
await pickMethod("压缩");
await dropFiles([imgA]);
const bmpBtn = page.locator(".field", { hasText: "格式" }).locator("button", { hasText: "BMP" }).first();
if ((await bmpBtn.count()) > 0) await bmpBtn.click();
await page.waitForTimeout(500);
await mutate();
let s = await state();
let fh1 = await fhText();
check(s.disabled === true, "1. 图片压缩选 BMP：主按钮 disabled", `disabled=${s.disabled} text=${s.text}`);
check(s.title.includes("BMP / TIFF 不支持压缩：改选"), "1b. title 是「状态：出口」一句", s.title);
check(fh1.includes("BMP / TIFF 不支持压缩"), "1c. 底栏那一行同口径", fh1);

const jpgBtn = page.locator(".field", { hasText: "格式" }).locator("button", { hasText: "JPG" }).first();
if ((await jpgBtn.count()) > 0) await jpgBtn.click();
await page.waitForTimeout(500);
s = await state();
check(s.disabled === false, "1d. 换成 JPG 后放行：回退到别的 ffmpeg 不该把主区弄暗", `disabled=${s.disabled} text=${s.text}`);

// ===== 2) 音频·截取：有效区间 + 回退过的 ffmpeg → 照样能点 =====
await goSection("音频");
await pickMethod("截取");
await dropFiles([audio]);
await fieldInput("起点").fill("0").catch(() => {});
await fieldInput("终点").fill("3").catch(() => {});
await page.waitForTimeout(500);
s = await state();
check(s.disabled === false && s.text.includes("开始截取"), "2. 音频截取有效区间：按钮可点", `${s.text} disabled=${s.disabled}`);
check((await stopCount()) === 0, "2b. 底栏没有阻塞原因", await fhText());

// ===== 3) 合成·合并：两段视频照样能点 =====
await goSection("合成");
await pickMethod("合并");
await dropFiles([video, video2]);
s = await state();
check(s.text.includes("开始合并") && s.disabled === false, "3. 合成合并两段视频：按钮可点", `${s.text} disabled=${s.disabled}`);

// ===== 4) 图片·加水印无图：title 一句话说缺什么 + 去哪补 =====
await goSection("图片");
await pickMethod("加水印");
s = await state();
check(s.text.includes("加入文件") && s.disabled === false, "4. 加水印无图：按钮仍是可点的「加入文件」", `${s.text} disabled=${s.disabled}`);
check(s.title.includes("水印素材没选") && s.title.includes("右栏"), "4b. title 说清缺什么 + 去哪补", s.title);

// ===== 5) 图片·GIF 只有 1 张 =====
await pickMethod("转 GIF");
await dropFiles([imgA]);
s = await state();
check(s.title.includes("GIF 至少 2 张：现在 1 张"), "5. GIF 只有 1 张：title 说「现在 1 张」", s.title);
check(!s.title.includes("按钮会变成") && !s.title.includes("先在右栏"), "5b. title 里不再写解释性长句", s.title);

// ===== 6) 路径改回自动查找：不再报错 =====
// 先等上一轮那条 toast 自己走掉，否则读到的还是它的字。
await page.waitForTimeout(5200);
await page.locator('.ibtn[aria-label="设置"]').first().click({ timeout: 8000 });
await page.waitForTimeout(600);
await page.locator("#settings-tab-ffmpeg").click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(400);
await fieldInput("可执行文件路径").fill(originalPath);
await page.locator(".settings-pane button.btn", { hasText: "应用并探测" }).first().click({ timeout: 5000 });
await page.waitForTimeout(3500);
const toast2 = await page.locator(".toast").count() ? await page.locator(".toast").last().textContent().catch(() => "") : "";
check(!toast2 || !toast2.includes("这条路径用不了"), "6. 改回自动查找后不再弹报错", (toast2 || "（无 toast）").trim());
await page.locator('[aria-label="关闭设置"]').click({ timeout: 5000 });
await page.waitForTimeout(600);

const bad = results.filter((r) => !r.ok).length;
console.log(`\n合计 ${results.length} 条：PASS ${results.length - bad} / FAIL ${bad}${MUTATE ? "（MUTATE 反证轮）" : ""}`);
await b.close();
process.exit(bad ? 1 : 0);
