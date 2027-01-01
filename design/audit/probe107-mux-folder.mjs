/* P-107 机侧取证：音视频混流（MuxPanel）拖入文件夹时，文件夹要先展开再按类型分拣。
 *
 * 2.3.10 旧包：拖放分拣按扩展名走，文件夹没有扩展名，整个并进第一个（视频）清单展开——
 * 文件夹里的音频被判「已跳过 1 个不受支持的文件」，混流凑不齐音轨；只含音频的文件夹则整包被跳过。
 *
 * 2.3.11 修法：窗口级拖放路由在「多队列按类型分拣」时先用 expandDirs 展开一次，再按扩展名分拣
 * 展开出来的文件；目录计数（「来自 N 个文件夹」）只挂第一批，避免两路各报一遍；只有空文件夹时
 * 交回默认队列重走原展开，照旧报「文件夹里没有文件」。
 *
 * 断言（真实拖入事件，CDP 连实机包；临时目录里现造三个文件夹）：
 *   B0 起点：空态，标题「替换 / 添加音轨」
 *   B1 拖入混合文件夹（clip.mp4 + track.wav）：两路齐全（底栏同时有视频 clip.mp4 与音频 track.wav、预览台出现），
 *      告警条只有「来自 1 个文件夹」、不含「已跳过 / 不受支持」；右键「清空清单」可点且 hint「2 条」
 *   B2 右键清空：两路一起清掉回空态
 *   B3 拖入只含音频的文件夹：音频进音频清单（底栏「未选视频 · 音频 track.wav」），告警条只有「来自 1 个文件夹」，
 *      右键「清空清单」提示「1 条」；清空回空态
 *   B4 拖入空文件夹：不出文件，告警条含「来自 1 个文件夹」与「文件夹里没有文件」，右键「清空清单」禁用
 *
 * 用法（应用由 launch-behind.ps1 起在 9222）：
 *   node design/audit/probe107-mux-folder.mjs [--shot <截图>]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "transmutio-p107-"));
const packMixed = path.join(tmp, "pack-mixed");
const packAudio = path.join(tmp, "pack-audio");
const packEmpty = path.join(tmp, "pack-empty");
fs.mkdirSync(packMixed);
fs.mkdirSync(packAudio);
fs.mkdirSync(packEmpty);
fs.copyFileSync(VIDEO, path.join(packMixed, "clip.mp4"));
fs.copyFileSync(AUDIO, path.join(packMixed, "track.wav"));
fs.copyFileSync(AUDIO, path.join(packAudio, "track.wav"));

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const hasInternals = await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__));
if (!hasInternals) {
  console.error("页面里没有 __TAURI_INTERNALS__，无法模拟拖入文件夹");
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

const settle = async (ms = 4200) => {
  await page.waitForTimeout(ms);
};

const fails = [];
const expect = (ok, message) => {
  if (!ok) fails.push(message);
};
const menuClear = (menu) => (menu || []).find((item) => item.label === "清空清单");
const noSkip = (text) => !/已跳过|不受支持/.test(text);

const pickedGroup = await pickGroup("视频");
const pickedMethod = await pickMethod("音视频混流");
expect(pickedGroup, "左侧分组「视频」找不到");
expect(pickedMethod, "侧栏方法「音视频混流」找不到");

// ---- B0 起点 ----
let s = await snap();
expect(s.main && s.title === "替换 / 添加音轨", `B0 起点标题不对（${s.title}）`);
expect(s.stages === 0 && s.tips === 1, `B0 加入前不是空态（stages=${s.stages} tips=${s.tips}）`);

// ---- B1 拖入混合文件夹（clip.mp4 + track.wav） ----
await dropFiles([packMixed]);
await settle();
s = await snap();
expect(s.stages === 1, `B1 拖混合文件夹后预览台没出现（stages=${s.stages} foot=${s.foot}）`);
expect(/视频 clip\.mp4/.test(s.foot) && /音频 track\.wav/.test(s.foot), `B1 混合文件夹两路没齐全（${s.foot}）`);
expect(noSkip(s.warnText), `B1 文件夹里的音频被当成不支持跳过（${s.warnText}）`);
expect(s.warns !== 0 && s.warnText === "来自 1 个文件夹", `B1 告警条不是只报目录来源（warns=${s.warns}「${s.warnText}」）`);
let menu = await openMenu();
let clear = menuClear(menu);
expect(clear && !clear.disabled && clear.hint === "2 条", `B1 右键清空应为 2 条（${JSON.stringify(clear)}）`);
await closeMenu();

if (SHOT) {
  await page.screenshot({ path: SHOT });
  console.log(`  截图：${SHOT}`);
}

// ---- B2 右键清空两路 ----
menu = await openMenu();
const cleared1 = await clearViaMenu();
expect(cleared1, "B2 右键「清空清单」点不到");
await settle(500);
s = await snap();
expect(s.stages === 0 && s.tips === 1, `B2 清空后没回到空态（stages=${s.stages} tips=${s.tips}）`);
expect(/未选视频/.test(s.foot) && /未选音频/.test(s.foot), `B2 清空后底栏还留着文件（${s.foot}）`);
expect(s.warnText === "", `B2 清空后告警条还在（${s.warnText}）`);

// ---- B3 拖入只含音频的文件夹 ----
await dropFiles([packAudio]);
await settle();
s = await snap();
expect(s.stages === 0 && s.tips === 1, `B3 只含音频的文件夹应停在空态（stages=${s.stages} tips=${s.tips}）`);
expect(/未选视频/.test(s.foot) && /音频 track\.wav/.test(s.foot), `B3 音频文件夹没进音频清单（${s.foot}）`);
expect(noSkip(s.warnText), `B3 音频文件夹被当成不支持跳过（${s.warnText}）`);
expect(s.warnText === "来自 1 个文件夹", `B3 告警条不是只报目录来源（warns=${s.warns}「${s.warnText}」）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear && !clear.disabled && clear.hint === "1 条", `B3 右键清空应为 1 条（${JSON.stringify(clear)}）`);
const cleared2 = await clearViaMenu();
expect(cleared2, "B3 右键「清空清单」点不到");
await settle(500);
s = await snap();
expect(s.stages === 0 && s.tips === 1 && /未选视频/.test(s.foot) && /未选音频/.test(s.foot), `B3 清空后没回到空态（${s.foot}）`);

// ---- B4 拖入空文件夹 ----
await dropFiles([packEmpty]);
await settle(2600);
s = await snap();
expect(s.stages === 0 && s.tips === 1, `B4 空文件夹后不是空态（stages=${s.stages} tips=${s.tips}）`);
expect(/来自 1 个文件夹/.test(s.warnText) && /文件夹里没有文件/.test(s.warnText), `B4 空文件夹没报「文件夹里没有文件」（${s.warnText}）`);
menu = await openMenu();
clear = menuClear(menu);
expect(clear?.disabled === true, `B4 空文件夹后「清空清单」应禁用（${JSON.stringify(clear)}）`);
await closeMenu();

console.log(`\n${fails.length ? "FAIL" : "PASS"} 混流拖文件夹展开分拣 5 段断言 · 失败 ${fails.length}`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  // 临时文件清不掉不影响结论
}
process.exit(fails.length ? 1 : 0);
