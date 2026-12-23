/* 第二十二轮取证（只截图，不做断言）：修正第二十一轮的选择器失效问题。
 * 折叠态没有 button.grow / button.side-method；设置导航是 .settings-nav button。
 * 用法：node design/audit/probe22-look.mjs   （应用已由 launch-behind.ps1 起在 9222）
 * LOOK_DIR 覆盖输出子目录名，默认 \sums112\look22\。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = (process.env.TEMP || "/tmp") + (process.env.LOOK_DIR || "\\sums112\\look22\\");
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2800);

const shot = async (name) => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: OUT + name });
  console.log("shot " + name);
};

const expandRail = async () => {
  const done = await page.evaluate(() => {
    const btn = document.querySelector('.ibtn[title="显示侧栏"]');
    if (!btn) return "already";
    btn.click();
    return "clicked";
  });
  await page.waitForTimeout(500);
  return done;
};

const pickSection = async (index) => {
  const ok = await page.evaluate((i) => {
    const gs = [...document.querySelectorAll("button.grow")];
    if (!gs[i]) return false;
    gs[i].click();
    return true;
  }, index);
  await page.waitForTimeout(450);
  return ok;
};

const pickMethod = async (index) => {
  const ok = await page.evaluate((i) => {
    const ms = [...document.querySelectorAll("button.side-method")];
    if (!ms[i]) return false;
    ms[i].click();
    return true;
  }, index);
  await page.waitForTimeout(600);
  return ok;
};

const openSettings = async (label) => {
  if (label) {
    const ok = await page.evaluate((t) => {
      const btn = [...document.querySelectorAll(".settings-nav button")].find((x) =>
        x.innerText.trim().startsWith(t),
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, label);
    await page.waitForTimeout(450);
    return ok;
  }
  const ok = await page.evaluate(() => {
    const btn = document.querySelector('.ibtn[title="设置"]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  await page.waitForTimeout(600);
  return ok;
};

console.log("rail: " + (await expandRail()));

await shot("a-main-empty.png");

await pickSection(0);
await pickMethod(0);
await shot("b-video-method.png");

await pickSection(2);
await pickMethod(0);
await shot("c-image-method.png");

// 设置：外观 / 编码器与 FFmpeg / 许可 / 预设
await openSettings(null);
await shot("d-set-appearance.png");
for (const [label, name] of [
  ["编码器", "e-set-caps.png"],
  ["许可", "f-set-license.png"],
  ["预设", "g-set-preset.png"],
  ["诊断", "h-set-diag.png"],
]) {
  console.log("nav " + label + ": " + (await openSettings(label)));
  await shot(name);
}
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 窄窗
const session = await page.context().newCDPSession(page);
await session.send("Emulation.setDeviceMetricsOverride", {
  width: 1014,
  height: 650,
  deviceScaleFactor: 1,
  mobile: false,
});
await shot("i-narrow.png");
await session.send("Emulation.clearDeviceMetricsOverride");
await page.waitForTimeout(250);

console.log("截图目录 " + OUT);
await b.close();
