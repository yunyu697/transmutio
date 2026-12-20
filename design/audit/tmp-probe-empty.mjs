import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
const info = await page.evaluate(() => {
  const q = (s) => document.querySelectorAll(s).length;
  const mid = document.querySelector(".flush, .mid, .workbench, .stage");
  return {
    phase: document.querySelector(".app")?.getAttribute("data-phase"),
    fl: q(".fl"), empty: q(".empty"), filetable: q("[class*=ft-]"),
    emptyText: document.querySelector(".empty")?.textContent?.slice(0, 80) ?? null,
    midCls: [...document.querySelectorAll(".app > *")].map((e) => e.className?.toString?.()),
    bodyHas: /把文件拖到窗口任意位置/.test(document.body.innerText),
    bodyText: document.body.innerText.replace(/\n+/g, " | ").slice(0, 400),
  };
});
console.log(JSON.stringify(info, null, 2));
await b.close();
