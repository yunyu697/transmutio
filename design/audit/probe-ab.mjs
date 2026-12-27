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
 *   node design/audit/probe-ab.mjs --sample <图片> --outdir <输出目录>
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SAMPLE = argOf("--sample");
const OUTDIR = argOf("--outdir");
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
let bar = null;
const barDeadline = Date.now() + 3000;
while (Date.now() < barDeadline) {
  bar = await page.evaluate(() => {
    const el = document.querySelector('.ibn.pause[data-paused="1"]');
    const btn = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent || "").trim() === "继续队列",
    );
    return {
      text: el ? (el.textContent || "").trim() : "",
      hasContinue: Boolean(el && el.querySelector("button")),
      footLabel: btn ? "继续队列" : "",
    };
  });
  if (bar.text.includes("队列已暂停")) break;
  await page.waitForTimeout(200);
}
check("暂停时列表顶部出现状态条", bar.text.includes("队列已暂停"), `text=${bar.text}`);
check("状态条自带「继续」出口（不用回底栏找）", bar.hasContinue === true, `hasContinue=${bar.hasContinue}`);
check("底栏按钮同步改口", bar.footLabel === "继续队列", `foot=${bar.footLabel || "（未找到）"}`);

// 「暂停必须看得见」在两种布局下都要成立（本条是本轮自踩的坑）：
//   1080 档任务列表是抽屉，列表里的状态条 rect=0——DOM 里有字、屏幕上一个像素都没有；
//   这时唯一常驻的是顶栏「队列」胶囊，它必须自己报「已暂停」，点一下把列表摆出来。
//   列表本就展开（宽窗队列相）时，状态条自己就得占位。
const pill = await page.evaluate(() => {
  const el = document.querySelector(".qpill");
  if (!el) return { present: false, text: "", dot: "" };
  const r = el.getBoundingClientRect();
  const dot = el.querySelector(".qdot");
  return {
    present: r.width > 0 && r.height > 0,
    text: (el.textContent || "").trim(),
    dot: dot ? dot.getAttribute("data-qpause") || "" : "",
  };
});
const measureBar = async () => {
  const deadline = Date.now() + 3000;
  let box = { w: 0, h: 0 };
  while (Date.now() < deadline) {
    box = await page.evaluate(() => {
      const el = document.querySelector('.ibn.pause[data-paused="1"]');
      if (!el) return { w: 0, h: 0 };
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    if (box.w > 0 && box.h > 0) break;
    await page.waitForTimeout(150);
  }
  return box;
};
if (pill.present) {
  await page.click(".qpill");
  const box = await measureBar();
  check(
    "列表收起时暂停仍看得见（胶囊报「已暂停」，点开后状态条占位）",
    pill.text.includes("已暂停") && pill.dot === "1" && box.w > 0 && box.h > 0,
    `pill=${pill.text} dot=${pill.dot} rect=${box.w}x${box.h}`,
  );
} else {
  const box = await measureBar();
  check(
    "列表展开时状态条真的占位（不是零尺寸）",
    box.w > 0 && box.h > 0,
    `rect=${box.w}x${box.h}`,
  );
}

// 点状态条里的「继续」：两侧必须同时归零，文件也要改回 0。
const clicked = await page.evaluate(() => {
  const el = document.querySelector('.ibn.pause[data-paused="1"]');
  const btn = el ? el.querySelector("button") : null;
  if (!btn) return false;
  btn.click();
  return true;
});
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

const failed = results.filter((r) => !r.pass);
console.log(`\n${failed.length ? "FAIL" : "PASS"} 共 ${results.length} 条 · 失败 ${failed.length}`);
await b.close();
process.exit(failed.length ? 1 : 0);
