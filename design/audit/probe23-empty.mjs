/* 第二十三轮：空态覆盖（断言型）
 *
 * 判据：每一个方法屏在「没有文件」时，主区必须说明「这里现在空着、怎么把文件弄进来」，
 * 也就是 `.wb-main` 里至少有一个可见的 `.wb-tip` 或 `.wb-stage`。
 * 修前只有视频转码与两处拼图有 `.wb-tip`，图片/音频/合成整片空白；这条判据就是照那个
 * 缺口写的（台账 U-81）。
 *
 * 用法：应用由 launch-behind.ps1 起在 9222，然后 node design/audit/probe23-empty.mjs
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

// 反证：MUTATE=1 时把提示整体藏起来，判据必须由 0 变 26 全红。
// （不做反证的话，「全 PASS」只证明探针跑起来了，不证明它看得见缺陷。）
if (process.env.MUTATE) {
  await page.addStyleTag({ content: ".wb-tip{display:none !important}" });
  console.log("[mutate] 已注入 .wb-tip{display:none}");
}

const expandRail = async () => {
  await page.evaluate(() => {
    const btn = document.querySelector('.ibtn[title="显示侧栏"]');
    if (btn) btn.click();
  });
  await page.waitForTimeout(400);
};
await expandRail();

// 三个分区（视频 / 音频 / 图片）逐屏点过去，每屏量主区
const sections = await page.evaluate(() =>
  [...document.querySelectorAll("button.grow")].map((x) => x.innerText.trim().replace(/\s+/g, " ")),
);

const rows = [];
for (let si = 0; si < sections.length; si += 1) {
  const picked = await page.evaluate((i) => {
    const gs = [...document.querySelectorAll("button.grow")];
    if (!gs[i]) return false;
    gs[i].click();
    return true;
  }, si);
  if (!picked) continue;
  await page.waitForTimeout(400);
  const count = await page.evaluate(() => document.querySelectorAll("button.side-method").length);
  for (let mi = 0; mi < count; mi += 1) {
    const name = await page.evaluate((i) => {
      const ms = [...document.querySelectorAll("button.side-method")];
      if (!ms[i]) return "";
      ms[i].click();
      return ms[i].innerText.trim();
    }, mi);
    await page.waitForTimeout(420);
    const info = await page.evaluate(() => {
      const main = document.querySelector(".wb-main");
      if (!main) return { ok: false, why: "no .wb-main" };
      const vis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const tip = [...main.querySelectorAll(".wb-tip")].filter(vis);
      const stage = [...main.querySelectorAll(".wb-stage")].filter(vis);
      const h1 = main.querySelector("h1");
      const tipText = tip.map((x) => x.innerText.trim()).join(" | ");
      return {
        ok: tip.length + stage.length > 0,
        title: h1 ? h1.innerText.trim() : "",
        tips: tip.length,
        stages: stage.length,
        tipText,
        mainH: Math.round(main.getBoundingClientRect().height),
        // 空态里还留着问号吗：必须有，否则「怎么弄进来」只有一句话、没有解释出口
        hasHelp: tip.some((x) => x.querySelector("button.help-q") !== null),
      };
    });
    rows.push({ section: sections[si] ?? String(si), idx: mi, name, ...info });
    console.log(
      `${info.ok ? "PASS" : "FAIL"}  ${(sections[si] ?? si).padEnd(4)} ${String(mi).padStart(2)} ${String(
        info.title || name,
      ).padEnd(10)} tips=${info.tips} stages=${info.stages} help=${info.hasHelp} mainH=${info.mainH}`,
    );
  }
}

const bad = rows.filter((r) => !r.ok);
const noHelp = rows.filter((r) => r.ok && r.tips > 0 && !r.hasHelp);
console.log(`\n共 ${rows.length} 屏：主区空白的 ${bad.length}，有提示但没问号的 ${noHelp.length}`);
if (bad.length) console.log("空白屏：" + bad.map((r) => r.title || r.name).join(" / "));
await b.close();
process.exit(bad.length === 0 && noHelp.length === 0 ? 0 : 1);
