/* P-40 机侧取证：任务列表跨重启还在
 *
 * 为什么这样取证：任务落盘与读回都是后端行为，CDP 只能看到「列表里有没有它」。
 * 所以分两段，中间由 PS 侧发一次真实 WM_CLOSE（不是强杀，强杀不会走 CloseRequested 之后的收尾）：
 *   --seed：真入队一个图片转换任务 → 等它跑完 → 打印 jobId，并等写盘窗口过去（600ms）；
 *   --check --expect <jobId>：重启后再连 CDP，list_jobs 里必须还有这个 id 且状态是 done。
 * 这样「落盘 → 进程退出 → 重新读回」整条链都是真机真包。
 *
 * 用法：
 *   node design/audit/probe65-history.mjs --seed --sample <图片> --outdir <输出目录> [--json <f>] [--shot <前缀>]
 *   node design/audit/probe65-history.mjs --check --expect <jobId> [--json <f>] [--shot <前缀>]
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const SEED = argv.includes("--seed");
const CHECK = argv.includes("--check");
const SAMPLE = argOf("--sample");
const OUTDIR = argOf("--outdir");
const EXPECT = argOf("--expect");
const JSON_OUT = argOf("--json");
const SHOT = argOf("--shot");

if (!SEED && !CHECK) {
  console.error("要么 --seed，要么 --check --expect <jobId>");
  process.exit(2);
}
if (SEED && (!SAMPLE || !OUTDIR)) {
  console.error("--seed 需要 --sample <图片> 与 --outdir <目录>");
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

const listJobs = async () => {
  const r = await call("list_jobs");
  if (!r.ok) throw new Error(`list_jobs 失败：${r.error}`);
  return r.value || [];
};

if (SEED) {
  const before = await listJobs();
  const enqueued = await call("enqueue_jobs", {
    specs: [
      {
        kind: "image",
        input: SAMPLE,
        outputDir: OUTDIR,
        params: { format: "jpg", quality: 88 },
      },
    ],
  });
  if (!enqueued.ok) {
    check("入队一个图片转换任务", false, enqueued.error);
  } else {
    const job = (enqueued.value || [])[0];
    if (!job) {
      check("入队返回任务", false, "空数组");
    } else {
      check("入队返回任务", true, `id=${job.id} status=${job.status}`);
      // 等它跑完（图片转换是秒级；真失败也要等出终态，才看得见是不是 failed）
      let latest = job;
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const all = await listJobs();
        const found = all.find((j) => j.id === job.id);
        if (found) latest = found;
        if (["done", "failed", "cancelled", "skipped"].includes(latest.status)) break;
        await page.waitForTimeout(400);
      }
      check("任务跑到终态", ["done", "failed", "cancelled", "skipped"].includes(latest.status), `status=${latest.status}`);
      check("任务成功完成", latest.status === "done", `status=${latest.status} message=${latest.message ?? ""}`);
      check("是在本次进程里新出现的（重启后要还认得它）", before.every((j) => j.id !== job.id), `before=${before.length} after=${(await listJobs()).length}`);
      // 写盘是 400ms 合并窗口 + 一次 rename：留足时间再让 PS 去关窗口
      await page.waitForTimeout(1200);
      if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ jobId: job.id, status: latest.status }, null, 2), "utf8");
      console.log(`seedJobId=${job.id} status=${latest.status}`);
    }
  }
}

if (CHECK) {
  const all = await listJobs();
  check("重启后任务列表不是空的", all.length > 0, `条数=${all.length}`);
  const found = EXPECT ? all.find((j) => j.id === EXPECT) : undefined;
  check("上一轮那个任务还在列表里", Boolean(found), EXPECT ? `expected=${EXPECT} 实际=${all.map((j) => `${j.id}:${j.status}`).join(",")}` : "没给 --expect");
  if (found) {
    check("它的状态仍是 done（不是被当成中断）", found.status === "done", `status=${found.status} errorKind=${found.errorKind ?? ""}`);
    check("输入名与输出路径都完整回来了", Boolean(found.inputName) && Boolean(found.output), `inputName=${found.inputName} output=${found.output}`);
  }
  if (SHOT) {
    // 任务列表这一屏：点右上那颗「队列」胶囊（`.qpill` → openTasks：编辑态切队列相、把列表真摆出来）。
    // 只进方法页看不到历史，主区只有空态——上一版就是这么拍空的。
    await page.evaluate(() => document.querySelector(".qpill")?.click());
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT}.png` });
    console.log(`shot=${SHOT}.png`);
  }
}

const failed = results.filter((r) => !r.pass);
if (JSON_OUT && CHECK) fs.writeFileSync(JSON_OUT, JSON.stringify({ results, failed: failed.length, total: results.length }, null, 2), "utf8");
console.log(`\n${failed.length ? "FAIL" : "PASS"} 共 ${results.length} 条 · 失败 ${failed.length}`);
await b.close();
process.exit(failed.length ? 1 : 0);
