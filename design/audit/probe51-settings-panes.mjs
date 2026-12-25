import { chromium } from "playwright-core";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });

const navs = await page.$$eval(".settings-nav button", (els) => els.map((e) => (e.innerText || "").trim()));
const out = [];
for (const name of navs) {
  await page.locator(".settings-nav button").filter({ hasText: name }).first().click();
  await page.waitForTimeout(320);
  const info = await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const title = document.querySelector(".settings-pane-title");
    const walk = (root) => {
      const acc = [];
      root.querySelectorAll("*").forEach((el) => {
        if (el.children.length > 0) return;
        const t = (el.textContent || "").trim();
        if (t.length >= 34) {
          const cs = getComputedStyle(el);
          acc.push({ t: t.slice(0, 60), fs: cs.fontSize, h: Math.round(el.getBoundingClientRect().height) });
        }
      });
      return acc;
    };
    return {
      title: (title?.innerText || "").replace(/\s+/g, " ").trim(),
      helps: body.querySelectorAll(".help, [data-help]").length,
      inputs: body.querySelectorAll("input, select, textarea").length,
      buttons: [...body.querySelectorAll("button")].map((b) => (b.innerText || b.getAttribute("aria-label") || "").trim()).filter(Boolean),
      longText: walk(body),
      scroll: { h: body.scrollHeight, c: body.clientHeight },
    };
  });
  out.push({ nav: name, ...info });
}
console.log(JSON.stringify(out, null, 1));
await b.close();