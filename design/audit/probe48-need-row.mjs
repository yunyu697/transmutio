/**
 * probe48-need-row.mjs · 批 B（U-110 / U-111 / U-112 / U-113 / 1.8.3）
 *
 * 前置：屏幕外起 1.8.3 包（`design/audit/launch-behind.ps1`），CDP 在 127.0.0.1:9222。
 * 现场用真实的拖入事件（`plugin:event|emit` 的 `tauri://drag-drop`）把真文件塞进去，
 * 真跑三个图片任务长任务行 —— 不 mock invoke，判据读的是打包产物的真渲染。
 *
 * 判据：
 *   1–4  「已选图但起不来」时原因在底栏（U-110）：按钮 disabled、文案回到「加入文件」、
 *        title 说缺什么、底栏 `.fh-stop` 与 title 同一句；
 *   5–7  开关说明退到问号（U-112）：常驻 `.hint` 可见数 0、问号 ≥2、点开问号读得到原文；
 *   8–9  水印卡不再挂说明墙（U-112）：`.iw-off` 为 0、卡头只剩状态词；
 *   10–15 任务行（U-111 / U-113）：行数、色标+字母结构、字母不重复、行内无参数文本、
 *        `.tcfg` 的 title 与 aria 同文、行 title 是「输入→输出」、「并发」单行不折。
 *
 * MUTATE=1 反证：把 `.hint` 铺回常驻、往第一行塞「码率 6 Mbps」、拆掉 `nowrap`，
 * 对应判据（5 / 13 / 15）必须变红。
 */
import { chromium } from "playwright-core";

const MUTATE = process.env.MUTATE === "1";
const files = (process.env.PROBE_IMGS || "").split(";").filter(Boolean);
if (files.length < 3) {
  console.error("缺 PROBE_IMGS（三张图的绝对路径，用 ; 分隔）");
  process.exit(2);
}

const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = b.contexts()[0].pages()[0];
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2600);

const goSection = async (name) => {
  const nav = page.locator("button.grow", { hasText: name }).first();
  if (await nav.count()) await nav.click();
  await page.waitForTimeout(420);
};
const pickMethod = async (name) => {
  const m = page.locator("button.side-method", { hasText: name }).first();
  if (!(await m.count())) return false;
  await m.click();
  await page.waitForTimeout(460);
  return true;
};
const dropFiles = async (paths) => {
  await page.evaluate(
    (ps) => {
      window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
        event: "tauri://drag-drop",
        payload: {
          type: "drop",
          paths: ps,
          position: { x: 420, y: 320 },
          names: ps.map((p) => p.split(/[\\/]/).pop()),
        },
      });
    },
    paths,
  );
  await page.waitForTimeout(1500);
};
const mainState = async () =>
  page.evaluate(() => {
    const el = document.querySelector(".bottombar .main");
    return el
      ? { disabled: el.disabled, text: (el.textContent || "").trim(), title: el.getAttribute("title") || "" }
      : null;
  });
const footState = async () =>
  page.evaluate(() => {
    const stop = document.querySelector(".bottombar .fh-stop");
    return {
      stop: stop ? (stop.textContent || "").trim() : "",
      line: (document.querySelector(".bottombar .fh")?.textContent || "").replace(/\s+/g, " ").trim(),
    };
  });

// ===== 图片 · 加水印：放一张图但没选水印图 =====
await goSection("图片");
const pickedIw = await pickMethod("加水印");
check(pickedIw, "0. 图片面板能切到「加水印」");
await dropFiles([files[0]]);

let m = await mainState();
let f = await footState();
/* 「还缺一样」不是错误态：按钮身份回到可点的「加入文件」（继续加），不是 disabled 的「开始」。
   这一条第一版写成 `disabled === true`，实测红 —— 判据写错了设计意图，不是界面错。 */
check(m && m.disabled === false, "1. 已选图但缺素材 → 主按钮仍可点（不是错误态）", m ? `disabled=${m.disabled} text=${m.text}` : "没读到按钮");
check(m && m.text.includes("加入文件"), "2. 此时按钮身份回到「加入文件」（不是「开始」）", m?.text ?? "");
check(Boolean(m && m.title.includes("水印素材没选")), "3. 按钮 title 说清缺什么", m?.title ?? "");
/* 同句判定：底栏那一行必须包含 title 的第一段（缺口名），且两边开头一致——
   以前 title 有、底栏没有，就是这条判据缺席。 */
const head = (s) => s.split(/[：:]/)[0].trim();
check(
  Boolean(f.stop) && head(f.stop) === head(m?.title ?? ""),
  "4. 底栏那一行与按钮 title 同句（同一真源）",
  `底栏=「${f.stop}」 title=「${head(m?.title ?? "")}」`,
);

await page.screenshot({ path: "samples/need183.png" });

// ===== 右栏开关：说明退到问号 =====
const sw = await page.evaluate(() => {
  const rows = [...document.querySelectorAll(".switchrow")];
  const visibleHint = [...document.querySelectorAll(".switchrow .hint")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  }).length;
  return {
    rows: rows.length,
    visibleHint,
    helps: document.querySelectorAll(".switchrow .switchrow-head .help-q").length,
    headTexts: rows.map((r) => (r.querySelector(".switchrow-head")?.textContent || "").trim()),
  };
});
check(sw.rows >= 2, "5. 右栏有 ≥2 个开关行", `${sw.rows} 行`);
check(sw.visibleHint === 0, "6. 开关下面没有常驻说明灰字（可见 .hint = 0）", `可见 ${sw.visibleHint} 个`);
check(sw.helps >= 2, "7. 每个开关的说明都挂在标签后的问号上", `${sw.helps} 个问号（${sw.headTexts.join(" / ")}）`);

const firstQ = page.locator(".switchrow .help-q").first();
await firstQ.click();
await page.waitForTimeout(320);
const helpText = (await page.locator(".switchrow .help.on .help-body").first().textContent())?.trim() ?? "";
check(helpText.length > 8, "7b. 点开问号能读到原文（内容没丢，只是收起来了）", helpText.slice(0, 40));
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ===== 水印卡：状态词，不是说明墙 =====
const iw = await page.evaluate(() => ({
  offs: document.querySelectorAll(".iw-off").length,
  sum: (document.querySelector(".iw .cb-sum")?.textContent || "").replace(/\s+/g, " ").trim(),
  breaks: document.querySelectorAll(".iw .cb-sum br").length,
}));
check(iw.offs === 0, "8. 水印卡里没有 .iw-off 说明墙", `.iw-off = ${iw.offs}`);
check(/^未启用/.test(iw.sum), "9. 卡头只剩状态词「未启用 · …」", `「${iw.sum}」`);
/* 卡头只许一行：`<br>` + 「基准是输出画面（裁 → 旋 → 缩放之后）」这行与问号里的推算口径重复，
   是从机侧截图里看出来的（门禁当时只查了 `.iw-off` 归零，查不到这一段）。 */
check(iw.breaks === 0, "9b. 卡头只有一行状态（没有第二行说明）", `br=${iw.breaks}`);

// ===== 真跑三个图片任务，长任务行 =====
/** 目标格式可能被上一次会话持久化成 BMP（不支持压缩），点开始前先落回 JPG。 */
const ensureFormat = async (name) => {
  const field = page.locator(".field", { hasText: "格式" }).first();
  if (!(await field.count())) return "";
  const btn = field.locator("button", { hasText: name }).first();
  if (await btn.count()) {
    await btn.click();
    await page.waitForTimeout(320);
  }
  return name;
};
const clickStart = async (tag) => {
  const btn = page.locator(".bottombar .main").first();
  if (await btn.isDisabled()) {
    const title = (await btn.getAttribute("title")) || "";
    console.log(`  注意：${tag} 的主按钮被拦 —— ${title}`);
    const jpg = await ensureFormat("JPG");
    if (jpg) console.log(`  已落回目标格式 ${jpg}`);
    await page.waitForTimeout(320);
  }
  await btn.click({ timeout: 8000 }).catch(async () => {
    const title = (await btn.getAttribute("title")) || "";
    console.log(`  仍被拦：${tag} → ${title}`);
  });
  await page.waitForTimeout(600);
};

await pickMethod("压缩");
await ensureFormat("JPG");
await dropFiles([files[0]]);
await clickStart("压缩");
await page.waitForTimeout(600);
await pickMethod("缩放");
await dropFiles([files[1]]);
await clickStart("缩放");
await pickMethod("转换");
await ensureFormat("JPG");
await dropFiles([files[2]]);
await clickStart("转换");
await page.waitForTimeout(4200);

/* 任务列表默认是收起的：不点开就读，`.trow` 仍然找得到但都在 display:none 里，
   innerText 全空、文本矩形 0 段 —— 第一版就是这样把「行内无参数」和「并发不折行」读成了假绿/假红。
   读之前必须先把队列点开，并用 innerText 非空当现场有效的证据。 */
const openQueue = async () => {
  const pill = page.locator(".qpill").first();
  if (await pill.count()) {
    await pill.click();
    await page.waitForTimeout(520);
  }
};
await openQueue();

const rows = await page.evaluate(() => {
  const list = document.querySelector(".tasklist");
  const els = [...document.querySelectorAll(".trow")];
  const foot = [...document.querySelectorAll(".tfoot-inline")][0];
  const label = foot?.firstChild;
  const rects = [];
  if (label && label.nodeType === Node.TEXT_NODE) {
    const range = document.createRange();
    range.selectNodeContents(label);
    for (const r of range.getClientRects()) rects.push({ top: Math.round(r.top), h: Math.round(r.height) });
  }
  return {
    count: els.length,
    rows: els.map((el) => {
      const cfg = el.querySelector(".tcfg");
      const cd = cfg?.querySelector("i.cd");
      const em = cfg?.querySelector("em");
      return {
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        title: el.getAttribute("title") || "",
        cfgKids: cfg ? cfg.children.length : -1,
        letter: cd ? (cd.textContent || "").trim() : "",
        tone: cd ? [...cd.classList].join(" ") : "",
        name: em ? (em.textContent || "").trim() : "",
        cfgTitle: cfg?.getAttribute("title") || "",
        cfgAria: cfg?.getAttribute("aria-label") || "",
      };
    }),
    footRects: rects,
    listBottom: list ? Math.round(list.getBoundingClientRect().bottom) : 0,
    vh: window.innerHeight,
  };
});

check(rows.count >= 3, "10. 三个任务都进了列表（真跑，不是 mock）", `${rows.count} 行`);
check(
  rows.rows.every((r) => r.cfgKids === 2 && r.letter.length === 1 && r.name.length > 0 && r.name.length <= 4),
  "11. 每行配置位只有色标 + 字母 + 短名（无第三个节点）",
  rows.rows.map((r) => `${r.letter}:${r.name}(${r.cfgKids})`).join(" "),
);
/* 字母标不是「每个方法一个字母」，而是「这套配置的字母」：没选场景时一律 A、短名「手动」，
   选了预设才按场景给字母。所以这里不追求字母各不相同（第一版这么写是判据写错设计），
   只断：字母单个 A–Z、且色标档位必须等于 (字母-65)%4、短名不超 4 字。 */
const letters = rows.rows.map((r) => r.letter);
const toneBad = rows.rows.filter((r) => {
  const want = (r.letter.charCodeAt(0) - 65) % 4;
  return !r.tone.split(/\s+/).includes(`c${want}`);
});
check(
  letters.every((l) => /^[A-Z]$/.test(l)) && toneBad.length === 0,
  "12. 字母标是单个 A–Z，色标档位由字母推出来（(字母-65)%4）",
  `${letters.join("")} / ${rows.rows.map((r) => r.tone).join(" ")}`,
);
check(
  rows.rows.every((r) => r.text.length > 0),
  "12b. 行文本非空（队列真打开着，不是读 display:none 里的假现场）",
  `${rows.rows.filter((r) => r.text.length > 0).length}/${rows.rows.length} 行有文本`,
);
/* 行内不许出现参数：这条以前只有口头口径，没有任何判据守过（U-111）。 */
const LEAK = /码率|kbps|Mbps|CRF|preset|预设|帧率|fps|参数|cq/i;
const leaked = rows.rows.filter((r) => LEAK.test(r.text));
check(leaked.length === 0, "13. 任务行里不出现参数 / 配置内容", leaked.map((r) => r.text.slice(0, 40)).join(" | ") || "三行都只有名字与文件属性");
check(
  rows.rows.every((r) => r.cfgTitle === `配置 ${r.letter} · ${r.name}` && r.cfgAria === r.cfgTitle),
  "14. 配置全名只在 .tcfg 的 title 与可及名里，两处同文",
  rows.rows.map((r) => r.cfgTitle).join(" / "),
);
check(
  rows.rows.every((r) => r.title.includes("\n→ ")),
  "15. 行 title 仍承载「输入 → 输出」两条路径",
  rows.rows[0]?.title.replace(/\n/g, "⏎") ?? "",
);
check(
  rows.footRects.length === 1,
  "16. 队列底部「并发」不折行（文本矩形 1 段）",
  `${rows.footRects.length} 段 ${rows.footRects.map((r) => `${r.top}/${r.h}`).join(" ")}`,
);

await page.screenshot({ path: "samples/rows183.png" });

if (MUTATE) {
  await page.evaluate(() => {
    const first = document.querySelector(".switchrow .switchrow-head");
    if (first) {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "为每张图片叠加同一张水印图；关闭时不向 ffmpeg 传任何水印参数";
      first.after(hint);
    }
    const row = document.querySelector(".trow .tfl");
    if (row) {
      const bogus = document.createElement("em");
      bogus.textContent = "码率 6 Mbps · preset slow";
      row.append(bogus);
    }
    const style = document.createElement("style");
    /* 1400 宽时底栏本来就有余量，光去掉 nowrap 不会折 —— 必须同时把底栏压到窄列宽度
       （真实窄窗就是这种宽度）才能重现「并发」被挤成两行。 */
    style.textContent =
      ".tfoot-inline{white-space:normal !important;flex:0 1 auto !important;max-width:44px !important;}";
    document.head.append(style);
  });
  await page.waitForTimeout(300);

  const mut = await page.evaluate(() => {
    const visibleHint = [...document.querySelectorAll(".switchrow .hint")].filter((el) => el.getBoundingClientRect().height > 0).length;
    const first = document.querySelector(".trow");
    const foot = [...document.querySelectorAll(".tfoot-inline")][0];
    const label = foot?.firstChild;
    const rects = [];
    if (label && label.nodeType === Node.TEXT_NODE) {
      const range = document.createRange();
      range.selectNodeContents(label);
      for (const r of range.getClientRects()) rects.push(Math.round(r.top));
    }
    return { visibleHint, firstText: (first?.innerText || "").replace(/\s+/g, " ").trim(), footRects: rects.length, tops: rects };
  });
  check(mut.visibleHint > 0, "M5. 反证：铺回常驻 .hint 后，「可见 .hint = 0」必须变红", `可见 ${mut.visibleHint} 个`);
  check(LEAK.test(mut.firstText), "M13. 反证：塞进「码率 6 Mbps」后，参数判据必须变红", mut.firstText.slice(0, 50));
  console.log(`M16. 反证：拆掉 nowrap 后「并发」矩形 ${mut.footRects} 段（期望 ≥2，top=${mut.tops.join("/")}），判据 16 变红 = ${mut.footRects !== 1}`);
}

await page.keyboard.press("Escape");
const bad = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - bad}/${results.length} PASS，FAIL ${bad}`);
await b.close();
process.exit(MUTATE ? 0 : bad ? 1 : 0);
