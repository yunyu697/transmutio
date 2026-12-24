/**
 * probe40-d3d12.mjs · 可用的 GPU 编码器不能被判成不可用，不可用的原因不能说错（U-100 / 1.7.8）
 *
 * 本机事实（RX 5700 XT）：h264_d3d12va / hevc_d3d12va 试编能过（旧探针缺 hwupload 才判失败）；
 * *_vaapi 是 Linux 专属；av1_amf 是驱动没有 AV1 硬件单元（error 30），不是构建没编。
 *
 * 前置：屏幕外起 1.7.8 包，CDP 在 127.0.0.1:9222。
 * MUTATE=1 反证：把 av1_amf 那行小字改回「当前 FFmpeg 构建未包含该编码器」，4 / 5 必须变红。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const CACHE = join(process.env.APPDATA || "", "app.transmutio.desktop.gpl", "capabilities.json");
const PLATFORM = "这条硬件加速路径在本平台用不了";
const UNSUPPORTED = "本机显卡不支持这个编码";
const MISSING = "当前 FFmpeg 构建未包含该编码器";
const HW_REASONS = [
  "本机没有可用的硬件编码设备",
  "本机没有可用的硬件解码设备",
  "硬件设备正被其它程序占用",
  "没有访问硬件设备的权限",
  MISSING,
  PLATFORM,
  UNSUPPORTED,
  "驱动或 FFmpeg 版本不支持这组参数",
  "试编未通过",
];
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
/* U-102 起明细分两组：小字只剩 `id · 硬件|软件` 或 `id · 原因`，原因从第二段开始。 */
const reasonOf = (small) => small.split(" · ").slice(1).join(" · ").trim();

/* ---- 1. 能力缓存 ---- */
let cached = null;
try {
  cached = JSON.parse(readFileSync(CACHE, "utf8"));
} catch (error) {
  console.log(`  缓存读取失败：${String(error).slice(0, 80)}`);
}
const fingerprint = String(cached?.fingerprint ?? "");
check(/^v5\|/.test(fingerprint), "1. 能力指纹已抬到 v5（旧判定整份失效重探）", fingerprint || "未读到指纹");

const encs = cached?.capabilities?.videoEncoders ?? [];
const enc = (id) => encs.find((e) => e && e.id === id) ?? null;
const d3d = ["h264_d3d12va", "hevc_d3d12va"].map(enc).filter(Boolean);
check(
  d3d.length === 2 && d3d.every((e) => e.available === true && e.reason == null),
  "2. 本机两个 D3D12VA 编码器判为可用",
  d3d.map((e) => `${e.id}:${e.available}`).join(" / ") || "未读到 D3D12VA 行",
);

const vaapi = ["h264_vaapi", "hevc_vaapi", "av1_vaapi"].map(enc).filter(Boolean);
check(
  vaapi.length > 0 && vaapi.every((e) => e.compiled === true && e.reason === PLATFORM),
  "3. VAAPI 在 Windows 上说「本平台用不了」，不说参数问题",
  vaapi.map((e) => `${e.id}:${e.reason}`).join(" / ") || "未读到 VAAPI 行",
);

const av1amf = enc("av1_amf");
check(
  !!av1amf && av1amf.reason === UNSUPPORTED,
  "4. 驱动没有 AV1 硬件单元时说「本机显卡不支持这个编码」",
  av1amf ? `${av1amf.id}:${av1amf.reason}` : "未读到 av1_amf",
);

/* ---- 2. 界面同源 ---- */
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2800);

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(420);
const detail = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
let rows = [];
if (await detail.count()) {
  await detail.click();
  await page.waitForTimeout(520);
  /* 用不了的那一组默认折起（U-102），先展开再读行。 */
  const moreBtn = page.locator(".settings-pane-body .cap-more").first();
  if (await moreBtn.count()) {
    await moreBtn.click();
    await page.waitForTimeout(360);
  }
  const grab = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".settings-pane-body .cap-row")].map((el) => ({
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        small: (el.querySelector("small")?.innerText || "").replace(/\s+/g, " ").trim(),
      })),
    );
  rows = await grab();
  /* av1_amf 在明细列表靠后，先滚进视口：否则截图里根本拍不到这一行，反证图与正向图会一模一样。 */
  await page
    .evaluate(() => {
      const row = [...document.querySelectorAll(".settings-pane-body .cap-row")].find((el) =>
        (el.innerText || "").includes("av1_amf"),
      );
      row?.scrollIntoView({ block: "center" });
    })
    .catch(() => {});
  if (MUTATE) {
    await page.evaluate((missing) => {
      const row = [...document.querySelectorAll(".settings-pane-body .cap-row")].find((el) =>
        (el.innerText || "").includes("av1_amf"),
      );
      const small = row?.querySelector("small");
      if (small) small.textContent = `av1_amf · 硬件 · lgpl · ${missing}`;
    }, MISSING);
  }
  await page.waitForTimeout(180);
  await page.screenshot({ path: MUTATE ? "d3d12-mutate.png" : "d3d12-detail.png" });
  rows = await grab();
  await detail.click();
  await page.waitForTimeout(240);
}
const rowOf = (id) => rows.find((row) => row.text.includes(id)) ?? null;
const allText = rows.map((row) => row.text).join(" | ");
const amfRow = rowOf("av1_amf");
check(
  !!amfRow && reasonOf(amfRow.small) === UNSUPPORTED,
  "5. 明细里 av1_amf 也显示「本机显卡不支持这个编码」",
  amfRow ? reasonOf(amfRow.small) : "未读到 av1_amf 行",
);
const d3dSmalls = ["h264_d3d12va", "hevc_d3d12va"].map(rowOf).filter(Boolean).map((r) => r.small);
check(
  d3dSmalls.length === 2 && d3dSmalls.every((t) => /· 硬件$/.test(t)),
  "6. 两个 D3D12VA 行落在「能用」那一组（小字只剩 id · 硬件）",
  d3dSmalls.join(" / ") || "未读到 D3D12VA 行",
);
const stray = rows
  .map((row) => reasonOf(row.small))
  .filter((text) => text.length > 0 && text !== "硬件" && text !== "软件")
  .filter((text) => !HW_REASONS.includes(text));
check(stray.length === 0, "7. 不可用原因只出自固定短语集", stray.join(" / ").slice(0, 140) || "0 条例外");

await page.keyboard.press("Escape");
await page.waitForTimeout(300);

/* ---- 3. 视频面板里可选中 ---- */
await page.locator(".sidenav button.grow").filter({ hasText: "视频" }).first().click();
await page.waitForTimeout(300);
await page.locator(".sidenav button.side-method").filter({ hasText: "视频转码" }).first().click();
await page.waitForFunction(() => document.querySelectorAll(".enc-option").length > 0, null, { timeout: 8000 });
await page.waitForTimeout(400);
const opts = await page.evaluate(() =>
  [...document.querySelectorAll(".enc-option")].map((el) => {
    /* 用 textContent：面板切过之后旧面板仍在 DOM 里、innerText 对隐藏祖先返回空串。 */
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    return {
      id: text.match(/id: (\S+)/)?.[1] ?? "",
      text,
      disabled: el.disabled === true,
      title: el.getAttribute("title") || "",
      shown: el.offsetParent !== null,
    };
  }),
);
const optOf = (id) => opts.find((o) => o.id === id) ?? null;
if (process.env.DEBUG_OPTS === "1") console.log(JSON.stringify(opts, null, 2));
const okD3d = ["h264_d3d12va"].map(optOf).filter(Boolean);
check(
  okD3d.length === 1 && okD3d.every((o) => o.disabled === false && o.text.includes("试编通过")),
  "8. 视频面板里 D3D12VA 编码可点选",
  okD3d.map((o) => `${o.id}:disabled=${o.disabled}`).join(" / ") || "未读到选项",
);
/* 当前 codec 组只渲染本组编码器（H.264 组只有 h264_vaapi），三项同档在判据 3 已覆盖。 */
const badVaapi = opts.filter((o) => o.title === PLATFORM);
check(
  badVaapi.length >= 1 && badVaapi.every((o) => o.disabled === true),
  "9. VAAPI 选项禁用且提示「本平台用不了」",
  badVaapi.length ? `disabled=${badVaapi.every((o) => o.disabled)} × ${badVaapi.length}` : "未读到选项",
);
await page.screenshot({ path: "d3d12-panel.png" });

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  /* 4 读的是能力缓存文件，DOM 注入动不到它；5 是同一事实的界面侧断言，必须变红。 */
  const hit = reds.some((label) => label.startsWith("5."));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ")}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
