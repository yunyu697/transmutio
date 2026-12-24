/**
 * probe50-onboarding.mjs · 批 C（P-08 / 1.8.4）「没有 FFmpeg」整屏引导页的机侧取证
 *
 * 前置：用隔离环境起包——PATH 只留 system32、LOCALAPPDATA / APPDATA 指到空目录，
 * 这样本机 PATH 里的 ffmpeg 与用户已存的路径都没被读到，应用必须落到引导页。
 * 起包仍走 `launch-behind.ps1`（屏幕外 + 不抢前台）。
 *
 * 判据：
 *   1 落的是引导页而不是主界面（`.setup` 在、`.sidenav` 不在）
 *   2 结论行说的是「未找到可用的 ffmpeg / ffprobe」（不谎报已就绪）
 *   3 三个出口都在、都可点（矩形非零 + 未被禁用 + 命中测点落在自己身上）
 *   4 页面上没有任何「正在探测」的残留态
 *   5 页面无未捕获异常
 */
import { chromium } from "playwright-core";
import path from "node:path";

const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(3000);

const view = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const btns = [...document.querySelectorAll(".setup-card button.btn")];
  const hit = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return { ok: false, why: "矩形为 0" };
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const inside = top === el || (top && el.contains(top));
    return { ok: inside && !el.disabled, why: inside ? "" : "命中测点不在自己身上", rect: [Math.round(r.width), Math.round(r.height)] };
  };
  return {
    setup: Boolean(q(".setup")),
    sidenav: Boolean(q(".sidenav")),
    title: (q(".setup-head h1")?.textContent || "").trim(),
    note: (q(".setup-card > .note")?.textContent || "").replace(/\s+/g, " ").trim(),
    probing: /正在探测本机 FFmpeg/.test(document.body.innerText),
    buttons: btns.map((el) => ({ text: el.textContent.replace(/\s+/g, " ").trim(), disabled: el.disabled, ...hit(el) })),
  };
});

check(view.setup && !view.sidenav, "1. 落到引导页（不是主界面）", `setup=${view.setup} sidenav=${view.sidenav} 标题「${view.title}」`);
check(/未找到可用的 ffmpeg \/ ffprobe/.test(view.note), "2. 结论行如实说没有 ffmpeg", view.note.slice(0, 90));
check(!view.probing, "4. 没有卡在「正在探测」", view.probing ? "还写着正在探测" : "无残留");

const want = ["下载", "打开下载页", "选择 ffmpeg"];
for (const label of want) {
  const found = view.buttons.filter((x) => x.text.startsWith(label));
  check(found.length > 0, `3a. 出口「${label}」在页面上`, found.map((f) => f.text).join(" / ") || view.buttons.map((x) => x.text).join(" / "));
  if (found.length) {
    const okAll = found.every((f) => f.ok);
    check(okAll, `3b. 出口「${label}」可点`, found.map((f) => `${f.text}:${f.ok ? "ok" : f.why}${f.rect ? ` ${f.rect.join("×")}` : ""}`).join(" | "));
  }
}
check(errors.length === 0, "5. 页面无未捕获异常", errors.join("; ") || "无");

await page.screenshot({ path: path.join("samples", "setup184-nofm.png") });
await b.close();

const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS${bad ? `，${bad} FAIL` : ""}`);
console.log(`导出读数：${JSON.stringify({ title: view.title, note: view.note, buttons: view.buttons.map((x) => x.text) })}`);
process.exit(bad ? 1 : 0);
