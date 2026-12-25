/* 批 M 机侧取证：单实例 + 第二个实例把文件转交给第一个
 *
 * 前置：第一实例已由 design/audit/launch-behind.ps1 屏幕外起好（CDP 9222），
 *       且该进程环境里 TRANSMUTIO_NO_FOREGROUND=1（验收全程不抢前台）。
 *
 * 断言
 *   B1 无参起第二个实例：它自行退出，进程总数仍为 1
 *   B2 带文件起第二个实例：同样自行退出，文件真的进了第一实例的清单（共 N → N+1）
 *   B3 全程第一实例窗口仍在屏幕外（window.screenX ≤ -1000）
 *   B4 全程只有 1 个页面（第二个实例不建窗口）
 *
 * 用法：node design/audit/probe59-single.mjs --exe "<便携包>" --file "<图片>" [--shot]
 *   反证：拿没有单实例的旧包跑同一条命令，B1/B2/B4 必红。
 */
import { chromium } from "playwright-core";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const EXE = argOf("--exe");
const FILE = argOf("--file");
const SHOT = argv.includes("--shot");
// 反证用：把「第二实例必须消失」的期望翻成 2，判据若恒真就红不了。
const MUTATE = process.env.MUTATE === "1";
const WANT_PROCESSES = MUTATE ? 2 : 1;
if (!EXE || !FILE) {
  console.error("用法：node design/audit/probe59-single.mjs --exe <包> --file <图片>");
  process.exit(2);
}
if (!fs.existsSync(EXE) || !fs.existsSync(FILE)) {
  console.error(`路径不存在：exe=${EXE} file=${FILE}`);
  process.exit(2);
}

const ps = (script) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
  });
  return (r.stdout || "").trim();
};
const processCount = () => Number(ps("@(Get-Process -Name 'Transmutio*' -ErrorAction SilentlyContinue).Count") || 0);
const launchSecond = (args) =>
  spawn(EXE, args, {
    env: { ...process.env, TRANSMUTIO_NO_FOREGROUND: "1" },
    detached: false,
    stdio: "ignore",
  });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(1200);

// 先切到「图片批量转换」：交给它的文件是图片，落点必须确定。
await page.evaluate(() => {
  const btn = document.querySelector('.ibtn[title="显示侧栏"]');
  if (btn) btn.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const group = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith("图片"));
  if (group) group.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "图片批量转换");
  if (el) el.click();
});
await page.waitForTimeout(700);

const snapshot = async () => {
  const info = await page.evaluate(() => {
    // 清单本体是 .fp-rows .fp-row（行数负责「多了没有」），主区合计行写着「N 张 · …」
    // （面板自己也认这个数，两边对上才算真进去了）。
    const main = document.querySelector(".wb-main");
    const mainText = main ? main.innerText.replace(/\s+/g, " ") : "";
    const m = mainText.match(/(\d+)\s*张/);
    const head = document.querySelector(".wb-head h1");
    return {
      rows: [...document.querySelectorAll(".fp-rows .fp-row")].length,
      count: m ? Number(m[1]) : -1,
      method: head ? head.innerText.trim() : "",
      screenX: Math.round(window.screenX),
      screenY: Math.round(window.screenY),
    };
  });
  return { ...info, processes: processCount(), pages: ctx.pages().length };
};

const fails = [];
const before = await snapshot();
// 起点清单有多少条都行（第一实例可能是带文件启动的）：B2 只认「多了一条」。
const base = before.rows;
if (before.method !== "图片批量转换") fails.push(`起点不在图片批量转换（实际「${before.method}」）`);

// B1：无参第二个实例
const second = launchSecond([]);
await new Promise((resolve) => {
  const timer = setTimeout(resolve, 4000);
  second.on("exit", () => {
    clearTimeout(timer);
    resolve();
  });
});
const afterPlain = await snapshot();
const secondExited = second.exitCode !== null;
if (!secondExited) fails.push("B1 第二个实例没有退出");
if (afterPlain.processes !== WANT_PROCESSES) fails.push(`B1 结束后进程数 ${afterPlain.processes} ≠ ${WANT_PROCESSES}（相开了新实例）`);
if (afterPlain.pages !== 1) fails.push(`B4 页面数 ${afterPlain.pages} ≠ 1（第二个实例建了窗口）`);

// B2：带文件的第二个实例
const third = launchSecond([FILE]);
await new Promise((resolve) => {
  const timer = setTimeout(resolve, 5000);
  third.on("exit", () => {
    clearTimeout(timer);
    resolve();
  });
});
// 转交是异步的：后端入队 → 前端 take → 面板 probeFiles 后才渲染。
// 所以这里按「等到 base+1 行为止」轮询，而不是退出码一回来就读（上一版就栽在这 1~2 秒上）。
let afterFile = await snapshot();
for (let i = 0; i < 40 && afterFile.rows !== base + 1; i += 1) {
  await page.waitForTimeout(200);
  afterFile = await snapshot();
}
const thirdExited = third.exitCode !== null;
if (!thirdExited) fails.push("B2 带文件的第二个实例没有退出");
if (afterFile.rows !== base + 1) fails.push(`B2 清单行 ${afterFile.rows} ≠ 起点 ${base} + 1（文件没转交进来）`);
if (afterFile.count !== base + 1) fails.push(`B2 合计行读作 ${afterFile.count} 张 ≠ ${base + 1}`);
if (afterFile.method !== "图片批量转换") fails.push(`B2 方法被带偏到「${afterFile.method}」`);
if (afterFile.processes !== 1) fails.push(`B2 结束后进程数 ${afterFile.processes} ≠ 1`);
if (afterFile.pages !== 1) fails.push(`B4 页面数 ${afterFile.pages} ≠ 1`);

// B3：全程屏幕外
for (const [name, snap] of [
  ["起点", before],
  ["B1 后", afterPlain],
  ["B2 后", afterFile],
]) {
  if (!(snap.screenX <= -1000)) fails.push(`B3 ${name} 窗口在屏幕内 screenX=${snap.screenX}`);
}

if (SHOT) await page.screenshot({ path: "samples/m-single.png" });

console.log(
  `起点 方法=${before.method} 行=${before.rows} 合计${before.count}张 进程=${before.processes} 页=${before.pages} screenX=${before.screenX}`,
);
console.log(`B1 无参第二实例 退出=${secondExited} 进程=${afterPlain.processes} 页=${afterPlain.pages}`);
console.log(`B2 带文件第二实例 退出=${thirdExited} 清单行 ${base}→${afterFile.rows} 合计${afterFile.count}张 方法=${afterFile.method} 进程=${afterFile.processes}`);
console.log(`B3 screenX ${before.screenX} → ${afterPlain.screenX} → ${afterFile.screenX}`);

const tag = fails.length ? "FAIL" : "PASS";
console.log(`\n${tag} 共 4 组断言 · 失败 ${fails.length}`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
process.exit(fails.length ? 1 : 0);
