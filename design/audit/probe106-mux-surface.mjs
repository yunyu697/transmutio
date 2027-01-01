/* P-106 机侧取证：音视频混流（MuxPanel）同时挂视频清单 + 音频清单。
 *
 * 2.3.9 旧包的两处双清单冲突：
 *   · 两路 useMediaFiles 各自登记主区右键表面，后挂载的音频盖掉视频：右键「清空清单」与条数只算音频，
 *     只拖进一个视频时菜单显示不可点（0 条），加错的视频没有移除入口；
 *   · 拖入只投给最早注册的 video 控制器：音频拖进来被判「不支持」跳过，混流的音轨永远拖不进去。
 *
 * 2.3.10 修法：
 *   · MuxPanel 自己登记合并后的右键表面：计数 = 视频 + 音频，清空 = 两路一起清，不渲染排序两项；
 *   · useMediaFiles 把各自认的扩展名交给拖放路由，多队列无坐标命中时按扩展名分拣（视频进视频、音频进音频）。
 *
 * 断言（真实鼠标/拖放事件，CDP 连实机包）：
 *   A0 加入前：主区有 EmptyHint；右键菜单有「加入文件…」与灰掉的「清空清单」(disabled)，没有排序两项
 *   A1 只拖入视频：预览台出现、底栏「视频 … · 未选音频」、无跳过告警；右键「清空清单」可点且 hint「1 条」
 *   A2 再拖入音频：两路都在（底栏同时有视频与音频文件名、时长），无跳过告警；右键 hint「2 条」
 *   A3 点「清空清单」：视频 + 音频一起清掉，回到空态，右键「清空清单」重新灰掉
 *   A4 视频与音频一起拖入：各进各的清单（底栏两路都在、无跳过告警、hint「2 条」）
 *   A5 只拖入视频后点「清空清单」：视频清单被清掉回到空态（加错的视频有移除入口）
 *
 * 用法（应用由 launch-behind.ps1 起在 9222）：
 *   node design/audit/probe106-mux-surface.mjs [--shot <截图>]
 */
import { chromium } from "playwright-core";
import path from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SHOT = argOf("--shot");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, "../../samples/video/base-1080p.mp4");
const AUDIO = path.resolve(HERE, "../../samples/audio/纯音乐 30s.wav");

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

const pickGroup = async (name) => {
  const ok = await page.evaluate((name) => {
    const group = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith(name));
    if (!group) return false;
    group.click();
    return true;
  }, name);
  await page.waitForTimeout(350);
  return ok;
};

const pickMethod = async (name) => {
  const ok = await page.evaluate((name) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === name);
    if (!el) return false;
    el.click();
    return true;
  }, name);
  await page.waitForTimeout(700);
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
    const stages = [...main.querySelectorAll(".wb-stage")].filter(vis);
    const warns = [...main.querySelectorAll(".note.warn")].filter(vis);
    const tips = [...main.querySelectorAll(".wb-tip")].filter(vis);
    return {
      main: true,
      title: main.querySelector("h1")?.innerText.trim() || "",
      stages: stages.length,
      tips: tips.length,
      warns: warns.length,
      warnText: warns.map((el) => (el.innerText || "").trim()).join(" | "),
      foot: (document.querySelector(".bottombar")?.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });

const openMenu = async () => {
  const pt = await page.evaluate(() => {
    const el = document.querySelector(".wb-main");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (!pt) return null;
  await page.mouse.click(pt.x, pt.y, { button: "right" });
  await page.waitForTimeout(260);
  return page.evaluate(() =>
    [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].map((el) => ({
      label: (el.querySelector(".ctx-label")?.textContent || "").trim(),
      disabled: el.classList.contains("disabled"),
      hint: (el.querySelector(".ctx-hint")?.textContent || "").trim(),
    })),
  );
};

const closeMenu = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(140);
  const still = await page.evaluate(() => document.querySelectorAll('.ctx-panel[data-depth="0"]').length);
  if (still) {
    await page.mouse.click(6, 6);
    await page.waitForTimeout(140);
  }
};

const clearViaMenu = async () => {
  const clicked = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].find(
      (e) => (e.querySelector(".ctx-label")?.textContent || "").trim() === "清空清单",
    );
    if (!el || el.classList.contains("disabled")) return false;
    el.click();
    return true;
  });
  await page.waitForTimeout(380);
  return clicked;
};

const dropFiles = async (paths) => {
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
    { paths, position: target },
  );
  return true;
};

/** 等探测与入列完成：底栏字号稳定、busy 文案消失。 */
const settle = async (ms = 3800) => {
  await page.waitForTimeout(ms);
};

const fails = [];
const expect = (ok, message) => {
  if (!ok) fails.push(message);
};
const menuClear = (menu) => (menu || []).find((item) => item.label === "清空清单");
const hasSort = (menu) => (menu || []).some((item) => item.label === "按文件名排序" || item.label === "恢复添加顺序");

const pickedGroup = await pickGroup("视频");
const pickedMethod = await pickMethod("音视频混流");
expect(pickedGroup, "左侧分组「视频」找不到");
expect(pickedMethod, "侧栏方法「音视频混流」找不到");

// ---- A0 加入前 ----
let s = await snap();
expect(s.main && s.title === "替换 / 添加音轨", `A0 起点标题不对（${s.title}）`);
expect(s.stages === 0 && s.tips === 1, `A0 加入前不是空态（stages=${s.stages} tips=${s.tips}）`);
let menu = await openMenu();
let clear = menuClear(menu);
expect(Boolean(clear), `A0 右键菜单没有「清空清单」（${JSON.stringify(menu)}）`);
expect(clear?.disabled === true, `A0 加入前「清空清单」应禁用（${JSON.stringify(clear)}）`);
expect(!hasSort(menu), `A0 混流没有文件表格却出现排序项（${JSON.stringify(menu)}）`);
expect((menu || []).some((item) => item.label === "加入文件…"), "A0 右键菜单没有「加入文件…」");
await closeMenu();

// ---- A1 只拖入视频 ----
await dropFiles([VIDEO]);
await settle();
s = await snap();
expect(s.stages === 1, `A1 只拖视频后预览台没出现（stages=${s.stages}）`);
expect(s.warns === 0, `A1 拖视频出现跳过告警（${s.warnText}）`);
expect(/视频 base-1080p\.mp4/.test(s.foot) && /未选音频/.test(s.foot), `A1 底栏未显示视频/未选音频（${s.foot}）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear && !clear.disabled && clear.hint === "1 条", `A1 只拖视频后右键清空应可点且 1 条（${JSON.stringify(clear)}）`);
await closeMenu();

// ---- A2 再拖入音频 ----
await dropFiles([AUDIO]);
await settle();
s = await snap();
expect(s.warns === 0, `A2 拖音频出现跳过告警（${s.warnText}）`);
expect(/视频 base-1080p\.mp4/.test(s.foot) && /音频 纯音乐 30s\.wav/.test(s.foot), `A2 音频没进混流音频清单（${s.foot}）`);
expect(s.stages === 1, `A2 两路齐了预览台应仍在（stages=${s.stages}）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear && !clear.disabled && clear.hint === "2 条", `A2 两路齐了右键清空应为 2 条（${JSON.stringify(clear)}）`);
expect(!hasSort(menu), `A2 混流右键菜单出现排序项（${JSON.stringify(menu)}）`);
await closeMenu();

if (SHOT) {
  await page.screenshot({ path: SHOT });
  console.log(`  截图：${SHOT}`);
}

// ---- A3 右键清空：视频 + 音频一起清 ----
menu = await openMenu();
const clearedBoth = await clearViaMenu();
expect(clearedBoth, "A3 右键「清空清单」点不到");
await settle(500);
s = await snap();
expect(s.stages === 0 && s.tips === 1, `A3 清空后没回到空态（stages=${s.stages} tips=${s.tips}）`);
expect(/未选视频/.test(s.foot) && /未选音频/.test(s.foot), `A3 清空后底栏还留着文件（${s.foot}）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear?.disabled === true, `A3 清空后「清空清单」应重新禁用（${JSON.stringify(clear)}）`);
await closeMenu();

// ---- A4 视频 + 音频一起拖入：按扩展名各进各的清单 ----
await dropFiles([VIDEO, AUDIO]);
await settle();
s = await snap();
expect(s.warns === 0, `A4 一起拖入出现跳过告警（${s.warnText}）`);
expect(/视频 base-1080p\.mp4/.test(s.foot) && /音频 纯音乐 30s\.wav/.test(s.foot), `A4 一起拖入后两路没各就各位（${s.foot}）`);
expect(s.stages === 1, `A4 一起拖入后预览台没出现（stages=${s.stages}）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear && !clear.disabled && clear.hint === "2 条", `A4 一起拖入后右键清空应为 2 条（${JSON.stringify(clear)}）`);
const clearedMixed = await clearViaMenu();
expect(clearedMixed, "A4 右键「清空清单」点不到");
await settle(500);
s = await snap();
expect(s.stages === 0 && s.tips === 1, `A4 清空后没回到空态（stages=${s.stages} tips=${s.tips}）`);

// ---- A5 只拖视频（加错了）也能右键清掉 ----
await dropFiles([VIDEO]);
await settle();
s = await snap();
expect(s.stages === 1 && s.warns === 0, `A5 只拖视频状态不对（stages=${s.stages} warns=${s.warnText}）`);
menu = await openMenu();
const clearedVideo = await clearViaMenu();
expect(clearedVideo, "A5 只有视频时右键「清空清单」点不到（加错的视频没有移除入口）");
await settle(500);
s = await snap();
expect(s.stages === 0 && s.tips === 1, `A5 清掉视频后没回到空态（stages=${s.stages} tips=${s.tips}）`);
expect(/未选视频/.test(s.foot), `A5 清掉视频后底栏仍显示视频（${s.foot}）`);

console.log(`\n${fails.length ? "FAIL" : "PASS"} 混流双清单右键/拖放 6 条断言 · 失败 ${fails.length}`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
process.exit(fails.length ? 1 : 0);
