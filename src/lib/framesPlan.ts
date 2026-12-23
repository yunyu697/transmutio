/**
 * 视频转图片序列的抽帧计划：只报「会出多少张、抽哪些时刻、输出多大、命名到几号」，
 * 不预估体积（PNG/JPG 体积取决于画面内容，猜一个数只会骗人）。
 */

import type { FramesParams, MediaInfo } from "./api";
import { framerate } from "./measure";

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

/**
 * 后端 `render_name` 的镜像（jobs.rs:403）：模板空就用源名，令牌 `{name}/{date}/{index}/{ext}`，
 * 路径分隔符与 Windows 保留字符换 `_`、去掉首尾点号、结果空了回退源名。
 * 两边必须同一口径——预览上写的名字和真出图的名字不一致，等于没预览。
 */
export function renderName(template: string, stem: string, date: string, index: number, ext: string): string {
  const raw = (template ?? "").trim();
  if (!raw) return stem;
  const filled = raw
    .replace(/\{name\}/g, stem)
    .replace(/\{date\}/g, date)
    .replace(/\{index\}/g, String(index))
    .replace(/\{ext\}/g, ext);
  const cleaned = filled
    .replace(/[/\\:*?"<>|]/g, "_")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  return cleaned || stem;
}

/** 命名模板对抽帧生效时，`{index}` 指的是「这个视频在整批里的第几个」，帧号则跨视频连续。 */
export interface FramesNaming {
  /** 输出命名模板（空 = 沿用改名前的行为：各按自己文件名、各自从 0001 数） */
  template?: string;
  /** `{date}` 的取值，与后端一样是 8 位 YYYYMMDD */
  date?: string;
  /** 这个视频在整批里的序号，从 1 起（`{index}` 用它） */
  index?: number;
  /** 第一帧的帧号（整批连续编号时由前面的视频累计出来） */
  firstFrame?: number;
}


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

export function planFrames(
  file: MediaInfo | null,
  params: FramesParams,
  naming: FramesNaming = {},
): FramesPlan | null {
  if (!file) return null;
  const rawFps = INT(params.fps, 1);
  const fps = Math.min(FRAMES_FPS_MAX, Math.max(FRAMES_FPS_MIN, rawFps || FRAMES_FPS_MIN));
  const fpsRejected = rawFps !== fps;
  const width = Math.max(0, INT(params.width, 0));
  const ext: "png" | "jpg" = params.format === "jpg" ? "jpg" : "png";
  const duration = file.durationSec && file.durationSec > 0 ? file.durationSec : null;
  const count = framesEstimate(duration, fps);
  const { w, h } = framesOutputSize(file.width ?? null, file.height ?? null, width);
  const template = (naming.template ?? "").trim();
  const sourceStem = fileStem(file.name);
  const stem = template ? renderName(template, sourceStem, naming.date ?? "", naming.index ?? 1, ext) : sourceStem;
  const first = Math.max(1, naming.firstFrame ?? 1);
  const pad = (count ?? 0) + first > 9999 ? 5 : 4;
  const nameFrom = `${stem}-${String(first).padStart(pad, "0")}.${ext}`;
  const nameTo = `${stem}-${String(first + (count ?? 1) - 1).padStart(pad, "0")}.${ext}`;

  const warnings: string[] = [];
  if (fpsRejected) {
    warnings.push(`每秒帧数只接受 ${FRAMES_FPS_MIN}–${FRAMES_FPS_MAX} 的整数，当前填的是 ${rawFps}：入队会被后端拒绝，预览先按 ${fps} 算。`);
  }
  if (file.fps && fps > file.fps) {
    warnings.push(`每秒 ${fps} 帧超过源片 ${framerate(file.fps)}：同一帧会被重复写多次，多出来的是一堆重复图。`);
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
    `文件名从 ${stem}-${String(first).padStart(4, "0")} 顺序编号，同一目录已有同名会加 (1)，不覆盖；中途失败会删掉临时目录，不留半套。`,
    template
      ? "命名模板对整批生效：{name} 取各自的源文件名，帧号跨视频接着数（不是一个视频从 0001 重来），所以整批不会撞名。"
      : "命名模板留空就按源文件名编号；填了就整批都按模板，{date} 是 8 位年月日、{index} 是第几个视频、{ext} 是扩展名。",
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
  /** 整批的第一张 / 最后一张（模板生效时是连续编号，逐项相加看单个视频会骗人） */
  nameFrom: string | null;
  nameTo: string | null;
  /** 命名模板有没有生效（决定编号是「整批连续」还是「各片各自从 0001」） */
  templated: boolean;
}

/**
 * 多文件各自的计划：抽帧是「一个视频一个任务」，每个视频按自己时长算张数。
 * 没有命名模板时各按自己的文件名编号，合计只能是逐项相加；
 * 有模板时整批共用一个模板、帧号跨视频连续，所以要从上一个视频的张数接着数。
 */
export function planFramesBatch(files: MediaInfo[], params: FramesParams, naming: FramesNaming = {}): FramesBatch {
  const template = (naming.template ?? "").trim();
  let offset = 1;
  const rows = files
    .map((file, i) => {
      const plan = planFrames(file, params, {
        ...naming,
        index: i + 1,
        firstFrame: template ? offset : 1,
      });
      if (plan && template && plan.count !== null) offset += plan.count;
      return { file, plan, runnable: !file.error };
    })
    .filter((row): row is FramesBatchRow => Boolean(row.plan));
  const known = rows.filter((row) => row.plan.count !== null);
  const total = known.length === rows.length ? rows.reduce((sum, row) => sum + (row.plan.count ?? 0), 0) : null;
  return {
    rows,
    total,
    unknown: rows.length - known.length,
    nameFrom: rows.length ? rows[0].plan.nameFrom : null,
    nameTo: rows.length ? rows[rows.length - 1].plan.nameTo : null,
    templated: Boolean(template),
  };
}
