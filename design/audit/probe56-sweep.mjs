/* 批 L 开工实证：空态 26 屏快扫 + 代表性 8 屏截图
 * 目的：不凭想象选缺陷，先看现状再定批次。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const OUT = process.env.OUT || "samples/sweep192";
fs.mkdirSync(OUT, { recursive: true });

const GROUPS = [
  ["视频", ["视频转码", "画面裁剪", "视频合并", "添加字幕", "视频转图片序列"]],
  ["音频", ["音频转码", "音量标准化", "变速与变调"]],
  ["图片", ["图片批量转换", "图片裁剪", "图片拼图", "图片转 GIF"]],
];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(1200);

// 侧栏若收起先展开
await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(500);

const rows = [];
for (const [gname, methods] of GROUPS) {
  const okGroup = await page.evaluate((n) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith(n));
    if (!el) return false;
    el.click();
    return true;
  }, gname);
  if (!okGroup) { console.log(`SKIP 分区 ${gname} 找不到`); continue; }
  await page.waitForTimeout(400);

  for (const m of methods) {
    const picked = await page.evaluate((n) => {
      const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === n);
      if (!el) return false;
      el.click();
      return true;
    }, m);
    if (!picked) { console.log(`SKIP ${gname}/${m} 找不到`); continue; }
    await page.waitForTimeout(600);

    const info = await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const main = document.querySelector(".wb-main");
      const rect = main ? main.getBoundingClientRect() : null;
      // 主区里除提示行之外，还有多少可见的实心块（空态该只有一行提示）
      const blocks = main
        ? [...main.querySelectorAll(".wb-tip, .wb-stage, .empty, .panel, section, .card")].filter(vis).length
        : 0;
      const tip = main ? [...main.querySelectorAll(".wb-tip")].filter(vis) : [];
      const btns = main ? [...main.querySelectorAll("button")].filter(vis) : [];
      return {
        mainW: rect ? Math.round(rect.width) : 0,
        mainH: rect ? Math.round(rect.height) : 0,
        blocks,
        tipText: tip.map((x) => x.innerText.trim().replace(/\s+/g, " ")).join(" | "),
        mainBtns: btns.map((x) => (x.innerText || "").trim().slice(0, 12)).filter(Boolean),
        footer: (() => {
          const f = document.querySelector(".bottombar, .fh, footer");
          return f ? f.innerText.trim().replace(/\s+/g, " ").slice(0, 60) : "";
        })(),
      };
    });

    const file = `${OUT}/${gname}-${m}.png`;
    await page.screenshot({ path: file });
    rows.push({ g: gname, m, ...info, file });
    console.log(`${gname}/${m}: ${info.mainW}x${info.mainH} 块=${info.blocks} 主区按钮=[${info.mainBtns.join(",")}] tip="${info.tipText.slice(0, 40)}"`);
  }
}

fs.writeFileSync(`${OUT}/sweep.json`, JSON.stringify(rows, null, 2), "utf8");
console.log(`\n共 ${rows.length} 屏，截图在 ${OUT}`);
await b.close();
