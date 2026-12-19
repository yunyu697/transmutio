/**
 * U-37 全量复核：26 个方法逐个「有文件态」实测，断言投放区已收成窄条（≤64px），
 * 不再有「拖…到这里」的大空态与已载入清单同屏。投递走 Tauri 真实拖放通道。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const M = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Temp\\sums152\\media\\";
const A = OUT + "\\";
const FILES = {
  视频: [M + "演示片A.mp4"],
  音频: [M + "旁白.mp3"],
  图片: [A + "r10-视频压缩.png", A + "r10-视频转码.png"],
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];

// 先枚举方法清单
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1800);
const groups = await page.evaluate(() =>
  [...document.querySelectorAll("button.grow")].map((e) => e.innerText.trim()).filter(Boolean),
);
const matrix = [];
for (const g of groups) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, g);
  await page.waitForTimeout(260);
  const ms = await page.evaluate(() => [...document.querySelectorAll("button.side-method")].map((e) => e.innerText.trim()));
  matrix.push([g, ms]);
}

const rows = [];
for (const [g, methods] of matrix) {
  for (const m of methods) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1700);
    await page.evaluate((g) => {
      const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
      if (el) el.click();
    }, g);
    await page.waitForTimeout(250);
    const ok = await page.evaluate((m) => {
      const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
      if (!el) return false;
      el.click();
      return true;
    }, m);
    if (!ok) {
      rows.push({ g, m, err: "no-method" });
      continue;
    }
    await page.waitForTimeout(520);
    // 这个方法虽然挂在「视频」组，吃的是图片序列：按方法纠正文件类型，否则会被当成不受支持的文件跳过。
    const paths = m === "图片序列转视频" ? FILES["图片"] : FILES[g] || FILES["图片"];
    const pos = await page.evaluate(() => {
      const z = document.querySelector(".ds-drop");
      if (!z) return null;
      const r = z.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
    });
    if (!pos) {
      rows.push({ g, m, err: "no-zone" });
      continue;
    }
    await page.evaluate(
      async ({ paths, position }) => {
        await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
          event: "tauri://drag-drop",
          payload: { type: "drop", paths, position },
        });
      },
      { paths, position: pos },
    );
    await page.waitForTimeout(1300);
    const st = await page.evaluate(() => {
      const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
      const dzs = [...document.querySelectorAll(".ds-drop .dz")];
      return {
        root: document.getElementById("root").innerHTML.length,
        crash: !!document.querySelector(".crash-panel"),
        dz: dzs.map((d) => ({
          filled: d.classList.contains("filled"),
          h: Math.round(d.getBoundingClientRect().height),
          head: clean(d.querySelector("b")?.innerText).slice(0, 12),
        })),
        rows: document.querySelectorAll(".ds-drop .ft-row, .ds-drop tbody tr").length,
      };
    });
    rows.push({ g, m, ...st });
  }
}

fs.writeFileSync(`${OUT}/round10-sweep37.json`, JSON.stringify(rows, null, 1), "utf8");
let bad = 0;
for (const r of rows) {
  if (r.err) {
    console.log(`${r.g}/${r.m}\t${r.err}`);
    continue;
  }
  const tall = r.dz.filter((d) => d.filled && d.h > 64);
  const emptyBig = r.dz.filter((d) => !d.filled && /^拖.*到这里/.test(d.head));
  const flag = r.crash || tall.length ? "✗" : emptyBig.length ? "△" : "✓";
  if (flag === "✗") bad += 1;
  console.log(
    `${flag} ${r.g}/${r.m}\tdz=${r.dz.map((d) => `${d.filled ? "filled" : "empty"}:${d.h}`).join(",")}\t${r.crash ? "白屏" : ""}`,
  );
}
console.log(`总计 ${rows.length} 屏，硬失败 ${bad} 屏`);
await b.close();
process.exit(0);
