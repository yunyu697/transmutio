/* probe70：明暗「跟随系统」的常驻判据（P-50）。
 *
 * 为什么单独一支：P-52 把「跟随系统失效」用三条读数证伪了（DWM 属性 0/1/0、Web 层 data-theme
 * light→dark→light），但那条链路改过两次（U-70 的 focus/visibility 补偿、window_chrome 的
 * system 分支），此前只有人眼看，没有每包都跑的判据。
 *
 * 口径：「系统」用 CDP 的 `Emulation.setEmulatedMedia` 模拟（只覆盖渲染层的 media query），
 * 因此这四步判的是**应用自己那条链路**（matchMedia 变化 → syncTheme → data-theme），
 * 不判 WebView2 在真机系统切换时会不会派发 change（那属于宿主行为，见报告里的说明）。
 *
 * 只读之外只改一处：把外观页的明暗档位切到「跟随系统」再收尾，等于把设置留在默认值。
 * 用法：node design/audit/probe70-follow.mjs --json <读数文件> [--round 标签]
 */
import { chromium } from "playwright-core";
import { judgeFollow } from "./lib/probe-rules.mjs";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (n, d = "") => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const ROUND = argOf("--round", "probe70");
const JSON_OUT = argOf("--json", "design/audit/probe70.json");
fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const cdp = await page.context().newCDPSession(page);
await page.waitForTimeout(1500);

const read = () =>
  page.evaluate(() => ({
    dataTheme: document.documentElement.dataset.theme ?? null,
    sysDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
    bodyBg: getComputedStyle(document.body).backgroundColor,
  }));

const setMedia = async (value) => {
  await cdp.send("Emulation.setEmulatedMedia", {
    features: value ? [{ name: "prefers-color-scheme", value }] : [],
  });
  await page.waitForTimeout(500);
};

const clickText = async (t) => {
  const ok = await page.evaluate((label) => {
    const el = [...document.querySelectorAll("button")].find((b) => (b.innerText || "").trim() === label);
    if (!el) return false;
    el.click();
    return true;
  }, t);
  await page.waitForTimeout(400);
  return ok;
};

// 打开设置 → 外观与语言（已经开着就不要再点一次：重复点会把弹窗留在打开态，
// 后面的只读探针截图会被它整个盖住——这是本探针首版踩过的坑）
const alreadyOpen = await page.evaluate(() => Boolean(document.querySelector(".settings-modal")));
if (!alreadyOpen) {
  await page.evaluate(() => document.querySelector('.ibtn[title="设置"]')?.click());
  await page.waitForTimeout(700);
}
const gotAppearance = await clickText("外观与语言");
if (!gotAppearance) {
  fs.writeFileSync(
    JSON_OUT,
    JSON.stringify({ round: ROUND, fail: ["设置里找不到「外观与语言」"] }, null, 2),
    "utf8",
  );
  console.log("FAIL 设置里找不到「外观与语言」");
  await b.close();
  process.exit(1);
}

// 判据在 design/audit/lib/probe-rules.mjs（批 T / P-60）：每步主题对不对、媒体模拟是否真的生效
// （sysDark 与期望不符 = setEmulatedMedia 没生效，这时「浅色通过」其实是假绿）、步数是否齐、弹窗是否关掉。
// 那边有 --self-test：5 种坏输入各自判红。
const steps = [];
const step = async (label, expectTheme) => {
  const r = await read();
  steps.push({ label, ...r, expectTheme, expectSysDark: expectTheme === "dark" });
  console.log(`[记  ] ${label}  data-theme=${r.dataTheme} sysDark=${r.sysDark}`);
};

// 1) 跟随系统 + 系统浅色
await clickText("跟随系统");
await setMedia("light");
await step("跟随系统 · 系统浅色 → 应浅色", "light");

// 2) 跟随系统 + 系统深色
await setMedia("dark");
await step("跟随系统 · 系统深色 → 应深色", "dark");

// 3) 手选深色（系统仍给深色）
await clickText("深色");
await step("手选深色 → 应深色", "dark");

// 4) 回跟随系统 + 系统浅色：不能被上一步的深色钉住
await clickText("跟随系统");
await setMedia("light");
await step("回跟随系统 · 系统浅色 → 应浅色（未被钉住）", "light");

// 收尾：清掉模拟、把档位留在「跟随系统」，并确认设置弹窗真的关掉了
// （只点 .ibtn[title="设置"] 不保证关——弹窗开着时那颗按钮在遮罩后面，点了不生效）
await setMedia(null);
await clickText("跟随系统");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
let stillOpen = await page.evaluate(() => Boolean(document.querySelector(".settings-modal")));
if (stillOpen) {
  await page.evaluate(() => document.querySelector('.settings-modal .iconbtn[aria-label="关闭设置"]')?.click());
  await page.waitForTimeout(400);
  stillOpen = await page.evaluate(() => Boolean(document.querySelector(".settings-modal")));
}
const { checks, fail } = judgeFollow(steps, stillOpen);
for (const c of checks) console.log(`[${c.ok ? "ok  " : "FAIL"}] ${c.label}`);

const summary = { round: ROUND, at: new Date().toISOString(), checks, steps, fail };
fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2), "utf8");
console.log(
  `\n[${ROUND}] 跟随系统 ${checks.length - fail.length}/${checks.length} 通过${fail.length ? `｜FAIL: ${fail.join("；")}` : ""}\n读数：${JSON_OUT}`,
);
await b.close();
process.exit(fail.length ? 1 : 0);
