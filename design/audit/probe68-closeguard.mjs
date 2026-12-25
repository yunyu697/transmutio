/* P-44 机侧取证：关闭时有任务在跑，必须先问一句再退。
 *
 * 为什么这样取证：这条能力的全部内容是「后端拦住关闭 + 前端弹出确认 + 用户的选择真的生效」，
 * 三段分别在两个进程边界上，任何一段用替身都证明不了。所以分阶段、共用一次真包：
 *   prepare → PS 发真实 WM_CLOSE → inspect（窗口还在？确认层出来了吗？）
 *   keep    → 点「继续跑」，窗口和任务都得留住
 *   exit    → 再发 WM_CLOSE，点「退出并中断」，进程要在预算内退出，重启后任务标为中断
 *
 * 造「有任务在跑」不用真转码：先 set_job_paused 把队列停住，再入队两个图片任务——
 * 它们停在 queued，正是 pending>0 的状态，且不会因为转码快慢让取证变得不可复现。
 *
 * 用法：
 *   node design/audit/probe68-closeguard.mjs --stage prepare --sample <图片> --outdir <目录> [--json <f>]
 *   node design/audit/probe68-closeguard.mjs --stage inspect|keep|exit
 *   node design/audit/probe68-closeguard.mjs --stage recheck --expect <jobId>
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const STAGE = argOf("--stage");
const SAMPLE = argOf("--sample");
const OUTDIR = argOf("--outdir");
const EXPECT = argOf("--expect");
const JSON_OUT = argOf("--json");
const SHOT = argOf("--shot");

if (!STAGE) {
  console.error("缺 --stage");
  process.exit(2);
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(1600);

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

const listJobs = async () => {
  const r = await call("list_jobs");
  if (!r.ok) throw new Error(`list_jobs 失败：${r.error}`);
  return r.value || [];
};

const promptState = () =>
  page.evaluate(() => {
    const modal = document.querySelector(".confirm-modal");
    if (!modal) return { open: false };
    const title = modal.querySelector("#close-guard-title")?.textContent ?? "";
    const buttons = [...modal.querySelectorAll("button")].map((b) => b.textContent.trim());
    return { open: true, title: title.trim(), buttons };
  });

if (STAGE === "prepare") {
  if (!SAMPLE || !OUTDIR) {
    console.error("prepare 需要 --sample 与 --outdir");
    process.exit(2);
  }
  const paused = await call("set_job_paused", { paused: true });
  check("先把队列停住（任务会停在排队里，不会自己跑完）", paused.ok && paused.value === true, `paused=${paused.value}`);
  const specs = [1, 2].map((n) => ({
    kind: "image",
    input: SAMPLE,
    outputDir: OUTDIR,
    params: { format: "jpg", quality: 80 + n },
  }));
  const enqueued = await call("enqueue_jobs", { specs });
  const ids = (enqueued.value || []).map((j) => j.id);
  check("入队两个任务", enqueued.ok && ids.length === 2, enqueued.ok ? `ids=${ids.join(",")}` : enqueued.error);
  const all = await listJobs();
  const queued = all.filter((j) => ids.includes(j.id)).map((j) => `${j.id}:${j.status}`);
  check("两个任务都停在排队（pending>0 的来源）", queued.every((s) => s.endsWith(":queued")), queued.join(" "));
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ ids }, null, 2), "utf8");
  console.log(`prepared ids=${ids.join(",")}`);
}

if (STAGE === "inspect") {
  const state = await promptState();
  check("关闭被拦下后弹出确认层", state.open === true, state.open ? state.title : "没找到 .confirm-modal");
  check(
    "确认层说清有几个任务在跑",
    /还有 2 个任务在跑/.test(state.title ?? ""),
    `title=${state.title ?? ""}`,
  );
  check(
    "两个出口都在，且先给「继续跑」",
    Array.isArray(state.buttons) && state.buttons[0] === "继续跑" && state.buttons.includes("退出并中断"),
    (state.buttons ?? []).join(" / "),
  );
  // 机侧原图：DPP 只认真包真实渲染出来的这一帧，不接受拼图或稿侧示意。
  if (SHOT) {
    await page.screenshot({ path: `${SHOT}.png` });
    console.log(`shot=${SHOT}.png`);
  }
  console.log(`promptOpen=${state.open} title=${state.title ?? ""}`);
}

if (STAGE === "keep") {
  await page.getByRole("button", { name: "继续跑", exact: true }).click();
  await page.waitForTimeout(600);
  const state = await promptState();
  check("点「继续跑」后确认层收起", state.open === false, `open=${state.open}`);
  const all = await listJobs();
  const alive = all.filter((j) => ["queued", "running"].includes(j.status));
  check("任务还在队列里，没被中断", alive.length >= 2, `在跑/排队=${alive.length}`);
  console.log(`kept alive=${alive.length}`);
}

if (STAGE === "exit") {
  await page.getByRole("button", { name: "退出并中断", exact: true }).click();
  // 打出点击时刻：PS 用它算「点击到进程消失」的真实耗时。
  // 从起 node 算会把 CDP 连接与 1.6 s 等待也算进退出耗时（虚高 1.8 s 左右）。
  console.log(`clickedAt=${Date.now()}`);
  console.log("clicked=exit");
}

if (STAGE === "recheck") {
  if (!EXPECT) {
    console.error("recheck 需要 --expect <jobId>");
    process.exit(2);
  }
  const all = await listJobs();
  const job = all.find((j) => j.id === EXPECT);
  check("重启后这个任务还在列表里", Boolean(job), `条数=${all.length}`);
  if (job) {
    check("它被标成失败（不再显示成还在跑）", job.status === "failed", `status=${job.status}`);
    check(
      "失败原因是 interrupted（不是编码错误）",
      job.errorKind === "interrupted",
      `errorKind=${job.errorKind ?? "无"}`,
    );
    console.log(`recheck id=${job.id} status=${job.status} errorKind=${job.errorKind}`);
  }
}

const failed = results.filter((r) => !r.pass);
await b.close();
console.log(`stage=${STAGE} ${results.length - failed.length} PASS / ${failed.length} FAIL`);
process.exit(failed.length === 0 ? 0 : 1);
