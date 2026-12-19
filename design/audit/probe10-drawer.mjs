import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
const r = await page.evaluate(() => {
  const t = [...document.querySelectorAll("button")].find(e => e.getAttribute("aria-label") === "任务中心");
  const info = { clicked: !!t };
  if (t) t.click();
  return info;
});
await page.waitForTimeout(900);
const s = await page.evaluate(() => {
  const cell = [...document.querySelectorAll("*")].find(e => e.children.length === 0 && (e.innerText||"").trim() === "配置");
  const chain = [];
  let n = cell;
  for (let i = 0; n && i < 7; i += 1) { chain.push(`${n.tagName}.${(n.className||"").toString().slice(0,26)}`); n = n.parentElement; }
  const rows = document.querySelectorAll("[class*=task], [class*=job], [class*=row]").length;
  const withX = [...document.querySelectorAll("button")].filter(b => (b.innerText||"").trim() === "✕").length;
  return { chain, rows, withX, bodyTail: document.body.innerText.slice(-500).replace(/\n+/g, " | "), cls: [...new Set([...document.querySelectorAll("[class]")].map(e=>e.className.toString()).filter(c=>/task|queue|job|row|table/i.test(c)))].slice(0, 20) };
});
console.log(JSON.stringify({ r, s }, null, 1).slice(0, 3000));
await b.close();
process.exit(0);
