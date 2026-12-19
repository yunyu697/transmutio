import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (el) el.click();
});
await page.waitForTimeout(300);

// 焦点遍历
const focusSeq = [];
for (let i = 0; i < 14; i++) {
  await page.keyboard.press("Tab");
  await page.waitForTimeout(90);
  const f = await page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return null;
    const st = getComputedStyle(a);
    const r = a.getBoundingClientRect();
    return {
      tag: a.tagName, cls: (a.className || "").toString().slice(0, 26),
      t: (a.innerText || a.value || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 18),
      outline: `${st.outlineStyle} ${st.outlineWidth} ${st.outlineColor}`,
      shadow: st.boxShadow.slice(0, 40),
      w: Math.round(r.width), h: Math.round(r.height),
      inView: r.y >= 0 && r.y + r.height <= innerHeight,
    };
  });
  if (f) focusSeq.push(f);
}

// 错误输入：CRF 数字框填 999
const errs = await page.evaluate(async () => {
  const out = [];
  const nums = [...document.querySelectorAll("input[type=number]")].slice(0, 4);
  for (const el of nums) {
    const label = el.closest("label, .field, .row")?.innerText?.trim().replace(/\s+/g, " ").slice(0, 16) || el.name || "num";
    const before = el.value;
    el.focus();
    el.value = "999";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    await new Promise((r) => setTimeout(r, 220));
    out.push({
      label, before, after: el.value, max: el.max, min: el.min,
      ariaInvalid: el.getAttribute("aria-invalid"),
      msg: el.closest("label, .field, .row")?.querySelector("[class*=err], [class*=hint], [class*=warn]")?.innerText?.trim().slice(0, 30) || null,
    });
  }
  return out;
});

console.log(JSON.stringify({ focusSeq, errs }, null, 1).slice(0, 3000));
await b.close();
process.exit(0);
