/* probe69：窄窗档全站矩阵（只读，不改状态）
 *
 * 目的：一批开工前不凭想象选缺陷——把 26 个方法在最小档（1080×680）与基线档（1400×880）
 * 各扫一遍，用读数决定这一批修哪几条。
 *
 * 四类判据（都只读几何，不点真鼠标）：
 *   1. docOverX  文档级横向溢出（scrollingElement.scrollWidth - clientWidth），>0 就是切边；
 *   2. overRight 可见元素右边界越过视口的个数（取前 6 个，带类名与文本），它抓到的是「没被文档溢出
 *                统计到的浮层/绝对定位块」；
 *   3. clipped   文字硬切：scrollWidth > clientWidth+1 且没有 title / aria-label（有 title 的悬停可读，
 *                不算缺陷）；
 *   4. notes     主区里可见的常驻说明段（>12 字且不是 h1/h2/按钮内文本），按偏好口径应当趋近 0，
 *                必须给的应退到问号。
 *
 * 用法：node design/audit/probe69-narrow.mjs --out <截图目录> --json <读数文件> [--round 标签]
 * 前置：包已在跑且开了 CDP（design/audit/launch-behind.ps1 起的进程默认带 9222）。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (name, dflt = "") => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const OUT = argOf("--out", "samples/narrow199");
const JSON_OUT = argOf("--json", `${OUT}/narrow.json`);
const ROUND = argOf("--round", "baseline");
fs.mkdirSync(OUT, { recursive: true });
if (path.dirname(JSON_OUT)) fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });

const GROUPS = [
  ["视频", [
    "视频转码", "视频压缩", "画面裁剪", "视频合并", "添加水印", "添加字幕",
    "音视频混流", "转 GIF", "视频分割", "图片序列转视频", "视频转图片序列",
  ]],
  ["音频", ["音频转码", "音频合并", "音频混音", "音频截取", "变速与变调", "音量标准化"]],
  ["图片", [
    "图片批量转换", "图片压缩", "图片批量缩放", "图片裁剪", "图片加水印",
    "图片拼图", "图片转 GIF", "EXIF 元数据写入", "图片转 AVIF",
  ]],
];

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(1600);

// 侧栏展开，避免「收起态」把主区宽度读成另一回事
await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(400);

/** 一屏读数：全部在同一次 evaluate 里取，避免来回 round-trip 让布局抖动 */
const readScreen = () =>
  page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const de = document.scrollingElement || document.documentElement;
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const st = getComputedStyle(el);
      return st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) > 0.05;
    };
    const cls = (el) => (el.className && typeof el.className === "string" ? el.className : "").trim().split(/\s+/).slice(0, 2).join(".");
    const txt = (el) => (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");

    const all = [...document.querySelectorAll("body *")].filter(vis);

    // 2. 右侧越界（元素左边还在视口内，右边已经出去）
    const overRight = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 0.5 && r.left < vw - 1) {
        overRight.push({ c: cls(el), t: txt(el).slice(0, 18), right: Math.round(r.right), w: Math.round(r.width) });
        if (overRight.length >= 40) break;
      }
    }
    // 3. 文字硬切（有 title / aria-label 的不算：悬停或读屏可读）
    const clipped = [];
    for (const el of all) {
      if (el.children.length > 0) continue; // 只看叶子节点，父容器溢出由子节点体现
      if (!txt(el)) continue;
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
        const hasTip = el.getAttribute("title") || el.getAttribute("aria-label") || el.closest("[title]");
        if (!hasTip) clipped.push({ c: cls(el), t: txt(el).slice(0, 24), sw: el.scrollWidth, cw: el.clientWidth });
        if (clipped.length >= 20) break;
      }
    }
    // 4. 主区常驻说明段（>12 字、非标题、非按钮、非表单标签）
    const mid = document.querySelector(".mid") || document.body;
    const notes = [];
    for (const el of [...mid.querySelectorAll("p, div, span")].filter(vis)) {
      if (el.children.length > 0) continue;
      const t = txt(el);
      if (t.length < 12) continue;
      if (el.closest("button, a, label, select, option, .toast")) continue;
      const st = getComputedStyle(el);
      if (st.fontSize && parseFloat(st.fontSize) > 20) continue; // 大字号是标题不是说明
      notes.push({ c: cls(el), t: t.slice(0, 40) });
      if (notes.length >= 20) break;
    }

    const rectOf = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    };

    // 5. 底栏那一行（批 Q 起它只报读数）：文字与高度都读，空态时高度应为 0（`.fh:empty` 不占位）。
    const fhEl = document.querySelector(".fh");
    const fh = fhEl ? txt(fhEl) : "";
    const fhH = fhEl ? Math.round(fhEl.getBoundingClientRect().height) : -1;

    return {
      vw, vh,
      docOverX: Math.max(0, de.scrollWidth - de.clientWidth),
      docOverY: Math.max(0, de.scrollHeight - de.clientHeight),
      overRight,
      clipped,
      notes,
      fh,
      fhH,
      sidenav: rectOf(".sidenav"),
      mid: rectOf(".mid"),
      statusbar: rectOf(".statusbar"),
      top: rectOf("header.top"),
    };
  });

const pickGroup = (name) =>
  page.evaluate((n) => {
    const el = [...document.querySelectorAll("button.grow, .side-group .grow")].find((e) => e.innerText.trim().startsWith(n));
    if (!el) return false;
    el.click();
    return true;
  }, name);

const pickMethod = (name) =>
  page.evaluate((n) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === n);
    if (!el) return false;
    el.click();
    return true;
  }, name);

const rows = [];
for (const [g, methods] of GROUPS) {
  if (!(await pickGroup(g))) {
    console.log(`SKIP 分区 ${g}`);
    continue;
  }
  await page.waitForTimeout(360);
  for (const m of methods) {
    if (!(await pickMethod(m))) {
      console.log(`SKIP ${g}/${m}`);
      continue;
    }
    await page.waitForTimeout(520);
    const r = await readScreen();
    const shot = path.join(OUT, `${g}-${m}.png`);
    await page.screenshot({ path: shot });
    rows.push({ g, m, ...r, shot: path.relative(process.cwd(), shot) });
    const bad = r.docOverX > 0 || r.overRight.length > 0 || r.clipped.length > 0;
    console.log(
      `[${bad ? "WARN" : "ok  "}] ${g}/${m}  vw=${r.vw} mid=${r.mid ? r.mid.w + "x" + r.mid.h : "-"}  ` +
        `overX=${r.docOverX} overRight=${r.overRight.length} clip=${r.clipped.length} notes=${r.notes.length}` +
        ` fh=${r.fhH}px${r.fh ? ` "${r.fh.slice(0, 32)}"` : " (空)"}` +
        (r.clipped.length ? `  首次硬切: ${r.clipped[0].c} "${r.clipped[0].t}"` : ""),
    );
  }
}

// 批 Q 的机侧判据：底栏不许再出现「催人点开始」的拎句（与源码判据 fh-push 同口径）。
const PUSH = /(?:后点「开始|后开始|再点「?开始)/;

// 批 S（P-57）：读数与高度互斥——空串时高度必须 0（`.fh:empty` 不占位），有文本时高度必须 > 0。
// 空态返 `""` 是批 Q 定的设计；以前没人断言，所以往空态塞一句「催人点开始」也能全绿。
const badFh = rows
  .filter((r) => (r.fh === "" ? r.fhH !== 0 : !(r.fhH > 0)))
  .map((r) => `${r.g}/${r.m}:fh="${r.fh.slice(0, 16)}" h=${r.fhH}`);

const summary = {
  round: ROUND,
  at: new Date().toISOString(),
  vw: rows[0]?.vw ?? 0,
  vh: rows[0]?.vh ?? 0,
  screens: rows.length,
  badDocOver: rows.filter((r) => r.docOverX > 0).map((r) => `${r.g}/${r.m}:${r.docOverX}`),
  badOverRight: rows.filter((r) => r.overRight.length).map((r) => `${r.g}/${r.m}:${r.overRight.length}`),
  badClip: rows.filter((r) => r.clipped.length).map((r) => `${r.g}/${r.m}:${r.clipped.length}`),
  noteTotal: rows.reduce((a, r) => a + r.notes.length, 0),
  badPush: rows.filter((r) => PUSH.test(r.fh)).map((r) => `${r.g}/${r.m}:${r.fh.slice(0, 24)}`),
  badFh,
  fhEmpty: rows.filter((r) => !r.fh).length,
  rows,
};
fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2), "utf8");
console.log(
  `\n[${ROUND}] ${rows.length} 屏 @${summary.vw}x${summary.vh}｜横向溢出 ${summary.badDocOver.length}｜右越界 ${summary.badOverRight.length}｜` +
    `硬切 ${summary.badClip.length}｜常驻说明 ${summary.noteTotal} 段｜底栏催点按钮 ${summary.badPush.length} 屏｜底栏空高不互斥 ${summary.badFh.length} 屏｜底栏留空 ${summary.fhEmpty} 屏\n读数：${JSON_OUT}`,
);
if (summary.badDocOver.length || summary.badOverRight.length || summary.badClip.length || summary.badPush.length || summary.badFh.length) {
  console.error(`[${ROUND}] 红：docOverX ${summary.badDocOver.length} / overRight ${summary.badOverRight.length} / clip ${summary.badClip.length} / push ${summary.badPush.length} / fh ${summary.badFh.length}`);
  process.exitCode = 1;
}
await b.close();
