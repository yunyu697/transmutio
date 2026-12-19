import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);
const r = await page.evaluate(() => ({
  keys: Object.keys(localStorage).sort(),
  head: document.body.innerText.slice(0, 300).replace(/\n+/g, " | "),
  methods: [...document.querySelectorAll("button.side-method")].map(e=>e.innerText.trim()),
  groups: [...document.querySelectorAll("button.grow")].map(e=>e.innerText.trim()),
  bodyLen: document.body.innerText.length,
}));
console.log(JSON.stringify(r, null, 1));
await b.close();
process.exit(0);
