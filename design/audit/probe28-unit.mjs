/**
 * 探针 28：同一个量的单位与精度只有一处定义（U-87）。
 *
 * 断言方式：不按组件写死期望串，而是把这几屏里所有「带单位的数字」抓出来，
 * 按三条判据逐个验：
 *   ① 像素总量（MP）一律两位小数 —— 表头汇总与行明细同精度
 *   ② 相对比例（%）最多一位小数，且不出现尾随 `.0`
 *   ③ 体积（B / KB / MB）只由 formatBytes 产出：B 取整、KB 以上一位小数
 * 再加一条口径断言：压缩卡表头与行说同一件事（较原体积的变化），不是「原体积的 62%」对「-38%」。
 *
 * 用法：node design/audit/probe28-unit.mjs <wide.png> <small.png>
 *      MUTATE=1 反证：把一个 MP 改成一位、一个 % 改成 .0，两条必须红。
 */
import { chromium } from "playwright-core";

const [widePath, smallPath] = process.argv.slice(2);
if (!widePath || !smallPath) {
  console.error("用法：node probe28-unit.mjs <wide.png> <small.png>");
  process.exit(2);
}

let bad = 0;
const check = (name, ok, detail = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  —  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(900);

async function openPanel() {
  if (await page.locator(".ibtn[title=\"显示侧栏\"]").count()) await page.locator(".ibtn[title=\"显示侧栏\"]").first().click();
  await page.waitForTimeout(200);
  await page.locator("button.grow", { hasText: "图片" }).first().click();
  await page.waitForTimeout(200);
}

async function goMethod(name) {
  const btn = page.locator("button.side-method", { hasText: name }).first();
  await btn.click();
  await page.waitForTimeout(320);
}

async function drop(paths) {
  await page.evaluate(async (ps) => {
    const el = document.querySelector(".wb-stage") ?? document.body;
    const r = el.getBoundingClientRect();
    await window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "tauri://drag-drop",
      payload: { type: "drop", paths: ps, position: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } },
    });
  }, paths);
  await page.waitForTimeout(700);
}

const stage = async () =>
  page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    return root.innerText;
  });

/** 受控数字输入：按 `.field` 首行标签定位，走原生 setter 才能触发 React。 */
async function setField(label, value) {
  await page.evaluate(
    ({ label, value }) => {
      const field = [...document.querySelectorAll(".field")].find((f) => f.innerText.split("\n")[0].startsWith(label));
      const input = field?.querySelector("input");
      if (!input) throw new Error(`没有字段：${label}`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.blur();
    },
    { label, value },
  );
  await page.waitForTimeout(260);
}

const MP = /(\d+(?:\.\d+)?)\s*MP/g;const PCT = /[+-]?\d+(?:\.\d+)?%/g;
const BYTES = /(\d+(?:\.\d+)?)\s*(B|KB|MB|GB)\b/g;

function scan(label, text) {
  const mps = [...text.matchAll(MP)].map((m) => m[1]);
  const pcts = [...text.matchAll(PCT)].map((m) => m[0]);
  const bytes = [...text.matchAll(BYTES)].map((m) => `${m[1]} ${m[2]}`);

  const mpBad = mps.filter((v) => !/^\d+\.\d{2}$/.test(v));
  check(`${label}：MP 一律两位小数`, mpBad.length === 0, `MP=[${mps.join(", ")}] 越界=[${mpBad.join(", ")}]`);

  const pctBad = pcts.filter((v) => {
    const num = v.replace("%", "").replace(/^[+-]/, "");
    if (!/^\d+(?:\.\d+)?$/.test(num)) return false;
    const [int] = num.split(".");
    const dec = num.split(".")[1] ?? "";
    return dec.length > 1 || (dec.length === 1 && dec === "0");
  });
  check(`${label}：% 最多一位小数且无尾随 .0`, pctBad.length === 0, `%=[${pcts.join(", ")}] 越界=[${pctBad.join(", ")}]`);

  const byteBad = bytes.filter((v) => {
    const [num, unit] = v.split(" ");
    return unit === "B" ? num.includes(".") : (num.split(".")[1] ?? "").length !== 1;
  });
  check(`${label}：体积 B 取整、KB 以上一位小数`, byteBad.length === 0, `体积=[${bytes.join(", ")}] 越界=[${byteBad.join(", ")}]`);
  return { text, mps, pcts, bytes };
}

await openPanel();
await goMethod("图片批量缩放");
await drop([widePath, smallPath]);
const resize = await stage();
scan("缩放", resize);
check("缩放：表头「总像素」用 MP 且与行同精度", /总像素 \d+\.\d{2} MP/.test(resize), resize.split("\n")[0] ?? "");

await goMethod("图片压缩");
await drop([widePath, smallPath]);
const cb = await stage();
scan("压缩", cb);
check("压缩：不再出现「原体积的 N%」这种反口径", !/原体积的/.test(cb), "");
check("压缩：说变化时带符号", !/较原体积/.test(cb) || /较原体积 [+-]\d/.test(cb), "");

await goMethod("图片裁剪");
await drop([widePath, smallPath]);
// 默认「自定义矩形」起点 1500 会两张全越界，越界态不显示保留面积：先把窗挪回画面内
await setField("起点 X", 0);
await setField("起点 Y", 0);
await setField("宽", 160);
await setField("高", 120);
const crop = await stage();
scan("裁剪", crop);
check("裁剪：表头保留面积与行内百分比同精度（都有小数）", /保留面积 \d+\.\d%–\d+(?:\.\d)?%/.test(crop) && /（\d+\.\d%）/.test(crop), crop.split("\n").slice(0,3).join(" | "));

await goMethod("图片加水印");
await drop([widePath, smallPath]);
const wm = await stage();
scan("水印", wm);

if (process.env.MUTATE) {
  // 反证：把两处精度改坏，上面两条判据必须红
  await goMethod("图片批量缩放");
  await drop([widePath, smallPath]);
  const mpHack = await page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (/\d+\.\d{2} MP/.test(n.nodeValue ?? "")) {
        n.nodeValue = n.nodeValue.replace(/(\d+)\.(\d)(\d) MP/, "$1.$2 MP");
        return "mp-ok";
      }
    }
    return "no-mp";
  });
  const t1 = await stage();
  const badMp = [...t1.matchAll(MP)].map((m) => m[1]).filter((v) => !/^\d+\.\d{2}$/.test(v));
  check("反证：MP 被改成一位小数必须红", badMp.length > 0, `[mutate] ${mpHack} 越界=[${badMp.join(", ")}]`);

  await goMethod("图片加水印");
  await drop([widePath, smallPath]);
  const pctHack = await page.evaluate(() => {
    const root = document.querySelector(".wb-stage") ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (/（短边 \d+(?:\.\d+)?%）/.test(n.nodeValue ?? "")) {
        n.nodeValue = n.nodeValue.replace(/(（短边 \d+(?:\.\d+)?)%）/, "$1.0%）");
        return "pct-ok";
      }
    }
    return "no-pct";
  });
  const t2 = await stage();
  const badPct = [...t2.matchAll(PCT)].map((m) => m[0]).filter((v) => /\.0%$/.test(v));
  check("反证：% 出现尾随 .0 必须红", badPct.length > 0, `[mutate] ${pctHack} 越界=[${badPct.join(", ")}]`);
}
console.log(bad === 0 ? "全部通过" : `${bad} 条失败`);
await b.close();
process.exit(bad ? 1 : 0);
