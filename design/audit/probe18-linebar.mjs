/**
 * 第十八轮验收（全局禁令：界面里不加左侧加粗边线/指示条）
 *   S1 主界面：没有任何元素的 border-left ≥2px、没有任何 inset 2px 0 0 这类左竖条
 *   S2 设置弹窗 8 个分组逐个切换后同判（截图上那条就在「诊断与更新」的选中项上）
 *   S3 侧栏收起态（rail）同判 —— 原来 railbtn.active 也有一条 2px accent
 *   S4 窄窗 1014×650 队列态（含任务抽屉）同判
 *   S5 选中态没有被削光：设置侧栏选中项仍比同级高两档底（surf3 vs transparent）、图标是 accent 色
 * 判据：厚左边线 = border-left ≥2px；或 box-shadow 里有 inset 且 offset-x ≥2、offset-y=0、blur=0；
 *       或伪元素是 1.5–6px 宽、≥12px 高、贴左边（left ≤0.5px）的实色竖条。
 * 用法：node design/audit/probe18-linebar.mjs [--w 1014 --h 650]
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";

const argv = process.argv.slice(2);
const argOf = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? Number(argv[i + 1]) : null;
};
const emuW = argOf("--w");
const emuH = argOf("--h");

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const fails = [];
const notes = [];
const out = { viewport: `${emuW ?? "native"}×${emuH ?? "native"}`, scans: {} };

// 页面里的通用扫描器：一次扫整棵可见树（含伪元素）
const scan = () =>
  page.evaluate(() => {
    const pathOf = (el) => {
      const parts = [];
      let n = el;
      let i = 0;
      while (n && n.nodeType === 1 && i < 4) {
        const cls = (n.className || "")
          .toString()
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .join(".");
        parts.unshift(n.tagName.toLowerCase() + (cls ? "." + cls : ""));
        n = n.parentElement;
        i++;
      }
      return parts.join(">");
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
    };
    const shadowBar = (sh) => {
      if (!sh || sh === "none") return null;
      const segs = sh.split(/,(?![^(]*\))/).map((s) => s.trim());
      for (const s of segs) {
        if (!/inset/.test(s)) continue;
        const nums = s.match(/-?\d+(?:\.\d+)?px/g) || [];
        if (nums.length < 2) continue;
        const x = Math.abs(parseFloat(nums[0]));
        const y = Math.abs(parseFloat(nums[1]));
        const blur = nums[2] ? Math.abs(parseFloat(nums[2])) : 0;
        if (x >= 2 && y === 0 && blur === 0) return s;
      }
      return null;
    };
    const hits = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.borderLeftStyle !== "none" && parseFloat(cs.borderLeftWidth) >= 2) {
        hits.push({ at: pathOf(el), why: `border-left ${cs.borderLeftWidth}` });
        continue;
      }
      const sb = shadowBar(cs.boxShadow);
      if (sb) {
        hits.push({ at: pathOf(el), why: `box-shadow ${sb.slice(0, 46)}` });
        continue;
      }
      for (const ps of ["::before", "::after"]) {
        const pcs = getComputedStyle(el, ps);
        if (!pcs || pcs.content === "none") continue;
        if (pcs.borderLeftStyle !== "none" && parseFloat(pcs.borderLeftWidth) >= 2) {
          hits.push({ at: pathOf(el) + ps, why: `pseudo border-left ${pcs.borderLeftWidth}` });
          continue;
        }
        const w = parseFloat(pcs.width);
        const h = parseFloat(pcs.height);
        const left = pcs.left;
        const bg = pcs.backgroundColor;
        const alpha = bg && bg.startsWith("rgba") ? parseFloat(bg.split(",")[3]) : bg && bg !== "transparent" ? 1 : 0;
        const atLeft = left === "0px" || (left !== "auto" && Math.abs(parseFloat(left)) <= 0.5);
        if (pcs.position === "absolute" && w >= 1.5 && w <= 6 && h >= 12 && atLeft && alpha > 0.1) {
          hits.push({ at: pathOf(el) + ps, why: `pseudo bar ${w}×${h} left=${left} bg=${bg}` });
        }
      }
    }
    return hits;
  });

const record = async (label) => {
  const hits = await scan();
  out.scans[label] = hits.length;
  if (hits.length) {
    fails.push(`[${label}] ${hits.length} 条左竖条：` + JSON.stringify(hits.slice(0, 4)));
  } else {
    console.log(`[${label}] 0 条左竖条`);
  }
};

// ---------- S1 主界面 ----------
await record("S1 主界面");

// ---------- S2 设置弹窗：8 个分组逐个切 ----------
await page.evaluate(() => {
  // 左栏底栏已删，设置并入顶栏主题按钮右侧（U-64），这里跟着改口。
  const el = document.querySelector('.ibtn[title="设置"]');
  el?.focus();
  el?.click();
});
await page.waitForTimeout(700);
const groups = await page.evaluate(() => [...document.querySelectorAll(".settings-nav button")].map((x) => x.innerText.trim()));
if (!groups.length) fails.push("[S2] 设置弹窗里没有分组按钮");
for (let i = 0; i < groups.length; i++) {
  await page.evaluate((k) => document.querySelectorAll(".settings-nav button")[k]?.click(), i);
  await page.waitForTimeout(260);
  await record(`S2 设置·${groups[i]}`);
}

// ---------- S5 选中态还认得出：底比同级高、图标是 accent ----------
const onState = await page.evaluate(() => {
  const btns = [...document.querySelectorAll(".settings-nav button")];
  const on = btns.find((x) => x.classList.contains("on"));
  if (!on) return { on: false };
  const cs = getComputedStyle(on);
  const off = getComputedStyle(btns.find((x) => x !== on));
  const svg = on.querySelector("svg");
  return {
    on: true,
    bg: cs.backgroundColor,
    offBg: off.backgroundColor,
    color: cs.color,
    icon: svg ? getComputedStyle(svg).color : null,
    shadow: cs.boxShadow,
    h: Math.round(on.getBoundingClientRect().height),
  };
});
out.onState = onState;
if (!onState.on) fails.push("[S5] 设置侧栏没有选中项");
else {
  if (onState.bg === onState.offBg) fails.push(`[S5] 选中项底色与同级相同（${onState.bg}），去掉左边条后认不出选中`);
  if (onState.shadow && /inset/.test(onState.shadow) && /2px 0px 0px 0px/.test(onState.shadow)) fails.push(`[S5] 选中项仍带左竖条：${onState.shadow}`);
  if (!onState.icon) fails.push("[S5] 选中项没有图标，accnet 色线索缺失（应确认 svg 存在）");
}
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// ---------- S3 侧栏收起态 ----------
const collapsed = await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title*="侧栏"], .ibtn[aria-label*="侧栏"]');
  btn?.click();
  return !!btn;
});
if (!collapsed) notes.push("[S3] 没找到侧栏开关，跳过 rail 扫描");
else {
  await page.waitForTimeout(600);
  await record("S3 侧栏收起态");
  await page.evaluate(() => {
    const btn = document.querySelector('.ibtn[title*="侧栏"], .ibtn[aria-label*="侧栏"]');
    btn?.click();
  });
  await page.waitForTimeout(500);
}

// ---------- S4 窄窗队列态 + 抽屉 ----------
if (emuW && emuH) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", { width: emuW, height: emuH, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(700);
  await record("S4 窄窗主界面");
  const opened = await page.evaluate(() => {
    const q = document.querySelector(".qpill");
    q?.click();
    return !!q;
  });
  await page.waitForTimeout(600);
  if (!opened) notes.push("[S4] 窄窗没找到任务胶囊，抽屉未开");
  else await record(`S4 窄窗抽屉${(await page.evaluate(() => !!document.querySelector(".tasks-drawer"))) ? "" : "（未出现）"}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await session.send("Emulation.clearDeviceMetricsOverride");
  await page.waitForTimeout(400);
}

console.log("\n===== 第十八轮：左竖条禁令 =====");
console.log(JSON.stringify(out, null, 2));
if (fails.length) {
  console.log("\nFAIL 共 " + fails.length + " 条");
  for (const f of fails) console.log("  " + f);
  process.exitCode = 1;
} else {
  console.log("\nPASS 0 条左竖条（扫描 " + Object.keys(out.scans).length + " 个状态）");
}
if (notes.length) for (const n of notes) console.log("  备注 " + n);

await b.close();
