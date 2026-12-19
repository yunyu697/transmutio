import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "视频转码");
  if (el) el.click();
});
await page.waitForTimeout(320);

const r = await page.evaluate(async () => {
  const t = window.__TAURI_INTERNALS__;
  const media = [
    "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\演示片A.mp4",
    "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\演示片B.mp4",
  ];
  const files = await t.invoke("probe_files", { paths: media });
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
  const targets = [];
  const walk = (f, d) => {
    if (!f || d > 70) return;
    if (typeof f.type === "function" && f.memoizedState) {
      let h = f.memoizedState, i = 0;
      while (h && i < 60) {
        if (h.queue && typeof h.queue.dispatch === "function" && Array.isArray(h.memoizedState) && (h.memoizedState.length === 0 || (h.memoizedState[0] && h.memoizedState[0].path))) {
          targets.push({ hook: i, dispatch: h.queue.dispatch, len: h.memoizedState.length, name: f.type.name || "anon" });
        }
        h = h.next; i++;
      }
    }
    walk(f.child, d + 1);
    walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  let used = null;
  for (const tg of targets) {
    tg.dispatch(files);
    await new Promise((res) => setTimeout(res, 350));
    const btn = (document.querySelector("button.main")?.innerText || "").trim();
    if (btn.includes("开始")) { used = tg; break; }
    tg.dispatch([]);
  }
  await new Promise((res) => setTimeout(res, 600));
  return { candidates: targets.map((x) => `${x.name}#${x.hook}(${x.len})`), used: used && `${used.name}#${used.hook}`, btn: (document.querySelector("button.main")?.innerText || "").trim(), files: files.map((f) => f.name) };
});

await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/shot-file-vtc3.png` });
const txt = await page.evaluate(() => document.body.innerText.slice(0, 700));
console.log(JSON.stringify({ r, txt }, null, 1).slice(0, 2000));
await b.close();
process.exit(0);
