/**
 * U-37 / U-40 验证：有文件态下投放区是否收成「继续添加」窄条（不再挂空态大块），
 * 以及图片序列转视频是否有了内置预设。取 5 屏代表：视频转码 / 图片压缩 / 音频合并 / 音视频混流 / 图片序列转视频。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const FILES = {
  video: [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"],
  audio: [MEDIA + "旁白.mp3", MEDIA + "旁白.mp3"],
  image: [OUT + "\\r10-视频转码.png", OUT + "\\r10-图片压缩.png"],
};
const LIST = [
  ["视频", "视频转码", "video"],
  ["视频", "音视频混流", "video"],
  ["视频", "图片序列转视频", "image"],
  ["音频", "音频合并", "audio"],
  ["图片", "图片压缩", "image"],
];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];

const probe = () =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const drop = document.querySelector(".ds-drop");
    const dz = drop?.querySelector(".dz");
    const rect = drop?.getBoundingClientRect();
    const dzRect = dz?.getBoundingClientRect();
    return {
      dropText: clean(drop?.innerText).slice(0, 40),
      dropH: rect ? Math.round(rect.height) : null,
      dzH: dzRect ? Math.round(dzRect.height) : null,
      filled: !!document.querySelector(".dz.filled"),
      presets: document.querySelectorAll(".ps").length,
      presetHint: clean(document.querySelector(".ph")?.innerText).slice(0, 40),
      main: clean(document.querySelector("button.main")?.innerText),
      badRatioText: /拖(视频|音频|图片|视频 \/ 音频)到这里/.test(clean(dz?.innerText)),
    };
  });

const inject = (kind) =>
  page.evaluate(async (ps) => {
    const t = window.__TAURI_INTERNALS__;
    const files = await t.invoke("probe_files", { paths: ps });
    const rootEl = document.getElementById("root");
    const ck = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$"));
    const targets = [];
    const walk = (f, d) => {
      if (!f || d > 90) return;
      if (typeof f.type === "function" && f.memoizedState) {
        let h = f.memoizedState, i = 0;
        while (h && i < 80) {
          const arr = h.memoizedState;
          const isFileArr =
            Array.isArray(arr) &&
            (arr.length === 0 || (arr[0] && typeof arr[0].path === "string" && typeof arr[0].name === "string" && !("params" in arr[0])));
          if (h.queue && typeof h.queue.dispatch === "function" && isFileArr) targets.push({ hook: i, dispatch: h.queue.dispatch, name: f.type.name || "anon" });
          h = h.next;
          i++;
        }
      }
      walk(f.child, d + 1);
      walk(f.sibling, d);
    };
    walk(rootEl[ck], 0);
    for (const tg of targets) {
      tg.dispatch(files);
      await new Promise((r) => setTimeout(r, 420));
      const btn = (document.querySelector("button.main")?.innerText || "").trim();
      if (btn && !/加入文件|选择文件/.test(btn)) return `${tg.name}#${tg.hook}`;
      tg.dispatch([]);
      await new Promise((r) => setTimeout(r, 200));
    }
    return "FAIL";
  }, FILES[kind]);

const out = [];
for (const [group, method, kind] of LIST) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1700);
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(250);
  const ok = await page.evaluate((x) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === x);
    if (!el) return false;
    el.click();
    return true;
  }, method);
  if (!ok) {
    out.push({ method, noMethod: true });
    continue;
  }
  await page.waitForTimeout(450);
  const before = await probe();
  const used = await inject(kind);
  await page.waitForTimeout(700);
  const after = await probe();
  const shot = `${OUT}/r10f2-${method.replace(/[\\/:*?"<>| ]/g, "_")}.png`;
  await page.screenshot({ path: shot });
  out.push({ method, used, before, after, shot });
  // 清掉本次入队的任务，避免污染下一屏
  await page.evaluate(() => {
    const t = [...document.querySelectorAll("button")].find((e) => e.getAttribute("aria-label") === "任务中心");
    if (t) t.click();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".tasks-foot button")].find((x) => (x.innerText || "").trim().startsWith("清理"));
    if (btn) btn.click();
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const item = [...document.querySelectorAll("[data-ff-menu] .ctx-item")].find((x) => (x.innerText || "").includes("清空列表"));
    if (item) item.click();
  });
  await page.waitForTimeout(500);
}

fs.writeFileSync(`${OUT}/round10-files2.json`, JSON.stringify(out, null, 1), "utf8");
for (const r of out) {
  if (r.noMethod) {
    console.log(`${r.method}\t缺方法`);
    continue;
  }
  console.log(
    `${r.method}\tinj=${r.used}\t空态dz ${r.before.dzH}px→有文件 ${r.after.dzH}px\tfilled=${r.after.filled}\t空态大块文案=${r.after.badRatioText}\t预设 ${r.before.presets}→${r.after.presets}\t主「${r.after.main}」`,
  );
}
await b.close();
process.exit(0);
