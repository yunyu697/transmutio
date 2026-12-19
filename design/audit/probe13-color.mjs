/**
 * 第十三轮验收（只读断言）：真界面里点「明暗」和「配色卡」切换，再看面层级 / 对比度 / 强调底。
 * 用法：node design/audit/probe13-color.mjs（JSON 到 stdout）
 * 铁律：一律走设置弹窗里真实的控件点击，不直接改 data-* 属性——属性不是状态源，
 * 混改会读到「品牌骨架 + HIG 文字」这种不存在的组合（recon 的旧坑）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.env.TEMP || "/tmp", "sums152", "audit");
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2500);

const openSettings = async () => {
  const already = await page.evaluate(() => !!document.querySelector(".settings-modal"));
  if (already) return;
  await page.evaluate(() => document.querySelector('.side-foot .sibtn[title="设置"]')?.click());
  await page.waitForSelector(".settings-modal", { timeout: 5000 });
  await page.waitForTimeout(350);
};

const closeSettings = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const still = await page.evaluate(() => !!document.querySelector(".settings-modal"));
  if (still) {
    await page.evaluate(() => document.querySelector(".settings-modal .close, .settings-modal [aria-label=关闭]")?.click());
    await page.waitForTimeout(350);
  }
};

const pick = async ({ brightness, palette }) => {
  await openSettings();
  const ok = await page.evaluate(
    ([b, p]) => {
      const dlg = document.querySelector(".settings-modal");
      const seg = Array.from(dlg.querySelectorAll(".segmented")).find((g) =>
        Array.from(g.querySelectorAll("button")).some((x) => x.textContent.trim().startsWith("浅色")),
      );
      let clickedBrightness = null;
      if (b && seg) {
        const want = b === "dark" ? "深色" : "浅色";
        const btn = Array.from(seg.querySelectorAll("button")).find((x) => x.textContent.trim().startsWith(want));
        if (btn) {
          btn.click();
          clickedBrightness = btn.textContent.trim();
        }
      }
      let clickedPalette = null;
      let cardCount = 0;
      if (p) {
        const cards = Array.from(dlg.querySelectorAll(".palette"));
        cardCount = cards.length;
        const idx = { graphite: 0, ocean: 1, amber: 2, forest: 3, hig: 4 }[p];
        const card = cards[idx];
        if (card) {
          card.click();
          clickedPalette = card.textContent.trim().slice(0, 8);
        }
      }
      return { clickedBrightness, clickedPalette, cards: cardCount };
    },
    [brightness, palette],
  );
  await page.waitForTimeout(450);
  await closeSettings();
  await page.waitForTimeout(650); // 120ms 颜色过渡 + 一帧布局
  const state = await page.evaluate(() => ({
    skin: document.documentElement.getAttribute("data-skin"),
    palette: document.documentElement.getAttribute("data-palette"),
    theme: document.documentElement.getAttribute("data-theme"),
  }));
  return { ...ok, state };
};

const measure = () =>
  page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    const layer = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const s = getComputedStyle(el);
      const side = (w, c) => (parseFloat(w) > 0 ? c : null);
      return {
        bg: s.backgroundColor,
        border: side(s.borderTopWidth, s.borderTopColor) || side(s.borderBottomWidth, s.borderBottomColor) || side(s.borderRightWidth, s.borderRightColor),
      };
    };
    return {
      state: {
        skin: document.documentElement.getAttribute("data-skin"),
        palette: document.documentElement.getAttribute("data-palette"),
        theme: document.documentElement.getAttribute("data-theme"),
      },
      vars: {
        accent: v("--ff-accent"),
        accentFill: v("--ds-color-accent-fill"),
        onAccent: v("--ds-color-on-accent"),
        onStatus: v("--ds-color-on-status"),
        muted: v("--ds-color-text-muted"),
        text2: v("--ds-color-text-2"),
      },
      layers: {
        app: layer(".app"),
        top: layer(".top"),
        mid: layer(".mid"),
        bottombar: layer(".bottombar"),
        statusbar: layer(".statusbar"),
      },
    };
  });

const sweep = (scope) =>
  page.evaluate((scopeSel) => {
    const parse = (s) => {
      const m = (s || "").match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(",").map((x) => parseFloat(x));
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const lum = (c) => {
      const f = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const over = (t, bo) => ({
      r: t.r * t.a + bo.r * (1 - t.a),
      g: t.g * t.a + bo.g * (1 - t.a),
      b: t.b * t.a + bo.b * (1 - t.a),
      a: 1,
    });
    const ratio = (a, c) => {
      const x = lum(a);
      const y = lum(c);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const opaqueBg = (el) => {
      const chain = [];
      let node = el;
      while (node && node !== document.documentElement) {
        const s = getComputedStyle(node);
        const c = parse(s.backgroundColor);
        if (c && c.a > 0) {
          chain.push(c);
          if (c.a >= 0.999) break;
        }
        node = node.parentElement;
      }
      let base = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
      if (base.a < 0.999) base = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = chain.length - 1; i >= 0; i--) base = over(chain[i], base);
      return base;
    };
    const sel = (el) => {
      const cls = (el.className || "").toString().trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
      return el.tagName.toLowerCase() + (cls ? "." + cls : "");
    };
    const root = scopeSel ? document.querySelector(scopeSel) : document.body;
    if (!root) return { missing: scopeSel, small: [], low: [] };
    const small = [];
    const low = [];
    for (const el of Array.from(root.querySelectorAll("*"))) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      // 折叠分组里的控件留着布局盒但不绘制，颜色过渡被冻结在切换前的值上——
      // 量它们只会量到"上一套主题的颜色"，是假阳性（black 50% 压深底 1.04:1 就是这样来的）。
      if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || s.display === "none" || parseFloat(s.opacity) < 0.3) continue;
      if (s.contentVisibility === "hidden") continue;
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent.trim())
        .join("")
        .trim();
      if (!own) continue;
      const fgRaw = parse(s.color);
      if (!fgRaw) continue;
      const bgc = opaqueBg(el);
      const fg = fgRaw.a >= 0.999 ? fgRaw : over(fgRaw, bgc);
      const r = Math.round(ratio(fg, bgc) * 100) / 100;
      const size = Math.round(parseFloat(s.fontSize) * 10) / 10;
      const row = { el: sel(el), text: own.slice(0, 20), size, ratio: r, color: s.color, bg: `rgb(${Math.round(bgc.r)}, ${Math.round(bgc.g)}, ${Math.round(bgc.b)})` };
      if (size <= 13 && r < 4.5) small.push(row);
      if (r < 3) low.push(row);
    }
    return { small, low };
  }, scope);

const scenes = [
  ["graphite", "dark"],
  ["graphite", "light"],
  ["ocean", "dark"],
  ["ocean", "light"],
  ["amber", "dark"],
  ["amber", "light"],
  ["forest", "dark"],
  ["forest", "light"],
  ["hig", "dark"],
  ["hig", "light"],
];

const report = { scenes: [], dialog: {} };
for (const [palette, brightness] of scenes) {
  const pickInfo = await pick({ brightness, palette });
  const locked = await measure();
  const body = await sweep(null);
  report.scenes.push({ requested: { palette, brightness }, pick: pickInfo, measured: locked, body });
  if (palette === "amber" || palette === "hig") {
    await page.screenshot({ path: path.join(OUT, `c13-${palette}-${brightness}.png`) });
  }
}

// 设置弹窗自身的小字（FIX 列表里说的 11px 灰字就在这里面）
await pick({ brightness: "dark", palette: "amber" });
await openSettings();
const dlgShot = path.join(OUT, "c13-settings-dark.png");
await page.screenshot({ path: dlgShot });
report.dialog.dark = await sweep(".settings-modal");
await pick({ brightness: "light", palette: "amber" });
await openSettings();
await page.screenshot({ path: path.join(OUT, "c13-settings-light.png") });
report.dialog.light = await sweep(".settings-modal");
await closeSettings();

// 复位到用户默认：深色 + 暖砂
await pick({ brightness: "dark", palette: "amber" });

const assertions = [];
const assert = (name, pass, detail) => assertions.push({ name, pass, detail });

for (const s of report.scenes) {
  assert(
    `${s.requested.palette}/${s.requested.brightness} 可见小字全部 ≥4.5:1`,
    s.body.small.length === 0,
    s.body.small.length ? s.body.small.slice(0, 3).map((x) => `${x.el}「${x.text}」${x.ratio}`).join("; ") : "0 条不足",
  );
  assert(
    `${s.requested.palette}/${s.requested.brightness} 状态与请求一致`,
    s.measured.state.theme === s.requested.brightness && (s.requested.palette === "hig" ? s.measured.state.skin === "hig" : s.measured.state.palette === s.requested.palette),
    JSON.stringify(s.measured.state),
  );
}
for (const mode of ["dark", "light"]) {
  assert(`设置弹窗/${mode} 可见小字全部 ≥4.5:1`, report.dialog[mode].small.length === 0, `${report.dialog[mode].small.length} 条`);
}
// 配色矩阵：四套品牌配色的强调色必须两两不同，且填充槽跟着变（证明配色不是死配置）
const brandAccents = new Map();
for (const s of report.scenes.filter((x) => x.requested.palette !== "hig")) {
  brandAccents.set(`${s.requested.palette}/${s.requested.brightness}`, `${s.measured.vars.accent}|${s.measured.vars.accentFill}|${s.measured.vars.onAccent}`);
}
assert("四套配色 × 明暗的强调槽各不相同", new Set(brandAccents.values()).size === 8, [...brandAccents.entries()].map(([k, v]) => `${k}=${v}`).join(" "));
// HIG 皮肤三档面板同色时必须靠 1px 分隔线分界（kit 原样），线不能是 0 宽
for (const s of report.scenes.filter((x) => x.requested.palette === "hig")) {
  const borders = ["top", "bottombar", "statusbar"].map((k) => s.measured.layers[k] && s.measured.layers[k].border);
  assert(
    `hig/${s.requested.brightness} 同色面板有 1px 分隔线`,
    borders.every((b) => !!b && !/^rgba\(0, 0, 0, 0\)$/.test(b)),
    borders.join(" | "),
  );
}
report.assertions = assertions;
console.log(JSON.stringify(report, null, 2));
const failed = assertions.filter((a) => !a.pass).length;
console.error(`\n${assertions.length - failed} PASS / ${failed} FAIL`);
process.exitCode = failed ? 1 : 0;
await b.close();
