import type { MediaInfo, VideoParams } from "./api";
import { CODEC_LABELS, findContainer } from "./formats";

/**
 * 「校验类」方法的预检：转码 / 压缩都不改画面，所以预览不能画画面，
 * 只能回答「这批文件按这套参数会怎样、会不会白转、会不会当场失败」。
 *
 * 这里全部是可从探针结果与参数直接推出的事实，不做体积/画质预测：
 * 码率、分辨率、帧率只报「源 vs 目标」，不到「大概多少 MB」。
 */

export type PrecheckVerdict = "ok" | "note" | "bad";

export interface PrecheckNote {
  level: "info" | "warn";
  text: string;
}

export interface PrecheckRow {
  file: MediaInfo;
  verdict: PrecheckVerdict;
  /** 一行源信息（首条视频流 + 首条音频流）。 */
  source: string;
  /** 一行目标信息（参数换算后的写死值）。 */
  target: string;
  notes: PrecheckNote[];
}

export interface PrecheckSummary {
  rows: PrecheckRow[];
  ok: number;
  note: number;
  bad: number;
  /** 参数摘要，给浮层顶部那一条。 */
  paramLine: string;
}

function mbps(bps: number | null | undefined): string | null {
  if (!bps || bps <= 0) return null;
  const m = bps / 1_000_000;
  return `${m >= 10 ? m.toFixed(1) : m.toFixed(2).replace(/0$/, "")} Mbps`;
}

function kbpsLabel(kbps: number): string {
  return `${(kbps / 1000).toFixed(1).replace(/\.0$/, "")} Mbps`;
}

function codecLabel(name: string | null | undefined): string {
  if (!name) return "无";
  const key = name.toLowerCase();
  return CODEC_LABELS[key as keyof typeof CODEC_LABELS] ?? name.toUpperCase();
}

/** 参数摘要：一行说清「会按什么转」。 */
export function precheckParamLine(params: VideoParams): string {
  const spec = findContainer(params.container);
  const container = spec ? spec.label : params.container.toUpperCase();
  const rate =
    params.rateMode === "bitrate"
      ? `码率 ${kbpsLabel(params.bitrateKbps)}`
      : params.rateMode === "source"
        ? "码率跟随源"
        : `质量档 CRF ${params.quality}`;
  const res = params.resolution === "source" ? "分辨率不变" : `缩到 ${params.resolution}p`;
  const fps = params.fps === "source" ? "帧率不变" : `${params.fps} fps`;
  const audio =
    params.audioMode === "none" || params.volume?.mute
      ? "丢弃音轨"
      : params.audioRateMode === "source"
        ? "音轨码率跟随源"
        : `音轨 ${params.audioBitrateKbps} kbps`;
  return `${container} · ${codecLabel(params.codec)} · ${rate} · ${res} · ${fps} · ${audio}`;
}

/**
 * 单个文件的判定。`containerOk` 由面板按本机编码器能力算好传入
 * （这里不重复读 caps，避免两处判定漂移）。
 */
export function precheckVideo(
  file: MediaInfo,
  params: VideoParams,
  opts: { containerOk: boolean; containerNote?: string } = { containerOk: true },
): PrecheckRow {
  const notes: PrecheckNote[] = [];
  const srcW = file.width ?? 0;
  const srcH = file.height ?? 0;
  const srcFps = file.fps ?? null;
  const srcV = file.videoBitrate ?? null;
  const srcA = file.audioBitrate ?? null;

  const sourceParts = [
    file.videoCodec ? codecLabel(file.videoCodec) : "无视频流",
    srcW && srcH ? `${srcW}×${srcH}` : "尺寸未知",
    srcFps ? `${Number(srcFps.toFixed(2))} fps` : "帧率未知",
    mbps(srcV) ?? (file.bitrate ? `总 ${mbps(file.bitrate)}` : "码率未知"),
  ];
  const audioPart =
    params.audioMode === "none" || params.volume?.mute
      ? "音轨将被丢弃"
      : file.audioCodec
        ? `${codecLabel(file.audioCodec)} ${mbps(srcA) ?? ""}`.trim()
        : "无音轨";
  sourceParts.push(audioPart);

  const targetH = params.resolution === "source" ? srcH : Number(params.resolution);
  const targetFps = params.fps === "source" ? srcFps : Number(params.fps);
  const targetV =
    params.rateMode === "bitrate"
      ? params.bitrateKbps * 1000
      : params.rateMode === "source"
        ? srcV
        : null;

  const targetParts = [
    codecLabel(params.codec),
    params.rateMode === "quality"
      ? `CRF ${params.quality}（体积以编码结果为准）`
      : targetV
        ? `码率 ${mbps(targetV)}`
        : "码率未知",
    targetH ? (params.resolution === "source" ? `${targetH}p（不缩放）` : `${targetH}p`) : "分辨率未知",
    targetFps ? `${Number(targetFps.toFixed(2))} fps` : "帧率不变",
  ];
  if (params.audioMode === "none" || params.volume?.mute) targetParts.push("无音轨");
  else if (!file.audioCodec) targetParts.push("无音轨（源没有音轨）");
  else if (params.audioRateMode === "source") targetParts.push(`音轨跟随源${srcA ? `（${mbps(srcA)}）` : ""}`);
  else targetParts.push(`音轨 ${params.audioBitrateKbps} kbps`);

  // 探针失败：入队后 ffmpeg 连输入都打不开，这是会当场失败的一条。
  if (file.error) {
    notes.push({ level: "warn", text: `探测失败：${file.error}` });
  } else if (!srcW || !srcH) {
    notes.push({ level: "warn", text: "探不到画面尺寸：烧录字幕、按位置叠加水印会因为拿不到基准尺寸而失败" });
  }

  if (params.resolution !== "source" && srcH && targetH) {
    if (targetH > srcH) {
      notes.push({ level: "warn", text: `目标 ${targetH}p 高于源 ${srcH}p：会被放大，不会变清楚` });
    } else if (targetH < srcH) {
      notes.push({ level: "info", text: `源 ${srcH}p → ${targetH}p（像素减少）` });
    } else {
      notes.push({ level: "info", text: `目标分辨率与源相同（${targetH}p），等于不缩放` });
    }
  }

  if (params.fps !== "source" && srcFps) {
    if (Number(params.fps) > srcFps + 0.01) {
      notes.push({ level: "warn", text: `源 ${Number(srcFps.toFixed(2))} fps → 目标 ${params.fps} fps：只会重复帧，不会更流畅` });
    } else if (Number(params.fps) < srcFps - 0.01) {
      notes.push({ level: "info", text: `源 ${Number(srcFps.toFixed(2))} fps → ${params.fps} fps（丢帧）` });
    }
  }

  if (params.rateMode === "bitrate" && srcV) {
    const targetKbps = params.bitrateKbps;
    const sourceKbps = srcV / 1000;
    if (targetKbps >= sourceKbps * 0.98) {
      notes.push({
        level: "warn",
        text: `目标 ${kbpsLabel(targetKbps)} 不低于源 ${kbpsLabel(sourceKbps)}：这样转不会更小`,
      });
    } else {
      notes.push({ level: "info", text: `码率 ${kbpsLabel(sourceKbps)} → ${kbpsLabel(targetKbps)}` });
    }
  }
  if (params.rateMode === "source" && !srcV) {
    notes.push({ level: "info", text: "选了「保持原始」但探不到源码率：后端会回落到 4000 kbps" });
  }

  if (!file.audioCodec && params.audioMode !== "none" && !params.volume?.mute) {
    notes.push({ level: "warn", text: "源没有音轨：输出也不会凭空多一条，音轨参数对它不起作用" });
  }

  if (params.speed && params.speed !== 1) {
    notes.push({ level: "info", text: `变速 ${params.speed}×：时长与音调按面板上的设置改变，码率含义不变` });
  }

  if (!opts.containerOk) {
    notes.push({ level: "warn", text: opts.containerNote ?? "本机没有能与该容器搭配的编码器" });
  }

  if (!file.durationSec) {
    notes.push({ level: "warn", text: "读不到时长：进度百分比与剩余时间没法给" });
  }

  const bad = Boolean(file.error) || (!srcW && params.watermark?.enabled) || (!srcW && params.subtitle?.enabled);
  const warn = notes.some((n) => n.level === "warn");
  return {
    file,
    verdict: bad ? "bad" : warn ? "note" : "ok",
    source: sourceParts.filter(Boolean).join(" · "),
    target: targetParts.filter(Boolean).join(" · "),
    notes,
  };
}

export function precheckVideos(
  files: MediaInfo[],
  params: VideoParams,
  opts: { containerOk: boolean; containerNote?: string } = { containerOk: true },
): PrecheckSummary {
  const rows = files.map((file) => precheckVideo(file, params, opts));
  return {
    rows,
    ok: rows.filter((r) => r.verdict === "ok").length,
    note: rows.filter((r) => r.verdict === "note").length,
    bad: rows.filter((r) => r.verdict === "bad").length,
    paramLine: precheckParamLine(params),
  };
}
