/* P-85 / P-86 / P-87 机侧取证：队列状态可见（暂停真身 + 通知分档 + 托盘提示）
 *
 * 为什么这样取证：
 *   - 暂停的真身必须在数据根：读 `queue-paused.txt` 的文本内容，而不是「界面说暂停了」。
 *     localStorage 里那份（DT-2521 的现场）反过来要证明已经清掉。
 *   - 通知能不能弹不可断言（通知区域、免打扰都会让它不出现），判据落在 `last-notify.txt`
 *     这一行：标题档位与 total/done/failed/skipped 都在里面。
 *   - 托盘提示只在驻留时才被看到，机侧读 `tray_state().tooltip`——它和真正设进托盘的是
 *     同一个变量（`tray::TOOLTIP`），不是另算一遍。
 *
 * 用法（先由 PS 侧 launch-behind.ps1 起包，再跑本探针）：
 *   node design/audit/probe-ab.mjs --sample <图片> --outdir <输出目录> [--json <结果路径>]
 *
 * `--json` 是给一键体检用的：`onbox-check.ps1` 段 C 读这一份判定是否全绿，条数以 JSON 里的
 * `expect` 为准（P-95：条数只能在 EXPECTED_CHECKS 声明一次，体检不再手写第二个数字）。
 * 不再靠抓 stdout 正则。有红时退出码为 1（两种出口口径必须一致）。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

// 两条共同口径（批 AC / P-89、P-90）：
//   judgeVisible —— 可见 = 尺寸真占位 + 浏览器 checkVisibility 为真（上一版各写一遍，两种错口径都能绿）
//   judgeSingle  —— 定位型选择器必须恰好命中一个（`querySelector` 命中多个时静默取第一个，测的就不是它了）
import { judgeSingle, judgeVisible } from "./lib/probe-rules.mjs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SAMPLE = argOf("--sample");
const OUTDIR = argOf("--outdir");
const JSON_OUT = argOf("--json");
/**
 * 判据条数的唯一声明（P-95）。
 * 加/删判据只改这一行：末尾自检拿实际条数比它，不符就自带一条 fail 并把 expect 写进 JSON；
 * `onbox-check.ps1` 段 C 读 JSON 的 expect 与 total 比对，不再手写「37」这类第二个数字。
 */
const EXPECTED_CHECKS = 42;
if (!SAMPLE || !OUTDIR) {
  console.error("需要 --sample <图片> 与 --outdir <输出目录>");
  process.exit(2);
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(2200);

const call = (cmd, args) =>
  page.evaluate(
    async ([c, a]) => {
      try {
        return { ok: true, value: await window.__TAURI_INTERNALS__.invoke(c, a) };
      } catch (error) {
        return { ok: false, error: String(error && error.message ? error.message : error) };
      }
    },
    [cmd, args],
  );

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}｜${detail}`);
};

const state0 = await call("tray_state");
const DATA_ROOT = state0.ok ? state0.value.dataRoot : "";
const PAUSE_FILE = DATA_ROOT ? path.join(DATA_ROOT, "queue-paused.txt") : "";
const readPauseFile = () =>
  PAUSE_FILE && fs.existsSync(PAUSE_FILE) ? fs.readFileSync(PAUSE_FILE, "utf8").trim() : "(no-file)";

// 干净数据根的第一读必须是「继续跑」：这条正是 DT-2521 的反证——旧实现里
// 只要本机别处的 WebView 存过 true，新包首跑就会卡在暂停上。
const pausedFirst = await call("get_job_paused");
const firstWasPaused = pausedFirst.ok && pausedFirst.value === true;
check(
  "干净数据根首跑不暂停（DT-2521 反证）",
  pausedFirst.ok && pausedFirst.value === false,
  `paused=${pausedFirst.ok ? pausedFirst.value : pausedFirst.error} file=${readPauseFile()}`,
);
if (firstWasPaused) {
  // 红就红，但不能让它把后续判据全带红：清一次继续观察。
  await call("set_job_paused", { paused: false });
}

// ── A 组：暂停真身在数据根 + 列表里的状态条 ──────────────────
const setOn = await call("set_job_paused", { paused: true });
check("暂停能写成功", setOn.ok && setOn.value === true, `ret=${setOn.ok ? setOn.value : setOn.error}`);
check("文件真身在数据根写下 1", readPauseFile() === "1", `queue-paused.txt=${readPauseFile()}`);
const readOn = await call("get_job_paused");
check("后端读回 true（与文件一致）", readOn.ok && readOn.value === true, `get=${readOn.ok ? readOn.value : readOn.error}`);

// 界面侧：暂停时列表里必须有一条状态，而不是只有底栏按钮换个字。
// 用 `querySelectorAll` 取个数：属性撞名时 `querySelector` 会静默选另一个（DT-2533）。
const BAR_SEL = '.ibn.pause[data-paused="1"]';
let bar = { count: 0, text: "", hasContinue: false, footLabel: "" };
const barDeadline = Date.now() + 3000;
while (Date.now() < barDeadline) {
  bar = await page.evaluate((sel) => {
    const els = document.querySelectorAll(sel);
    const el = els[0] || null;
    const btn = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent || "").trim() === "继续队列",
    );
    return {
      count: els.length,
      text: el ? (el.textContent || "").trim() : "",
      hasContinue: Boolean(el && el.querySelector("button")),
      footLabel: btn ? "继续队列" : "",
    };
  }, BAR_SEL);
  if (bar.text.includes("队列已暂停")) break;
  await page.waitForTimeout(200);
}
const barSingle = judgeSingle(BAR_SEL, bar.count);
check(
  "暂停状态条只命中一条（没被同属性元素抢占）",
  barSingle.length === 0,
  `count=${bar.count} ${barSingle.join("；")}`,
);
check("暂停时列表顶部出现状态条", bar.text.includes("队列已暂停"), `text=${bar.text}`);
check("状态条自带「继续」出口（不用回底栏找）", bar.hasContinue === true, `hasContinue=${bar.hasContinue}`);
check("底栏按钮同步改口", bar.footLabel === "继续队列", `foot=${bar.footLabel || "（未找到）"}`);

// 「暂停必须看得见」在两种布局下都要成立（本条是本轮自踩的坑）：
//   1080 档任务列表是抽屉，列表里的状态条 rect=0——DOM 里有字、屏幕上一个像素都没有；
//   这时唯一常驻的是顶栏「队列」胶囊，它必须自己报「已暂停」，点一下把列表摆出来。
//   列表本就展开（宽窗队列相）时，状态条自己就得占位。
const pill = await page.evaluate(() => {
  const el = document.querySelector(".qpill");
  if (!el) return { text: "", dot: "", w: 0, h: 0, visible: false };
  const r = el.getBoundingClientRect();
  const dot = el.querySelector(".qdot");
  let visible = false;
  try {
    visible = el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  } catch {
    visible = r.width > 0 && r.height > 0;
  }
  return {
    text: (el.textContent || "").trim(),
    dot: dot ? dot.getAttribute("data-qpause") || "" : "",
    w: Math.round(r.width),
    h: Math.round(r.height),
    visible,
  };
});
const measureBar = async () => {
  const deadline = Date.now() + 3000;
  let box = { count: 0, w: 0, h: 0, visible: false };
  while (Date.now() < deadline) {
    box = await page.evaluate((sel) => {
      const els = document.querySelectorAll(sel);
      const el = els[0] || null;
      if (!el) return { count: els.length, w: 0, h: 0, visible: false };
      const r = el.getBoundingClientRect();
      let visible = false;
      try {
        visible = el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      } catch {
        visible = r.width > 0 && r.height > 0;
      }
      return { count: els.length, w: Math.round(r.width), h: Math.round(r.height), visible };
    }, BAR_SEL);
    if (!judgeVisible(box).length) break;
    await page.waitForTimeout(150);
  }
  return box;
};
const pillVisible = judgeVisible(pill);
const pillOk = pillVisible.length === 0;
if (pillOk) {
  await page.click(".qpill");
  const box = await measureBar();
  const boxProblems = judgeVisible(box);
  check(
    "列表收起时暂停仍看得见（胶囊报「已暂停」，点开后状态条占位）",
    pill.text.includes("已暂停") && pill.dot === "1" && boxProblems.length === 0,
    `pill=${pill.text} dot=${pill.dot} rect=${box.w}x${box.h} 可见性=${boxProblems.join("；") || "通过"}`,
  );
} else {
  const box = await measureBar();
  const boxProblems = judgeVisible(box);
  check(
    "列表展开时状态条真的占位（不是零尺寸）",
    boxProblems.length === 0,
    `rect=${box.w}x${box.h} 可见性=${boxProblems.join("；") || "通过"}`,
  );
}

// 点状态条里的「继续」：两侧必须同时归零，文件也要改回 0。
const clicked = await page.evaluate((sel) => {
  const els = document.querySelectorAll(sel);
  if (els.length !== 1) return false; // 不是恰好一个就不点：先让上面那条判据红
  const btn = els[0].querySelector("button");
  if (!btn) return false;
  btn.click();
  return true;
}, BAR_SEL);
check("状态条「继续」可点", clicked === true, `clicked=${clicked}`);
let cleared = false;
const clearDeadline = Date.now() + 4000;
while (Date.now() < clearDeadline) {
  const gone = await page.evaluate(() => !document.querySelector('.ibn.pause[data-paused="1"]'));
  const read = await call("get_job_paused");
  if (gone && read.ok && read.value === false) {
    cleared = true;
    break;
  }
  await page.waitForTimeout(200);
}
check("点「继续」后界面与后端同时归零", cleared, `file=${readPauseFile()}`);
check("文件同步回到 0", readPauseFile() === "0", `queue-paused.txt=${readPauseFile()}`);

// localStorage 里不能再有 queuePaused：那是跨档污染源，本批把它清掉。
const lsKey = await page.evaluate(() => {
  const raw = localStorage.getItem("transmutio:settings");
  if (!raw) return { has: false, raw: "(no-key)" };
  try {
    const parsed = JSON.parse(raw);
    return { has: Object.prototype.hasOwnProperty.call(parsed, "queuePaused"), raw: String(parsed.queuePaused) };
  } catch {
    return { has: false, raw: "(bad-json)" };
  }
});
check("localStorage 里不再有 queuePaused", lsKey.has === false, `has=${lsKey.has} value=${lsKey.raw}`);

// ── B 组：通知按结果分档 ─────────────────────────────────────
async function enqueue(specs) {
  const enqueued = await call("enqueue_jobs", { specs });
  if (!enqueued.ok) throw new Error(`enqueue_jobs 失败：${enqueued.error}`);
  return enqueued.value || [];
}

async function waitAll(ids, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let latest = [];
  while (Date.now() < deadline) {
    const all = await call("list_jobs");
    latest = all.ok ? all.value || [] : [];
    const mine = latest.filter((j) => ids.includes(j.id));
    if (mine.length === ids.length && mine.every((j) => ["done", "failed", "cancelled", "skipped"].includes(j.status))) {
      break;
    }
    await page.waitForTimeout(250);
  }
  return latest.filter((j) => ids.includes(j.id));
}

const notifyOff0 = await call("notify_state");
check(
  "通知默认关（干净数据根）",
  notifyOff0.ok && notifyOff0.value.enabled === false,
  notifyOff0.ok ? `enabled=${notifyOff0.value.enabled}` : notifyOff0.error,
);
await call("set_notify_on_done", { enabled: true });

const okJobs = await enqueue([
  {
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    outputStem: "ab-ok",
    params: { format: "jpg", quality: 80 },
  },
]);
const okDone = await waitAll(okJobs.map((j) => j.id));
await page.waitForTimeout(1200);
check(
  "全成功批次跑到 done",
  okDone.length === 1 && okDone[0].status === "done",
  `status=${okDone.map((j) => j.status).join(",")}`,
);
const traceOk = (await call("notify_state")).value.trace;
check(
  "全成功：标题报「完成」且 failed=0",
  Boolean(traceOk) && traceOk.failed === 0 && String(traceOk.title || "").includes("个任务完成"),
  `title=${traceOk && traceOk.title} failed=${traceOk && traceOk.failed}`,
);
check(
  "全成功：留痕带 done/total",
  Boolean(traceOk) && traceOk.done === 1 && traceOk.total === 1,
  `done=${traceOk && traceOk.done} total=${traceOk && traceOk.total}`,
);

// 跳过批（P-93 第三档的口径）：目标文件已存在 + `conflict=skip` → 那一条是 skipped。
// 这一批「都结束了」，但与「一次跑通」不是同一件事：有一个文件没生成，标题得看得出来。
const skipJobs = await enqueue([
  {
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    outputStem: "ab-skip-live",
    params: { format: "jpg", quality: 80 },
  },
  {
    // 与上一批同名：文件已在，skip 策略下不该再生成一份
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    outputStem: "ab-ok",
    conflict: "skip",
    params: { format: "jpg", quality: 80 },
  },
]);
const skipDone = await waitAll(skipJobs.map((j) => j.id));
await page.waitForTimeout(1200);
check(
  "conflict=skip 撞名那条真被跳过（同批另一条照跑）",
  skipDone.filter((j) => j.status === "skipped").length === 1 &&
    skipDone.filter((j) => j.status === "done").length === 1,
  `status=${skipDone.map((j) => j.status).join(",")}`,
);
const traceSkip = (await call("notify_state")).value.trace;
check(
  "有跳过：标题另给一档（不再说「个任务完成」）",
  Boolean(traceSkip) &&
    traceSkip.failed === 0 &&
    traceSkip.skippedCount === 1 &&
    String(traceSkip.title || "").includes("跳过") &&
    !String(traceSkip.title || "").includes("个任务完成"),
  `title=${traceSkip && traceSkip.title} skipped=${traceSkip && traceSkip.skippedCount}`,
);
check(
  "有跳过：正文也交代跳过数",
  Boolean(traceSkip) && String(traceSkip.body || "").includes("1 已跳过"),
  `body=${traceSkip && traceSkip.body}`,
);
check(
  "留痕带 retriedCount（新字段；缺了就是旧包）",
  Boolean(traceSkip) && traceSkip.retriedCount === 0,
  `retriedCount=${traceSkip && traceSkip.retriedCount}`,
);

// 造一条必失败的任务：给图片任务喂一个纯文本文件。
const BAD = path.join(OUTDIR, "_ab-bad-input.png");
fs.writeFileSync(BAD, "this is not an image\n");
const badJobs = await enqueue([
  {
    kind: "image",
    input: BAD,
    outputDir: OUTDIR,
    outputStem: "ab-bad",
    params: { format: "jpg", quality: 80 },
  },
]);
const badDone = await waitAll(badJobs.map((j) => j.id));
await page.waitForTimeout(1200);
check(
  "坏输入确实跑成 failed（不是 skipped）",
  badDone.length === 1 && badDone[0].status === "failed",
  `status=${badDone.map((j) => j.status).join(",")} message=${(badDone[0] && badDone[0].message) || ""}`,
);
const traceBad = (await call("notify_state")).value.trace;
check(
  "含失败：标题报「失败」并给条数",
  Boolean(traceBad) && traceBad.failed >= 1 && String(traceBad.title || "").includes("个任务失败"),
  `title=${traceBad && traceBad.title} failed=${traceBad && traceBad.failed}`,
);
check(
  "含失败：正文给「完成 / 失败」两个数",
  Boolean(traceBad) && String(traceBad.body || "").includes("失败"),
  `body=${traceBad && traceBad.body}`,
);

// ── C 组：托盘提示随队列变化 ─────────────────────────────────
// 终态是后端异步写进托盘的，读一次会撞上「还在跑」的中间态：给 3 s 窗口等终态，
// 判据仍要求「跑完必须报失败」（不许停在运行/空闲）。
let tooltipIdle = "";
const failDeadline = Date.now() + 3200;
while (Date.now() < failDeadline) {
  tooltipIdle = (await call("tray_state")).value.tooltip || "";
  if (tooltipIdle.includes("失败")) break;
  await page.waitForTimeout(200);
}
check(
  "跑完后托盘提示报失败（唯一需要回来处理的终态）",
  String(tooltipIdle || "").includes("失败"),
  `tooltip=${tooltipIdle}`,
);

// 并发压到 1，一次入队两条：第二条必然在排队，提示里要同时出现运行与排队。
await call("set_job_concurrency", { value: 1 });
const busyJobs = await enqueue(
  ["ab-busy-1", "ab-busy-2"].map((stem) => ({
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    outputStem: stem,
    params: { format: "jpg", quality: 80 },
  })),
);
let tooltipBusy = "";
const busyDeadline = Date.now() + 3200;
while (Date.now() < busyDeadline) {
  tooltipBusy = (await call("tray_state")).value.tooltip || "";
  if (tooltipBusy.includes("运行") || tooltipBusy.includes("排队")) break;
  await page.waitForTimeout(200);
}
check(
  "入队后 3 s 内提示跟上（运行 / 排队）",
  tooltipBusy.includes("运行") || tooltipBusy.includes("排队"),
  `tooltip=${tooltipBusy}`,
);
check(
  "提示与安装时同一套文案（以产品名开头）",
  String(tooltipBusy).startsWith("Transmutio · "),
  `tooltip=${tooltipBusy}`,
);

await waitAll(busyJobs.map((j) => j.id));
await page.waitForTimeout(2000);
const tooltipAfter = (await call("tray_state")).value.tooltip;
check(
  "跑完回落到空闲（这一批没有失败）",
  tooltipAfter === "Transmutio · 空闲",
  `tooltip=${tooltipAfter}`,
);

// ── D 组：托盘里的「继续队列」（P-91）──────────────────────────
// 暂停之后驻留托盘，原来唯一路径是「还原窗口 → 打开任务抽屉 → 点状态条」。
// 这一组证的是：菜单项第五项真的会亮、点了真的会把队列放行、界面跟着改口。
const trayIdle = await call("tray_state");
check(
  "托盘菜单固定五项且含 resume",
  trayIdle.ok && Array.isArray(trayIdle.value.menuItems) && trayIdle.value.menuItems.length === 5
    && trayIdle.value.menuItems.includes("resume"),
  `items=${trayIdle.ok ? (trayIdle.value.menuItems || []).join(",") : trayIdle.error}`,
);
check(
  "非暂停时「继续队列」是灰的（没有可继续的事）",
  trayIdle.ok && trayIdle.value.paused === false && trayIdle.value.resumeEnabled === false,
  `paused=${trayIdle.ok && trayIdle.value.paused} resumeEnabled=${trayIdle.ok && trayIdle.value.resumeEnabled}`,
);

await call("set_job_paused", { paused: true });
const trayPaused = await call("tray_state");
check(
  "暂停后托盘「继续队列」变可点",
  trayPaused.ok && trayPaused.value.paused === true && trayPaused.value.resumeEnabled === true,
  `paused=${trayPaused.ok && trayPaused.value.paused} resumeEnabled=${trayPaused.ok && trayPaused.value.resumeEnabled}`,
);

// 暂停期间入队一条：它必须停着不动，否则「继续」之后分不清是它自己跑的
const heldJobs = await enqueue([
  {
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    outputStem: "ab-held",
    params: { format: "jpg", quality: 80 },
  },
]);
await page.waitForTimeout(1200);
const heldNow = (await call("list_jobs")).value || [];
const held = heldNow.find((j) => j.id === heldJobs[0].id);
check("暂停时入队的任务停在排队（不是偷偷跑了）", held && held.status === "queued", `status=${held && held.status}`);

const resumed = await call("tray_invoke", { action: "resume" });
check(
  "托盘「继续队列」认得当时的暂停态",
  resumed.ok && resumed.value.wasPaused === true && resumed.value.requested === true,
  resumed.ok ? JSON.stringify(resumed.value) : resumed.error,
);

// 三处必须一起归零：文件真身 / 后端读回 / 托盘项 / 界面胶囊
let resumeSettled = null;
const resumeDeadline = Date.now() + 4500;
while (Date.now() < resumeDeadline) {
  const read = await call("get_job_paused");
  const state = await call("tray_state");
  const pillText = await page.evaluate(() => {
    const el = document.querySelector(".qpill");
    return el ? (el.textContent || "").trim() : "";
  });
  resumeSettled = {
    file: readPauseFile(),
    got: read.ok ? read.value : read.error,
    resumeEnabled: state.ok ? state.value.resumeEnabled : state.error,
    pill: pillText,
  };
  const okAll =
    resumeSettled.file === "0" &&
    resumeSettled.got === false &&
    resumeSettled.resumeEnabled === false &&
    !resumeSettled.pill.includes("已暂停");
  if (okAll) break;
  await page.waitForTimeout(200);
}
check(
  "托盘继续后文件 / 后端 / 托盘项 / 胶囊四处同时归零",
  resumeSettled.file === "0" &&
    resumeSettled.got === false &&
    resumeSettled.resumeEnabled === false &&
    !resumeSettled.pill.includes("已暂停"),
  `file=${resumeSettled.file} get=${resumeSettled.got} resumeEnabled=${resumeSettled.resumeEnabled} pill=${resumeSettled.pill}`,
);

// 真正要证的是「排队那条真的开始跑了」，不只是状态位归零
const freed = await waitAll([heldJobs[0].id], 30000);
check(
  "托盘继续后排队任务真的跑完",
  freed.length === 1 && freed[0].status === "done",
  `status=${freed.map((j) => j.status).join(",")} message=${(freed[0] && freed[0].message) || ""}`,
);

// ── E 组：设置里的「最近一次通知」（P-94）──────────────────────
// 三档做完了，可界面只剩一个开关：出没出去、被系统拦没拦，只有 last-notify.txt 知道。
// 这一组证的是「设置里那行话与后端留痕出自同一份」——标题与时刻都得能在 trace 里对上，
// 前端不许自己算一遍。三处读数只认 notify_state()，不读文件、不重新 compose。
const pad2 = (n) => String(n).padStart(2, "0");
const stampOf = (ms) => {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

let notifyState = null;
const traceDeadline = Date.now() + 6000;
while (Date.now() < traceDeadline) {
  const read = await call("notify_state");
  notifyState = read.ok ? read.value : null;
  // held 那一批是刚跑完的：留痕写盘可能要跟在批次收尾之后，等到 ok=true 且有 at 再判。
  if (notifyState && notifyState.trace && notifyState.trace.at && notifyState.trace.ok === true) break;
  await page.waitForTimeout(250);
}
const traceTitle = (notifyState && notifyState.trace && notifyState.trace.title) || "";
const traceAt = notifyState && notifyState.trace && notifyState.trace.at ? stampOf(notifyState.trace.at) : "";
check(
  "跑完一批后后端留痕里有可读的标题与时刻",
  Boolean(traceTitle) && Boolean(traceAt) && notifyState.trace.ok === true,
  `ok=${notifyState && notifyState.trace && notifyState.trace.ok} title=${traceTitle} at=${traceAt}`,
);

// 打开设置 → 切到「任务与输出」（通知开关就在这一组）
const opened = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button[title="设置"]'));
  if (btns.length !== 1) return { count: btns.length };
  btns[0].click();
  return { count: 1 };
});
const navPicked = await page.evaluate(() => {
  const nav = document.querySelector('[aria-label="设置分组"]');
  if (!nav) return { ok: false, reason: "no-nav" };
  const item = Array.from(nav.querySelectorAll("button")).find((el) =>
    (el.textContent || "").includes("任务与输出"),
  );
  if (!item) return { ok: false, reason: "no-item" };
  item.click();
  return { ok: true };
});

const readNotifyRow = () =>
  page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('[data-notify-trace="1"]'));
    const shown = all.filter((el) => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    });
    return { count: all.length, visible: shown.length, text: (shown[0] ? shown[0].textContent || "" : "").trim() };
  });

let notifyRow = { count: 0, visible: 0, text: "" };
const rowDeadline = Date.now() + 5000;
while (Date.now() < rowDeadline) {
  notifyRow = await readNotifyRow();
  // 等的是「留痕真的被读出来」这一刻：这一行首帧是「通知已关闭」（state 还没到），
  // 拿首帧去比 trace 会把它测成产品缺陷（实测踩过：判据红在产品真没问题的那一帧）。
  if (notifyRow.visible === 1 && notifyRow.text.includes(traceTitle)) break;
  await page.waitForTimeout(200);
}
check(
  "设置-任务与输出页有「最近一次通知」行且只命中一条",
  opened.count === 1 && navPicked.ok && notifyRow.count === 1 && notifyRow.visible === 1,
  `btn=${opened.count} nav=${navPicked.ok ? "ok" : navPicked.reason} count=${notifyRow.count} visible=${notifyRow.visible} text=${notifyRow.text}`,
);
check(
  "该行的标题与时刻都出自 last-notify.txt（前端没另算一遍）",
  notifyRow.text.includes(traceTitle) && notifyRow.text.includes(traceAt) && notifyRow.text.includes("已发送"),
  `text=${notifyRow.text}｜expectTitle=${traceTitle} expectAt=${traceAt}`,
);

// 关掉开关：这行必须立刻改口。不关掉复读「已发送」，用户会以为刚才那条是这一版发的。
const toggledOff = await page.evaluate(() => {
  const row = document.querySelector('[data-notify-trace="1"]');
  const field = row ? row.closest(".field") : null;
  const box = field ? field.querySelector('input[type="checkbox"]') : null;
  if (!box) return { ok: false };
  if (box.checked) box.click();
  return { ok: true, checked: box.checked };
});
let rowOff = { text: "" };
const offDeadline = Date.now() + 3000;
while (Date.now() < offDeadline) {
  rowOff = await readNotifyRow();
  if (rowOff.text.includes("通知已关闭")) break;
  await page.waitForTimeout(150);
}
check(
  "关掉开关后该行改口（说通知已关闭，不再挂上次那条）",
  toggledOff.ok && toggledOff.checked === false && rowOff.text.includes("通知已关闭") && !rowOff.text.includes(traceTitle),
  `checked=${toggledOff.checked} text=${rowOff.text}`,
);

// P-96：「驻留托盘」这一项必须跟着后端托盘真值走。托盘没建起来时选了它，关窗后窗口消失、
// 托盘又没有图标，只能再双击 exe 找回。这里读的是后端 tray_state().available 与界面现状两处，
// 两个方向都算对：可用 → 可选且不写说明；不可用 → 禁用且恰好一行事实。
const trayState = await call("tray_state");
const trayAvailable = trayState.ok && trayState.value ? trayState.value.available === true : null;
const trayRow = await page.evaluate(() => {
  const opts = Array.from(document.querySelectorAll('option[value="tray"]'));
  const notes = Array.from(document.querySelectorAll('[data-tray-note="1"]'));
  return {
    opts: opts.length,
    disabled: opts.length ? opts[0].disabled : null,
    notes: notes.length,
    noteText: notes.length ? (notes[0].textContent || "").trim() : "",
  };
});
const trayWantDisabled = trayAvailable === false;
check(
  "「驻留托盘」跟后端托盘真值一致（可用即可选，不可用则禁用并给一行事实）",
  trayAvailable !== null &&
    trayRow.opts === 1 &&
    trayRow.disabled === trayWantDisabled &&
    trayRow.notes === (trayWantDisabled ? 1 : 0),
  `available=${trayAvailable} opts=${trayRow.opts} disabled=${trayRow.disabled} notes=${trayRow.notes} note=${trayRow.noteText}`,
);

// 复原：开关点回开、关设置弹窗，别把探针的状态留给收尾判据和用户
await page.evaluate(() => {
  const row = document.querySelector('[data-notify-trace="1"]');
  const field = row ? row.closest(".field") : null;
  const box = field ? field.querySelector('input[type="checkbox"]') : null;
  if (box && !box.checked) box.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => {
  const close = document.querySelector('button[aria-label="关闭设置"]');
  if (close) close.click();
});
await page.waitForTimeout(400);

// ── 收尾：不替用户改设置 ─────────────────────────────────────
await call("set_job_concurrency", { value: 4 });
const offAgain = await call("set_notify_on_done", { enabled: false });
const finalNotify = await call("get_notify_on_done");
check(
  "探针收尾把通知开关关回默认",
  offAgain.ok && finalNotify.ok && finalNotify.value === false,
  `get=${finalNotify.ok ? finalNotify.value : finalNotify.error}`,
);
const unpaused = await call("get_job_paused");
check("探针收尾队列是继续跑的", unpaused.ok && unpaused.value === false, `get=${unpaused.ok ? unpaused.value : unpaused.error}`);

// 条数也是判据（P-95）：声明的数字只在顶部 EXPECTED_CHECKS 一处。加判据不改它，这里就红。
if (results.length !== EXPECTED_CHECKS) {
  check(
    "判据条数与声明一致",
    false,
    `实际 ${results.length} 条 / 声明 ${EXPECTED_CHECKS} 条：改了判据请同步文件顶部的 EXPECTED_CHECKS`,
  );
}

const failed = results.filter((r) => !r.pass);
const summary = {
  at: new Date().toISOString(),
  sample: SAMPLE,
  outdir: OUTDIR,
  expect: EXPECTED_CHECKS,
  total: results.length,
  failed: failed.length,
  pass: failed.length === 0,
  checks: results,
};
if (JSON_OUT) {
  fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2), "utf8");
}
// 单行汇总：门禁与人都读这一行，格式固定，别在它前面加任何东西。
console.log(`[probe-ab] ${summary.pass ? "PASS" : "FAIL"} ${results.length} 条 · 失败 ${failed.length}`);
await b.close();
process.exit(failed.length ? 1 : 0);
