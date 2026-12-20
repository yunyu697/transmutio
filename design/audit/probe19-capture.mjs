/**
 * 第十八轮第六批取证：去掉投放区后，「音频截取」必须是两步——
 *   无文件：主键是「加入文件」，只进清单（点它才弹对话框），按钮上不挂加号图标
 *   有文件：主键变「开始截取」并带 play 图标（有文件态由门禁 mock 的拖入回放断言）
 * 为什么：这个方法原来是 addAndGo（选完立刻入队并清空清单），旧投放区只 pick() 不入队，
 * 所以只有那个假投放区能让主区画出预览；投放区删掉后必须拆成两步（U-63）。
 * 用法：node design/audit/probe19-capture.mjs
 * 依赖：应用已用 launch-behind.ps1 起在 9222 端口（不抢前台）。
 */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const OUT = process.env.TEMP + "\\sums152\\shots19\\";
mkdirSync(OUT, { recursive: true });

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const fails = [];
const check = (label, ok, detail) => {
  console.log(`${ok ? "OK  " : "FAIL"} [${label}] ${detail}`);
  if (!ok) fails.push(label);
};

await page.evaluate(() => {
  const g = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === "音频");
  if (g) g.click();
});
await page.waitForTimeout(300);
const nav = await page.evaluate(() => {
  const m = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "音频截取");
  if (m) m.click();
  return !!m;
});
await page.waitForTimeout(700);

const s = await page.evaluate(() => {
  const bt = document.querySelector(".add .main") ?? document.querySelector("button.main");
  const other = document.querySelector(".add .sub");
  return {
    text: (bt?.innerText ?? "").trim(),
    svgs: bt ? bt.querySelectorAll("svg").length : -1,
    title: bt?.getAttribute("title") ?? null,
    sub: (other?.innerText ?? "").trim(),
  };
});
await page.screenshot({ path: OUT + "r19-capture-empty.png" });

check("K1 进到音频截取", nav, `nav=${nav}`);
check("K2 空态主键=加入文件", s.text === "加入文件", JSON.stringify(s));
check("K3 空态主键无加号", s.svgs === 0, `svgs=${s.svgs}`);
console.log(fails.length ? `FAIL ${fails.length} 条：${fails.join(" / ")}` : "PASS 全部断言通过，截图 r19-capture-empty.png");
await b.close();
