import { chromium } from "playwright-core";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(200);
const r = await page.evaluate(() => {
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
  let done = false;
  const walk = (f, d) => {
    if (!f || d > 70 || done) return;
    if (typeof f.type === "function" && f.memoizedState) {
      let h = f.memoizedState, i = 0;
      while (h && i < 60) {
        if (h.queue && typeof h.queue.dispatch === "function" && Array.isArray(h.memoizedState) && h.memoizedState.length && h.memoizedState[0] && h.memoizedState[0].path) {
          h.queue.dispatch([]);
          done = true;
          break;
        }
        h = h.next; i++;
      }
    }
    walk(f.child, d + 1);
    walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  return done;
});
await page.waitForTimeout(600);
const after = await page.evaluate(() => ({
  btn: (document.querySelector("button.main")?.innerText || "").trim(),
  theme: document.documentElement.getAttribute("data-theme"),
  palette: document.documentElement.getAttribute("data-palette"),
}));
console.log(JSON.stringify({ cleared: r, after }));
await b.close();
process.exit(0);
