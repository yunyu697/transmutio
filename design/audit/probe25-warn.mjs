/* 第二十五轮：预览卡告警行的字形（断言型）
 *
 * 判据（台账 U-84）：预览卡里六种告警行（.cb-warn / .rf-warn / .fp-warn / .fm-warn /
 * .sq-warn / .fc-warn）说的是同一件事——「这一步会失败」——所以字号、行高、字色、圆角
 * 必须完全相同，只允许 margin / padding / 背景按位置不同。
 *
 * 修前：字号 11 / 10.5 / 10 三种、行高 1.45 与 1.55、.sq-warn 圆角 6px（别人是 card）。
 * 同一句话在六个面板长得不一样，用户在两屏之间看到的是两种"严重程度"。
 *
 * 验法：在真实应用里临时插六个同文节点量计算样式（量完即删），明暗两态各测一遍，
 * 断言的是"运行中的 CSS 真的统一了"，而不是源码里看起来统一了。
 *
 * 用法：应用由 launch-behind.ps1 起在 9222，然后 node design/audit/probe25-warn.mjs
 * 反证：MUTATE=1 给 .fp-warn 单独塞一个 13px，断言必须变红。
 */
import { chromium } from "playwright-core";

const CLASSES = ["cb-warn", "rf-warn", "fp-warn", "fm-warn", "sq-warn", "fc-warn"];
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2400);

if (process.env.MUTATE) {
  await page.addStyleTag({ content: ".fp-warn{font-size:13px !important}" });
  console.log("[mutate] 已给 .fp-warn 单独塞 13px");
}

const measure = () =>
  page.evaluate((classes) => {
    const host = document.createElement("div");
    host.style.cssText =
      "position:fixed;left:-9999px;top:0;width:320px;display:block;font-family:inherit";
    document.body.appendChild(host);
    const token = getComputedStyle(document.documentElement)
      .getPropertyValue("--ds-type-role-caption")
      .trim();
    const out = classes.map((c) => {
      const el = document.createElement("div");
      el.className = c;
      el.textContent = "这一批会失败";
      host.appendChild(el);
      const s = getComputedStyle(el);
      const row = {
        cls: c,
        fontSize: s.fontSize,
        lineHeight: s.lineHeight,
        color: s.color,
        radius: s.borderTopLeftRadius,
      };
      el.remove();
      return row;
    });
    host.remove();
    return { token, rows: out, dark: document.documentElement.dataset.theme === "dark" };
  }, CLASSES);

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const compare = (snap, tag) => {
  const uniq = (k) => [...new Set(snap.rows.map((r) => r[k]))];
  for (const k of ["fontSize", "lineHeight", "color", "radius"]) {
    const vals = uniq(k);
    check(
      `${tag} ${k} 六处一致`,
      vals.length === 1,
      vals.length === 1
        ? `${snap.rows[0][k]}`
        : snap.rows.map((r) => `${r.cls}=${r[k]}`).join(" / "),
    );
  }
  // 字号必须就是 caption 令牌本身（不是某个 11px 的巧合）
  check(
    `${tag} 字号取自 caption 令牌`,
    snap.token === snap.rows[0].fontSize,
    `token=${snap.token || "(空)"} 实测=${snap.rows[0].fontSize}`,
  );
};

const light = await measure();
compare(light, `[${light.dark ? "暗" : "亮"}]`);

// 换到另一态再量：字色要变（令牌换了），但六处仍必须一致
const themeBtn = await page.$('.ibtn[title^="切换到"]');
if (!themeBtn) {
  check("找到主题切换按钮", false, "顶栏没有 .ibtn[title^='切换到']");
} else {
  await themeBtn.click();
  await page.waitForTimeout(700);
  const other = await measure();
  compare(other, `[${other.dark ? "暗" : "亮"}]`);
  check(
    "明暗两态字色不同（脚本真的切了主题）",
    other.rows[0].color !== light.rows[0].color,
    `${light.rows[0].color} → ${other.rows[0].color}`,
  );
  await page.click('.ibtn[title^="切换到"]');
  await page.waitForTimeout(400);
}

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  —  ${r.detail}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS`);
// 连接不关，playwright 的事件循环会一直挂着（上一轮踩过：脚本明明跑完却永不退出）。
await b.close();
process.exit(bad ? 1 : 0);
