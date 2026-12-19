/**
 * 用 Tauri 真实拖放事件通道（tauri://drag-drop）把文件「投」进当前屏的投放区。
 * 走的是 shared.tsx 里 windowDropBridge 的同一条 routeDrop 路径，比 fiber 注入更接近真人操作。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const MEDIA = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";

export async function openScreen(page, group, method) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1700);
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(520);
}

export async function dropOn(page, selector, paths) {
  const target = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
  }, selector);
  if (!target) return "no-target";
  await page.evaluate(
    async ({ paths, position }) => {
      await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: { type: "drop", paths, position },
      });
    },
    { paths, position: target },
  );
  return "emitted";
}

export const snap = (page) =>
  page.evaluate(() => {
    const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
    const drop = document.querySelector(".ds-drop");
    const dz = drop?.querySelector(".dz");
    return {
      filled: !!document.querySelector(".dz.filled"),
      dropH: drop ? Math.round(drop.getBoundingClientRect().height) : null,
      dzH: dz ? Math.round(dz.getBoundingClientRect().height) : null,
      dzText: clean(dz?.innerText).slice(0, 50),
      rows: document.querySelectorAll(".ds-drop .file-row, .ds-drop li").length,
      presets: document.querySelectorAll(".ps").length,
      main: clean(document.querySelector("button.main")?.innerText),
      toast: clean(document.querySelector(".toast")?.innerText).slice(0, 30),
    };
  });

if (process.argv[1] && process.argv[1].endsWith("probe10-drop.mjs")) {
  const [group, method, kind] = process.argv.slice(2);
  const paths =
    kind === "video"
      ? [MEDIA + "演示片A.mp4", MEDIA + "演示片B.mp4"]
      : kind === "audio"
        ? [MEDIA + "旁白.mp3"]
        : [OUT + "\\r10-视频转码.png", OUT + "\\r10-图片压缩.png"];
  const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const page = b.contexts()[0].pages()[0];
  await openScreen(page, group, method);
  const before = await snap(page);
  const r = await dropOn(page, ".ds-drop", paths);
  await page.waitForTimeout(1400);
  const after = await snap(page);
  await page.screenshot({ path: `${OUT}/r10drop-${method}.png` });
  console.log(JSON.stringify({ method, r, before, after }, null, 1));
  await b.close();
  process.exit(0);
}
