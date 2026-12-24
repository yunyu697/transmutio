/**
 * probe35-setup.mjs · 引导页只留出口，不留说明书（U-95）
 *
 * 前置：屏幕外起一个「PATH 里没有 ffmpeg」的包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把状态栏塞回编码读数、往卡头注入一段 90 字说明。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

if (MUTATE) {
  await page.evaluate(() => {
    const bar = document.querySelector(".statusbar");
    if (bar) {
      const s = document.createElement("span");
      s.textContent = "软编 — · 硬编 0";
      bar.insertBefore(s, bar.querySelector(".spacer"));
    }
    const head = document.querySelector(".setup-head");
    if (head) {
      const p = document.createElement("p");
      p.textContent = "转换由 FFmpeg 子进程完成。这段文字是为了验证「引导页不该有常驻说明段落」这条判据真的会红：它超过六十个字，而且铺在卡头下面占掉一整行版面。";
      head.appendChild(p);
    }
  });
  await page.waitForTimeout(300);
}

/* 1. 整屏接管：工作台不存在 */
check((await page.locator(".setup").count()) === 1, "1. 无 ffmpeg 时整屏是引导页");
check((await page.locator(".body.plain").count()) === 1, "1b. 内容区标记为 plain");
check((await page.locator(".bottombar").count()) === 0, "1c. 底栏主按钮不存在");

/* 2. 不再叠一条「初始化失败」红框 */
const toasts = await page.locator(".toast").allInnerTexts();
check(toasts.length === 0, "2. 引导页不叠「初始化失败」toast", toasts.join(" / ") || "0 条");

/* 3. 状态栏只留 ffmpeg 状态与版本 */
const status = (await page.locator(".statusbar").innerText()).replace(/\s+/g, " ");
check(!status.includes("软编"), "3. 状态栏不印编码读数", status);
check(!status.includes("排队"), "3b. 状态栏不印队列读数", status);
check(status.includes("未找到 FFmpeg"), "3c. 状态栏首项报「未找到 FFmpeg」", status);

/* 4. 正文没有说明墙：常驻段落至多一条短句（元信息行不算说明段落） */
const prose = await page.evaluate(() =>
  [...document.querySelectorAll(".setup-head p, .setup-steps p:not(.setup-meta)")].map((el) => ({
    where: el.closest("li") ? "step" : "head",
    chars: (el.textContent || "").trim().length,
  })),
);
check(prose.length <= 1 && prose.every((p) => p.chars <= 60), "4. 引导页只留出口不留说明书", JSON.stringify(prose));

/* 5. 解释没丢：都收进了问号 */
const helpCount = await page.locator(".setup .help-q").count();
check(helpCount >= 4, "5. 说明收进问号（卡头 + 三步 + 合规）", `${helpCount} 个问号`);
const headHelp = await page.locator(".setup-head .help-body").innerText();
check(headHelp.includes("GPL 版") && headHelp.includes("libx264"), "5b. 卡头问号里是变体说明", headHelp.replace(/\s+/g, " ").slice(0, 70));
await page.locator(".setup-head .help-q").click();
await page.waitForTimeout(250);
const bubbleVisible = await page.locator(".setup-head .help.on .help-body").isVisible();
check(bubbleVisible, "5c. 点问号就地展开气泡");
const bubble = await page.evaluate(() => {
  const el = document.querySelector(".setup-head .help.on .help-body");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight };
});
check(Boolean(bubble && bubble.w >= 240), "5d. 气泡宽度足够读", bubble ? `${bubble.w}x${bubble.h}` : "不可见");
check(
  Boolean(bubble && bubble.top >= 0 && bubble.bottom <= bubble.vh),
  "5e. 气泡完整在视口内（贴顶时向下展开）",
  bubble ? `top ${bubble.top} / bottom ${bubble.bottom} / 视口高 ${bubble.vh}` : "不可见",
);
await page.screenshot({ path: "setup-a.png" });
// 气泡展开时盖住问号本身，收起用 Esc（Help 组件本来就监听 Escape）。
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

/* 6. 出口齐全 */
const btns = (await page.locator(".setup button.btn").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
check(btns.some((t) => /下载/.test(t)), "6. 有「下载 <版本>」", btns.join(" / "));
check(btns.includes("打开下载页"), "6b. 有「打开下载页」");
check(btns.some((t) => t.includes("选择 ffmpeg")), "6c. 有「选择 ffmpeg」");
check(btns.includes("重新检测"), "6d. 有「重新检测」");
const foot = (await page.locator(".setup-foot").innerText()).replace(/\s+/g, " ");
check(!foot.includes("不自动下载"), "6e. 底部那句三连承诺已删", foot);

/* 7. 卡片不被挤出版面；空间够时垂直居中（矮窗靠 safe center 退回贴顶） */
const geo = await page.evaluate(() => {
  const card = document.querySelector(".setup-card").getBoundingClientRect();
  const box = document.querySelector(".setup").getBoundingClientRect();
  return {
    cardTop: Math.round(card.top),
    cardBottom: Math.round(card.bottom),
    cardH: Math.round(card.height),
    boxTop: Math.round(box.top),
    boxBottom: Math.round(box.bottom),
    boxH: Math.round(box.height),
  };
});
const gapTop = geo.cardTop - geo.boxTop;
const gapBottom = geo.boxBottom - geo.cardBottom;
const fits = geo.cardH <= geo.boxH - 8;
check(geo.cardTop >= geo.boxTop - 1, "7. 卡片顶部没被居中挤出版面", `cardTop ${geo.cardTop} / 容器顶 ${geo.boxTop}`);
check(
  !fits || (gapTop > 8 && Math.abs(gapTop - gapBottom) <= 60),
  "7b. 空间够时卡片垂直居中，矮窗退回贴顶",
  `卡片高 ${geo.cardH} / 容器高 ${geo.boxH}，上 ${gapTop} / 下 ${gapBottom}`,
);

await page.screenshot({ path: "setup-b.png" });

const bad = results.filter((r) => !r.ok);
console.log(`\n合计 ${results.length} 条：PASS ${results.length - bad.length} / FAIL ${bad.length}`);
await b.close();
process.exit(bad.length ? 1 : 0);
