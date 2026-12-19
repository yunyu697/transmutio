import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const read = () => page.evaluate(() => ({
  phase: document.querySelector(".body")?.dataset.phase,
  drawer: !!document.querySelector("aside.tasks"),
  pills: [...document.querySelectorAll(".pill")].map(e => (e.innerText||"").replace(/\s+/g," ").trim()),
  header: !!document.querySelector("header"),
}));
console.log("当前", JSON.stringify(await read()));
await page.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await page.waitForTimeout(600);
console.log("点一次", JSON.stringify(await read()));
await page.evaluate(() => { const t=[...document.querySelectorAll("button")].find(e=>e.getAttribute("aria-label")==="任务中心"); if(t) t.click(); });
await page.waitForTimeout(600);
console.log("再点一次", JSON.stringify(await read()));
await b.close(); process.exit(0);
