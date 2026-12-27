/* probe-notify-empty：通知留痕的「还没有跑完过整批任务」这一档（P-97）。
 *
 * 为什么单独一支：通知事实行有四档，段 C 的 probe-ab 只证得了「已发送」与「关闭」两档——
 * 因为它必须先跑一批任务才有 trace。剩下两档只能在**跑任务之前**读，而段 C 的实例一进去就入队，
 * 所以这里另起一个干净数据根的实例。本段证三件事：
 *   1. 后端 `notify_state().trace` 为 null（这个数据根里确实没有 last-notify.txt）；
 *   2. 默认关 + 没有留痕 → 「通知已关闭」，不许编一个「上次 …… 未发送」；
 *   3. 开关开着但一批没跑过 → 「还没有跑完过整批任务」（这一档此前只有代码读证）。
 * 只改一处：把开关打开再关回默认（等于把设置留在原样），收尾由调用方（onbox-check 段 D）关窗与清数据根。
 *
 * 用法：node design/audit/probe-notify-empty.mjs --json <读数文件> [--round 标签]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (n, d = "") => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const ROUND = argOf("--round", "probe-notify-empty");
const JSON_OUT = argOf("--json", "design/audit/probe-notify-empty.json");
fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(1800);

const call = (cmd, args) =>
  page.evaluate(
    async ([c, a]) => {
      try {
        return { ok: true, value: await window.__TAURI_INTERNALS__.invoke(c, a) };
      } catch (error) {
        return { ok: false, error: String(error && error.message ? error.message : error) };
      }
    },
    [cmd, args],
  );

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}｜${detail}`);
};

// 前提：这个数据根里确实没有最近一次通知（有就不是「空档」，这一条先红，免得把别档测成空档）
const state = await call("notify_state");
const trace = state.ok && state.value ? (state.value.trace ?? null) : undefined;
check(
  "干净数据根里后端没有最近一次通知",
  state.ok && trace === null,
  `ok=${state.ok} trace=${trace === undefined ? "(unreadable)" : JSON.stringify(trace)}`,
);

const opened = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button[title="设置"]'));
  if (btns.length !== 1) return { count: btns.length };
  btns[0].click();
  return { count: 1 };
});
await page.waitForTimeout(500);
const navPicked = await page.evaluate(() => {
  const nav = document.querySelector('[aria-label="设置分组"]');
  if (!nav) return { ok: false, reason: "no-nav" };
  const item = Array.from(nav.querySelectorAll("button")).find((el) =>
    (el.textContent || "").includes("任务与输出"),
  );
  if (!item) return { ok: false, reason: "no-item" };
  item.click();
  return { ok: true };
});

const readRow = () =>
  page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('[data-notify-trace="1"]'));
    const shown = all.filter((el) => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    });
    return { count: all.length, visible: shown.length, text: (shown[0] ? shown[0].textContent || "" : "").trim() };
  });

const waitRow = async (want, ms = 5000) => {
  let row = { count: 0, visible: 0, text: "" };
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    row = await readRow();
    // 等的是「目标那一档文案出现」这一刻：首帧可能还是组件初值（DT-2563：读到非空就收工会把产品判成红）
    if (row.visible === 1 && row.text.includes(want)) break;
    await page.waitForTimeout(200);
  }
  return row;
};

const setSwitch = (on) =>
  page.evaluate((want) => {
    const row = document.querySelector('[data-notify-trace="1"]');
    const field = row ? row.closest(".field") : null;
    const box = field ? field.querySelector('input[type="checkbox"]') : null;
    if (!box) return { ok: false };
    if (box.checked !== want) box.click();
    return { ok: true, checked: box.checked };
  }, on);

// 第一档（默认态）：开关默认关、又没有留痕 —— 界面必须说「通知已关闭」，
// 不能挂一句「上次 …… 未发送」，那是根本没有发生过的时刻。
const rowDefault = await waitRow("通知已关闭");
check(
  "默认关 + 没有留痕：那一行说「通知已关闭」（不编一个上次时刻）",
  opened.count === 1 && navPicked.ok && rowDefault.count === 1 && rowDefault.visible === 1 &&
    rowDefault.text.includes("通知已关闭") && !rowDefault.text.includes("上次"),
  `btn=${opened.count} nav=${navPicked.ok ? "ok" : navPicked.reason} count=${rowDefault.count} visible=${rowDefault.visible} text=${rowDefault.text}`,
);

// 第二档（本段的主角）：开关开着、但一批都没跑过 —— 这一档此前只有代码读证。
const onOpen = await setSwitch(true);
const rowNever = await waitRow("还没有跑完过整批任务");
check(
  "开关开着但没跑过一批：那一行说「还没有跑完过整批任务」",
  onOpen.ok && rowNever.visible === 1 && rowNever.text.includes("还没有跑完过整批任务"),
  `checked=${onOpen.checked} count=${rowNever.count} visible=${rowNever.visible} text=${rowNever.text}`,
);

// 复原：开关关回默认，界面改口「通知已关闭」，再关设置弹窗
const offBack = await setSwitch(false);
const rowBack = await waitRow("通知已关闭");
check(
  "关回默认后那一行改口「通知已关闭」（这一段不留尾巴）",
  offBack.ok && offBack.checked === false && rowBack.text.includes("通知已关闭"),
  `checked=${offBack.checked} text=${rowBack.text}`,
);

// 复原：只关设置弹窗，不改任何设置
await page.evaluate(() => {
  const close = document.querySelector('button[aria-label="关闭设置"]');
  if (close) close.click();
});
await page.waitForTimeout(300);

const failed = results.filter((r) => !r.pass);
const summary = {
  round: ROUND,
  at: new Date().toISOString(),
  total: results.length,
  expect: results.length,
  failed: failed.length,
  results,
};
fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2));
console.log(`[probe-notify-empty] ${failed.length === 0 ? "PASS" : "FAIL"} ${results.length} 条 · 失败 ${failed.length}`);
process.exit(failed.length === 0 ? 0 : 1);
