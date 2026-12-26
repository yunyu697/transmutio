#!/usr/bin/env node
/* 批 S（P-55）判据：退出兜底必须挂在「请求退出之后」，且只挂一次、只兜住「该走的没走」。
 *
 * 为什么要有这条判据：P-47 修好的那个缺陷（三窗全关时只有 `ExitRequested`、没有 `Exit`，
 * 进程挂 25 s 以上）在代码里只体现为几行，机侧只有 `probe67` 的读数能看见。谁在某次重构里
 * 把 `arm_exit_watchdog(app)` 挪走或删掉，源码判据、type-check、ship、CI 全绿，直到有人
 * 又碰到「关不掉」。所以把它变成构建期判据，并带坏输入自证。
 *
 * 规则
 *   watchdog-armed    —— `RunEvent::ExitRequested` 分支里必须同时留痕并挂兜底。
 *   watchdog-not-exit —— `RunEvent::Exit` 分支不许挂兜底：那时进程本来就要走了，
 *                        再留一个 sleep + exit 的线程只会让「正常退出」也变成被兜底杀。
 *   watchdog-once     —— 兜底体内用 `EXIT_WATCHDOG.swap(true, …)` 去重，且到点 `process::exit(0)`。
 *   watchdog-window   —— `exit_watchdog_ms()` 落在 800–3000 ms：短了截断关闭链路的落盘，
 *                        长了用户等不到（正常退出 267 ms，1.2 s 给落盘留了余量）。
 *   close-lands-first —— `CloseRequested` 分支必须调 `close_sequence(`：落盘在关闭请求里做完，
 *                        兜底只管走人，不许把落盘挪进兜底线程。
 *
 * 五种都从现状（合规）代码反推：先跑现状必须 0 命中，再把规则改坏做反证必须真红。
 */
import fs from "node:fs";
import path from "node:path";

const TARGET = path.resolve(process.cwd(), "src-tauri", "src", "shutdown.rs");
const MIN_MS = 800;
const MAX_MS = 3000;

// 注释剥离：整段 `/* … *\/` 与行尾 `// …` 换成等长空白（换行保留，行号不变）。
// 本文件自己就写着「删掉 arm_exit_watchdog(app) 会红」，不剥注释会把注释当代码判。
function stripComments(src) {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return noBlock.replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

/** 从 `from` 行起，返回第 count 行窗口里的文本（含起始行）。 */
function window(lines, from, count) {
  return lines.slice(from, from + count).join("\n");
}

export function checkShutdownSource(raw) {
  const code = stripComments(raw);
  const lines = code.split(/\r?\n/);
  const hits = [];
  const add = (rule, line, why) => hits.push({ rule, line: Math.max(1, line), why });

  // watchdog-armed：ExitRequested 分支（含其前一行 `match event {` 不算）里必须两件事都做。
  const reqIdx = lines.findIndex((l) => l.includes("RunEvent::ExitRequested"));
  if (reqIdx < 0) {
    add("watchdog-armed", 1, "找不到 `RunEvent::ExitRequested` 分支：兜底没有挂载点");
  } else {
    const body = window(lines, reqIdx, 6);
    if (!body.includes("arm_exit_watchdog(app)")) {
      add("watchdog-armed", reqIdx + 1, "`ExitRequested` 分支里没有 `arm_exit_watchdog(app)`：请求退出后没人兜底");
    }
    if (!/trace\(\s*app\s*,/.test(body)) {
      add("watchdog-armed", reqIdx + 1, "`ExitRequested` 分支里没有留痕：机侧 `probe67` 读不到这一段的时序");
    }
  }

  // watchdog-not-exit：Exit 分支不许挂兜底。
  const exitIdx = lines.findIndex((l) => /RunEvent::Exit\s*=>/.test(l));
  if (exitIdx >= 0 && window(lines, exitIdx, 4).includes("arm_exit_watchdog")) {
    add("watchdog-not-exit", exitIdx + 1, "`Exit` 分支里挂了兜底：正常退出会变成被兜底杀，线程也白留");
  }

  // watchdog-once：去重 + 到点走人。
  const armIdx = lines.findIndex((l) => /pub fn arm_exit_watchdog\(/.test(l));
  if (armIdx < 0) {
    add("watchdog-once", 1, "找不到 `arm_exit_watchdog` 的定义");
  } else {
    const body = window(lines, armIdx, 16);
    if (!/EXIT_WATCHDOG\.swap\(\s*true/.test(body)) {
      add("watchdog-once", armIdx + 1, "兜底没有用 `EXIT_WATCHDOG.swap(true, …)` 去重：多次 `ExitRequested` 会起多个线程");
    }
    if (!/std::process::exit\(\s*0\s*\)/.test(body)) {
      add("watchdog-once", armIdx + 1, "兜底线程没有 `std::process::exit(0)`：到点了还是不走");
    }
  }

  // watchdog-window：时长区间。
  const msIdx = lines.findIndex((l) => /pub const fn exit_watchdog_ms\(/.test(l));
  if (msIdx < 0) {
    add("watchdog-window", 1, "找不到 `exit_watchdog_ms()`：时长写死在别处就改不动也判不了");
  } else {
    const body = window(lines, msIdx, 4);
    const num = body.match(/\b(\d{3,5})\b/);
    if (!num) {
      add("watchdog-window", msIdx + 1, "`exit_watchdog_ms()` 里读不到数字");
    } else {
      const ms = Number(num[1]);
      if (ms < MIN_MS || ms > MAX_MS) {
        add("watchdog-window", msIdx + 1, `兜底窗口 ${ms} ms 越界（要求 ${MIN_MS}–${MAX_MS}）`);
      }
    }
  }

  // close-lands-first：落盘在 CloseRequested 分支里，不在兜底线程里。
  const closeIdx = lines.findIndex((l) => l.includes("WindowEvent::CloseRequested"));
  if (closeIdx < 0) {
    add("close-lands-first", 1, "找不到 `CloseRequested` 分支：落盘没有挂载点");
  } else if (!window(lines, closeIdx, 24).includes("close_sequence(")) {
    add("close-lands-first", closeIdx + 1, "`CloseRequested` 分支里没调 `close_sequence(`：落盘被挪走了，兜底会截断它");
  }

  return hits;
}

const raw = fs.readFileSync(TARGET, "utf8");
const hits = checkShutdownSource(raw);

// 坏输入自证：每条规则改坏一次，必须**只**由它自己判红；好输入必须 0 命中。
// 只跑「改坏必须红」不够——判据自己坏掉（比如正则写错）也会全绿，所以好输入那一半同样要断言。
if (process.argv.includes("--self-test")) {
  const cases = [
    ["watchdog-armed", raw.replace("            arm_exit_watchdog(app);", "            // arm 挪走了")],
    ["watchdog-not-exit", raw.replace("tauri::RunEvent::Exit => trace(app, \"run-event Exit\"),", "tauri::RunEvent::Exit => { trace(app, \"run-event Exit\"); arm_exit_watchdog(app); }")],
    ["watchdog-once", raw.replace("EXIT_WATCHDOG.swap(true, Ordering::SeqCst)", "EXIT_WATCHDOG.load(Ordering::SeqCst)")],
    ["watchdog-window", raw.replace("    1200\n", "    400\n")],
    ["close-lands-first", raw.replace("close_sequence(", "close_sequence_gone(")],
  ];
  let bad = 0;
  for (const [rule, mutated] of cases) {
    if (mutated === raw) {
      console.error(`[shutdown] 自证失败：坏输入「${rule}」没改到源码（替换目标已变）`);
      bad++;
      continue;
    }
    const got = checkShutdownSource(mutated).map((h) => h.rule);
    if (!got.includes(rule)) {
      console.error(`[shutdown] 自证失败：把「${rule}」改坏后没判红（实际命中 ${got.join(",") || "无"}）`);
      bad++;
    }
  }
  if (hits.length !== 0) {
    console.error(`[shutdown] 自证失败：好输入（现状源码）应当 0 命中，实际 ${hits.length}`);
    bad++;
  }
  if (bad > 0) process.exit(1);
  console.log("[shutdown] 通过：兜底挂在退出请求上、只挂一次、窗口 1.2 s，落盘仍在关闭链路里");
  console.log(`[shutdown] 自证通过：好输入 0 处；坏输入 ${cases.length} 种各自判红`);
  process.exit(0);
}

if (hits.length === 0) {
  console.log("[shutdown] 通过：兜底挂在退出请求上、只挂一次、窗口 1.2 s，落盘仍在关闭链路里");
  process.exit(0);
}

console.error(`[shutdown] 红：${hits.length} 处`);
for (const hit of hits) {
  console.error(`  ${hit.rule}  src-tauri/src/shutdown.rs:${hit.line}`);
  console.error(`    ${hit.why}`);
}
process.exit(1);
