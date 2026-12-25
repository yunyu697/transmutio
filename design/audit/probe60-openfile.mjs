/* 批 M 机侧取证：命令行 / 「发送到」带文件冷启动
 *
 * 前置：launch-behind.ps1 起包时带 -ExeArgs "<图片或视频路径>"，窗口屏幕外。
 *
 * 断言
 *   C1 自动进了该文件类型的主方法（图片 → 图片批量转换）——不需要再点一下
 *   C2 清单里就是这一个文件
 *   C3 窗口仍在屏幕外（screenX ≤ -1000）
 *   C4 只有一个进程（带文件启动不会多开）
 *
 * 用法：node design/audit/probe60-openfile.mjs --expect "图片批量转换" --count 1 [--shot samples/m-openfile.png]
 */
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const EXPECT = argOf("--expect") || "图片批量转换";
const WANT = Number(argOf("--count") || "1");
const SHOT = argOf("--shot");

const processCount = () => {
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "@(Get-Process -Name 'Transmutio*' -ErrorAction SilentlyContinue).Count"],
    { encoding: "utf8" },
  );
  return Number((r.stdout || "").trim() || 0);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
// 首帧先画默认方法，随后按文件类型换过去：等这步换完再读。
await page.waitForTimeout(2500);

const info = await page.evaluate(() => {
  // 清单本体：图片系主区是 .fp-rows .fp-row，标题区的合计行写着「N 张 · …」。
  // 两处都读：行数负责「是不是就这一个」，合计行负责「面板自己也认这一个」。
  const head = document.querySelector(".wb-head h1");
  const main = document.querySelector(".wb-main");
  const mainText = main ? main.innerText.replace(/\s+/g, " ") : "";
  const rows = [...document.querySelectorAll(".fp-rows .fp-row")].length;
  const m = mainText.match(/(\d+)\s*张/);
  const firstRow = (document.querySelector(".fp-rows .fp-row") || {}).innerText || "";
  return {
    method: head ? head.innerText.trim() : "",
    count: m ? Number(m[1]) : -1,
    rows,
    firstRow: firstRow.replace(/\s+/g, " ").slice(0, 60),
    screenX: Math.round(window.screenX),
    screenY: Math.round(window.screenY),
  };
});
const processes = processCount();
const pages = ctx.pages().length;

if (SHOT) await page.screenshot({ path: SHOT });

const fails = [];
if (info.method !== EXPECT) fails.push(`C1 方法「${info.method}」≠「${EXPECT}」`);
if (info.rows !== WANT) fails.push(`C2 清单行 ${info.rows} 行 ≠ ${WANT}`);
if (info.count !== WANT) fails.push(`C2 合计行读作 ${info.count} 张 ≠ ${WANT}`);
if (!(info.screenX <= -1000)) fails.push(`C3 窗口在屏幕内 screenX=${info.screenX}`);
if (processes !== 1) fails.push(`C4 进程数 ${processes} ≠ 1`);
if (pages !== 1) fails.push(`C4 页面数 ${pages} ≠ 1`);

console.log(`方法=${info.method} 行=${info.rows} 合计${info.count}张 首行=${info.firstRow} screenX=${info.screenX} 进程=${processes} 页=${pages}`);
const tag = fails.length ? "FAIL" : "PASS";
console.log(`\n${tag} 共 4 组断言 · 失败 ${fails.length}`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
process.exit(fails.length ? 1 : 0);
