import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
const out = await page.evaluate(() => {
  const list = document.querySelector(".inspector .ps-list");
  const lr = list ? list.getBoundingClientRect() : null;
  const cells = [...document.querySelectorAll(".inspector .ps-cell")];
  const chips = [...document.querySelectorAll(".inspector .ps")];
  const rms = [...document.querySelectorAll(".inspector .psrm")];
  return {
    list: lr ? { x: Math.round(lr.x), w: Math.round(lr.width), cols: getComputedStyle(list).gridTemplateColumns } : null,
    cellW: cells.map((c) => Math.round(c.getBoundingClientRect().width)),
    chip: chips.map((c) => {
      const r = c.getBoundingClientRect();
      return { t: c.innerText.replace(/\s+/g, " ").trim(), x: Math.round(r.x), w: Math.round(r.width) };
    }),
    rm: rms.map((r) => {
      const b2 = r.getBoundingClientRect();
      return { x: Math.round(b2.x), w: Math.round(b2.width), op: getComputedStyle(r).opacity };
    }),
  };
});
console.log(JSON.stringify(out, null, 1));
await b.close();
process.exit(0);
