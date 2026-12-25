/* 批 L 实证二：标题副行 / 底栏按钮组 / 底栏中部提示 三处结构读数 */
import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(600);

const pick = async (group, method) => {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith(g));
    if (el) el.click();
  }, group);
  await page.waitForTimeout(350);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(500);
};

const read = () =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) };
    };
    const head = document.querySelector(".wb-head, .wb-title, .panel-head");
    const h1 = document.querySelector(".wb-main h1, h1");
    // 标题下面的那行：找 h1 的父容器里 h1 之后的兄弟元素
    let sub = null;
    if (h1) {
      const parent = h1.parentElement;
      sub = [...parent.children].find((c) => c !== h1 && c.textContent.trim().length > 0) || null;
    }
    const footer = document.querySelector(".bottombar, .fh, footer");
    const footerBtns = footer
      ? [...footer.querySelectorAll("button")].map((x) => ({
          text: (x.innerText || "").trim().replace(/\s+/g, " "),
          cls: x.className,
          box: box(x),
          disabled: x.disabled,
          title: x.getAttribute("title"),
        }))
      : [];
    const footerMid = footer
      ? [...footer.querySelectorAll("span, div, em, b")].filter((e) => {
          const r = e.getBoundingClientRect();
          const t = (e.textContent || "").trim();
          return r.width > 0 && r.height > 0 && t.length > 3 && e.children.length === 0;
        }).map((e) => (e.textContent || "").trim())
      : [];
    return {
      h1: h1 ? h1.innerText.trim() : "",
      h1box: box(h1),
      sub: sub ? { tag: sub.tagName, cls: sub.className, text: sub.textContent.trim(), box: box(sub) } : null,
      headBox: box(head),
      footerBtns,
      footerMid,
    };
  });

for (const [g, m] of [["视频", "视频转码"], ["图片", "图片拼图"], ["音频", "音量标准化"]]) {
  await pick(g, m);
  const r = await read();
  console.log(`\n=== ${g}/${m} ===`);
  console.log(`h1 "${r.h1}" ${r.h1box ? r.h1box.w + "x" + r.h1box.h : "-"}`);
  console.log(`副行 ${r.sub ? `[${r.sub.tag}.${r.sub.cls}] ${r.sub.box.w}x${r.sub.box.h} "${r.sub.text}"` : "无"}`);
  console.log(`底栏中部文字: ${JSON.stringify(r.footerMid)}`);
  console.log(`底栏按钮 ${r.footerBtns.length} 个:`);
  for (const x of r.footerBtns) {
    console.log(`  "${x.text}" cls=${x.cls} ${x.box ? x.box.w + "x" + x.box.h + " @x" + x.box.x : "-"} disabled=${x.disabled} title=${x.title ? "有" : "无"}`);
  }
}

await b.close();
