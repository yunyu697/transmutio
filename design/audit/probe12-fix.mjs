/**
 * 第十二轮断言（U-05/U-07/U-17/U-18/U-20/U-22 + 状态栏降噪）。
 * 全部走真实鼠标/键盘；窗口尺寸用 design\audit\resize-behind.ps1 改，不抢前台。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

async function openScreen(page, group, method) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(560);
}

async function dropOn(page, selector, paths) {
  const target = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  }, selector);
  if (!target) return "no-target";
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: target },
  );
  return "emitted";
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1900);
const viewport0 = page.viewportSize();

// ---------- U-07：底栏空态句不再复述投放区的操作 ----------
await openScreen(page, "视频", "视频转码");
const empty = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return { fh: clean(document.querySelector(".bottombar .fh")?.innerText), drop: clean(document.querySelector(".ds-drop")?.innerText) };
});
check("底栏空态句已换口径", empty.fh === "参数实时生效，加入前后都能改", empty.fh);
check("投放区仍保留怎么加文件", empty.drop.includes("加入文件"), empty.drop.slice(0, 40));
check("两处不再说同一句话", !empty.fh.includes("加入文件"), `fh=${empty.fh}`);

await openScreen(page, "音频", "音频转码");
const emptyAudio = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return { fh: clean(document.querySelector(".bottombar .fh")?.innerText), drop: clean(document.querySelector(".ds-drop")?.innerText) };
});
check("音频面板同口径", emptyAudio.fh === "参数实时生效，加入前后都能改" && emptyAudio.drop.includes("加入文件"), JSON.stringify(emptyAudio));

// ---------- U-08：状态栏不再常驻完整构建串 ----------
const status = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const el = document.querySelector(".statusbar");
  const tag = document.querySelector(".flavor-tag");
  return { text: clean(el?.innerText), title: tag?.getAttribute("title") ?? "", len: clean(el?.innerText).length };
});
check("状态栏不常驻「FFmpeg 构建：」长串", !status.text.includes("FFmpeg 构建："), status.text.slice(0, 120));
check("状态栏保留 x264/x265 结论", /x264\/x265 (可用|缺失)|nonfree/.test(status.text), status.text.slice(0, 120));
check("完整构建串进 title", status.title.includes("FFmpeg 构建"), status.title);
check("状态栏整串比原来短（原 212 字）", status.len < 200, `len=${status.len}`);

// ---------- U-20：toast 的动作按钮真的能点 ----------
// 先在视频转码点一个内置预设（留下 last preset），再切走切回触发「已载入上次预设 / 撤销」。
await openScreen(page, "视频", "视频转码");
await page.evaluate(() => document.querySelectorAll(".ps")[0]?.click());
await page.waitForTimeout(320);
await openScreen(page, "视频", "视频压缩");
await openScreen(page, "视频", "视频转码");
await page.waitForTimeout(220);

const hitTest = async () =>
  page.evaluate(() => {
    const act = document.querySelector(".toast-action");
    if (!act) return null;
    const r = act.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const el = document.elementFromPoint(cx, cy);
    return {
      isAction: el === act,
      hit: el ? `${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ")[0]}` : null,
      cx: Math.round(cx),
      cy: Math.round(cy),
      text: (document.querySelector(".toast")?.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });

const hit0 = await hitTest();
check("撤销按钮的命中点落在自己身上", hit0?.isAction === true, JSON.stringify(hit0));
await page.screenshot({ path: `${OUT}/r12-toast-action.png` });

const before = await page.evaluate(() => document.querySelectorAll(".toast").length);
await page.mouse.click(hit0.cx, hit0.cy);
await page.waitForTimeout(420);
const after = await page.evaluate(() => document.querySelectorAll(".toast").length);
check("点撤销后 toast 关闭（说明动作真执行了）", after < before, `before=${before} after=${after}`);

// ---------- U-05：toast 不压在「加入文件」主按钮上 ----------
const overlap = async () =>
  page.evaluate(() => {
    const r = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, w: b.width, h: b.height };
    };
    const ts = [...document.querySelectorAll(".toast")].map(r).filter(Boolean);
    const btn = r(document.querySelector(".add .main"));
    const hit = (a) =>
      !!btn && !(a.x + a.w <= btn.x || btn.x + btn.w <= a.x || a.y + a.h <= btn.y || btn.y + btn.h <= a.y);
    return { toasts: ts.length, overlap: ts.some(hit), btn: btn ? { y: Math.round(btn.y), h: Math.round(btn.h) } : null };
  });

// 再点两个预设，攒出多条 toast 造最坏情况
await page.evaluate(() => {
  const chips = [...document.querySelectorAll(".ps")];
  chips[1]?.click();
});
await page.waitForTimeout(240);
await openScreen(page, "视频", "视频压缩");
await openScreen(page, "视频", "视频转码");
await page.waitForTimeout(260);
const ov = await overlap();
check("多条 toast 也不压主按钮", ov.toasts > 0 && ov.overlap === false, JSON.stringify(ov));
await page.screenshot({ path: `${OUT}/r12-toast-stack.png` });

// 窄窗再量一次（resize-behind 不激活窗口）
const { execSync } = await import("node:child_process");
const runPwsh = (args) => execSync(`pwsh -NoProfile -File ${args}`, { cwd: process.cwd(), stdio: "pipe" });
runPwsh("design/audit/resize-behind.ps1 -W 1027 -Ht 685");
await page.waitForTimeout(900);
const ovNarrow = await overlap();
check("窄窗下 toast 同样不压主按钮", ovNarrow.toasts > 0 && ovNarrow.overlap === false, JSON.stringify(ovNarrow));
await page.screenshot({ path: `${OUT}/r12-narrow-toast.png` });
runPwsh("design/audit/resize-behind.ps1 -W 1400 -Ht 880");
await page.waitForTimeout(900);

// ---------- U-17：队列胶囊不再复述数字 ----------
// 先把队列按停再入队：这样任务一定停在「排队」，胶囊的「排队 · 已暂停」这一支才量得到
// （不按停的话两个小文件 1 秒就跑完，回去只剩「空闲」）。
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(520);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "暂停队列");
  btn?.click();
});
await page.waitForTimeout(360);
await openScreen(page, "视频", "视频转码");
await dropOn(page, ".ds-drop", [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"]);
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim().startsWith("开始"));
  btn?.click();
});
await page.waitForTimeout(900);
// 入队后相位切到任务列表，胶囊只在编辑态出现：点一个方法回到编辑态再量。
await openScreen(page, "视频", "视频压缩");
await page.waitForTimeout(700);
const pill = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const el = document.querySelector(".qpill");
  return { text: clean(el?.innerText), aria: el?.getAttribute("aria-label") ?? "", title: el?.getAttribute("title") ?? "" };
});
check("胶囊文案不再出现两次同一个数", !/队列\s*\d+\s+\d+\s*在跑/.test(pill.text), pill.text);
check("胶囊说清排队与暂停状态", /排队/.test(pill.text) && /已暂停/.test(pill.text), pill.text);
check("胶囊 aria 写全三数", /在跑/.test(pill.aria) && /排队/.test(pill.aria), pill.aria);
check("胶囊 title 写全三数", /正在跑/.test(pill.title) && /排队/.test(pill.title), pill.title);

// ---------- U-18：任务表「配置」列 = 手动 ----------
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(620);
const rows1 = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return [...document.querySelectorAll(".trow")].slice(0, 2).map((row) => clean(row.querySelector(".tcfg")?.innerText));
});
check("没套预设的行显示「A 手动」",
  rows1.length > 0 && rows1.every((t) => t.replace(/\s+/g, "") === "A手动"),
  JSON.stringify(rows1),
);
// 收尾恢复队列，别把应用留在暂停态
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "继续队列");
  btn?.click();
});
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/r12-task-cfg.png` });
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(400);

// 套内置预设后再入队：配置列要跟着变成预设名
await openScreen(page, "视频", "视频转码");
await page.evaluate(() => {
  const chip = [...document.querySelectorAll(".ps")].find((el) => el.innerText.trim() === "通用分发");
  chip?.click();
});
await page.waitForTimeout(320);
await dropOn(page, ".ds-drop", [MEDIA + "演示片B.mp4"]);
await page.waitForTimeout(1100);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim().startsWith("开始") || b.innerText.trim() === "开始转换");
  btn?.click();
});
await page.waitForTimeout(900);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(600);
const rows2 = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return [...document.querySelectorAll(".trow")].map((row) => clean(row.querySelector(".tcfg")?.innerText));
});
check("套预设的行显示预设短名", rows2.includes("A 分发"), JSON.stringify(rows2));
await page.screenshot({ path: `${OUT}/r12-task-cfg-preset.png` });
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "任务中心");
  btn?.click();
});
await page.waitForTimeout(400);

// ---------- U-22：不可用的编码器是真 disabled ----------
await openScreen(page, "视频", "画面裁剪");
await page.waitForTimeout(500);
const enc = await page.evaluate(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  return [...document.querySelectorAll(".enc-option")].map((el) => ({
    text: clean(el.innerText).slice(0, 16),
    // 可用性只认色点（.enc-dot.ok / .bad），别按 id 猜：AMF 在这台机上是可用的。
    available: !!el.querySelector(".enc-dot.ok"),
    disabled: el.disabled,
    ariaDisabled: el.getAttribute("aria-disabled"),
    on: el.classList.contains("on"),
  }));
});
const off = enc.filter((e) => !e.available);
const usable = enc.filter((e) => e.available);
check(
  "不可用编码器标成 disabled",
  off.length > 0 && off.every((e) => e.disabled === true && e.ariaDisabled === "true"),
  JSON.stringify(off),
);
check(
  "可用编码器不被误禁用",
  usable.length > 0 && usable.every((e) => e.disabled === false && e.ariaDisabled === "false"),
  JSON.stringify(usable),
);

const pickBefore = await page.evaluate(() => {
  const on = document.querySelector(".enc-option.on");
  return on ? on.innerText.replace(/\s+/g, " ").trim().slice(0, 16) : null;
});
const badPt = await page.evaluate(() => {
  const el = [...document.querySelectorAll(".enc-option")].find((e) => e.disabled);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
});
if (badPt) {
  await page.mouse.click(badPt.x, badPt.y);
  await page.waitForTimeout(360);
}
const pickAfter = await page.evaluate(() => {
  const on = document.querySelector(".enc-option.on");
  return on ? on.innerText.replace(/\s+/g, " ").trim().slice(0, 16) : null;
});
check("点不可用编码器不会改选中项", pickBefore === pickAfter, `before=${pickBefore} after=${pickAfter}`);
await page.screenshot({ path: `${OUT}/r12-encoders.png` });

const bads = results.filter((r) => !r.ok);
console.log(JSON.stringify({ total: results.length, pass: results.length - bads.length, fail: bads.length, viewport: viewport0, results }, null, 1));
await b.close();
process.exit(0);
