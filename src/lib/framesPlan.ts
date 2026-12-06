/**
 * 视频转图片序列的抽帧计划：只报「会出多少张、抽哪些时刻、输出多大、命名到几号」，
 * 不预估体积（PNG/JPG 体积取决于画面内容，猜一个数只会骗人）。
 */

import type { FramesParams, MediaInfo } from "./api";

/** 后端 `validate_frames` 的硬范围：1..60，越界直接拒单。 */
export const FRAMES_FPS_MIN = 1;
export const FRAMES_FPS_MAX = 60;

export interface FramesSample {
  /** 取样时刻（秒） */
  sec: number;
  /** 按当前 fps 这个时刻落在第几帧（从 1 起） */
  index: number;
}

export interface FramesPlan {
  /** 生效 fps（钳到 1..60 之后） */
  fps: number;
  /** 原值是否越界（越界时入队会被拒，预览也按钳后值算） */
  fpsRejected: boolean;
  /** 估算张数；探不到时长时为 null —— 不给假数字 */
  count: number | null;
  /** 帧间隔毫秒 */
  intervalMs: number | null;
  outW: number | null;
  outH: number | null;
  /** 输出名从 … 到 …（不含扩展名的 stem 段） */
  nameFrom: string;
  nameTo: string;
  ext: "png" | "jpg";
  samples: FramesSample[];
  warnings: string[];
  notes: string[];
}

const INT = (value: unknown, fallback: number) => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
};

const fileStem = (name: string) => name.replace(/\.\w+$/, "");

/** `scale=-2` 只保证偶数，不保证等比取整到位；这里按同一口径算显示值。 */
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function framesOutputSize(
  srcW: number | null,
  srcH: number | null,
  width: number,
): { w: number | null; h: number | null } {
  if (!srcW || !srcH) return { w: width > 0 ? width : null, h: null };
  if (width <= 0) return { w: srcW, h: srcH };
  return { w: Math.round(width), h: even((srcH * width) / srcW) };
}

/** 估算张数：fps 滤镜按固定间隔重采样，VFR 源可能差一两张，所以对外只说「约」。 */
export function framesEstimate(durationSec: number | null, fps: number): number | null {
  if (!durationSec || durationSec <= 0) return null;
  return Math.max(1, Math.round(durationSec * fps));
}

/** 帧带取样：时间上等分 6 格（不随 fps 变），帧号按当前 fps 折算。 */
export function framesSamples(durationSec: number | null, fps: number, count: number | null, take = 6): FramesSample[] {
  if (count === null) return [];
  const n = Math.max(1, Math.min(take, count));
  if (n === 1) return [{ sec: 0, index: 1 }];
  if (count < take || !durationSec) {
    // 帧太少时直接取前 n 帧，避免同一帧在带子里重复出现
    return Array.from({ length: n }, (_, i) => ({ sec: i / fps, index: i + 1 }));
  }
  return Array.from({ length: n }, (_, i) => {
    const sec = (durationSec * i) / (n - 1);
    return { sec, index: Math.min(count, Math.round(sec * fps) + 1) };
  });
}

export function planFrames(file: MediaInfo | null, params: FramesParams): FramesPlan | null {
  if (!file) return null;
  const rawFps = INT(params.fps, 1);
  const fps = Math.min(FRAMES_FPS_MAX, Math.max(FRAMES_FPS_MIN, rawFps || FRAMES_FPS_MIN));
  const fpsRejected = rawFps !== fps;
  const width = Math.max(0, INT(params.width, 0));
  const ext: "png" | "jpg" = params.format === "jpg" ? "jpg" : "png";
  const duration = file.durationSec && file.durationSec > 0 ? file.durationSec : null;
  const count = framesEstimate(duration, fps);
  const { w, h } = framesOutputSize(file.width ?? null, file.height ?? null, width);
  const stem = fileStem(file.name);
  const pad = count && count > 9999 ? 5 : 4;
  const nameFrom = `${stem}-${String(1).padStart(pad, "0")}.${ext}`;
  const nameTo = `${stem}-${String(count ?? 1).padStart(pad, "0")}.${ext}`;

  const warnings: string[] = [];
  if (fpsRejected) {
    warnings.push(`每秒帧数只接受 ${FRAMES_FPS_MIN}–${FRAMES_FPS_MAX} 的整数，当前填的是 ${rawFps}：入队会被后端拒绝，预览先按 ${fps} 算。`);
  }
  if (file.fps && fps > file.fps) {
    warnings.push(`每秒 ${fps} 帧超过源片 ${Math.round(file.fps)} fps：同一帧会被重复写多次，多出来的是一堆重复图。`);
  }
  if (width > 0 && file.width && width > file.width) {
    warnings.push(`目标宽 ${Math.round(width)} 大于源宽 ${file.width}：只是插值放大，不会多出细节。`);
  }
  if (!duration) {
    warnings.push("探不到这个视频的时长：不估算张数，实际会一直抽到片尾。");
  }
  if (count && count > 3000) {
    warnings.push(`约 ${count} 张：一次出图很多，建议先降 fps 或把片段剪短。`);
  }
  if (width <= 0 && !file.width) {
    warnings.push("读不到源画幅：输出按源宽算，实际尺寸以解码结果为准。");
  }

  const notes = [
    "张数是「时长 × fps」的估算：fps 滤镜按固定间隔重采样，源片不是恒定帧率时实际会差一两张，以结果为准。",
    "画幅：宽度填 0 就保持源宽，填了就等比缩到该宽、高度取偶（scale=-2）；放大只是插值，不会更清楚。",
    `文件名从 ${stem}-0001 顺序编号，同一目录已有同名会加 (1)，不覆盖；中途失败会删掉临时目录，不留半套。`,
    "帧带在时间上等分取 6 格示意（帧号按当前 fps 折算），不是导出顺序里的每一帧；PNG 无损，JPG 读质量档，体积以编码结果为准。",
  ];

  return {
    fps,
    fpsRejected,
    count,
    intervalMs: Math.round(1000 / fps),
    outW: w,
    outH: h,
    nameFrom,
    nameTo,
    ext,
    samples: framesSamples(duration, fps, count),
    warnings,
    notes,
  };
}

export interface FramesBatchRow {
  file: MediaInfo;
  plan: FramesPlan;
  /** 这个视频单独跑会不会产生任务（读不出信息的文件不入队） */
  runnable: boolean;
}

export interface FramesBatch {
  rows: FramesBatchRow[];
  /** 合计张数；任何一个探不到时长就整体为 null —— 不给假总数 */
  total: number | null;
  /** 探不到时长的视频数（合计为 null 时说明原因） */
  unknown: number;
}

/**
 * 多文件各自的计划：抽帧是「一个视频一个任务」，每个视频按自己时长算张数、按自己名字编号，
 * 所以合计只能是逐项相加，不能拿第一个的时长乘个数。
 */
export function planFramesBatch(files: MediaInfo[], params: FramesParams): FramesBatch {
  const rows = files
    .map((file) => ({ file, plan: planFrames(file, params), runnable: !file.error }))
    .filter((row): row is FramesBatchRow => Boolean(row.plan));
  const known = rows.filter((row) => row.plan.count !== null);
  const total = known.length === rows.length ? rows.reduce((sum, row) => sum + (row.plan.count ?? 0), 0) : null;
  return { rows, total, unknown: rows.length - known.length };
}
