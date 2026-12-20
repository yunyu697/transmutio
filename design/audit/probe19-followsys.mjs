/* 跟随系统验收（U-70）：明暗三档 + 系统深浅切换 + 原生窗口主题不被钉死。
 *
 * 断言方式不靠「看起来变了」，而靠两处硬证据：
 *   ① 页面 data-theme 跟着 CDP 伪造的 prefers-color-scheme 走（伪深/伪浅各一次往返）；
 *   ② 原生窗口主题记录文件（window-chrome.txt 第 1 行）在「跟随系统」时必须是 system，
 *      在显式浅/深时必须是 light/dark——这一行就是传给 window.set_theme 的那一档。
 *
 * 不改用户 Windows 主题（只在本页伪造媒体特性），跑完恢复。
 * 用法：node design/audit/probe19-followsys.mjs
 */
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CHROME = join(process.env.APPDATA || "", "app.transmutio.desktop.gpl", "window-chrome.txt");
const fails = [];
const check = (label, ok, detail) => {
  if (!ok) fails.push(`[${label}] ${detail}`);
  console.log(`[${label}] ${ok ? "OK" : "FAIL"} ${detail}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const cdp = await page.context().newCDPSession(page);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

const read = () =>
  page.evaluate(() => ({
    media: window.matchMedia("(prefers-color-scheme: dark)").matches,
    theme: document.documentElement.getAttribute("data-theme"),
    pref: JSON.parse(localStorage.getItem("transmutio:settings") || "{}")?.data?.brightness ?? null,
    bg: getComputedStyle(document.body).backgroundColor,
  }));
const chromeTheme = () => {
  try {
    return (readFileSync(CHROME, "utf8").split(/\r?\n/)[0] || "").trim();
  } catch {
    return "(缺文件)";
  }
};
const setMedia = async (value) => {
  await cdp.send("Emulation.setEmulatedMedia", {
    features: value ? [{ name: "prefers-color-scheme", value }] : [],
  });
  await page.waitForTimeout(700);
};
const pick = async (label) => {
  const hit = await page.evaluate((text) => {
    const btn = [...document.querySelectorAll("button")].find((x) => x.innerText.trim().startsWith(text));
    btn?.click();
    return Boolean(btn);
  }, label);
  await page.waitForTimeout(1000);
  if (!hit) fails.push(`[点不到「${label}」] 设置面板里没有这颗按钮`);
};

await page.evaluate(() => document.querySelector('.ibtn[title="设置"]')?.click());
await page.waitForTimeout(600);

// —— A 跟随系统：解析值=系统偏好，原生窗口主题留 system 不钉死 ——
await setMedia("light");
await pick("跟随系统");
let s = await read();
check("A1 跟随系统·伪浅", s.theme === "light" && s.media === false, JSON.stringify(s));
check("A2 原生主题留 system", chromeTheme() === "system", `chrome=${chromeTheme()}`);

// —— B 系统切深色：不重启、就地跟随 ——
await setMedia("dark");
s = await read();
check("B1 系统转深色跟随", s.theme === "dark" && s.media === true, JSON.stringify(s));
await setMedia("light");
s = await read();
check("B2 系统转浅色跟随", s.theme === "light", JSON.stringify(s));
await setMedia("dark");
s = await read();
check("B3 再转深色跟随", s.theme === "dark", JSON.stringify(s));

// —— C 显式两档必须压过系统偏好，且原生主题跟着明写 ——
await pick("浅色");
s = await read();
check("C1 显式浅色压过系统", s.theme === "light" && s.pref === "light", JSON.stringify(s));
check("C2 原生主题 light", chromeTheme() === "light", `chrome=${chromeTheme()}`);
await pick("深色");
s = await read();
check("C3 显式深色压过系统", s.theme === "dark" && s.pref === "dark", JSON.stringify(s));
check("C4 原生主题 dark", chromeTheme() === "dark", `chrome=${chromeTheme()}`);

// —— D 切回跟随系统：原生又回到 system，且按当前系统偏好解析 ——
await pick("跟随系统");
s = await read();
check("D1 回到跟随系统·伪深", s.theme === "dark" && s.pref === "system", JSON.stringify(s));
check("D2 原生主题回到 system", chromeTheme() === "system", `chrome=${chromeTheme()}`);

await setMedia(null);
await page.evaluate(() => document.querySelector(".sheet .close, .sheet-close")?.click());
await page.waitForTimeout(300);

if (fails.length) {
  console.log("\nFAIL 共 " + fails.length + " 条\n" + fails.join("\n"));
  process.exit(1);
}
console.log("\nPASS 跟随系统三档与系统切换全部符合预期");
await b.close();
