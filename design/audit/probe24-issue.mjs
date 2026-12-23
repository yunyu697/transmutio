/* 第二十四轮：数字越界的文字出口（断言型）
 *
 * 判据（台账 U-83）：`.field` 里的数字框越界时，除了红边框，字段下方必须有一行**可见文字**
 * 说清允许范围；且这一行由 `data-num-issue` 驱动 —— 也就是说全站只有这一种形状，
 * 不许再从 Toast / 主区 / 常驻说明里说第二遍。
 *
 * 修前：只有 `aria-invalid` 边框 + `title`（要鼠标停住才看得到），键盘用户零信息。
 *
 * 用法：应用由 launch-behind.ps1 起在 9222，然后 node design/audit/probe24-issue.mjs
 * 反证：MUTATE=1 把 ::after 的内容掐掉，断言必须变红。
 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

if (process.env.MUTATE) {
  await page.addStyleTag({ content: ".field[data-num-issue]::after{content:none !important}" });
  console.log("[mutate] 已掐掉 ::after 内容");
}

// 进「视频 → 转码」：画质档位那个数字框有 min/max，是最好的样本
await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((x) => x.innerText.includes("视频"));
  g?.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => {
  const m = document.querySelectorAll("button.side-method")[0];
  m?.click();
});
await page.waitForTimeout(600);

const probe = async () =>
  page.evaluate(async () => {
    const fields = [...document.querySelectorAll(".field")];
    // 取第一个带 min/max 的数字框所在的字段
    let host = null;
    let input = null;
    for (const f of fields) {
      const el = f.querySelector('input[type="number"]');
      if (el && el.min !== "" && el.max !== "") {
        host = f;
        input = el;
        break;
      }
    }
    if (!input) return { ok: false, why: "没有带 min/max 的数字字段" };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const after = () => getComputedStyle(host, "::after").content;
    const before = host.getAttribute("data-num-issue");
    const afterBefore = after();

    // 越界：999 一定大于任何 max
    const setVal = (v) => {
      const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      native.call(input, String(v));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setVal(999);
    const badText = host.getAttribute("data-num-issue");
    const badAfter = after();
    const badColor = getComputedStyle(host, "::after").color;
    const ariaBad = input.getAttribute("aria-invalid");
    const rect = host.getBoundingClientRect();

    // 受控输入会在同一轮 onChange 里把 999 夹成 max：夹回之后不许继续喊「只能填」，
    // 要说「已按 N 采用」，否则字段显示 34、旁边说只能填 16–34（U-83 的假红）。
    await wait(120);
    const clampedValue = input.value;
    const clampedText = host.getAttribute("data-num-issue");
    const clampedAria = input.getAttribute("aria-invalid");
    const clampedAfter = after();

    // 回填合法值：这一行必须自己消失（不是挂在那里常驻）
    setVal(Number(input.max) || 23);
    await wait(120);
    const cleanText = host.getAttribute("data-num-issue");
    const cleanAfter = after();

    return {
      ok: false,
      min: input.min,
      max: input.max,
      before,
      afterBefore,
      badText,
      badAfter,
      badColor,
      ariaBad,
      clampedValue,
      clampedText,
      clampedAria,
      clampedAfter,
      cleanText,
      cleanAfter,
      fieldH: Math.round(rect.height),
    };
  });

const r = await probe();
const range = `${r.min}–${r.max}`;
const expectBad = `只能填 ${range}`;
const expectClamped = `已按 ${r.max} 采用（只能填 ${range}）`;
const checks = [
  ["越界时字段下方有「只能填」", r.badText === expectBad],
  ["::after 真的画出来了", r.badAfter === `"${expectBad}"`],
  ["越界仍是 aria-invalid", r.ariaBad === "true"],
  ["夹回后不再喊越界（无 aria-invalid）", r.clampedAria === null],
  ["夹回后改说「已按 max 采用」", r.clampedText === expectClamped],
  ["夹回那句话也画出来了", r.clampedAfter === `"${expectClamped}"`],
  ["回填合法值后整行消失", r.cleanText === null && (r.cleanAfter === "none" || r.cleanAfter === "normal")],
  ["夹回值等于 max", r.clampedValue === r.max],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
const pass = checks.every(([, ok]) => ok) && r.badColor !== "rgb(0, 0, 0)";
r.ok = pass;

console.log(JSON.stringify(r, null, 2));
console.log(
  `${pass ? "PASS" : "FAIL"}  数字越界文字出口：越界时「${r.badText ?? "无"}」+ aria-invalid=${r.ariaBad}；回填后 data-num-issue=${r.cleanText}`,
);
await b.close();
process.exit(pass ? 0 : 1);
