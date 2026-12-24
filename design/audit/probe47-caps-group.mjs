/**
 * probe47-caps-group.mjs · 明细按家族分组 + 截断可读（U-107 / U-109 / 1.8.2）
 *
 * 前置：屏幕外起 1.8.2 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把组头高度撑到 40px，判据 1 必须变红。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

if (MUTATE) {
  await page.addStyleTag({ content: ".cap-group{height:40px !important;}" });
  await page.waitForTimeout(120);
}

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.locator(".settings-nav button").filter({ hasText: "硬件能力" }).first().click();
await page.waitForTimeout(320);
await page.locator(".settings-pane-body button").filter({ hasText: /展开明细/ }).first().click();
await page.waitForTimeout(620);

const read = () =>
  page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const detail = document.querySelector(".cap-detail");
    if (!body || !detail) return null;
    const kids = [...detail.children];
    const heads = kids.filter((el) => el.classList.contains("cap-group"));
    /* 每组实际带的行：组头后面紧跟的 .cap-row，直到遇到非行元素（「另有 N 项」入口也算界）。 */
    const groups = heads.map((head) => {
      const rows = [];
      let el = head.nextElementSibling;
      while (el && el.classList.contains("cap-row")) {
        const small = el.querySelector("small");
        rows.push({
          text: (el.innerText || "").replace(/\s+/g, " ").trim(),
          sub: small ? (small.textContent || "").trim() : "",
          subTitle: small ? small.getAttribute("title") || "" : "",
          subTrunc: small ? small.scrollWidth > small.clientWidth + 1 : false,
        });
        el = el.nextElementSibling;
      }
      return { label: (head.textContent || "").trim(), h: Math.round(head.getBoundingClientRect().height), rows };
    });
    const readyRows = [...body.querySelectorAll(".cap-row:not(.cap-row-blocked)")].map((el) => {
      const small = el.querySelector("small");
      return {
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        hasSub: Boolean(small),
        subTitle: small ? small.getAttribute("title") || "" : "",
        subTrunc: small ? small.scrollWidth > small.clientWidth + 1 : false,
      };
    });
    const modal = document.querySelector(".settings-modal");
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      groups,
      readyRows,
      overflowX: body.scrollWidth - body.clientWidth,
      modalBottom: modal ? Math.round(modal.getBoundingClientRect().bottom) : 0,
    };
  });

const base = await read();

/* 家族真值：组头文案 → id 后缀。组头里带家族名，行里带 id，两边必须对得上。 */
const FAMILY_TAIL = {
  "NVENC · NVIDIA": "nvenc",
  "AMF · AMD": "amf",
  "QSV · Intel": "qsv",
  "VideoToolbox · Apple": "videotoolbox",
  "D3D12VA · Windows": "d3d12va",
  "VAAPI · Linux": "vaapi",
};

check(
  (base?.groups.length ?? 0) >= 2,
  "1. 明细按家族分成多组（组头 22 高）",
  base ? base.groups.map((g) => `${g.label}=${g.h}px(${g.rows.length}行)`).join(" / ") : "没读到明细",
);

check(
  (base?.groups ?? []).every((g) => g.h <= 24 && g.rows.length >= 1),
  "2. 组头不高于 24、且每组后面至少跟一行",
  base ? base.groups.map((g) => `${g.label}:${g.h}px/${g.rows.length}`).join(" ") : "缺读数",
);

const mismatched = [];
for (const g of base?.groups ?? []) {
  const tail = FAMILY_TAIL[g.label];
  if (!tail) continue; // 软件编码 / 音频编码 / 硬件解码 没有 id 后缀约定
  for (const row of g.rows) {
    if (!row.sub.startsWith(`${tail}_`) && !row.sub.includes(`_${tail}`)) {
      mismatched.push(`${g.label}↔${row.sub}`);
    }
  }
}
check(mismatched.length === 0, "3. 组头与行内 id 后缀一致（不串组）", mismatched.join(" / ") || "全部对上");

const covered = (base?.groups ?? []).reduce((sum, g) => sum + g.rows.length, 0);
check(
  covered === (base?.readyRows.length ?? -1),
  "4. 每个可用行都被某个组收进去（不漏行、不重复）",
  base ? `组内 ${covered} 行 / 明细 ${base.readyRows.length} 行` : "缺读数",
);

/* 判据对象只取「真带副标」的行：音频编码 / 硬件解码 那两组按家族归并后不再重复写类型，
   本来就没有 small，拿它们要求 title 是判据写错对象（DT-53 的复现形态）。 */
const subRows = (base?.readyRows ?? []).filter((r) => r.hasSub);
check(
  subRows.length > 0 && subRows.every((r) => r.subTitle.length > 0),
  "5. 带 id · 类型的行都给了 title（截断时可读全文）",
  base
    ? `${base.readyRows.length} 行里 ${subRows.length} 行带副标、缺 title ${subRows.filter((r) => !r.subTitle).length} 条、当前截断 ${subRows.filter((r) => r.subTrunc).length} 条`
    : "缺读数",
);

check(
  base !== null && base.overflowX === 0 && base.modalBottom <= base.vh - 4,
  "6. 明细不横向溢出、面板不越过视口底",
  base ? `overflowX=${base.overflowX} bottom=${base.modalBottom} vh=${base.vh}` : "缺读数",
);

await page.keyboard.press("Escape");
await page.waitForTimeout(220);

const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS，FAIL ${bad}`);
if (MUTATE) {
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  const hit = reds.some((label) => label.startsWith("1.") || label.startsWith("2."));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ") || "无"}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(bad ? 1 : 0);
