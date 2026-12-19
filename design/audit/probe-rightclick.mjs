import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
const OUT = "C:/Users/Tyler Zhang/AppData/Local/Temp/sums152/audit";
const PS = "D:/Users/Tyler Zhang/Documents/Trae-CN/Transmutio/transmutio/design/audit/shot-window.ps1";
const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = (await b.contexts())[0].pages()[0];
await page.waitForTimeout(400);

const probe = () =>
  page.evaluate(() => {
    const nodes = document.querySelectorAll("*").length;
    const menus = [...document.querySelectorAll("[role=menu], [role=menuitem], .menu, .ctxmenu, .ctx-menu")];
    return {
      nodes,
      menus: menus.length,
      menuText: menus.length ? menus.map((m) => m.innerText.replace(/\s+/g, " ").slice(0, 80)) : [],
      active: document.activeElement ? document.activeElement.tagName + "." + document.activeElement.className : null,
    };
  });

const geo = await page.evaluate(() => {
    const el = document.querySelector(".ps");
    const r = el ? el.getBoundingClientRect() : null;
    const win = { sx: window.screenX, sy: window.screenY, ow: window.outerWidth, oh: window.outerHeight, iw: window.innerWidth, ih: window.innerHeight, dpr: devicePixelRatio };
    return { chip: r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), name: el.innerText } : null, win };
});

console.log("chip:", JSON.stringify(geo.chip), "\nwin:", JSON.stringify(geo.win));

const before = await probe();

// 1) 右键一个预设 chip
await page.mouse.click(geo.chip.x, geo.chip.y, { button: "right" });
await page.waitForTimeout(600);
const afterChip = await probe();
try {
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", PS, `${OUT}/rc-chip.png`], { stdio: "ignore" });
} catch (e) {
  console.log("抓屏失败:", e.message);
}

// 关掉可能存在的菜单：按 Esc + 点别处
await page.keyboard.press("Escape");
await page.mouse.click(geo.chip.x, geo.chip.y, { button: "left" });
await page.waitForTimeout(500);

// 2) 右键主区空白处
const blank = await page.evaluate(() => {
  const el = document.querySelector(".stage, .main, .body .content, main");
  const r = el ? el.getBoundingClientRect() : { x: 400, y: 400, width: 400, height: 400 };
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
});
await page.mouse.click(blank.x, blank.y, { button: "right" });
await page.waitForTimeout(600);
const afterBlank = await probe();
try {
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", PS, `${OUT}/rc-blank.png`], { stdio: "ignore" });
} catch (e) {
  console.log("抓屏失败:", e.message);
}

console.log(JSON.stringify({ before, afterChip, afterBlank }, null, 2));
await b.close();
process.exit(0);
