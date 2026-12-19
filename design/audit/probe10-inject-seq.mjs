/**
 * 逐候选 hook 试注入：给每个「数组态 + 有 dispatch」的 hook 单独 dispatch MediaInfo[]，
 * 看 .ds-drop 是否出现 .dz.filled。用于 useMediaFiles 这类自定义 hook 态位置不固定的面板。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const [group, method, kind] = process.argv.slice(2);
const paths =
  kind === "video"
    ? [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"]
    : kind === "audio"
      ? [MEDIA + "旁白.mp3"]
      : [OUT + "\\r10-视频转码.png", OUT + "\\r10-图片压缩.png"];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];

async function open() {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1600);
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(250);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(500);
}

const snapshot = () =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const dz = document.querySelector(".ds-drop .dz");
    return {
      filled: !!document.querySelector(".dz.filled"),
      dzH: dz ? Math.round(dz.getBoundingClientRect().height) : null,
      dzText: clean(dz?.innerText).slice(0, 60),
      items: document.querySelectorAll(".ds-drop ~ * li, .file-row").length,
      presets: document.querySelectorAll(".ps").length,
      mainText: clean(document.querySelector("button.main")?.innerText),
    };
  });

await open();
const cands = await page.evaluate(() => {
  const rootEl = document.getElementById("root");
  const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
  const out = [];
  const walk = (f, d) => {
    if (!f || d > 90) return;
    if (typeof f.type === "function") {
      let h = f.memoizedState, i = 0;
      while (h && i < 30) {
        if (Array.isArray(h.memoizedState) && typeof h.queue?.dispatch === "function") out.push(i);
        h = h.next;
        i++;
      }
    }
    walk(f.child, d + 1);
    walk(f.sibling, d);
  };
  walk(rootEl[ck], 0);
  return [...new Set(out)];
});

const results = [];
for (const idx of cands) {
  await open();
  const files = await page.evaluate((ps) => window.__TAURI_INTERNALS__.invoke("probe_files", { paths: ps }), paths);
  const before = await snapshot();
  await page.evaluate(
    ({ idx, files }) => {
      const rootEl = document.getElementById("root");
      const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
      let hit = null;
      const walk = (f, d) => {
        if (!f || d > 90 || hit) return;
        if (typeof f.type === "function") {
          let h = f.memoizedState, i = 0;
          while (h) {
            if (i === idx && Array.isArray(h.memoizedState) && typeof h.queue?.dispatch === "function") hit = h.queue.dispatch;
            h = h.next;
            i++;
          }
        }
        walk(f.child, d + 1);
        walk(f.sibling, d);
      };
      walk(rootEl[ck], 0);
      if (hit) hit(files);
    },
    { idx, files },
  );
  await page.waitForTimeout(900);
  const after = await snapshot();
  results.push({ idx, before, after });
  if (after.filled) {
    const shot = `${OUT}/r10f2-${method}.png`;
    await page.screenshot({ path: shot });
    results[results.length - 1].shot = shot;
    break;
  }
}
console.log(JSON.stringify(results, null, 1));
await b.close();
process.exit(0);
