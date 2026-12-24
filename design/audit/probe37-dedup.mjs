/**
 * probe37-dedup.mjs · 同一个结论只说一遍，推广到设置弹窗其余组（U-97 / 1.7.5）
 *
 * 前置：屏幕外起 1.7.5 包，CDP 在 127.0.0.1:9222。
 * 环境变量 MUTATE=1 时反证：把 88 字关机黄条注回、把明细指纹 kv 注回、把「路径不存在」warning 注回，
 * 三条判据必须各自变红。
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

await page.locator('.ibtn[aria-label="设置"]').click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });

const go = async (label) => {
  /* 反证模式注入的节点不在 React 的 vdom 里，切组时会被复用/带过去；每次切组前清掉，
     免得上一条注入的文案混进下一条判据的读数（探针自己骗自己）。 */
  if (MUTATE) await page.evaluate(() => document.querySelectorAll("[data-zz]").forEach((el) => el.remove()));
  await page.locator(".settings-nav button").filter({ hasText: label }).first().click();
  await page.waitForTimeout(400);
};
const noteCount = async () =>
  await page.evaluate(() => {
    const body = document.querySelector(".settings-pane-body");
    const visible = (el) => el.getClientRects().length > 0;
    return [...body.querySelectorAll(".note")].filter(visible).length;
  });
const paneText = async () => (await page.locator(".settings-pane-body").innerText()).replace(/\s+/g, " ").trim();

/* 1. 任务与输出 · 关机：选中后不再新增常驻说明段 */
await go("任务与输出");
const before = await noteCount();
if (MUTATE) {
  await page.evaluate(() => {
    const pane = document.querySelector(".settings-pane-body");
    const sec = pane.querySelector(".settings-sec");
    const note = document.createElement("div");
    note.className = "note warn"; note.dataset.zz = "1";
    note.textContent =
      "关机动作默认被环境变量保护：只有当进程环境里存在 TRANSMUTIO_ALLOW_SHUTDOWN=1 时才会真正下发 shutdown /s /t 60；否则只记录不执行。";
    sec.appendChild(note);
  });
}
page.once("dialog", (dialog) => dialog.accept());
await page.locator(".field").filter({ hasText: "批次完成后" }).locator("select").selectOption("shutdown");
await page.waitForTimeout(500);
const after = await noteCount();
const taskHelp = await page.evaluate(() =>
  [...document.querySelectorAll(".settings-pane-body .help-body")].map((el) => el.textContent || "").join(" | "),
);
check(after === 0 && before === 0, "1. 选中「关机」不新增常驻说明段", `默认 ${before} 条 → 选中后 ${after} 条`);
check(/ALLOW_SHUTDOWN/.test(taskHelp), "1b. 关机规则收在问号里，仍读得到", (taskHelp.match(/关机[^。]*。/) || ["未命中"])[0].slice(0, 60));
const optText = await page.locator(".field").filter({ hasText: "批次完成后" }).locator("option[value='shutdown']").innerText();
check(optText.length <= 12, "1c. 下拉项文字不超过 12 字", `「${optText}」${optText.length} 字`);
await page.screenshot({ path: "task-shutdown.png" });
page.once("dialog", (dialog) => dialog.accept());
await page.locator(".field").filter({ hasText: "批次完成后" }).locator("select").selectOption("none");
await page.waitForTimeout(300);

/* 2. 硬件能力 · 展开明细：指纹只出现一次 */
await go("硬件能力");
const detail = page.locator(".settings-pane-body button").filter({ hasText: /展开明细|收起明细/ }).first();
let prints = null;
if (await detail.count()) {
  await detail.click();
  await page.waitForTimeout(500);
  if (MUTATE) {
    await page.evaluate(() => {
      const body = document.querySelector(".settings-pane-body");
      const kv = document.createElement("div");
      kv.className = "kv"; kv.dataset.zz = "1";
      kv.innerHTML = "<span>指纹</span><b>" + (document.querySelector(".cap-sum-meta")?.textContent || "") + "</b>";
      body.querySelector(".cap-detail")?.appendChild(kv);
    });
  }
  prints = await page.evaluate(() => ((document.querySelector(".settings-pane-body").innerText || "").match(/指纹/g) || []).length);
  await page.screenshot({ path: "caps-open.png" });
  await detail.click();
  await page.waitForTimeout(300);
}
check(prints === 1, "2. 明细展开后指纹只出现一次", `实测 ${prints} 次`);

/* 3. FFmpeg · 填坏路径：只有一处说它没用上 */
await go("FFmpeg");
const input = page.locator(".settings-pane-body input").first();
await input.fill("C:\\nope\\ffmpeg.exe");
await page.locator(".settings-pane-body button").filter({ hasText: "应用并探测" }).click();
for (let i = 0; i < 80; i++) {
  await page.waitForTimeout(500);
  if (/未生效/.test(await paneText())) break;
}
await page.waitForTimeout(1200);
if (MUTATE) {
  await page.evaluate(() => {
    const sec = document.querySelectorAll(".settings-pane-body .settings-sec")[1];
    const note = document.createElement("div");
    note.className = "note warn"; note.dataset.zz = "1";
    note.textContent = "设置的 ffmpeg 路径不存在: C:\\nope\\ffmpeg.exe";
    sec.appendChild(note);
  });
}
const bad = await paneText();
const warnNotes = await page.evaluate(() => {
  const body = document.querySelector(".settings-pane-body");
  return [...body.querySelectorAll(".note")].map((el) => (el.textContent || "").replace(/\s+/g, " ").trim());
});
check(/未生效/.test(bad), "3. 填了用不上的路径亮「未生效」", bad.slice(0, 60));
check(!warnNotes.some((t) => /不存在/.test(t)), "3b. 同一件事不再挂一条「路径不存在」", warnNotes.join(" | ").slice(0, 90) || "无 note");
const helpBad = await page.evaluate(() =>
  [...document.querySelectorAll(".settings-pane-body .help-body")].map((el) => el.textContent || "").join(" | "),
);
check(/当前实际用的是/.test(helpBad), "3c. 问号里写明实际生效的那条", (helpBad.match(/当前实际用的是[^。]*。/) || ["未命中"])[0].slice(0, 80));
await page.screenshot({ path: "ffmpeg-bad.png" });

/* 4. 八组通用：任一组常驻说明段不超过 1 条 */
const LABELS = ["外观与语言", "任务与输出", "FFmpeg", "硬件能力", "许可策略", "预设", "诊断与更新", "关于"];
const counts = [];
for (const label of LABELS) {
  await go(label);
  counts.push({ label, n: await noteCount() });
}
const over = counts.filter((c) => c.n > 1);
check(over.length === 0, "4. 八组常驻说明段都不超过 1 条", counts.map((c) => `${c.label}:${c.n}`).join(" "));

/* 收尾：清空输入的坏路径并落盘 */
await go("FFmpeg");
await input.fill("");
await page.locator(".settings-pane-body button").filter({ hasText: "应用并探测" }).click();
await page.waitForTimeout(1500);
const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("transmutio:settings") || "{}").data?.ffmpegPath ?? "?");
console.log(`收尾：持久化 ffmpegPath = ${JSON.stringify(restored)}`);
check(restored === "", "5. 收尾后本机设置回到「留空自动查找」", JSON.stringify(restored));

const badCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - badCount}/${results.length} PASS，FAIL ${badCount}`);
if (MUTATE) {
  /* 反证模式：注回的三处必须让 1 / 2 / 3b 各自变红，否则这门禁等于没装。 */
  const reds = results.filter((r) => !r.ok).map((r) => r.label);
  const hit = ["1.", "2.", "3b."].every((prefix) => reds.some((label) => label.startsWith(prefix)));
  console.log(`反证：红 ${reds.length} 条 → ${reds.join(" / ")}`);
  await b.close();
  process.exit(hit ? 0 : 1);
}
await b.close();
process.exit(badCount ? 1 : 0);
