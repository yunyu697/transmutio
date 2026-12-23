/* 第二十七轮：同一事实在「表头 / 卡级警告 / 行内两行」里只说一次（断言型）
 *
 * 判据（台账 U-86）：
 *   1) 行内两行分工固定——`-why` 说这一步怎么算的（方向/原因），`-dim` 说结果（数字/状态），
 *      两行不得说同一件事；「不会产出」「不进编码」这类结果只许出现在 `-dim`。
 *   2) 表头只给计数与汇总，卡级警告只说整批的后果 + 出口，不重述表头已有的数字（张数/容量/帧数）。
 *   3) 警告不描述别的控件的状态（「按钮会停在…」这种）。
 *
 * 真文件从哪来：从页面里发真实的 `tauri://drag-drop`（`plugin:event|emit`），列表里进的是磁盘真文件。
 *
 * 用法：应用由 launch-behind.ps1 起在 9222，然后
 *   node design/audit/probe27-dupe.mjs <png> <bmp> <gif>
 * 反证：MUTATE=1 把「不会产出文件」塞回 AVIF 的行内，断言必须变红。
 */
import { chromium } from "playwright-core";

const png = process.argv[2];
const bmp = process.argv[3];
const gif = process.argv[4];
if (!png || !bmp || !gif) {
  console.error("需要 png / bmp / gif 三个真实文件路径");
  process.exit(2);
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 15000 });
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
await page.waitForTimeout(2400);

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const goImageMethod = async (label) => {
  await page.evaluate(() => document.querySelector('.ibtn[title="显示侧栏"]')?.click());
  await page.waitForTimeout(300);
  await page.evaluate(() =>
    [...document.querySelectorAll("button.grow")].find((x) => x.innerText.includes("图片"))?.click(),
  );
  await page.waitForTimeout(300);
  const hit = await page.evaluate((label) => {
    const list = [...document.querySelectorAll("button.side-method")];
    const i = list.findIndex((x) => x.innerText.trim() === label);
    list[i]?.click();
    return i >= 0;
  }, label);
  await page.waitForTimeout(600);
  return hit;
};

const drop = async (paths) => {
  const r = await page.evaluate(
    async ({ paths }) => {
      try {
        await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
          event: "tauri://drag-drop",
          payload: { type: "drop", paths, position: { x: 700, y: 500 } },
        });
        return "ok";
      } catch (e) {
        return "err:" + (e?.message || e);
      }
    },
    { paths },
  );
  await page.waitForTimeout(2400);
  return r;
};

// 卡片内可见文本：只取当前预览卡，别把侧栏与参数栏算进来
const stage = () =>
  page.evaluate(() => {
    const root = document.querySelector(".pv-stage") ?? document.querySelector(".wb-stage");
    const text = (root?.innerText ?? "").replace(/\s+/g, " ");
    const rows = [...(root?.querySelectorAll("li") ?? [])].map((li) => {
      const whyEl = li.querySelector('[class$="-why"]');
      const dimEl = li.querySelector('[class$="-dim"]');
      return {
        why: whyEl?.innerText.replace(/\s+/g, " ").trim() ?? "",
        dim: dimEl?.innerText.replace(/\s+/g, " ").trim() ?? "",
      };
    });
    return {
      text,
      header: root?.querySelector(".cb-sum, .lv-sum")?.innerText.replace(/\s+/g, " ").trim() ?? "",
      warns: [...(root?.querySelectorAll(".fp-warn, .rf-warn, .cb-warn, .fm-warn, .sq-warn") ?? [])].map((w) =>
        w.innerText.replace(/\s+/g, " ").trim(),
      ),
      rows,
    };
  });

const count = (text, needle) => text.split(needle).length - 1;
// AVIF 被拦的「结果」只许在 dim 出现一次：两个说法加起来必须正好 1
const avifCount = (text) => count(text, "不进编码") + count(text, "不会产出文件");

// ── A. 图片转 GIF：只有 1 帧 ───────────────────────────────────────────
check("进「图片转 GIF」", await goImageMethod("图片转 GIF"), "侧栏方法");
check("真文件进列表（GIF）", (await drop([png])) === "ok", "drag-drop");
let s = await stage();
check("GIF 单帧：警告只说还差几张", (s.warns[0] ?? "").includes("还差 1 张"), s.warns[0] ?? "（无警告）");
check("GIF 单帧：不再描述按钮状态", count(s.text, "按钮会停在") === 0, `按钮会停在 ${count(s.text, "按钮会停在")} 次`);
check("GIF 单帧：不再复述「至少要 2 张」", count(s.text, "至少要 2 张") === 0, `至少要 2 张 ${count(s.text, "至少要 2 张")} 次`);

// ── B. 图片拼图：3 张挤 1 行 ──────────────────────────────────────────
check("进「图片拼图」", await goImageMethod("图片拼图"), "侧栏方法");
check("真文件进列表（拼图）", (await drop([png, bmp, gif])) === "ok", "drag-drop");
await page.evaluate(() => {
  const field = [...document.querySelectorAll(".field")].find((f) => f.innerText.split("\n")[0].includes("行数"));
  const el = field?.querySelector('input[type="number"]');
  if (!el) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(el, "1");
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
await page.waitForTimeout(900);
s = await stage();
check("拼图超额：表头点出放不下", /放不下/.test(s.header), s.header);
check("拼图超额：警告不复述网格容量", count(s.text, "最多放") === 0, `最多放 ${count(s.text, "最多放")} 次`);
check("拼图超额：警告不复述张数", count(s.text, "现在 3 张") === 0, `现在 3 张 ${count(s.text, "现在 3 张")} 次`);
check(
  "拼图超额：「后端会直接拒绝」全屏一次",
  count(s.text, "后端会直接拒绝") === 1,
  `${count(s.text, "后端会直接拒绝")} 次`,
);

const shot = async (name, clipSel) => {
  if (!process.env.SHOT_DIR) return;
  const fs = await import("node:fs");
  fs.mkdirSync(process.env.SHOT_DIR, { recursive: true });
  const back = process.env.SHOT_DIR;
  if (!clipSel) {
    await page.screenshot({ path: `${back}\\${name}.png` });
    return;
  }
  const box = await page.locator(clipSel).boundingBox();
  if (!box) return;
  await page.screenshot({
    path: `${back}\\${name}.png`,
    clip: { x: box.x, y: box.y, width: Math.min(box.width, 980), height: Math.min(box.height, 420) },
  });
};

await shot("a-collage-over");

// ── C. 图片转 AVIF：一张 .gif 进不了 ─────────────────────────────────
check("进「图片转 AVIF」", await goImageMethod("图片转 AVIF"), "侧栏方法");
check("真文件进列表（AVIF）", (await drop([png, gif])) === "ok", "drag-drop");
s = await stage();
const avifWhy = s.rows.map((r) => r.why);
const avifDim = s.rows.map((r) => r.dim);
check("AVIF 被拦：表头计数说一次", /1 张会被拦/.test(s.header), s.header);
check("AVIF 被拦：行内 why 不再说「不会产出文件」", !avifWhy.some((t) => t.includes("不会产出文件")), JSON.stringify(avifWhy));
check("AVIF 被拦：行内 dim 说「不进编码」", avifDim.filter((t) => t.includes("不进编码")).length === 1, JSON.stringify(avifDim));
check("AVIF 被拦：结果只在 dim 出现一次", avifCount(s.text) === 1, `${count(s.text, "不进编码")} + ${count(s.text, "不会产出文件")}`);

// ── D. 图片批量缩放：上限保持原尺寸 ──────────────────────────────────
check("进「图片批量缩放」", await goImageMethod("图片批量缩放"), "侧栏方法");
check("真文件进列表（缩放）", (await drop([png, bmp])) === "ok", "drag-drop");
s = await stage();
check("缩放：表头说「都不会缩放」", /都不会缩放/.test(s.header), s.header);
await shot("b-resize-noop", ".pv-stage");
check("缩放：全屏「不缩放」只剩表头一次", count(s.text, "不缩放") <= 1, `${count(s.text, "不缩放")} 次`);
check("缩放：行内 why 不再复述设定后果", !s.rows.some((r) => r.why.includes("不缩放")), JSON.stringify(s.rows.map((r) => r.why)));

// ── E. EXIF：一张 .bmp 写不了 ───────────────────────────────────────
check("进「EXIF 元数据写入」", await goImageMethod("EXIF 元数据写入"), "侧栏方法");
check("真文件进列表（EXIF）", (await drop([png, bmp])) === "ok", "drag-drop");
s = await stage();
check("EXIF 被拒：行内 why 不再说「不会产出副本」", !s.rows.some((r) => r.why.includes("不会产出副本")), JSON.stringify(s.rows.map((r) => r.why)));
check("EXIF 被拒：行内 dim 说「不进写入」", s.rows.some((r) => r.dim.includes("不进写入")), JSON.stringify(s.rows.map((r) => r.dim)));

if (process.env.SHOT_DIR) {
  console.log(`[shot] 已存 ${process.env.SHOT_DIR} 下的 a-collage-over / b-resize-noop`);
}

if (process.env.MUTATE) {
  // 把「不会产出文件」塞回 AVIF 行内，U-86 的「结果只在 dim 出现一次」必须变红
  await goImageMethod("图片转 AVIF");
  // 列表是每个面板各自的 state，切回来可能已被重建：先确保这一屏有两行
  if ((await page.evaluate(() => document.querySelectorAll("li [class$='-why']").length)) === 0) await drop([png, gif]);
  const injected = await page.evaluate(() => {
    const why = [...document.querySelectorAll("li [class$='-why']")].find((el) => el.innerText.includes("GIF"));
    if (!why) return "no-row";
    why.innerText = why.innerText + " · 这一张不会产出文件";
    return "ok";
  });
  console.log("[mutate] " + injected);
  await page.waitForTimeout(300);
  s = await stage();
  check(
    "反证：把结果塞回 why 之后，结果只出现一次这条必须红",
    avifCount(s.text) === 1 && !s.rows.some((r) => r.why.includes("不会产出文件")),
    `计数 ${avifCount(s.text)} / why ${JSON.stringify(s.rows.map((r) => r.why))}`,
  );
}

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  —  ${r.detail}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS`);
await b.close();
process.exit(bad ? 1 : 0);
