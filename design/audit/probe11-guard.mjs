/**
 * 第十轮断言（U-24 数字输入守卫 + 自建预设重命名）。
 * 全部走真实鼠标/键盘事件（CDP 连实机包），不注入 React 内部状态。
 */
import { chromium } from "playwright-core";

const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
};

async function openScreen(page, group, method) {
  await page.evaluate((g) => {
    const el = [...document.querySelectorAll("button.grow")].find((e) => e.innerText.trim() === g);
    if (el) el.click();
  }, group);
  await page.waitForTimeout(260);
  await page.evaluate((m) => {
    const el = [...document.querySelectorAll("button.side-method")].find((e) => e.innerText.trim() === m);
    if (el) el.click();
  }, method);
  await page.waitForTimeout(620);
}

async function pointIn(page, selector, fx, fy, last = false) {
  return page.evaluate(
    ({ selector, fx, fy, last }) => {
      const all = [...document.querySelectorAll(selector)];
      const el = last ? all[all.length - 1] : all[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * fx), y: Math.round(r.top + r.height * fy) };
    },
    { selector, fx, fy, last },
  );
}

async function rightClick(page, selector, fx, fy, last = false) {
  const pt = await pointIn(page, selector, fx, fy, last);
  if (!pt) return null;
  await page.mouse.click(pt.x, pt.y, { button: "right" });
  await page.waitForTimeout(220);
  return pt;
}

const menuState = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].map((el) => ({
      label: (el.querySelector(".ctx-label")?.textContent || "").trim(),
      disabled: el.classList.contains("disabled"),
    })),
  );

const clickMenu = async (page, label) => {
  const ok = await page.evaluate((label) => {
    const el = [...document.querySelectorAll('.ctx-panel[data-depth="0"] .ctx-item')].find(
      (e) => (e.querySelector(".ctx-label")?.textContent || "").trim() === label,
    );
    if (!el) return false;
    el.click();
    return true;
  }, label);
  await page.waitForTimeout(320);
  return ok;
};

/** 把焦点放进第 n 个 .field 里的 number 输入（按 label 文案找更稳）。 */
async function focusNumberField(page, labelText) {
  return page.evaluate((labelText) => {
    const field = [...document.querySelectorAll(".inspector .field")].find((f) => {
      const label = f.querySelector("label");
      return (label?.childNodes[0]?.textContent || "").trim().startsWith(labelText);
    });
    const input = field?.querySelector('input[type="number"]');
    if (!input) return null;
    input.focus();
    return {
      min: input.min,
      max: input.max,
      value: input.value,
      ariaLabel: input.getAttribute("aria-label"),
    };
  }, labelText);
}

const numState = (page, labelText) =>
  page.evaluate((labelText) => {
    const field = [...document.querySelectorAll(".inspector .field")].find((f) => {
      const label = f.querySelector("label");
      return (label?.childNodes[0]?.textContent || "").trim().startsWith(labelText);
    });
    const input = field?.querySelector('input[type="number"]');
    if (!input) return null;
    // 告警色从 token 现算，不在探针里写死 RGB（换皮肤/换主题也不会误判）
    const probe = document.createElement("span");
    probe.style.color = "var(--ds-color-danger)";
    probe.style.display = "none";
    document.body.appendChild(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return {
      value: input.value,
      invalid: input.getAttribute("aria-invalid"),
      dataInvalid: input.dataset.numInvalid ?? null,
      borderColor: getComputedStyle(input).borderTopColor,
      dangerColor: danger,
      title: input.title,
      shadow: getComputedStyle(input).boxShadow,
    };
  }, labelText);

const toastText = (page) =>
  page.evaluate(() => [...document.querySelectorAll(".toast, .toasts > *")].map((el) => el.innerText.trim()).join(" | "));

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.waitForTimeout(400);

// ---------- U-24：越界即标、失焦夹回 ----------
await openScreen(page, "视频", "图片序列转视频");
await page.waitForTimeout(300);

const fpsField = await focusNumberField(page, "帧率");
check("找到帧率数字输入", fpsField && fpsField.max === "60", JSON.stringify(fpsField));

await page.keyboard.press("Control+KeyA");
await page.keyboard.type("999");
await page.waitForTimeout(240);
const fpsBad = await numState(page, "帧率");
check("填 999 时标 aria-invalid", fpsBad?.invalid === "true" && fpsBad?.dataInvalid === "1", JSON.stringify(fpsBad));
check(
  "越界时边框转告警色",
  fpsBad?.borderColor === fpsBad?.dangerColor && !!fpsBad?.dangerColor,
  `border=${fpsBad?.borderColor} danger=${fpsBad?.dangerColor}`,
);
check("越界时 title 说明允许范围", (fpsBad?.title || "").includes("只能填 1–60"), fpsBad?.title);
await page.screenshot({ path: `${OUT}/r11-num-invalid.png` });

await page.mouse.click(700, 60); // 失焦
await page.waitForTimeout(420);
const fpsFixed = await numState(page, "帧率");
check("失焦后夹回上限 60", fpsFixed?.value === "60", JSON.stringify(fpsFixed));
check("夹回后清掉 aria-invalid", fpsFixed?.invalid === null, fpsFixed?.invalid);
const toast1 = await toastText(page);
check("夹回时给 toast 说明", toast1.includes("只能填 1–60") && toast1.includes("60"), toast1);

// 只有下限的字段：先把「尺寸统一」切到自定义，宽/高才出现
await page.evaluate(() => {
  const field = [...document.querySelectorAll(".inspector .field")].find((f) =>
    (f.querySelector("label")?.childNodes[0]?.textContent || "").trim().startsWith("尺寸统一"),
  );
  const btn = [...(field?.querySelectorAll("button") ?? [])].find((b) => b.innerText.trim() === "自定义");
  btn?.click();
});
await page.waitForTimeout(320);
const widthField = await focusNumberField(page, "宽");
if (widthField) {
  await page.keyboard.press("Control+KeyA");
  await page.keyboard.type("0");
  await page.waitForTimeout(200);
  const wBad = await numState(page, "宽");
  check("宽填 0 时标 aria-invalid", wBad?.invalid === "true", JSON.stringify(wBad));
  await page.mouse.click(700, 60);
  await page.waitForTimeout(380);
  const wFixed = await numState(page, "宽");
  check("宽失焦后夹回下限 1", wFixed?.value === "1", JSON.stringify(wFixed));
} else {
  check("找到宽度数字输入", false, "没有宽度字段");
}

// 范围内的值不该被当成越界
await focusNumberField(page, "帧率");
await page.keyboard.press("Control+KeyA");
await page.keyboard.type("30");
await page.waitForTimeout(200);
const fpsOk = await numState(page, "帧率");
check("范围内的值不标红", fpsOk?.invalid === null && fpsOk?.value === "30", JSON.stringify(fpsOk));
await page.mouse.click(700, 60);
await page.waitForTimeout(260);

// ---------- 自建预设重命名 ----------
await openScreen(page, "视频", "视频转码");
await page.waitForTimeout(400);
const presetsBase = await page.evaluate(() => document.querySelectorAll(".ps").length);

await rightClick(page, ".inspector", 0.012, 0.5);
const saved = await clickMenu(page, "把当前参数存为预设");
const presetsAfter = await page.evaluate(() => document.querySelectorAll(".ps").length);
check("存为预设成功", saved && presetsAfter === presetsBase + 1, `base=${presetsBase} after=${presetsAfter}`);

// chip 右键：自建有「重命名…」
await rightClick(page, ".ps", 0.4, 0.5, true);
const chipMenu = await menuState(page);
const chipLabels = chipMenu.map((m) => m.label);
check("自建 chip 右键含「重命名…」", chipLabels.includes("重命名…"), chipLabels.join("|"));
check("自建 chip 右键含「删除这个预设」", chipLabels.includes("删除这个预设"), chipLabels.join("|"));
await page.screenshot({ path: `${OUT}/r11-rename-menu.png` });

await clickMenu(page, "重命名…");
const editState = await page.evaluate(() => {
  const input = document.querySelector(".ps-edit");
  if (!input) return null;
  return { value: input.value, maxLength: input.maxLength, focused: document.activeElement === input };
});
check("进改名态且值就是原名", editState?.value === "自定义 1", JSON.stringify(editState));
check("改名输入已拿到焦点", editState?.focused === true, JSON.stringify(editState));
check("改名长度上限 12", editState?.maxLength === 12, JSON.stringify(editState));

// 空名拒绝
await page.keyboard.press("Control+KeyA");
await page.keyboard.press("Backspace");
await page.keyboard.press("Enter");
await page.waitForTimeout(260);
const emptyErr = await page.evaluate(() => ({
  still: !!document.querySelector(".ps-edit"),
  hint: document.querySelector(".ph")?.innerText.trim() || "",
  bad: document.querySelector(".ph")?.classList.contains("bad") === true,
  invalid: document.querySelector(".ps-edit")?.getAttribute("aria-invalid"),
}));
check("空名被拒且不退出编辑", emptyErr.still && emptyErr.hint.includes("名字不能为空"), JSON.stringify(emptyErr));
check("错误文案用告警色", emptyErr.bad && emptyErr.invalid === "true", JSON.stringify(emptyErr));
await page.screenshot({ path: `${OUT}/r11-rename-error.png` });

// 与内置同名拒绝
await page.keyboard.type("通用分发");
await page.keyboard.press("Enter");
await page.waitForTimeout(260);
const dupErr = await page.evaluate(() => document.querySelector(".ph")?.innerText.trim() || "");
check("与内置同名被拒", dupErr.includes("已有同名预设「通用分发」"), dupErr);

// 正常改名
await page.keyboard.press("Control+KeyA");
await page.keyboard.type("我的分发");
await page.keyboard.press("Enter");
await page.waitForTimeout(360);
const renamed = await page.evaluate(() => ({
  edit: !!document.querySelector(".ps-edit"),
  names: [...document.querySelectorAll(".ps .pn")].map((el) => el.innerText.trim()),
  hint: document.querySelector(".ph")?.innerText.trim() || "",
}));
check("改名落地：chip 显示新名", !renamed.edit && renamed.names.includes("我的分发"), JSON.stringify(renamed.names));
check("改名后说明行回到预设理由", !renamed.hint.includes("回车保存"), renamed.hint);
const toast2 = await toastText(page);
check("改名后 toast 提示", toast2.includes("预设已改名为「我的分发」"), toast2);
await page.screenshot({ path: `${OUT}/r11-rename-done.png` });

// 参数栏右键：自建生效时出现「重命名当前预设…」
await rightClick(page, ".inspector", 0.012, 0.5);
const inspLabels = (await menuState(page)).map((m) => m.label);
check("参数栏右键含「重命名当前预设…」", inspLabels.includes("重命名当前预设…"), inspLabels.join("|"));
check("参数栏右键含「删除当前预设」", inspLabels.includes("删除当前预设"), inspLabels.join("|"));
await clickMenu(page, "重命名当前预设…");
const inspEdit = await page.evaluate(() => {
  const input = document.querySelector(".ps-edit");
  return input ? input.value : null;
});
check("参数栏入口也能进改名态", inspEdit === "我的分发", String(inspEdit));
await page.keyboard.press("Escape");
await page.waitForTimeout(260);
const afterEsc = await page.evaluate(() => ({
  edit: !!document.querySelector(".ps-edit"),
  names: [...document.querySelectorAll(".ps .pn")].map((el) => el.innerText.trim()),
}));
check("Esc 取消不改名", !afterEsc.edit && afterEsc.names.includes("我的分发"), JSON.stringify(afterEsc.names));

// F2 也能改名
const chipPt = await pointIn(page, ".ps-cell.custom .ps", 0.4, 0.5);
await page.mouse.click(chipPt.x, chipPt.y);
await page.waitForTimeout(240);
await page.keyboard.press("F2");
await page.waitForTimeout(260);
const f2State = await page.evaluate(() => document.querySelector(".ps-edit")?.value ?? null);
check("选中后 F2 进改名", f2State === "我的分发", String(f2State));
await page.keyboard.press("Escape");
await page.waitForTimeout(220);

// 内置预设不给改名
await rightClick(page, ".ps", 0.4, 0.5);
const builtinMenu = (await menuState(page)).map((m) => m.label);
check("内置预设不给「重命名」", !builtinMenu.includes("重命名…"), builtinMenu.join("|"));
await page.keyboard.press("Escape");
await page.waitForTimeout(180);

// 清场：删掉测试预设
await page.evaluate(() => {
  const cell = document.querySelector(".ps-cell.custom");
  cell?.querySelector(".psrm")?.click();
});
await page.waitForTimeout(320);
const cleaned = await page.evaluate(() => document.querySelectorAll(".ps").length);
check("收尾删掉测试预设", cleaned === presetsBase, `base=${presetsBase} now=${cleaned}`);

const bad = results.filter((r) => !r.ok);
console.log(JSON.stringify({ total: results.length, pass: results.length - bad.length, fail: bad.length, results }, null, 1));
await b.close();
process.exit(0);
