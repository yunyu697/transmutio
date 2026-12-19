import { chromium } from "playwright-core";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
await page.waitForTimeout(600);

const snap = () =>
  page.evaluate(() => {
    const secs = [...document.querySelectorAll(".inspector .sec")];
    const sec = secs.find((s) => (s.querySelector(".sl")?.innerText ?? "").startsWith("预设")) ?? secs[0] ?? null;
    const chips = [...document.querySelectorAll(".inspector .ps")];
    const store = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("transmutio:scenes:")) store[k] = JSON.parse(localStorage.getItem(k) || "[]").length;
    }
    return {
      label: sec ? (sec.querySelector(".sl")?.innerText ?? "").replace(/\s+/g, "") : null,
      note: sec ? (sec.querySelector(".ph")?.innerText ?? "") : null,
      chips: chips.map((c) => c.innerText.replace(/\s+/g, " ").trim()),
      removeBtns: document.querySelectorAll(".inspector .psrm").length,
      menuOpen: document.querySelectorAll("[data-ff-menu]").length,
      menuText: [...document.querySelectorAll("[data-ff-menu]")].map((m) => m.innerText.replace(/\s+/g, " ").trim()),
      storage: store,
    };
  });

const center = (sel, idx = 0) =>
  page.evaluate(
    ([s, i]) => {
      const el = [...document.querySelectorAll(s)][i];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    },
    [sel, idx],
  );

const rows = [];
rows.push({ step: "初始", ...(await snap()) });

// 1) 点「＋」存一条
await page.click(".addps");
await page.waitForTimeout(500);
rows.push({ step: "点＋后", ...(await snap()) });

// 2) 自建 chip 右键
const custom = await center(".inspector .ps", 99);
const customIdx = await page.evaluate(() =>
  Math.max(0, [...document.querySelectorAll(".inspector .ps")].length - 1),
);
const pos = await center(".inspector .ps", customIdx);
await page.mouse.click(pos.x, pos.y, { button: "right" });
await page.waitForTimeout(400);
rows.push({ step: "自建右键", ...(await snap()) });
await page.screenshot({ path: `${OUT}/preset-menu.png` });

// 3) 点菜单里的「删除这个预设」
await page.evaluate(() => {
  const items = [...document.querySelectorAll("[data-ff-menu] *")].filter((el) => el.children.length === 0);
  const hit = items.find((el) => (el.textContent || "").includes("删除这个预设"));
  const clickable = hit?.closest("[role=menuitem], button, div");
  (clickable || hit)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
});
await page.waitForTimeout(500);
rows.push({ step: "菜单删除后", ...(await snap()) });

// 4) 内置 chip 右键（应提示不可删）
if (!(await page.evaluate(() => document.querySelectorAll("[data-ff-menu]").length))) {
  await page.mouse.click(pos.x, pos.y, { button: "right" });
}
const builtin = await center(".inspector .ps", 0);
await page.mouse.click(builtin.x, builtin.y, { button: "right" });
await page.waitForTimeout(400);
rows.push({ step: "内置右键", ...(await snap()) });
await page.evaluate(() => document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
await page.screenshot({ path: `${OUT}/preset-block.png` });

for (const r of rows) {
  console.log(
    `${r.step.padEnd(12)} label=${r.label} 数量=${r.chips.length} ×=${r.removeBtns} 菜单=${r.menuOpen ? r.menuText.join("|") : "无"} 存储=${JSON.stringify(r.storage)}\n  chips: ${r.chips.join(" / ")}\n  note: ${r.note}`,
  );
}
await b.close();
process.exit(0);
