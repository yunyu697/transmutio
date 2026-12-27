import { useEffect, useState } from "react";
import { Icon } from "./Icon";

import { UNKNOWN, bytes, dims, dur, pctInt } from "../lib/measure";
import type { Job } from "../lib/api";
import { findMethod } from "../catalog";
import { cfgOf, methodOf } from "../lib/cfgMark";
import { CfgSheet, type CfgOption } from "./CfgSheet";
import { ContextMenu } from "./ContextMenu";
import type { TaskQueueStats } from "@transmutio/task-queue";

export type TaskBucket = "all" | "video" | "audio" | "image";

const BUCKETS: Array<{ id: TaskBucket; label: string }> = [
  { id: "all", label: "全部" },
  { id: "video", label: "视频" },
  { id: "audio", label: "音频" },
  { id: "image", label: "图片" },
];

/** 任务归类只看输入类型：视频抽帧仍算视频任务，图片序列转视频按源归图片。 */
function bucketOf(job: Job): Exclude<TaskBucket, "all"> {
  if (job.kind.startsWith("video-")) return "video";
  if (job.kind.startsWith("audio-")) return "audio";
  return "image";
}

const STATUS_LABEL: Record<Job["status"], string> = {
  queued: "排队",
  running: "进行",
  done: "完成",
  failed: "失败",
  cancelled: "已取消",
  skipped: "已跳过",
};

function metaOf(job: Job): string {
  // 稿：视频行「1920×1080 · 62.4 MB」，音频行「03:12 · 8.2 MB」。入队时把探测值写进 __meta。
  const meta = (job.params as Record<string, unknown> | undefined)?.__meta as
    | { w?: number | null; h?: number | null; size?: number }
    | undefined;
  if (meta) {
    const parts: string[] = [];
    const d = dims(meta.w, meta.h);
    if (d !== UNKNOWN) parts.push(d);
    else if (job.durationSec) parts.push(dur(job.durationSec));
    if (meta.size) parts.push(bytes(meta.size));
    else if (job.outputSize) parts.push(bytes(job.outputSize));
    if (parts.length) return parts.join(" · ");
  }
  const parts: string[] = [];
  if (job.durationSec) parts.push(dur(job.durationSec));
  if (job.status === "done" && job.outputSize) parts.push(bytes(job.outputSize));
  else if (job.status === "running" && job.speed) parts.push(job.speed);
  if (!parts.length) parts.push(job.encoderUsed ?? job.kind);
  return parts.join(" · ");
}

function outputOf(job: Job): string {
  if (job.status === "done") return job.outputSize ? bytes(job.outputSize) : "已输出";
  if (job.status === "failed") return "未输出";
  return "—";
}

export function TaskList({
  tasks,
  stats,
  selected,
  onSelect,
  onCancel,
  onRetry,
  onOpenOutput,
  onOpenLog,
  onClearFinished,
  /** 单行移除：没在跑的行直接消失，在跑的行给后端跳过。 */
  onRemoveOne,
  /** 清空列表：连排队一起清，只有正在跑的会被后端留下。 */
  onClearAll,
  concurrency,
  onConcurrency,
  paused,
  onPause,
  onRecfg,
  onRemove,
  onClose,
}: {
  tasks: Job[];
  stats: TaskQueueStats;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onOpenOutput: (id: string) => void;
  onOpenLog: (id: string) => void;
  onClearFinished: () => void;
  onRemoveOne: (id: string) => Promise<void> | void;
  onClearAll: () => void;
  concurrency: number;
  onConcurrency: (value: number) => void;
  paused: boolean;
  onPause: (paused: boolean) => void;
  /** 批量换配置：把 target.params 并进 ids 这些同方法的行。 */
  onRecfg: (target: {
    kind: string;
    letter: string;
    name: string;
    label: string;
    params: Record<string, unknown>;
    ids: string[];
  }) => Promise<void>;
  /** 批量移除：正在跑的行后端会跳过。 */
  onRemove: (ids: string[]) => Promise<void>;
  /** 列里那一份才有关闭按钮：关上这一列，顶栏胶囊重新成为入口。抽屉自带出口，不传。 */
  onClose?: () => void;
}) {
  const [bucket, setBucket] = useState<TaskBucket>("all");
  /** 点过「忽略」的失败任务：汇总条收起，行本身仍留着。 */
  const [ignored, setIgnored] = useState<string[]>([]);
  /** 多选（稿的 S.sel）：单击单选、⌘/Ctrl 加减、Shift 连选、空白处或 Esc 清空。 */
  const [sel, setSel] = useState<string[]>(() => (selected ? [selected] : []));
  const [anchor, setAnchor] = useState<string | null>(selected);
  const [cfgOpen, setCfgOpen] = useState(false);
  /** 页脚「清理」菜单：一个按钮两层动作（清已结束 / 清空列表），省出页脚宽度。 */
  const [cleanMenu, setCleanMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    // 外部（例如面板里点「加入文件」）只改单选，这里跟随成单元素集合。
    setSel((prev) => (selected && !prev.includes(selected) ? [selected] : prev));
    if (selected) setAnchor(selected);
  }, [selected]);
  const pickOne = (id: string | null) => {
    setSel(id ? [id] : []);
    setAnchor(id);
    onSelect(id);
  };
  const toggleOne = (id: string) => {
    setSel((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    setAnchor(id);
    onSelect(id);
  };
  const counts: Record<TaskBucket, number> = {
    all: tasks.length,
    video: tasks.filter((t) => bucketOf(t) === "video").length,
    audio: tasks.filter((t) => bucketOf(t) === "audio").length,
    image: tasks.filter((t) => bucketOf(t) === "image").length,
  };
  const visible = bucket === "all" ? tasks : tasks.filter((t) => bucketOf(t) === bucket);
  /** 「清理已结束」只对完成 / 失败 / 已取消 / 已跳过有作用：后端 remove_finished 会留 running 与 queued。 */
  const finishedCount = tasks.filter((job) => job.status !== "running" && job.status !== "queued").length;
  /** 稿的失败汇总在列表顶部按配置分组成一条 banner，不占任务行的高度。 */
  const failGroups: Array<{ letter: string; name: string; jobs: Job[] }> = [];
  for (const job of visible) {
    if (job.status !== "failed" || ignored.includes(job.id)) continue;
    const cfg = cfgOf(job);
    const group = failGroups.find((g) => g.letter === cfg.letter && g.name === cfg.name);
    if (group) group.jobs.push(job);
    else failGroups.push({ letter: cfg.letter, name: cfg.name, jobs: [job] });
  }

  /** Shift 连选：从锚点到当前行（含），⌘/Ctrl 时不丢已有选择。 */
  const rangeTo = (id: string, add: boolean) => {
    const ids = visible.map((job) => job.id);
    const from = anchor ? ids.indexOf(anchor) : -1;
    const to = ids.indexOf(id);
    if (from < 0 || to < 0) {
      pickOne(id);
      return;
    }
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    const span = ids.slice(lo, hi + 1);
    setSel((prev) => (add ? Array.from(new Set([...prev, ...span])) : span));
    onSelect(id);
  };

  /** 稿：Esc 清空选择（弹层打开时先关弹层，由它自己处理）。 */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || cfgOpen) return;
      setSel([]);
      setAnchor(null);
      onSelect(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cfgOpen, onSelect]);

  const batch = sel.length > 1;
  // 图片压缩批次汇总：只统计 image-compress；成功 = 完成且没被标「未达标」。
  const compressSummary = tasks.some((job) => job.kind === "image-compress")
    ? {
        ok: tasks.filter(
          (job) => job.kind === "image-compress" && job.status === "done" && job.targetMet !== false,
        ).length,
        unmet: tasks.filter(
          (job) => job.kind === "image-compress" && job.status === "done" && job.targetMet === false,
        ).length,
        failed: tasks.filter((job) => job.kind === "image-compress" && job.status === "failed").length,
      }
    : null;
  // 稿的 selTasks() 取全部任务（不受当前分类过滤影响），切分类不会把已选行弄丢。
  const pickedJobs = batch ? tasks.filter((job) => sel.includes(job.id)) : [];
  const retryable = pickedJobs.filter(
    (job) => job.status === "failed" || job.status === "done" || job.status === "cancelled",
  );
  const failedPicked = pickedJobs.filter((job) => job.status === "failed").length;

  return (
    <aside className="tasks" aria-label="任务列表">
      <div className="tasks-head">
        <div className="tasks-tabs" role="tablist" aria-label="按类型筛选">
          {BUCKETS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={bucket === item.id}
              className={`tab ${bucket === item.id ? "on" : ""}`}
              onClick={() => setBucket(item.id)}
            >
              {item.label}
              <em>{counts[item.id]}</em>
            </button>
          ))}
        </div>
        <span className="spacer" />
        {compressSummary ? (
          <span className="tasks-sum">
            图片压缩：成功 {compressSummary.ok} / 未达标 {compressSummary.unmet} / 失败 {compressSummary.failed}
          </span>
        ) : null}
        {/* 列表自己的出口：收起这一列，顶栏「队列」胶囊随即出现。开只从胶囊来，关只从这里来。 */}
        {onClose ? (
          <button
            type="button"
            className="iconbtn tasks-close"
            title="收起任务列表"
            aria-label="收起任务列表"
            onClick={onClose}
          >
            <Icon name="close" size={13} />
          </button>
        ) : null}
      </div>

      <div className="tasks-card">
        <div className="tasks-thead" role="row">
          <span role="columnheader">配置</span>
          <span role="columnheader">文件</span>
          <span role="columnheader">进度</span>
          <span role="columnheader">状态</span>
          <span role="columnheader" className="r">
            输出
          </span>
        </div>

        {/* 暂停状态条：暂停时队列真的不动，界面必须在列表里说清楚「为什么不动」。
            以前只有底栏按钮换个字，用户看到一排「排队中」只会以为卡住了。 */}
        {paused ? (
          <div className="ibn pause" role="status" data-paused="1">
            <span className="tx">
              <b>队列已暂停</b>
              {stats.queued ? ` · ${stats.queued} 排队` : " · 不会开始新任务"}
            </span>
            <span className="ac">
              <button type="button" className="sm" onClick={() => onPause(false)}>
                继续
              </button>
            </span>
          </div>
        ) : null}

        <div
          className="tasks-rows"
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            setSel([]);
            setAnchor(null);
            onSelect(null);
          }}
        >
          {failGroups.map((group) => (
            <div key={`${group.letter}:${group.name}`} className="ibn err">
              <span className="tx">
                <b>
                  {group.letter}·{group.name} {group.jobs.length} 个失败
                </b>{" "}
                · {group.jobs[0].message ?? "处理失败"}
              </span>
              <span className="ac">
                <button type="button" className="sm" onClick={() => group.jobs.forEach((job) => onRetry(job.id))}>
                  重跑为兼容
                </button>
                <button
                  type="button"
                  className="sm"
                  onClick={() => setIgnored((list) => [...list, ...group.jobs.map((job) => job.id)])}
                >
                  忽略
                </button>
              </span>
            </div>
          ))}
          {!visible.length ? (
            // 空态只留一句状态：以前第二行「左侧选功能、中间定参数，然后加入文件」是操作说明，
            // 界面自己已经把这条路径摆在那儿了，复述只会让空态看着像文档（U-72）。
            <div className="tasks-empty">
              <b>{tasks.length ? "这个分类下没有任务" : "还没有任务"}</b>
            </div>
          ) : (
            visible.map((job, index) => {
              const cfg = cfgOf(job);
              const picked = sel.includes(job.id);
              /* 进度是整数百分比读数，画成文本走 `pctInt`；条宽仍要裸数值（CSS 里自己补 `%`）。 */
              const progressPct =
                job.status === "done" ? 100 : Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
              const row = (
                <div
                  key={job.id}
                  className="trow"
                  data-st={job.status}
                  data-sel={picked ? "1" : "0"}
                  role="row"
                  aria-selected={picked}
                  tabIndex={picked || (!sel.length && index === 0) ? 0 : -1}
                  onClick={(event) => {
                    if (event.shiftKey && anchor) rangeTo(job.id, event.metaKey || event.ctrlKey);
                    else if (event.metaKey || event.ctrlKey) toggleOne(job.id);
                    else pickOne(job.id);
                  }}
                  onDoubleClick={() => onOpenOutput(job.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") pickOne(job.id);
                    if (event.key === " ") {
                      event.preventDefault();
                      toggleOne(job.id);
                    }
                  }}
                  title={`${job.input}\n→ ${job.output}`}
                >
                  {/* 窄列（卡片 ≤560 时首列收到 64）里名字只有约 41px、真长名会截成「H.2…」，
                      而行 title 只有路径。全名挂在这里，悬停/读屏都还能拿到（U-55）；
                      列表里仍然只显示色标 + 字母 + 短名，不摊配置内容。 */}
                  <span className="tcfg" title={`配置 ${cfg.letter} · ${cfg.name}`} aria-label={`配置 ${cfg.letter} · ${cfg.name}`}>
                    <i className={`cd c${cfg.tone}`}>{cfg.letter}</i>
                    <em>{cfg.name}</em>
                  </span>
                  <span className="tfl">
                    <b>{job.inputName}</b>
                    <em>{metaOf(job)}</em>
                  </span>
                  <span className="tpg">
                    {job.status === "running" ? (
                      <>
                        <span className="bar">
                          <i style={{ width: `${progressPct}%` }} />
                        </span>
                        <em>{pctInt(progressPct)}</em>
                      </>
                    ) : job.status === "done" ? (
                      <em>用时 {job.durationSec ? dur(job.durationSec) : "—"}</em>
                    ) : (
                      <em>—</em>
                    )}
                  </span>
                  <span className="tst">
                    <i />
                    {STATUS_LABEL[job.status]}
                    {job.kind === "image-compress" && job.status === "done" && job.targetMet === false ? (
                      /* U-138：悬停里原来是「质量 — · 尝试 — 次」，破折号被「次」当了单位。
                         没值的那一段不写，两段都没有就不出 title。 */
                      <span
                        className="tunmet"
                        title={[
                          job.qualityUsed ? `质量 ${job.qualityUsed}` : "",
                          job.attemptsUsed ? `尝试 ${job.attemptsUsed} 次` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      >
                        未达标
                      </span>
                    ) : null}
                  </span>
                  <span className="trs">{outputOf(job)}</span>

                  <span className="tra">
                    {job.status === "failed" ? (
                      <button
                        type="button"
                        title="重试"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRetry(job.id);
                        }}
                      >
                        ↻
                      </button>
                    ) : null}
                    {job.status === "running" || job.status === "queued" ? (
                      <button
                        type="button"
                        title={job.status === "running" ? "取消这个任务" : "移出队列"}
                        aria-label={job.status === "running" ? "取消这个任务" : "移出队列"}
                        onClick={(e) => {
                          e.stopPropagation();
                          // 在跑的胶囊只能取消（后端拒绝删运行中的行），排队的一按就走。
                          if (job.status === "running") onCancel(job.id);
                          else void onRemoveOne(job.id);
                        }}
                      >
                        <Icon name="close" size={11} />
                      </button>
                    ) : (
                      // 结束的行（完成 / 失败 / 已取消 / 跳过）以前没有单行出口，只能整表清，
                      // 现在每行都能自己走。
                      <button
                        type="button"
                        title="从列表移除"
                        aria-label="从列表移除"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onRemoveOne(job.id);
                        }}
                      >
                        <Icon name="close" size={11} />
                      </button>
                    )}
                    {job.status === "done" ? (
                      <button
                        type="button"
                        title="打开输出目录"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenOutput(job.id);
                        }}
                      >
                        <Icon name="chevron-right" size={12} />
                      </button>
                    ) : null}
                    {job.logPath ? (
                      <button
                        type="button"
                        title="查看日志"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLog(job.id);
                        }}
                      >
                        ⋯
                      </button>
                    ) : null}
                  </span>
                </div>
              );
              return row;
            })
          )}
        </div>
      </div>

      <div className="tasks-foot">
        {batch ? (
          <>
            <span className="tfoot-sum">
              <b>已选 {pickedJobs.length} 项</b>
              {failedPicked ? (
                <>
                  {" "}
                  · <b className="e">{failedPicked}</b> 失败
                </>
              ) : null}
              {retryable.length ? ` · ${retryable.length} 可重跑` : ""}
            </span>
            <span className="tfoot-hint">批量动作只作用于已选行 · Esc 取消</span>
            <span className="spacer" />
            <button
              type="button"
              className="btn small ghost"
              disabled={!retryable.length}
              onClick={() => retryable.forEach((job) => onRetry(job.id))}
            >
              重跑
            </button>
            <button type="button" className="btn small ghost" onClick={() => setCfgOpen(true)}>
              换配置
            </button>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                void onRemove(pickedJobs.map((job) => job.id));
                setSel([]);
                setAnchor(null);
                onSelect(null);
              }}
            >
              移除
            </button>
            <button
              type="button"
              className="btn small primary"
              onClick={() => {
                setSel([]);
                setAnchor(null);
                onSelect(null);
              }}
            >
              取消
            </button>
          </>
        ) : (
          <>
            <span className="tfoot-sum">
              {stats.total} 个任务 · {stats.done} 完成
              {stats.failed ? ` · ${stats.failed} 失败` : ""}
              {stats.running ? ` · ${stats.running} 进行` : ""}
              {stats.queued ? ` · ${stats.queued} 排队` : ""}
            </span>
            <span className="spacer" />
            <label className="tfoot-inline">
              并发
              <select
                value={concurrency}
                onChange={(e) => onConcurrency(Number(e.target.value))}
                aria-label="并发数"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`btn small ${paused ? "primary" : "ghost"}`}
              onClick={() => onPause(!paused)}
            >
              {paused ? "继续队列" : "暂停队列"}
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="btn small ghost"
              disabled={!tasks.length}
              aria-haspopup="menu"
              aria-expanded={cleanMenu ? "true" : "false"}
              title="清理已结束的行，或清空整个列表"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setCleanMenu({ x: rect.left, y: rect.top - 6 });
              }}
            >
              清理
              <Icon name="chevron-down" size={10} />
            </button>
          </>
        )}
      </div>

      {cleanMenu ? (
        <ContextMenu
          x={cleanMenu.x}
          y={cleanMenu.y}
          label="清理任务列表"
          onClose={() => setCleanMenu(null)}
          entries={[
            {
              type: "item",
              id: "clear-finished",
              label: `清理已结束（${finishedCount}）`,
              icon: "trash",
              hint: "完成 / 失败 / 已取消",
              disabled: !finishedCount,
              onSelect: onClearFinished,
            },
            { type: "separator", id: "clear-sep" },
            {
              type: "item",
              id: "clear-all",
              label: `清空列表（${tasks.length}）`,
              icon: "trash",
              hint: "正在跑的行会留下",
              danger: true,
              disabled: !tasks.length,
              onSelect: onClearAll,
            },
          ]}
        />
      ) : null}

      {cfgOpen && pickedJobs.length ? (
        <CfgSheet
          jobs={pickedJobs}
          onClose={() => setCfgOpen(false)}
          onApplied={async (option: CfgOption) => {
            const ids = pickedJobs.filter((job) => methodOf(job) === option.methodId).map((job) => job.id);
            await onRecfg({
              kind: option.kind,
              letter: option.letter,
              name: option.scene.short,
              label: `${option.letter}·${option.scene.short}`,
              params: option.scene.params as Record<string, unknown>,
              ids,
            });
            setCfgOpen(false);
          }}
        />
      ) : null}
    </aside>
  );
}
