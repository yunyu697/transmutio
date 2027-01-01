/* P-105 机侧取证：音频转码 / 变速与变调 / 音量标准化 的清单里有文件但一个都排不出预览时，
 * 主区不能拿空态那句叫人再拖文件，要换成「读不出来」的回退提示，并指回主区右键「清空清单」。
 *
 * 现场怎么来的（实机探明的真身）：
 *   · 0 字节 / 乱码的 .mp3、.mp4 拖进来时后端 probe 把它们判成 kind=other，前端 useMediaFiles 直接跳过、
 *     只留跳过提示，根本不进清单 —— 所以「清单里全是 error 文件」在音频 / 视频面板不可达；
 *   · AudioPanel 主方法（转码 / 变速 / 音量）的 usable 还要求 durationSec > 0：一个 44 字节的空壳 WAV
 *     （合法 RIFF/WAVE 头、data 块长度 0）能被 probed 成 kind=audio 且无 error，干净地进清单，
 *     但 durationSec 为空 → usable=0 → 旧版主区退回空态那句「把文件拖进窗口…」，与实际状态不符。
 *
 * 断言（音频 3 个主方法逐个跑；空壳 WAV 由脚本在临时目录现造）
 *   A1 加入前：主区有可见 `.wb-tip`（EMPTY_TEXT），没有 `.wb-stage`
 *   A2 拖入空壳 WAV 后：无跳过告警（文件确实进清单），`.wb-tip` 仍在、可见、bbox 高 > 0
 *   A3 文案换成「清单里的文件都读不出来…」，不含空态那句「把文件拖进窗口」
 *   A4 `.wb-stage` 可见数为 0
 *   A5 主区右键菜单「清空清单」可点，清完回到 EMPTY_TEXT
 *
 * 用法（应用由 launch-behind.ps1 起在 9222）：
 *   node design/audit/probe105-all-error.mjs [--shot <截图>] [--only <侧栏名>]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SHOT = argOf("--shot");
const ONLY = argOf("--only");
const EMPTY_TEXT = "把文件拖进窗口，或点右下「加入文件」";
const UNUSABLE_TEXT = "清单里的文件都读不出来：右键清空后重新加入";
const METHODS = [
  { sec: "音频", side: "音频转码", title: "音频转", prefix: true },
  { sec: "音频", side: "变速与变调", title: "变速与变调" },
  { sec: "音频", side: "音量标准化", title: "音量标准化" },
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "transmutio-p105-"));
/** 44 字节空壳 WAV：合法头、data 块长度 0；ffprobe 认成 audio 但没有时长。 */
const makeShellWav = () => {
  const p = path.join(tmp, "shell-no-duration.wav");
  const buf = Buffer.alloc(44);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(0, 40);
  fs.writeFileSync(p, buf);
  return p;
};
const SHELL_WAV = makeShellWav();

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

const pickGroup = async (sec) => {
  const ok = await page.evaluate((sec) => {
    const group = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith(sec));
    if (!group) return false;
    group.click();
    return true;
  }, sec);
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
    const warns = [...main.querySelectorAll(".note.warn")].filter(vis);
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
      warns: warns.length,
      foot: foot.slice(0, 160),
      screenX: Math.round(window.screenX),
    };
  });

const dropFile = async (paths) => {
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
for (const { sec, side: name, title: want, prefix } of list) {
  await pickGroup(sec);
  const picked = await pickMethod(name);
  if (!picked) {
    fails.push(`${name} 找不到入口`);
    continue;
  }
  const before = await snap();
  const titleOk = prefix ? before.title.startsWith(want) : before.title === want;
  if (!before.main || !titleOk) fails.push(`${name} 起点标题不对（${before.title}，应为 ${want}${prefix ? "…" : ""}）`);
  if (before.tips !== 1 || before.tipText !== EMPTY_TEXT) {
    fails.push(`${name} 加入前不是空态那句（tips=${before.tips}「${before.tipText}」）`);
  }
  if (before.stages !== 0) fails.push(`${name} 加入前就有预览卡 ${before.stages}`);
  if (!before.hasHelp) fails.push(`${name} 空态缺问号`);

  await dropFile([SHELL_WAV]);
  let after = await snap();
  for (let i = 0; i < 40 && after.tipText !== UNUSABLE_TEXT && after.warns === 0; i += 1) {
    await page.waitForTimeout(200);
    after = await snap();
  }
  await page.waitForTimeout(300);
  after = await snap();
  if (after.warns !== 0) fails.push(`${name} 空壳 WAV 被当成不支持跳过（warns=${after.warns}），文件没进清单`);
  if (after.tipText !== UNUSABLE_TEXT) {
    fails.push(`${name} 空壳 WAV 进清单后主区文案不对（tips=${after.tips}「${after.tipText}」 foot=${after.foot}）`);
  }
  if (after.stages !== 0) fails.push(`${name} 排不出预览时仍冒出预览卡 ${after.stages}`);
  if (!(after.tips >= 1 && after.tipH > 0 && after.tipW > 0)) {
    fails.push(`${name} 回退提示不可见（tips=${after.tips} ${after.tipW}x${after.tipH}）`);
  }
  if (!after.hasHelp) fails.push(`${name} 回退提示缺问号`);
  if (!after.foot) fails.push(`${name} 底栏整行读不到`);
  console.log(
    `${name.padEnd(8)} 加入前 tips=${before.tips}「${before.tipText.slice(0, 8)}…」→ 空壳 WAV 后 tips=${after.tips} ` +
      `${after.tipW}x${after.tipH} stages=${after.stages} warns=${after.warns} 文案=「${after.tipText}」 底栏=「${after.foot}」`,
  );

  if (SHOT && !shotDone && name === "音频转码") {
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
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  // 临时文件清不掉不影响结论
}
process.exit(fails.length ? 1 : 0);
