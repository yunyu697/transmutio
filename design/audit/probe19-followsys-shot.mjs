/* 1.5.10 取证：设置→外观与语言里「跟随系统」的两态（系统浅 / 系统深）。
 * 只截图，断言在 probe19-followsys.mjs。用法：node design/audit/probe19-followsys-shot.mjs
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.TEMP + "\\sums152\\shots110\\";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const cdp = await page.context().newCDPSession(page);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

await page.evaluate(() => document.querySelector('.ibtn[title="设置"]')?.click());
await page.waitForTimeout(600);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button")].find((x) => x.innerText.trim().startsWith("跟随系统"));
  btn?.click();
});
await page.waitForTimeout(600);

const shot = async (value, name) => {
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });
  await page.waitForTimeout(900);
  const s = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute("data-theme"),
    label: document.querySelector(".mode-resolve")?.innerText.trim() ?? "",
  }));
  console.log(`${name} ${JSON.stringify(s)}`);
  await page.screenshot({ path: OUT + name });
};

await shot("light", "r110-followsys-light.png");
await shot("dark", "r110-followsys-dark.png");
await cdp.send("Emulation.setEmulatedMedia", { features: [] });
console.log("截图在 " + OUT);
await b.close();
