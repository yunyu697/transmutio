/* P-108/109/110 机侧取证：图片转 HEIC 真实编码；间距只有标准/紧凑两档且与配色/明暗无关；
 * 默认配色卡排第一、名称不再写「HIG 官方」。
 *
 * 断言：
 *   S1 设置-外观：五张配色卡，第一张名称「默认」；有「紧凑模式」关闭/开启控件
 *   S2 标准间距基准：记录 --ds-space-role-field / --ds-space-5、正文字号、控件高与设置面板几何
 *   S3 切四套配色：上述间距令牌与字号/几何逐字段等于 S2（配色只换色，不改间距）
 *   S4 切回默认 + 明暗浅/深/跟随系统（含模拟系统明暗预处理切换）：间距令牌/字号/几何仍等于 S2
 *   S5 紧凑模式开启：令牌收窄（field 12→8、space-5 12→8），字号/控件高不变；关闭后回到 S2
 *   H1 图片转 HEIC：拖入样本 PNG，预览卡出现、按钮「开始转 HEIC」
 *   H2 点开始：真实产出 .heic（ftyp 签名 + 可被系统/ffprobe 读），结果条 1/1 成功
 * 用法（实机包由 launch-behind.ps1 起在 9222）：
 *   node design/audit/probe108-heic-spacing.mjs [--shot <png>] [--shot-settings <png>] [--shot-compact <png>]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SHOT = argOf("--shot");
const SHOT_SETTINGS = argOf("--shot-settings");
const SHOT_COMPACT = argOf("--shot-compact");
const SHOT_FOLLOW = argOf("--shot-follow");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../../samples/image/中文 图片.png");
const FFPROBE = path.join(process.env.APPDATA || "", "app.transmutio.desktop", "tools", "ffmpeg-n9.1-latest", "ffprobe.exe");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "transmutio-p108-"));
const input = path.join(tmp, "heic-样本.png");
fs.copyFileSync(SRC, input);
const expectOut = path.join(tmp, "heic-样本.heic");

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);
const hasInternals = await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__));
if (!hasInternals) {
  console.error("页面里没有 __TAURI_INTERNALS__");
  await b.close();
  process.exit(2);
}
// 从干净设置开始：默认配色、深色、标准间距
await page.evaluate(() => {
  const raw = localStorage.getItem("transmutio:settings");
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    parsed.data = { ...(parsed.data || {}), brightness: "dark", palette: "graphite", skin: "hig", compactMode: false };
    localStorage.setItem("transmutio:settings", JSON.stringify(parsed));
  } catch {}
});
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
await page.evaluate(() => { document.querySelector('.ibtn[title="显示侧栏"]')?.click(); });
await page.waitForTimeout(300);

const fails = [];
const expect = (ok, message) => {
  if (!ok) fails.push(message);
};

// 打开设置-外观
await page.locator('button[title="设置"]').first().click();
await page.waitForSelector(".settings-modal", { timeout: 8000 });
await page.waitForTimeout(300);
await page.locator('.settings-nav [role="tab"]').filter({ hasText: "外观与语言" }).click();
await page.waitForTimeout(200);

const cards = await page.$$eval(".settings-pane-body .palette", (els) =>
  els.map((el) => el.querySelector(".meta b")?.textContent?.trim() || ""),
);
expect(cards.length === 5, `配色卡数量应为 5，实际 ${cards.length}（${cards.join("/")}）`);
expect(cards[0] === "默认", `第一张配色卡应为「默认」，实际「${cards[0]}」`);
expect(!cards.some((n) => /HIG/.test(n)), `配色卡仍有旧名：${cards.join("/")}`);
expect(await page.locator(".settings-pane-body", { hasText: "紧凑模式" }).count() > 0, "外观页没有「紧凑模式」选项");

const measure = () =>
  page.evaluate(() => {
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const body = document.querySelector(".settings-pane-body");
    const firstField = body?.querySelector(".field");
    const bcs = body ? getComputedStyle(body) : null;
    const fcs = firstField ? getComputedStyle(firstField) : null;
    const rect = (el) => (el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null);
    const rect4 = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
    };
    const layout = {
      modal: rect4(document.querySelector(".settings-modal")),
      body: rect4(body),
      scroll: body ? [body.scrollHeight, body.clientHeight, body.scrollWidth, body.clientWidth] : null,
      secs: body ? [...body.querySelectorAll(".settings-sec")].map(rect4) : [],
      fields: body
        ? [...body.querySelectorAll(".settings-sec .field")].map((el) => [
            el.querySelector("label")?.firstChild?.textContent?.trim() || "",
            ...rect4(el),
          ])
        : [],
    };
    return {
      skin: root.getAttribute("data-skin"),
      palette: root.getAttribute("data-palette"),
      theme: root.getAttribute("data-theme"),
      density: root.getAttribute("data-density"),
      spaceRoleField: cs.getPropertyValue("--ds-space-role-field").trim(),
      spaceRoleBlock: cs.getPropertyValue("--ds-space-role-block").trim(),
      space5: cs.getPropertyValue("--ds-space-5").trim(),
      space6: cs.getPropertyValue("--ds-space-6").trim(),
      bodyFont: cs.fontSize,
      bodyLine: cs.lineHeight,
      controlH: cs.getPropertyValue("--ds-control-h-md").trim(),
      rowH: cs.getPropertyValue("--ds-row-h-lg").trim(),
      panePad: bcs?.paddingTop + "/" + bcs?.paddingLeft,
      fieldGap: fcs?.marginBottom,
      modal: rect(document.querySelector(".settings-modal")),
      aside: document.querySelector(".field-aside")?.textContent?.trim() ?? "",
      layout,
    };
  });
const layoutDiff = (a, b) => {
  const diffs = [];
  for (const key of ["modal", "body", "scroll", "secs", "fields"]) {
    if (JSON.stringify(a.layout[key]) !== JSON.stringify(b.layout[key])) {
      diffs.push(`${key}:${JSON.stringify(a.layout[key])}→${JSON.stringify(b.layout[key])}`);
    }
  }
  return diffs;
};

const clickSeg = async (label) => {
  const btn = page.locator(".settings-pane-body .segmented button").filter({ hasText: new RegExp(`^${label}$`) }).first();
  await btn.click();
  await page.waitForTimeout(250);
};
const clickCard = async (label) => {
  await page.locator(".settings-pane-body .palette").filter({ hasText: new RegExp(`^${label}`) }).first().click();
  await page.waitForTimeout(250);
};

const base = await measure();
expect(base.skin === "hig" && base.density === "normal", `起点应为默认配色+标准间距（skin=${base.skin} density=${base.density}）`);
expect(base.spaceRoleField === "12px" && base.space5 === "12px", `标准间距令牌异常：field=${base.spaceRoleField} space5=${base.space5}`);
expect(base.aside === "", `非跟随系统时标签行右侧不应出现解析结果，实际「${base.aside}」`);
if (SHOT_SETTINGS) await page.screenshot({ path: SHOT_SETTINGS });

// 四套配色逐个切：令牌、字号、控件高、面板几何都不许变
for (const name of ["石墨", "深海", "暖砂", "苔原"]) {
  await clickCard(name);
  const m = await measure();
  const same = ["spaceRoleField", "spaceRoleBlock", "space5", "space6", "bodyFont", "bodyLine", "controlH", "rowH", "panePad", "fieldGap"]
    .filter((k) => m[k] !== base[k])
    .map((k) => `${k}=${m[k]}≠${base[k]}`);
  expect(same.length === 0, `切到「${name}」后间距/字号变了：${same.join("，")}`);
  const diffs = layoutDiff(base, m);
  expect(diffs.length === 0, `切到「${name}」后设置弹窗几何变了：${diffs.join("；")}`);
  expect(m.skin === "brand", `切到「${name}」后 skin 应 brand，实际 ${m.skin}`);
}
await clickCard("默认");

// 明暗浅/深/跟随系统（含模拟系统偏好切换）间距不许变
for (const [label, scheme] of [["浅色", "light"], ["深色", "dark"], ["跟随系统", "light"], ["跟随系统", "dark"]]) {
  await clickSeg(label);
  if (label === "跟随系统") {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
  }
  const m = await measure();
  const same = ["spaceRoleField", "spaceRoleBlock", "space5", "space6", "bodyFont", "bodyLine", "controlH", "rowH", "panePad", "fieldGap"]
    .filter((k) => m[k] !== base[k])
    .map((k) => `${k}=${m[k]}≠${base[k]}`);
  expect(same.length === 0, `明暗「${label}/${scheme}」下间距/字号变了：${same.join("，")}`);
  const diffs = layoutDiff(base, m);
  expect(diffs.length === 0, `明暗「${label}/${scheme}」下设置弹窗几何变了：${diffs.join("；")}`);
  if (label === "跟随系统") {
    expect(m.aside === `当前解析：${scheme === "dark" ? "深色" : "浅色"}（系统偏好）`, `跟随系统解析结果应显示在标签行右侧，实际「${m.aside}」`);
    if (SHOT_FOLLOW && scheme === "light") await page.screenshot({ path: SHOT_FOLLOW });
  } else {
    expect(m.aside === "", `非跟随系统（${label}）时不应显示解析结果，实际「${m.aside}」`);
  }
}
await clickSeg("深色");
await page.emulateMedia({ colorScheme: null });

// 紧凑模式开/关
await clickSeg("开启");
const compact = await measure();
expect(compact.density === "compact", `开紧凑后 data-density 应 compact，实际 ${compact.density}`);
expect(compact.spaceRoleField === "8px" && compact.space5 === "8px", `紧凑间距令牌没收窄：field=${compact.spaceRoleField} space5=${compact.space5}`);
expect(compact.bodyFont === base.bodyFont && compact.controlH === base.controlH && compact.rowH === base.rowH, `紧凑模式只应收窄间距，字号/控件高/行高变了：font ${base.bodyFont}→${compact.bodyFont} ctrl ${base.controlH}→${compact.controlH} row ${base.rowH}→${compact.rowH}`);
if (SHOT_COMPACT) await page.screenshot({ path: SHOT_COMPACT });
await clickSeg("关闭");
const back = await measure();
expect(back.density === "normal" && back.spaceRoleField === base.spaceRoleField, `关闭紧凑后没回到标准间距（density=${back.density} field=${back.spaceRoleField}）`);

await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// 图片转 HEIC 真编码
await page.evaluate(() => {
  const group = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim().startsWith("图片"));
  group?.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === "图片转 HEIC");
  el?.click();
});
await page.waitForTimeout(600);
expect((await page.locator(".wb-head h1").first().innerText()).trim() === "图片转 HEIC", "进不到「图片转 HEIC」面板");
const target = await page.evaluate(() => {
  const r = document.querySelector(".wb-main").getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  return { x: (r.left + r.width / 2) * ratio, y: (r.top + r.height / 2) * ratio };
});
await page.evaluate(async ({ paths, position }) => {
  await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop",
    payload: { type: "drop", paths, position },
  });
}, { paths: [input], position: target });
await page.waitForTimeout(2200);
const planText = (await page.locator(".fp.pv-stage").innerText().catch(() => "")).replace(/\s+/g, " ");
expect(/heic-样本\.png/.test(planText) && /HEIC/.test(planText), "拖入后 HEIC 预览卡没显示样本行");
const startBtn = page.locator(".bottombar button.main").first();
expect((await startBtn.innerText()).includes("开始转 HEIC"), `底栏按钮不是「开始转 HEIC」（${await startBtn.innerText()}）`);
await startBtn.click();
await page.waitForTimeout(3500);
const resultText = (await page.locator(".wb-main").innerText()).replace(/\s+/g, " ");
const footerText = (await page.locator(".bottombar").innerText()).replace(/\s+/g, " ");
expect(/OK\s*·/.test(resultText) && /heic-样本\.heic/.test(resultText), `结果条没报 OK 与产物路径：${resultText.slice(-240)}`);
expect(/1\/1\s*成功/.test(footerText), `底栏没报 1/1 成功：${footerText.slice(-160)}`);
expect(fs.existsSync(expectOut), `没有产出 ${expectOut}`);
let heicBytes = 0;
if (fs.existsSync(expectOut)) {
  const data = fs.readFileSync(expectOut);
  heicBytes = data.length;
  expect(data.length > 32 && data.subarray(4, 8).toString("ascii") === "ftyp" && /heic|heix|mif1/.test(data.subarray(8, 28).toString("ascii")), `产物不是合法 HEIC 容器（${data.length} B）`);
  if (fs.existsSync(FFPROBE)) {
    let probed = "";
    try {
      probed = execFileSync(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "default=nw=1", expectOut], { encoding: "utf8" });
    } catch (e) {
      probed = `ERR ${e}`;
    }
    expect(/codec_name=hevc/.test(probed) && /width=/.test(probed), `ffprobe 独立解码失败：${probed.replace(/\s+/g, " ")}`);
  }
}
if (SHOT) await page.screenshot({ path: SHOT });

console.log(`\n${fails.length ? "FAIL" : "PASS"} HEIC + 间距两档 6 段断言 · 失败 ${fails.length}`);
console.log(`  读数：默认卡第一=${cards[0]} · 标准 field=${base.spaceRoleField} space5=${base.space5} · 紧凑 field=${compact.spaceRoleField} space5=${compact.space5} · 字号 ${base.bodyFont} 不变 · HEIC 产物 ${heicBytes} B`);
for (const f of fails) console.log(`  ${f}`);
await b.close();
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {}
process.exit(fails.length ? 1 : 0);
