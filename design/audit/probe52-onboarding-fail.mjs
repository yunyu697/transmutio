import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";

/* 引导页失败路径取证（U-124 / U-125）：
   1) 下载失败：原因必须出现在第一步里，按钮恢复可点；
   2) 选了不合法 ffmpeg：拒绝理由出现在第三步里，落位按钮禁点且不自称「校验通过」。

   起包前提（隔离成「没有 FFmpeg 的新机」）：
     LOCALAPPDATA / APPDATA → 空目录；PATH 只留 system32；HTTPS_PROXY / HTTP_PROXY → http://127.0.0.1:9（死端口）
   注：窗口内打桩 plugin:dialog 行不通——Tauri 的 window.__TAURI_INTERNALS__ 与 invoke 都是不可重定义的属性
   （writable=false / configurable=false），所以这里改走真实系统对话框：用 Win32 消息往文件名框写路径再点「打开」，
   全程不抢前台（dialog 随窗口在屏幕外）。
*/
const PS = "C:\\Users\\Tyler Zhang\\AppData\\Local\\Doubao\\User Data\\sandbox_runtime\\bases\\443d029cf52a32ab98529bf54f395ce1\\pwsh\\pwsh.exe";
const REPO = "D:\\Users\\Tyler Zhang\\Documents\\Trae-CN\\Transmutio\\transmutio";

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
const out = [];
const add = (name, ok, detail) => out.push({ name, ok, detail });

await page.waitForSelector(".setup", { timeout: 15000 });
add("引导页接管", (await page.locator(".setup-head h1").innerText()).includes("FFmpeg"), await page.locator(".setup-head h1").innerText());

/* ---- 路径 1：下载失败 ---- */
const dlBtn = page.locator(".setup-steps > li:nth-child(1) .setup-row button").first();
const label = (await dlBtn.innerText()).trim();
await dlBtn.click();
const dlNote = page.locator(".setup-steps > li:nth-child(1) .note.danger").first();
await dlNote.waitFor({ timeout: 180000 });
await page.waitForTimeout(600);
const dlText = (await dlNote.innerText()).replace(/\s+/g, " ").trim();
add("下载失败：第一步内给出可读原因", dlText.length >= 8 && !/undefined|null/.test(dlText), dlText);
add(
  "下载失败：原因挨着下载按钮（不是卡片底部）",
  (await page.locator(".setup-card > .note.danger").count()) === 0,
  "setup-card 直挂 .note.danger = 0",
);
const afterLabel = (await dlBtn.innerText()).trim();
add("下载失败：按钮恢复可点", !/下载中/.test(afterLabel) && (await dlBtn.isEnabled()), `${label} → ${afterLabel}`);
await page.screenshot({ path: "samples/setup185-dlfail.png", fullPage: true });

/* ---- 路径 2：选了不合法 ffmpeg（真实系统对话框，Win32 消息填路径） ---- */
await page.locator(".setup-steps > li:nth-child(3) .setup-row button").first().click();
await page.waitForFunction(
  () => document.querySelectorAll(".setup-steps > li:nth-child(3) .setup-row button").length > 0,
  undefined,
  { timeout: 10000 },
);
await page.waitForTimeout(1200); // 等对话框真的建出来
const filled = execFileSync(PS, ["-NoProfile", "-File", `${REPO}\\design\\audit\\fill-dialog.ps1`], {
  encoding: "utf8",
  env: { ...process.env, DLGPATH: "C:\\Windows\\System32\\cmd.exe" },
});
add("不合法 ffmpeg：对话框填路径并确认", /对话框已关闭: True/.test(filled), filled.replace(/\s+/g, " ").slice(0, 160));

const li3 = page.locator(".setup-steps > li:nth-child(3)");
const pickNote = li3.locator(".note.danger").first();
await pickNote.waitFor({ timeout: 90000 });
const pickText = (await pickNote.innerText()).replace(/\s+/g, " ").trim();
add("不合法 ffmpeg：第三步内给出拒绝理由", /GPL|LGPL|nonfree|不存在|无法/.test(pickText), pickText);
add(
  "不合法 ffmpeg：拒绝理由没跑到卡片底部",
  (await page.locator(".setup-card > .note.danger").count()) === 0,
  "setup-card 直挂 .note.danger = 0",
);
const installBtn = page.locator(".setup-inspect button").filter({ hasText: /落位|不可落位/ });
const btnCount = await installBtn.count();
const btnLabel = btnCount ? (await installBtn.first().innerText()).trim() : "(不渲染)";
add(
  "不合法 ffmpeg：落位按钮禁点",
  btnCount === 0 || (await installBtn.first().isDisabled()),
  btnCount ? `disabled=${await installBtn.first().isDisabled()}` : "不渲染落位按钮",
);
add("不合法 ffmpeg：按钮不自称校验通过", btnLabel === "不可落位", `label=${btnLabel}`);
await page.screenshot({ path: "samples/setup185-badff.png", fullPage: true });
// fullPage 截不到滚动容器里的下半截，另出一张「第三步整块」的元素图：拒绝理由 + 落位按钮同框。
await li3.scrollIntoViewIfNeeded();
await page.locator(".setup-steps > li:nth-child(3)").screenshot({ path: "samples/setup185-badff-step.png" });

const fails = out.filter((r) => !r.ok).length;
for (const r of out) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  |  ${r.detail}`);
console.log(`\n${out.length - fails}/${out.length} PASS`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
