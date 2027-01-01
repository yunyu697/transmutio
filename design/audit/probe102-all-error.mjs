/* P-102 机侧取证：文件清单非空但全部读不出来（全 error）时，主区不许空白
 *
 * 背景：图片六个方法的预览卡（FormatPlan / CompressBudget / ResizeFrames / ImageCrop /
 * ImageWatermark / GifFrames）都只接 `!file.error` 的可用文件；清单里全是 0 字节或读不出
 * 画幅的文件时，预览卡不成立、空态分支又只看 `files.length`，两条件之间漏出一片空白。
 *
 * 修法：`allUnusable`（清单非空且当前方法下可用图为 0）成立时，主区用同一只 EmptyHint
 * 兜底，文案改成 UNUSABLE_TEXT，指回右键「清空清单」这个真实出口。
 *
 * 断言（图片分区 6 个方法逐个跑）
 *   A1 加入前：主区有可见 `.wb-tip`（空态那句 EMPTY_TEXT），没有 `.wb-stage`
 *   A2 拖入两张坏图（0 字节 PNG + 非图片内容 PNG）后：`.wb-tip` 仍在、可见、bbox 高 > 0
 *   A3 文案换成「清单里的文件都读不出来…」，不含「拖进窗口」那句空态话
 *   A4 全程 `.wb-stage` 可见数为 0（没有半张预览卡）
 *   A5 主区右键菜单「清空清单」可点，清完回到空态那句 EMPTY_TEXT
 *
 * 用法（应用由 launch-behind.ps1 起在 9222）：
 *   node design/audit/probe102-all-error.mjs --bad <0字节png> --bad2 <损坏png> [--shot <截图>] [--only 图片批量转换]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const BAD1 = argOf("--bad");
const BAD2 = argOf("--bad2");
const SHOT = argOf("--shot");
const ONLY = argOf("--only");
const EMPTY_TEXT = "把文件拖进窗口，或点右下「加入文件」";
const UNUSABLE_TEXT = "清单里的文件都读不出来：右键清空后重新加入";
const METHODS = [
  { side: "图片批量转换", title: "图片批量转换" },
  { side: "图片压缩", title: "图片压缩" },
  { side: "图片批量缩放", title: "图片批量缩放" },
  { side: "图片裁剪", title: "图片批量裁剪" },
  { side: "图片加水印", title: "图片加水印" },
  { side: "图片转 GIF", title: "图片转 GIF" },
];

if (!BAD1 || !BAD2) {
  console.error("用法：node design/audit/probe102-all-error.mjs --bad <0字节png> --bad2 <损坏png> [--shot f.png]");
  process.exit(2);
}
for (const p of [BAD1, BAD2]) {
  if (!fs.existsSync(p)) {
    console.error(`路径不存在：${p}`);
    process.exit(2);
  }
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const hasInternals = await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__));
if (!hasInternals) {
  console.error("页面里没有 __TAURI_INTERNALS__，无法模拟拖入文件");
  await b.close();
  process.exit(2);
}

await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(350);
await page.evaluate(() => {
  const group = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith("图片"));
  if (group) group.click();
});
await page.waitForTimeout(350);

const pickMethod = async (name) => {
  const ok = await page.evaluate((name) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === name);
    if (!el) return false;
    el.click();
    return true;
  }, name);
  await page.waitForTimeout(600);
  return ok;
};

const snap = () =>
  page.evaluate(() => {
    const main = document.querySelector(".wb-main");
    if (!main) return { main: false };
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const tips = [...main.querySelectorAll(".wb-tip")].filter(vis);
    const tip = tips[0] || null;
    const tr = tip ? tip.getBoundingClientRect() : null;
    const stages = [...main.querySelectorAll(".wb-stage")].filter(vis);
    const foot = (document.querySelector(".bottombar")?.innerText || "").replace(/\s+/g, " ").trim();
    return {
      main: true,
      title: main.querySelector("h1")?.innerText.trim() || "",
      tips: tips.length,
      tipText: tip ? (tip.querySelector("span")?.innerText || tip.innerText || "").trim() : "",
      tipH: tr ? Math.round(tr.height) : 0,
      tipW: tr ? Math.round(tr.width) : 0,
      hasHelp: Boolean(tip && tip.querySelector("button.help-q")),
      stages: stages.length,
      foot: foot.slice(0, 160),
      screenX: Math.round(window.screenX),
    };
  });

const dropBad = async () => {
  const target = await page.evaluate(() => {
    const el = document.querySelector(".wb-main");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  });
  if (!target) return false;
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths: [BAD1, BAD2], position: target },
  );
  return true;
};

const rightClickClear = async () => {
  const pt = await page.evaluate(() => {
    const el = document.querySelector(".wb-main");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return { clicked: false, why: "no main" };
  await page.mouse.click(pt.x, pt.y, { button: "right" });
  await page.waitForTimeout(260);
  const menu = await page.evaluate(() =>
    [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].map((el) => ({
      label: (el.querySelector(".ctx-label")?.textContent || "").trim(),
      disabled: el.classList.contains("disabled"),
    })),
  );
  const item = menu.find((m) => m.label === "清空清单");
  if (!item || item.disabled) return { clicked: false, menu, why: "菜单里没有可点的清空清单" };
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].find(
      (e) => (e.querySelector(".ctx-label")?.textContent || "").trim() === "清空清单",
    );
    if (el) el.click();
  });
  await page.waitForTimeout(350);
  return { clicked: true, menu };
};

const fails = [];
const list = ONLY ? METHODS.filter((m) => m.side === ONLY) : METHODS;
let shotDone = false;
for (const { side: name, title: want } of list) {
  const picked = await pickMethod(name);
  if (!picked) {
    fails.push(`${name} 找不到入口`);
    continue;
  }
  const before = await snap();
  if (!before.main || before.title !== want) fails.push(`${name} 起点标题不对（${before.title}，应为 ${want}）`);
  if (before.tips !== 1 || before.tipText !== EMPTY_TEXT) {
    fails.push(`${name} 加入前不是空态那句（tips=${before.tips}「${before.tipText}」）`);
  }
  if (before.stages !== 0) fails.push(`${name} 加入前就有预览卡 ${before.stages}`);
  if (!before.hasHelp) fails.push(`${name} 空态缺问号`);

  await dropBad();
  let after = await snap();
  for (let i = 0; i < 40 && after.tipText !== UNUSABLE_TEXT; i += 1) {
    await page.waitForTimeout(200);
    after = await snap();
  }
  if (after.tipText !== UNUSABLE_TEXT) {
    fails.push(`${name} 坏图进清单后主区文案不对（tips=${after.tips}「${after.tipText}」 foot=${after.foot}）`);
  }
  if (after.stages !== 0) fails.push(`${name} 全 error 时仍冒出预览卡 ${after.stages}`);
  if (!(after.tips >= 1 && after.tipH > 0 && after.tipW > 0)) {
    fails.push(`${name} 回退提示不可见（tips=${after.tips} ${after.tipW}x${after.tipH}）`);
  }
  if (!after.hasHelp) fails.push(`${name} 回退提示缺问号`);
  if (!after.foot) fails.push(`${name} 底栏整行读不到`);
  console.log(
    `${name.padEnd(8)} 加入前 tips=${before.tips}「${before.tipText.slice(0, 8)}…」→ 坏图后 tips=${after.tips} ` +
      `${after.tipW}x${after.tipH} stages=${after.stages} 文案=「${after.tipText}」 底栏=「${after.foot}」`,
  );

  if (SHOT && !shotDone && name === "图片批量转换") {
    await page.screenshot({ path: SHOT });
    shotDone = true;
    console.log(`  截图：${SHOT}`);
  }

  const cleared = await rightClickClear();
  if (!cleared.clicked) fails.push(`${name} 右键清空清单点不到（${cleared.why || JSON.stringify(cleared.menu)}）`);
  const end = await snap();
  if (end.tipText !== EMPTY_TEXT || end.stages !== 0) {
    fails.push(`${name} 清空后没回到空态（tips=${end.tips}「${end.tipText}」 stages=${end.stages}）`);
  }
}

console.log(`\n${fails.length ? "FAIL" : "PASS"} 共 ${list.length} 个方法 · 失败 ${fails.length}`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
process.exit(fails.length ? 1 : 0);
