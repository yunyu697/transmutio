/* P-81 / P-82 机侧取证：托盘四项入口 + 批次完成通知
 *
 * 为什么这样取证：
 *   - 托盘的菜单点不到（右键菜单是系统级，CDP 进不去），但菜单点击与 `tray_invoke`
 *     走的是同一个 `run_action`，所以断言 invoke 就等于断言菜单那条路；四项名字由
 *     `tray_state().menuItems` 报出来，不靠截图数菜单。
 *   - 系统通知能不能弹出来不可断言（通知区域、免打扰、专注助手都会让它不出现），
 *     所以判据落在「下发留痕」：数据根下 `last-notify.txt` 一行 JSON，读它。
 *   - 屏幕外模式（TRANSMUTIO_NO_FOREGROUND=1）下托盘动作不许弹系统对话框、不许拉资源管理器，
 *     所以「新建任务」要回执 picker=suppressed、「打开输出目录」要 opened=false。
 *     这两条同时证明「接线通」与「没有抢前台」。
 *
 * 用法（先由 PS 侧 launch-behind.ps1 起包，再跑本探针）：
 *   node design/audit/probe-aa.mjs --sample <图片> --outdir <输出目录>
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

// 队列级暂停存在界面设置（WebView localStorage）里，重启后会被写回后端。
// 本机上一轮实测留下的 `queuePaused=true` 会让新包看起来「入队不动」——探针先把它放开，
// 收尾恢复原值，免得把一条界面设置读成「调度器坏了」。
const pausedBefore = await call("get_job_paused");
const wasPaused = pausedBefore.ok && pausedBefore.value === true;
if (wasPaused) {
  await call("set_job_paused", { paused: false });
}
const pausedNow = await call("get_job_paused");
check(
  "队列没被暂停挡住（前提自清）",
  pausedNow.ok && pausedNow.value === false,
  `before=${pausedBefore.ok ? pausedBefore.value : pausedBefore.error} after=${pausedNow.ok ? pausedNow.value : pausedNow.error}`,
);

/** 入队一个图片任务并等它到终态；返回终态任务。 */
async function runOne(tag) {
  const enqueued = await call("enqueue_jobs", {
    specs: [
      {
        kind: "image",
        input: SAMPLE,
        outputDir: OUTDIR,
        outputStem: `aa-${tag}`,
        params: { format: "jpg", quality: 80 },
      },
    ],
  });
  if (!enqueued.ok) throw new Error(`enqueue_jobs 失败：${enqueued.error}`);
  const job = (enqueued.value || [])[0];
  if (!job) throw new Error("入队没返回任务");
  let latest = job;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const all = await call("list_jobs");
    const found = (all.value || []).find((j) => j.id === job.id);
    if (found) latest = found;
    if (["done", "failed", "cancelled", "skipped"].includes(latest.status)) break;
    await page.waitForTimeout(300);
  }
  // drained 回调写留痕是同步的，但落盘要一点时间；留足再读。
  await page.waitForTimeout(900);
  return latest;
}

// ── A 组：托盘本身 ─────────────────────────────────────────
const state0 = await call("tray_state");
if (!state0.ok) {
  check("tray_state 可读", false, state0.error);
} else {
  const s = state0.value;
  check("托盘建起来了", s.available === true, `available=${s.available}`);
  check(
    "菜单四项且顺序对",
    Array.isArray(s.menuItems) && s.menuItems.join(",") === "show,new-task,open-output,quit",
    `menuItems=${JSON.stringify(s.menuItems)}`,
  );
  check("屏幕外模式被后端认出来（动作要按它降级）", s.headless === true, `headless=${s.headless}`);
}

// ── B 组：新建任务（事件 → 界面回执）────────────────────────
const newTask = await call("tray_invoke", { action: "new-task" });
if (!newTask.ok) {
  check("托盘「新建任务」可下发", false, newTask.error);
} else {
  const r = newTask.value;
  check("窗口被还原（不是只发信号）", r.windowVisible === true, `windowVisible=${r.windowVisible}`);
  check("屏幕外不弹系统对话框", r.pickerOffered === false, `pickerOffered=${r.pickerOffered}`);
  // 回执：证明前端真的接住了这条事件
  let ack = null;
  const ackDeadline = Date.now() + 2000;
  while (Date.now() < ackDeadline) {
    const st = await call("tray_state");
    ack = st.ok ? st.value.lastAck : null;
    if (ack && ack.event === "tray:new-task") break;
    await page.waitForTimeout(200);
  }
  check("界面在 2 s 内回执", Boolean(ack) && ack.event === "tray:new-task", `lastAck=${JSON.stringify(ack)}`);
  check("回执如实报「没有弹框」", Boolean(ack) && ack.picker === "suppressed", `picker=${ack && ack.picker}`);
}

// ── C 组：通知默认关 + 跑完留痕 ─────────────────────────────
const notify0 = await call("notify_state");
check(
  "通知默认关（干净数据根）",
  notify0.ok && notify0.value.enabled === false,
  notify0.ok ? `enabled=${notify0.value.enabled} dataRoot=${notify0.value.dataRoot}` : notify0.error,
);

const first = await runOne("off");
check("第一批跑到 done", first.status === "done", `status=${first.status} message=${first.message ?? ""}`);

const afterOff = await call("notify_state");
const traceOff = afterOff.ok ? afterOff.value.trace : null;
check("关着也留痕（能区分「没发」和「没跑到」）", Boolean(traceOff), `trace=${JSON.stringify(traceOff)}`);
check(
  "关时记录为 skipped=disabled 且 ok=false",
  Boolean(traceOff) && traceOff.skipped === "disabled" && traceOff.ok === false,
  `skipped=${traceOff && traceOff.skipped} ok=${traceOff && traceOff.ok}`,
);

const trayAfter = await call("tray_state");
const lastOutput = trayAfter.ok ? trayAfter.value.lastOutput : null;
check("托盘记住了本批输出目录", Boolean(lastOutput) && lastOutput === OUTDIR, `lastOutput=${lastOutput}`);
check(
  "那个目录真实存在",
  Boolean(lastOutput) && fs.existsSync(lastOutput) && fs.statSync(lastOutput).isDirectory(),
  `exists=${Boolean(lastOutput) && fs.existsSync(lastOutput)}`,
);

// ── D 组：打开输出目录（屏幕外不真拉资源管理器）──────────────
const openOut = await call("tray_invoke", { action: "open-output" });
if (!openOut.ok) {
  check("托盘「打开输出目录」可下发", false, openOut.error);
} else {
  const r = openOut.value;
  check("给出的是真目录", r.exists === true, `path=${r.path} exists=${r.exists}`);
  check("屏幕外不抢前台（不真拉资源管理器）", r.opened === false, `opened=${r.opened}`);
}

// ── E 组：开通知后跑第二批，必须留一条 ok=true ────────────────
const turnedOn = await call("set_notify_on_done", { enabled: true });
check("开关能打开", turnedOn.ok, turnedOn.ok ? "已写入数据根" : turnedOn.error);
const readBack = await call("get_notify_on_done");
check("读回与写入一致", readBack.ok && readBack.value === true, `get=${readBack.ok ? readBack.value : readBack.error}`);

const second = await runOne("on");
check("第二批跑到 done", second.status === "done", `status=${second.status} message=${second.message ?? ""}`);

const afterOn = await call("notify_state");
const traceOn = afterOn.ok ? afterOn.value.trace : null;
check("开时记录 enabled=true", Boolean(traceOn) && traceOn.enabled === true, `enabled=${traceOn && traceOn.enabled}`);
check(
  "开时下发成功（ok=true，无 error）",
  Boolean(traceOn) && traceOn.ok === true && !traceOn.error,
  `ok=${traceOn && traceOn.ok} error=${(traceOn && traceOn.error) || "none"}`,
);
check(
  "留痕里的输出目录是第二批的",
  Boolean(traceOn) && traceOn.dir === OUTDIR,
  `dir=${traceOn && traceOn.dir}`,
);

// 关回去：探针不留副作用（下次干净启动仍是默认关）
const turnedOff = await call("set_notify_on_done", { enabled: false });
const finalRead = await call("get_notify_on_done");
check(
  "探针收尾把开关关回默认",
  turnedOff.ok && finalRead.ok && finalRead.value === false,
  `get=${finalRead.ok ? finalRead.value : finalRead.error}`,
);

// 暂停状态也恢复原值：探针不替用户改界面设置。
if (wasPaused) {
  await call("set_job_paused", { paused: true });
  const restored = await call("get_job_paused");
  check("探针收尾把队列暂停恢复原值", restored.ok && restored.value === true, `get=${restored.ok ? restored.value : restored.error}`);
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${failed.length ? "FAIL" : "PASS"} 共 ${results.length} 条 · 失败 ${failed.length}`);
await b.close();
process.exit(failed.length ? 1 : 0);
