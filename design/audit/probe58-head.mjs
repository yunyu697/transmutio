/* 批 L 机侧取证：全站方法屏的标题区只有一行 + 底栏空态不多话
 *
 * 断言（逐方法屏）
 *   A1  标题块内 <p> 数 = 0                    —— 第二行说明已经收进问号
 *   A2  标题块内有 .help-q 且 help 文本非空     —— 说明没被删掉，只是收起来了
 *   A3  标题块高 = h1 高 + 上下内距（≤ h1 高 + 26）—— 没有第二行把块撑高
 *   A4  底栏中部在无文件时不含「拖…窗口 / 拖…进来」—— 空态只说一次
 *
 * 用法：node design/audit/probe58-head.mjs [--shots]
 *   --shots  写出整窗原图到 samples/head192/（默认只读不截）
 *   MUTATE=1 往标题块插一行 <p>，验证 A1 真能红
 *   MUTATE=2 往底栏塞回「把视频拖到窗口任意位置」，验证 A4 真能红
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const SHOTS = process.argv.includes("--shots");
const MUTATE = process.env.MUTATE || "";
const OUT = "samples/head192";
if (SHOTS) fs.mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(1200);

await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(400);

const groups = await page.evaluate(() =>
  [...document.querySelectorAll("button.grow")].map((e) => e.innerText.trim().split("\n")[0])
);

const results = [];
const seen = new Set();

for (const g of groups) {
  const okGroup = await page.evaluate((n) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith(n));
    if (!el) return false;
    el.click();
    return true;
  }, g);
  if (!okGroup) continue;
  await page.waitForTimeout(350);

  const methods = await page.evaluate(() =>
    [...document.querySelectorAll("button.side-method")].map((e) => e.innerText.trim()).filter(Boolean)
  );

  for (const m of methods) {
    const key = `${g}/${m}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const picked = await page.evaluate((n) => {
      const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === n);
      if (!el) return false;
      el.click();
      return true;
    }, m);
    if (!picked) continue;
    await page.waitForTimeout(450);

    if (MUTATE === "1") {
      await page.evaluate(() => {
        const head = document.querySelector(".wb-head");
        if (head && !head.querySelector("p")) {
          const p = document.createElement("p");
          p.textContent = "反证用第二行说明";
          head.appendChild(p);
        }
      });
      await page.waitForTimeout(120);
    }

    if (MUTATE === "2" && /转 GIF/.test(key)) {
      await page.evaluate(() => {
        const f = document.querySelector(".bottombar, .fh, footer");
        if (f) {
          const span = document.createElement("span");
          span.textContent = "把视频拖到窗口任意位置，或点右下「加入文件」";
          f.appendChild(span);
        }
      });
      await page.waitForTimeout(120);
    }

    const r = await page.evaluate(() => {
      const head = document.querySelector(".wb-head");
      const h1 = head ? head.querySelector("h1") : null;
      const p = head ? head.querySelectorAll("p").length : -1;
      const q = head ? head.querySelector(".help-q") : null;
      const helpBody = head ? head.querySelector(".help-body") : null;
      const footer = document.querySelector(".bottombar, .fh, footer");
      const mid = footer
        ? footer.innerText.replace(/\s+/g, " ").trim()
        : "";
      const box = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { w: Math.round(b.width), h: Math.round(b.height) };
      };
      return {
        headBox: box(head),
        h1Box: box(h1),
        h1: h1 ? h1.innerText.trim() : "",
        pCount: p,
        hasQ: !!q,
        helpLen: helpBody ? helpBody.textContent.trim().length : 0,
        footerMid: mid,
      };
    });

    const fails = [];
    if (!r.headBox) fails.push("找不到 .wb-head");
    if (r.pCount !== 0) fails.push(`A1 标题块内 <p> ×${r.pCount}`);
    if (!r.hasQ) fails.push("A2 标题块无 .help-q");
    if (r.helpLen === 0) fails.push("A2 help 文本为空（说明被删了）");
    if (r.headBox && r.h1Box && r.headBox.h > r.h1Box.h + 26) {
      fails.push(`A3 标题块 ${r.headBox.h}px > h1 ${r.h1Box.h}px + 26`);
    }
    if (/拖[^。]{0,6}窗口/.test(r.footerMid)) fails.push("A4 底栏重复了主区的拖放提示");

    results.push({ key, h1: r.h1, head: r.headBox, p: r.pCount, q: r.hasQ, helpLen: r.helpLen, footerMid: r.footerMid.slice(0, 40), fails });

    if (SHOTS) {
      const safe = key.replace(/[\\/]/g, "-");
      await page.screenshot({ path: `${OUT}/${safe}.png` });
    }

    if (MUTATE === "1") {
      await page.evaluate(() => {
        const p = document.querySelector(".wb-head p");
        if (p) p.remove();
      });
      await page.waitForTimeout(60);
    }

    if (MUTATE === "2") {
      await page.evaluate(() => {
        const f = document.querySelector(".bottombar, .fh, footer");
        if (f) {
          for (const el of [...f.children]) {
            if ((el.textContent || "").includes("拖到窗口任意位置")) el.remove();
          }
        }
      });
      await page.waitForTimeout(60);
    }
  }
}

let bad = 0;
for (const r of results) {
  const tag = r.fails.length ? "FAIL" : "PASS";
  if (r.fails.length) bad++;
  console.log(`${tag} ${r.key}  head=${r.head ? r.head.w + "x" + r.head.h : "-"} h1=${r.h1} p=${r.p} q=${r.q} help=${r.helpLen} 底栏="${r.footerMid}"`);
  for (const f of r.fails) console.log(`      ${f}`);
}

console.log(`\n共 ${results.length} 屏 · PASS ${results.length - bad} / FAIL ${bad}${MUTATE ? "  [MUTATE]" : ""}`);
await b.close();
process.exit(bad === 0 ? 0 : 1);
