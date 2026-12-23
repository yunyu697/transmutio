/* 第二十六轮：裁剪卡「越界」只留一处出口（断言型）
 *
 * 判据（台账 U-85）：一个裁剪窗越界，是**一行文件的一个状态**。原来它在这行说三遍——
 * `.fc-why` 报矩形、`.fc-dim` 写「保留 W×H 越界 · 输出 —」、`.fc-warn` 再整句复述一遍
 * 「矩形 W×H @ (x, y) 超出源图 W0×H0：后端会直接拒绝」，而"后端会拒绝"这件事整批已经在
 * 表头 `.cb-sum` 说过一次。于是同一屏上「后端会拒绝」出现 N+1 次。
 *
 * 现在：表头负责「这一批里有几张会失败」（可执行后果，说一次）；行内只有 `.fc-dim` 一行状态，
 * 越界时说的是**改多少才落得下**（x 最多…、y 最多…）——这是别处推不出来的新信息。
 *
 * 真文件从哪来：拖放只走 Tauri 原生事件，但这个探针从页面里发**真实的** `tauri://drag-drop`
 * （`plugin:event|emit`），于是列表里进的是磁盘上真文件、预览卡是真渲染，不再是 mock。
 *
 * 用法：应用由 launch-behind.ps1 起在 9222，然后
 *   node design/audit/probe26-crop.mjs <宽图> <小图>
 * 反证：MUTATE=1 把 `.fc-dim` 藏起来，行内就没有状态了，断言必须变红。
 */
import { chromium } from "playwright-core";

const wide = process.argv[2];
const small = process.argv[3];
if (!wide || !small) {
  console.error("需要两个真实图片路径作为参数");
  process.exit(2);
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 15000 });
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
await page.waitForTimeout(2400);

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

// 进「图片 → 图片裁剪」
await page.evaluate(() => document.querySelector('.ibtn[title="显示侧栏"]')?.click());
await page.waitForTimeout(350);
await page.evaluate(() => [...document.querySelectorAll("button.grow")].find((x) => x.innerText.includes("图片"))?.click());
await page.waitForTimeout(350);
await page.evaluate(() => {
  const i = [...document.querySelectorAll("button.side-method")].findIndex((x) => x.innerText.trim() === "图片裁剪");
  document.querySelectorAll("button.side-method")[i]?.click();
});
await page.waitForTimeout(600);

// 真拖放：从页面侧发 Tauri 的 drag-drop 事件
const emitted = await page.evaluate(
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
  { paths: [wide, small] },
);
await page.waitForTimeout(2600);
check("真文件进列表（拖放事件被接住）", emitted === "ok", emitted);

// 先把参数拨回「按比例」：参数持久化在本地，上一轮探针留下的越界矩形会带过来
await page.evaluate(() => {
  const seg = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "按比例");
  seg?.click();
});
await page.waitForTimeout(600);

const rowsNow = () => page.evaluate(() => document.querySelectorAll(".fc-row").length);
check("两张都渲染成裁剪行", (await rowsNow()) === 2, `${await rowsNow()} 行`);

const snapshot = () =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll(".fc-row")];
    const vis = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    return {
      header: document.querySelector(".cb-sum")?.innerText.replace(/\s+/g, " ") ?? "",
      dims: rows.map((r) => {
        const d = r.querySelector(".fc-dim");
        return { text: d?.innerText.trim() ?? "", bad: !!d?.classList.contains("bad"), visible: vis(d) };
      }),
      warnNodes: document.querySelectorAll(".fc-warn").length,
      badWindows: document.querySelectorAll(".fc-win.bad").length,
      rejectTimes: (document.body.innerText.match(/后端会(直接)?拒绝/g) ?? []).length,
    };
  });

// 正常态（按比例）：行内只有 `.fc-dim`，没有第二行长句
const normal = await snapshot();
check("常态：每行一个 .fc-dim 且可见", normal.dims.filter((d) => d.visible).length === 2, JSON.stringify(normal.dims));
check("常态：不存在 .fc-warn 节点", normal.warnNodes === 0, `${normal.warnNodes} 个`);
check("常态：行内不提越界", normal.dims.every((d) => !d.text.includes("越界")), JSON.stringify(normal.dims.map((d) => d.text)));

// 切自定义矩形，宽高超过源图 → 两张都越界
await page.evaluate(() => {
  const seg = [...document.querySelectorAll(".seg button, button")].find((x) => x.innerText.trim() === "自定义矩形");
  seg?.click();
});
await page.waitForTimeout(500);

const setNumberByLabel = (label, value) =>
  page.evaluate(
    ({ label, value }) => {
      const field = [...document.querySelectorAll(".field")].find((f) => f.innerText.split("\n")[0].includes(label));
      const el = field?.querySelector('input[type="number"]');
      if (!el) return "no-field:" + label;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return "ok";
    },
    { label, value },
  );

for (const [label, value] of [
  ["起点 X", 0],
  ["起点 Y", 0],
  ["宽", 4000],
  ["高", 4000],
]) {
  const r = await setNumberByLabel(label, value);
  if (r !== "ok") check(`参数「${label}」可写`, false, r);
  await page.waitForTimeout(180);
}
await page.waitForTimeout(900);

// 取证：越界态整窗 + 行区局部（真文件、真渲染，不是 mock）
if (process.env.SHOT_DIR) {
  const dir = process.env.SHOT_DIR;
  const fs = await import("node:fs");
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}\\a-crop-overflow.png` });
  const box = await page.locator(".fc-rows").boundingBox();
  if (box) {
    await page.screenshot({
      path: `${dir}\\b-crop-overflow-rows.png`,
      clip: { x: box.x, y: box.y, width: Math.min(box.width, 900), height: Math.min(box.height, 260) },
    });
  }
  console.log(`[shot] 已存 ${dir}\\a-crop-overflow.png / b-crop-overflow-rows.png`);
}

if (process.env.MUTATE) {
  await page.addStyleTag({ content: ".fc-dim{display:none !important}" });
  console.log("[mutate] 已把 .fc-dim 藏起来");
  await page.waitForTimeout(300);
}

const over = await snapshot();
check("越界：表头说明整批有几张会失败", /2 张.*矩形越界/.test(over.header), over.header);
check("越界：每行仍只有一个 .fc-dim 且可见", over.dims.filter((d) => d.visible).length === 2, JSON.stringify(over.dims));
check(
  "越界：尺寸超了就说尺寸（不是「x 最多 0」）",
  over.dims.every((d) => /^宽高超过源图 \d+×\d+$/.test(d.text)),
  JSON.stringify(over.dims.map((d) => d.text)),
);
check("越界：行内状态走告警色（.fc-dim.bad）", over.dims.every((d) => d.bad), JSON.stringify(over.dims.map((d) => d.bad)));
check("越界：全屏「后端会拒绝」只出现一次（表头）", over.rejectTimes === 1, `${over.rejectTimes} 次`);
check("越界：没有第二行长句 .fc-warn", over.warnNodes === 0, `${over.warnNodes} 个`);
check("越界：图形线索仍在（.fc-win.bad 两个）", over.badWindows === 2, `${over.badWindows} 个`);

// 第二个越界分支：尺寸放得下、位置放不下 → 说「x / y 最多」
for (const [label, value] of [
  ["起点 X", 1500],
  ["起点 Y", 0],
  ["宽", 200],
  ["高", 100],
]) {
  await setNumberByLabel(label, value);
  await page.waitForTimeout(180);
}
await page.waitForTimeout(800);
const shifted = await snapshot();
check(
  "位置越界：改成说「x 最多…、y 最多…」",
  /^越界：x 最多 \d+、y 最多 \d+$/.test(shifted.dims[0].text),
  JSON.stringify(shifted.dims.map((d) => d.text)),
);
check(
  "同一批里两个分支各说各的（一张尺寸超、一张位置越）",
  shifted.dims.filter((d) => d.text.startsWith("宽高超过源图")).length +
    shifted.dims.filter((d) => d.text.startsWith("越界：x 最多")).length ===
    2,
  JSON.stringify(shifted.dims.map((d) => d.text)),
);

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  —  ${r.detail}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS`);
await b.close();
process.exit(bad ? 1 : 0);
