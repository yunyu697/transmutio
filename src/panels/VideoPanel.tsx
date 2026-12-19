import { useEffect, useMemo, useRef, useState } from "react";
import { formatBytes, formatDuration } from "@transmutio/design-tokens";
import { api, type Capabilities, type DevicePreset, type Job, type MediaInfo, type SubtitleParams, type VideoParams, type WatermarkParams } from "../lib/api";
import { EditStage, fmtTC, type StageSpec, type StageTrack } from "../components/EditStage";
import {
  AudioBitrateField,
  CommandFold,
  DropZone,
  Field,
  FileTable,
  Group,
  OutputDirBar,
  OutputNaming,
  QualityTierField,
  Segmented,
  SwitchRow,
  VideoBitrateField,
  useMediaFiles,
  type NamingPrefs,
} from "./shared";
import { applyFirstScene, initialSceneId, loadPanelPrefs, savePanelPrefs } from "../lib/panelPrefs";
import { WATERMARK_DEFAULTS, normalizeWatermark, pickFontFile, pickWatermarkImage } from "../lib/watermark";
import {
  SUBTITLE_DEFAULTS,
  SUBTITLE_SOFT_CONTAINERS,
  normalizeSubtitle,
  pickSubtitleFile,
} from "../lib/subtitle";
import {
  CODEC_LABELS,
  VIDEO_CONTAINERS,
  containerAvailable,
  containerCodecs,
  findContainer,
  formatProbeNotice,
} from "../lib/formats";
import { GifPanel, MergePanel, MuxPanel } from "./CompositePanels";
import { Icon } from "../components/Icon";
import { PresetBlock } from "../components/PresetBlock";
import { PrecheckSheet, type PrecheckCommand } from "../components/PrecheckSheet";
import { precheckVideos } from "../lib/videoPrecheck";
import { PresetBar } from "../components/PresetBar";
import { findMethod } from "../catalog";
import { SPEED_MAX, SPEED_MIN, SPEED_PRESETS, SPEED_STEP, speedLabel } from "../lib/speed";
import { loadCustomScenes, renameCustomScene, saveCustomScenes, scenesFor, type Scene } from "../lib/scenes";

/** 体积粗估：给任意一套参数算 bytes，场景 chip 的「≈N%」和底栏估算共用。 */
function estimateBytesFor(p: VideoParams, duration: number, sourceVideoKbps: number, sourceAudioKbps: number) {
  // 「保持原始」优先用探测到的源视频码率，探测不到时按固定 4000 kbps 估算（与后端一致）。
  const videoKbps =
    p.rateMode === "bitrate"
      ? p.bitrateKbps
      : p.rateMode === "source"
        ? (sourceVideoKbps > 0 ? sourceVideoKbps : 4000)
        : qualityHintKbps(p.resolution, p.quality);
  const audioKbps =
    p.audioMode === "none"
      ? 0
      : p.audioRateMode === "source"
        ? (sourceAudioKbps > 0 ? sourceAudioKbps : 128)
        : p.audioBitrateKbps;
  return ((videoKbps + audioKbps) * 1000 * duration) / 8;
}

const DEFAULT_PARAMS: VideoParams = {
  container: "mp4",
  codec: "h264",
  encoder: "auto",
  rateMode: "quality",
  quality: 23,
  bitrateKbps: 8000,
  audioRateMode: "bitrate",
  resolution: "source",
  fps: "source",
  crop: "source",
  cropMode: "ratio",
  cropXPct: 5,
  cropYPct: 5,
  cropWPct: 90,
  cropHPct: 90,
  rotation: "0",
  audioMode: "aac",
  audioBitrateKbps: 192,
  hwDecode: true,
  faststart: true,
  speed: 1,
  keepPitch: true,
  watermark: { ...WATERMARK_DEFAULTS },
  subtitle: { ...SUBTITLE_DEFAULTS, extraPaths: [] },
  volume: { enabled: false, gainDb: 0, mute: false },
  split: { mode: "copy", container: "mp4", segmentIndex: 0, startSec: 0, endSec: 30 },
};

/** 字幕落点：编辑台注脚与画面叠层都用这一份话术。 */
const POSITION_LABEL: Record<string, string> = { bottom: "底部", middle: "居中", top: "顶部" };

/** 分段文本解析：每行「开始-结束」，单位秒；格式非法返回 null。 */
function parseSegments(text: string): { startSec: number; endSec: number }[] | null {
  const segments: { startSec: number; endSec: number }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const startSec = Number(match[1]);
    const endSec = Number(match[2]);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
      return null;
    }
    segments.push({ startSec, endSec });
  }
  return segments.length ? segments : null;
}

/** 水印位置九宫格：每行一组，配合「自定义坐标」一起构成 3×3 + 自定义。 */
const WATERMARK_ROWS: { value: string; label: string }[][] = [
  [
    { value: "nw", label: "左上" },
    { value: "n", label: "上" },
    { value: "ne", label: "右上" },
  ],
  [
    { value: "w", label: "左" },
    { value: "c", label: "居中" },
    { value: "e", label: "右" },
  ],
  [
    { value: "sw", label: "左下" },
    { value: "s", label: "下" },
    { value: "se", label: "右下" },
  ],
];

/** 自定义矩形裁剪的取值（相对源画面宽高的百分比）。 */
interface RectValue {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clampPct = (value: number) =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

/** 框选拖拽：按下到抬起的两个点归一化成「左上角 + 宽高」，最小 1%。 */
function dragRect(drag: { sx: number; sy: number; cx: number; cy: number }): RectValue {
  const x = Math.min(drag.sx, drag.cx);
  const y = Math.min(drag.sy, drag.cy);
  const w = Math.max(1, Math.abs(drag.cx - drag.sx));
  const h = Math.max(1, Math.abs(drag.cy - drag.sy));
  return {
    x: clampPct(Math.min(x, 100 - w)),
    y: clampPct(Math.min(y, 100 - h)),
    w: clampPct(w),
    h: clampPct(h),
  };
}

/** 预览帧 + 框选覆盖层：在画面上拖拽即回填百分比，数值输入框与框选双向同步。 */
function RectCropEditor(props: {
  url: string | null;
  loading: boolean;
  error: string | null;
  aspect: number;
  sourceWidth?: number | null;
  sourceHeight?: number | null;
  value: RectValue;
  onChange: (next: RectValue) => void;
  /** 编辑台已经把画面放到中栏了，这里只留数值与像素读数，不再挤一个小画布。 */
  compact?: boolean;
}) {
  const { url, loading, error, aspect, sourceWidth, sourceHeight, value, onChange, compact } = props;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ sx: number; sy: number; cx: number; cy: number } | null>(null);

  const locate = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = boxRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: clampPct(((event.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      y: clampPct(((event.clientY - rect.top) / Math.max(1, rect.height)) * 100),
    };
  };

  const active = drag ? dragRect(drag) : value;
  const pxWidth =
    sourceWidth && sourceWidth > 0
      ? Math.max(2, Math.floor((sourceWidth * active.w) / 100 / 2) * 2)
      : null;
  const pxHeight =
    sourceHeight && sourceHeight > 0
      ? Math.max(2, Math.floor((sourceHeight * active.h) / 100 / 2) * 2)
      : null;

  return (
    <div className={`rect-crop${compact ? " compact" : ""}`}>
      {compact ? null : (
      <div
        className={`rect-crop-box${drag ? " dragging" : ""}`}
        ref={boxRef}
        style={{ aspectRatio: `${aspect}` }}
        onPointerDown={(event) => {
          if (!url) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const point = locate(event);
          setDrag({ sx: point.x, sy: point.y, cx: point.x, cy: point.y });
        }}
        onPointerMove={(event) => {
          if (!drag) return;
          const point = locate(event);
          setDrag((prev) => (prev ? { ...prev, cx: point.x, cy: point.y } : prev));
        }}
        onPointerUp={() => {
          if (drag) onChange(dragRect(drag));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {url ? (
          <img src={url} alt="视频预览帧" draggable={false} />
        ) : (
          <div className="rect-crop-empty">
            {loading ? "正在生成预览帧…" : error ?? "添加视频并选择「自定义矩形」后可框选区域"}
          </div>
        )}
        {url ? (
          <>
            <div className="rect-crop-dim" style={{ left: 0, top: 0, right: 0, height: `${active.y}%` }} />
            <div
              className="rect-crop-dim"
              style={{ left: 0, top: `${active.y + active.h}%`, right: 0, bottom: 0 }}
            />
            <div
              className="rect-crop-dim"
              style={{ left: 0, top: `${active.y}%`, width: `${active.x}%`, height: `${active.h}%` }}
            />
            <div
              className="rect-crop-dim"
              style={{ left: `${active.x + active.w}%`, top: `${active.y}%`, right: 0, height: `${active.h}%` }}
            />
            <div
              className="rect-crop-selection"
              style={{
                left: `${active.x}%`,
                top: `${active.y}%`,
                width: `${active.w}%`,
                height: `${active.h}%`,
              }}
            />
          </>
        ) : null}
      </div>
      )}
      <div className="rect-crop-readout">
        {pxWidth && pxHeight
          ? `裁剪后约 ${pxWidth} × ${pxHeight} px（宽高自动取偶）`
          : "按源画面百分比裁剪，宽高自动取偶"}
      </div>
      <div className="rect-crop-fields">
        {([
          ["x", "左", value.x],
          ["y", "上", value.y],
          ["w", "宽", value.w],
          ["h", "高", value.h],
        ] as const).map(([key, label, current]) => (
          <label key={key} className="rect-crop-field">
            <span>{label}</span>
            <input
              className="input"
              type="number"
              min={key === "w" || key === "h" ? 1 : 0}
              max={100}
              step={0.1}
              value={Number(current.toFixed(1))}
              onChange={(event) => {
                const next = clampPct(Number(event.target.value));
                const patched: RectValue = { ...value, [key]: next };
                // 让矩形始终留在画面内：改左/上时收缩宽高，改宽/高时限制到剩余空间。
                if (key === "x") patched.w = Math.min(value.w, 100 - next);
                if (key === "y") patched.h = Math.min(value.h, 100 - next);
                if (key === "w") patched.w = Math.max(1, Math.min(next, 100 - value.x));
                if (key === "h") patched.h = Math.max(1, Math.min(next, 100 - value.y));
                onChange(patched);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * 编辑台画面上的取景框：和参数栏那 4 个数值框共用同一个 value。
 * 框选类方法的预览目的就是「裁在画面的哪儿、裁掉多少」，所以这件事必须在画面本身上做，
 * 而不是在参数栏里挤一个 300 宽的小画布。
 */
function CropBox({
  value,
  onChange,
  readOnly,
}: {
  value: RectValue;
  onChange?: (next: RectValue) => void;
  readOnly?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ sx: number; sy: number; cx: number; cy: number } | null>(null);

  const locate = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: clampPct(((event.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      y: clampPct(((event.clientY - rect.top) / Math.max(1, rect.height)) * 100),
    };
  };

  const active = drag ? dragRect(drag) : value;

  return (
    <div
      className={`pv-crop${drag ? " dragging" : ""}${readOnly ? " ro" : ""}`}
      ref={ref}
      onPointerDown={
        readOnly
          ? undefined
          : (event) => {
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              const point = locate(event);
              setDrag({ sx: point.x, sy: point.y, cx: point.x, cy: point.y });
            }
      }
      onPointerMove={
        readOnly
          ? undefined
          : (event) => {
              if (!drag) return;
              const point = locate(event);
              setDrag((prev) => (prev ? { ...prev, cx: point.x, cy: point.y } : prev));
            }
      }
      onPointerUp={
        readOnly
          ? undefined
          : () => {
              if (drag) onChange?.(dragRect(drag));
              setDrag(null);
            }
      }
      onPointerCancel={readOnly ? undefined : () => setDrag(null)}
    >
      <div className="rect-crop-dim" style={{ left: 0, top: 0, right: 0, height: `${active.y}%` }} />
      <div className="rect-crop-dim" style={{ left: 0, top: `${active.y + active.h}%`, right: 0, bottom: 0 }} />
      <div className="rect-crop-dim" style={{ left: 0, top: `${active.y}%`, width: `${active.x}%`, height: `${active.h}%` }} />
      <div
        className="rect-crop-dim"
        style={{ left: `${active.x + active.w}%`, top: `${active.y}%`, right: 0, height: `${active.h}%` }}
      />
      <div
        className="rect-crop-selection"
        style={{ left: `${active.x}%`, top: `${active.y}%`, width: `${active.w}%`, height: `${active.h}%` }}
      >
        <span className="pv-crop-tag">
          {Math.round(active.w)}% × {Math.round(active.h)}%
        </span>
      </div>
    </div>
  );
}

/** 目标比例在画面里能放多大（内接、居中），返回百分比矩形。 */
function ratioRect(target: number, source: number): RectValue {
  if (!(target > 0) || !(source > 0)) return { x: 0, y: 0, w: 100, h: 100 };
  if (target >= source) {
    const h = (source / target) * 100;
    return { x: 0, y: (100 - h) / 2, w: 100, h };
  }
  const w = (target / source) * 100;
  return { x: (100 - w) / 2, y: 0, w, h: 100 };
}

/**
 * 水印落点：在画面上直接拖。
 * 文字按画高百分比真实渲染（和后端 drawtext 的 fontsize 同口径），
 * 图片拿不到尺寸，就按「短边百分比」画一个等边占位框，并在注脚里说清楚是估算。
 * 松手写回 custom 像素坐标，右栏九宫格与 X/Y 仍然可以精确改。
 */
function WatermarkLayer(props: {
  mode: "image" | "text";
  text: string;
  opacity: number;
  rotation: number;
  fontSizePercent: number;
  scalePercent: number;
  position: string;
  x: number;
  y: number;
  marginPx: number;
  fontColor: string;
  withStroke: boolean;
  frameWidth: number;
  frameHeight: number;
  onMove: (x: number, y: number) => void;
}) {
  const { mode, text, opacity, rotation, fontSizePercent, scalePercent, position, x, y, marginPx, fontColor, withStroke, frameWidth, frameHeight, onMove } =
    props;
  const boxRef = useRef<HTMLDivElement | null>(null);
  // 拖动态放 ref：指针每动一帧都从「按下时的左上角」重算，不依赖上一帧 state，
  // 松手也用最后一次指针坐标算，避免 state 批处理把位移吃掉。
  const dragRef = useRef<{ left: number; top: number; ox: number; oy: number; w: number; h: number } | null>(null);
  const [drag, setDrag] = useState<{ left: number; top: number } | null>(null);

  const fw = frameWidth > 0 ? frameWidth : 1920;
  const fh = frameHeight > 0 ? frameHeight : 1080;
  const marginX = Math.min(40, (marginPx / fw) * 100);
  const marginY = Math.min(40, (marginPx / fh) * 100);

  // nw / n / ne … 里取水平与垂直参照：含 w 靠左、含 e 靠右，其余居中。
  const alignX = position === "custom" ? "start" : position.includes("w") ? "start" : position.includes("e") ? "end" : "center";
  const alignY = position === "custom" ? "start" : position.includes("n") ? "start" : position.includes("s") ? "end" : "center";

  const clampPct = (value: number) => Math.min(100, Math.max(0, value));

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = boxRef.current;
    const host = box?.parentElement;
    if (!box || !host) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const br = box.getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    dragRef.current = {
      left: ((br.left - hr.left) / Math.max(1, hr.width)) * 100,
      top: ((br.top - hr.top) / Math.max(1, hr.height)) * 100,
      ox: event.clientX,
      oy: event.clientY,
      w: Math.max(1, hr.width),
      h: Math.max(1, hr.height),
    };
    setDrag({ left: dragRef.current.left, top: dragRef.current.top });
  };

  const trackDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setDrag({
      left: clampPct(d.left + ((event.clientX - d.ox) / d.w) * 100),
      top: clampPct(d.top + ((event.clientY - d.oy) / d.h) * 100),
    });
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    setDrag(null);
    const left = clampPct(d.left + ((event.clientX - d.ox) / d.w) * 100);
    const top = clampPct(d.top + ((event.clientY - d.oy) / d.h) * 100);
    onMove(Math.round((left / 100) * fw), Math.round((top / 100) * fh));
  };

  const leftPct = drag
    ? drag.left
    : position === "custom"
      ? Math.min(100, Math.max(0, (x / fw) * 100))
      : alignX === "start"
        ? marginX
        : alignX === "end"
          ? 100 - marginX
          : 50;
  const topPct = drag
    ? drag.top
    : position === "custom"
      ? Math.min(100, Math.max(0, (y / fh) * 100))
      : alignY === "start"
        ? marginY
        : alignY === "end"
          ? 100 - marginY
          : 50;
  // 拖动中一律按「左上角」定位；九宫格靠 translate 对齐到边或居中。
  const shiftX = drag ? "0" : alignX === "center" ? "-50%" : alignX === "end" ? "-100%" : "0";
  const shiftY = drag ? "0" : alignY === "center" ? "-50%" : alignY === "end" ? "-100%" : "0";

  return (
    <div className="pv-wm-layer">
      <div
        className={`pv-wm${mode === "image" ? " img" : ""}${drag ? " drag" : ""}`}
        ref={boxRef}
        data-align={drag ? "free" : position}
        style={{
          opacity,
          color: mode === "text" ? fontColor : undefined,
          WebkitTextStroke: mode === "text" && withStroke ? "1px rgba(0,0,0,.75)" : undefined,
          fontSize: mode === "text" ? `${fontSizePercent}cqh` : undefined,
          width: mode === "image" ? `calc(min(100cqw, 100cqh) * ${scalePercent / 100})` : undefined,
          height: mode === "image" ? `calc(min(100cqw, 100cqh) * ${scalePercent / 100})` : undefined,
          left: `${leftPct}%`,
          top: `${topPct}%`,
          transform: `translate(${shiftX}, ${shiftY})${rotation ? ` rotate(${rotation}deg)` : ""}`,
        }}
        onPointerDown={startDrag}
        onPointerMove={trackDrag}
        onPointerUp={endDrag}
        onPointerCancel={() => {
          dragRef.current = null;
          setDrag(null);
        }}
      >
        {mode === "text" ? text.trim() || "水印文字" : <span className="pv-wm-ph">图片 {Math.round(scalePercent)}%</span>}
      </div>
    </div>
  );
}

function qualityHintKbps(resolution: string, quality: number): number {
  const base = resolution === "2160" ? 16000 : resolution === "1440" ? 8000 : resolution === "720" ? 1800 : resolution === "480" ? 900 : 4200;
  const scale = Math.pow(2, (23 - quality) / 6);
  return Math.round(base * scale);
}

/** 「视频压缩」与「视频转 MP4」共用同一面板，只是默认码控方式不同。 */
function initialParams(methodId: string): VideoParams {
  if (methodId === "video-compress") {
    return { ...DEFAULT_PARAMS, rateMode: "bitrate", bitrateKbps: 4000, quality: 26 };
  }
  if (methodId === "video-crop") {
    return { ...DEFAULT_PARAMS, crop: "16:9" };
  }
  return DEFAULT_PARAMS;
}

export interface VideoPanelProps {
  methodId: string;
  caps: Capabilities | null;
  outputDir: string;
  ffmpegReady: boolean;
  /** 队列里在跑 + 排队的数量：用来切底栏那句「参数改动只影响之后加入的文件」。 */
  busyCount?: number;
  onChangeOutputDir: (dir: string) => void;
  onEnqueued: (jobs: Job[]) => void;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
  onBack: () => void;
  /** 编辑态才画编辑台；队列态中栏只有 312 宽，编辑台在那里没有位置。缺省按编辑态处理。 */
  editing?: boolean;
}

export function VideoPanel(props: VideoPanelProps) {
  // 合并 / 混流 / GIF 是独立工作流，直接交给专用面板；
  // 先分流再渲染子组件，避免在同一个组件里「有条件地调用 hooks」。
  if (props.methodId === "video-merge") return <MergePanel {...props} />;
  if (props.methodId === "video-mux") return <MuxPanel {...props} />;
  if (props.methodId === "video-gif") return <GifPanel {...props} />;
  return <VideoWorkbench {...props} />;
}

function VideoWorkbench({ methodId, caps, outputDir, ffmpegReady, busyCount, onChangeOutputDir, onEnqueued, toast, onBack, editing = true }: VideoPanelProps) {
  const list = useMediaFiles("video");
  const { files, busy, notice, pick, remove, clear } = list;
  // 面板参数持久化：重启后恢复上次选择（按方法隔离，避免不同方法互相污染默认值）。
  const [params, setParams] = useState<VideoParams>(() => {
    // 首次进入（本地没有参数）就套第一条场景：稿进入方法即选中一条目标场景。
    const loaded = applyFirstScene(
      `video:${methodId}`,
      loadPanelPrefs(`video:${methodId}`, initialParams(methodId)),
      scenesFor(methodId)[0],
    );
    // 兼容已删除的「默认」：视频侧映射到质量档 + CRF 23（旧默认就是 x264 缺省 CRF 23）；
    // 空值按旧版语义落到目标码率。不能静默丢弃旧设置。
    const rawMode = (loaded as { rateMode?: string }).rateMode;
    const normalized: VideoParams =
      rawMode === "default"
        ? { ...loaded, rateMode: "quality", quality: 23 }
        : rawMode === ""
          ? { ...loaded, rateMode: "bitrate" }
          : loaded;
    // 音轨侧同理会读回 `default`：后端按 128 kbps 编码，界面必须显示同一值，
    // 否则会显示旧的 320 kbps 却实际编码 128 kbps。
    const rawAudioMode = (loaded as { audioRateMode?: string }).audioRateMode;
    const audioNormalized: VideoParams =
      rawAudioMode === "default"
        ? { ...normalized, audioRateMode: "bitrate", audioBitrateKbps: 128 }
        : rawAudioMode === ""
          ? { ...normalized, audioRateMode: "bitrate" }
          : normalized;
    return {
      ...audioNormalized,
      watermark: normalizeWatermark(audioNormalized.watermark),
      subtitle: normalizeSubtitle(audioNormalized.subtitle),
      // 兼容旧版本持久化数据（当时还没有 volume / split 字段）。
      volume: audioNormalized.volume ?? { enabled: false, gainDb: 0, mute: false },
      split: audioNormalized.split ?? {
        mode: "copy",
        container: audioNormalized.container ?? "mp4",
        segmentIndex: 0,
        startSec: 0,
        endSec: 30,
      },
    };
  });
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs(`naming:${methodId}`, { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  // 校验类（转码 / 压缩）不改画面，预览放在按需浮层里，不常驻主区。
  const isCheckMethod = methodId === "video-mp4" || methodId === "video-compress";
  const [precheckOpen, setPrecheckOpen] = useState(false);
  const [precheckCmds, setPrecheckCmds] = useState<PrecheckCommand[]>([]);
  const [precheckBusy, setPrecheckBusy] = useState(false);
  const [splitText, setSplitText] = useState<string>(() => {
    const saved = loadPanelPrefs(`video:${methodId}:split`, { text: "0-30" });
    return typeof saved.text === "string" ? saved.text : "0-30";
  });
  useEffect(() => savePanelPrefs(`video:${methodId}`, params), [methodId, params]);
  useEffect(() => savePanelPrefs(`naming:${methodId}`, naming), [methodId, naming]);
  useEffect(
    () => savePanelPrefs(`video:${methodId}:split`, { text: splitText }),
    [methodId, splitText],
  );

  const set = <K extends keyof VideoParams>(key: K, value: VideoParams[K]) => {
    // 手改过参数就不再挂着场景的选中态，否则 chip 显示的和实际参数不一致。
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };
  const setWatermark = <K extends keyof WatermarkParams>(key: K, value: WatermarkParams[K]) =>
    setParams((prev) => ({ ...prev, watermark: { ...prev.watermark, [key]: value } }));
  const setSubtitle = <K extends keyof SubtitleParams>(key: K, value: SubtitleParams[K]) =>
    setParams((prev) => ({ ...prev, subtitle: { ...prev.subtitle, [key]: value } }));

  const isWatermark = methodId === "video-watermark";
  const isSubtitle = methodId === "video-subtitle";
  const isSplit = methodId === "video-split";
  const isCrop = methodId === "video-crop";
  const rectCrop = (params.cropMode ?? "ratio") === "rect";
  const firstFile = files[0];

  // 自定义矩形裁剪才需要预览帧：切换模式 / 换文件 / 探测完成后按当前参数重新取一帧。
  const [framePreview, setFramePreview] = useState<{
    url: string | null;
    loading: boolean;
    error: string | null;
  }>({ url: null, loading: false, error: null });
  // 场景 = v12 稿的中栏预设（原画 / 微信 / 归档 …），按方法过滤；设备兼容档不再冒充场景。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`video:${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  /** 场景 chip 点一下就换整套参数（稿上的场景预设就是这个）。 */
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<VideoParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  /** 稿的「＋」：把当前参数存成一条场景，下次一点就回来。 */
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的预设",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  /** 自建预设可以删掉：内置预设不在 customScenes 里，不会误删。 */
  const removeScene = (scene: Scene) => {
    const next = customScenes.filter((item) => item.id !== scene.id);
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    if (sceneId === scene.id) setSceneId("custom");
    toast(`已删除预设「${scene.name}」`, "info");
  };

  /** 自建预设改名：只换名字，参数一个字不动，所以改完仍是同一套参数。 */
  const renameScene = (scene: Scene, raw: string) => {
    const res = renameCustomScene(methodId, customScenes, scene.id, raw, scenes);
    if (!res.list) return res.error;
    setCustomScenes(res.list);
    toast(`预设已改名为「${res.name}」`, "ok");
    return null;
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));
  useEffect(() => {
    if (!isCrop || !rectCrop || !firstFile || !ffmpegReady || editing) {
      setFramePreview({ url: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setFramePreview({ url: null, loading: true, error: null });
    const time = Math.min(1, Math.max(0.1, (firstFile.durationSec ?? 1) / 4));
    api
      .previewFrame(firstFile.path, time, 960)
      .then((url) => {
        if (!cancelled) setFramePreview({ url, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setFramePreview({ url: null, loading: false, error: String(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isCrop, rectCrop, firstFile?.path, firstFile?.durationSec, ffmpegReady]);

  // 字幕前置约束：容器不承载内嵌轨道、变速 + 烧录、缺少 libass 都不能入队。
  const subtitleBurnUnavailable = caps?.subtitleBurn === false;
  const subtitleSoftContainerBad =
    isSubtitle &&
    params.subtitle.enabled &&
    params.subtitle.mode === "soft" &&
    !SUBTITLE_SOFT_CONTAINERS.includes(params.container);
  const subtitleSpeedConflict =
    isSubtitle && params.subtitle.enabled && params.subtitle.mode === "hard" && params.speed !== 1;
  const subtitleBurnBlocked =
    isSubtitle && params.subtitle.enabled && params.subtitle.mode === "hard" && subtitleBurnUnavailable;
  const subtitleBlocked = subtitleSoftContainerBad || subtitleSpeedConflict || subtitleBurnBlocked;

  const codecCaps = useMemo(
    () => (caps ? caps.videoEncoders.filter((e) => e.codec === params.codec) : []),
    [caps, params.codec],
  );
  const containerSpec = findContainer(params.container) ?? VIDEO_CONTAINERS[0];
  const availableCodecs = useMemo(() => containerCodecs(caps, params.container), [caps, params.container]);
  const probeNotice = formatProbeNotice(ffmpegReady, caps);
  const codecOptions = useMemo(
    () =>
      containerSpec.codecs.map((codec) => {
        const ok = availableCodecs.includes(codec);
        return {
          value: codec,
          label: CODEC_LABELS[codec],
          disabled: !ok,
          title: ok ? undefined : `本机没有可用于 ${containerSpec.label} 的 ${CODEC_LABELS[codec]} 编码器`,
        };
      }),
    [availableCodecs, containerSpec],
  );

  // 探测完成后若当前编码器在新容器里不可用，自动切到该容器首个可用编码，
  // 避免保留一个会被后端拒绝的组合。
  useEffect(() => {
    if (!caps) return;
    if (!containerSpec.codecs.includes(params.codec) || !availableCodecs.includes(params.codec)) {
      const first = availableCodecs[0];
      if (first && first !== params.codec) {
        setParams((prev) => ({ ...prev, codec: first, encoder: "auto" }));
      }
    }
  }, [availableCodecs, caps, containerSpec.codecs, params.codec]);

  // 变速会改变音轨时长、音量增益需要滤镜，二者都不能「原样复制」；已选中 copy 时自动切回转码。
  useEffect(() => {
    if (params.audioMode === "copy" && (params.speed !== 1 || params.volume.enabled)) {
      setParams((prev) => ({ ...prev, audioMode: "aac" }));
    }
  }, [params.audioMode, params.speed, params.volume.enabled]);

  const estimate = useMemo(() => {
    const rawDuration = files.reduce((sum, f) => sum + (f.durationSec ?? 0), 0);
    if (!rawDuration) return null;
    const duration = rawDuration / (params.speed || 1);
    const first = files[0];
    const sourceVideoKbps = Math.round((first?.videoBitrate ?? first?.bitrate ?? 0) / 1000);
    const sourceAudioKbps = Math.round((first?.audioBitrate ?? 0) / 1000);
    return { bytes: estimateBytesFor(params, duration, sourceVideoKbps, sourceAudioKbps), duration };
  }, [files, params]);

  // 预检：逐文件判「这套参数会不会白转 / 当场失败」，只报源 vs 目标的事实。
  const precheck = useMemo(
    () =>
      precheckVideos(files, params, {
        containerOk: availableCodecs.includes(params.codec),
        containerNote: `容器 ${containerSpec.label} 里没有可用的 ${CODEC_LABELS[params.codec]} 编码器`,
      }),
    [files, params, availableCodecs, containerSpec],
  );
  const precheckSig = JSON.stringify({ files: files.map((f) => f.path), params });
  useEffect(() => {
    if (!precheckOpen || !isCheckMethod) return;
    let cancelled = false;
    setPrecheckBusy(true);
    setPrecheckCmds([]);
    void (async () => {
      const out: PrecheckCommand[] = [];
      for (const file of files) {
        try {
          const text = await api.previewCommand({
            kind: "video-mp4",
            input: file.path,
            inputs: [],
            outputDir,
            params: params as unknown as Record<string, unknown>,
          });
          out.push({ name: file.name, text, error: null });
        } catch (err) {
          out.push({ name: file.name, text: null, error: err instanceof Error ? err.message : String(err) });
        }
        if (cancelled) return;
        // 逐条回填，文件多时不必等全部生成完才看到第一行。
        setPrecheckCmds([...out]);
      }
      if (!cancelled) setPrecheckBusy(false);
    })();
    return () => {
      cancelled = true;
    };
    // precheckSig 已包含文件与全部参数；outputDir 单独补进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [precheckOpen, precheckSig, outputDir, isCheckMethod]);

  // 场景 chip 的「≈N%」：拿这套场景参数算一遍体积，跟源体积比。没文件时不编数字。
  const srcBytes = files.reduce((sum, f) => sum + (f.sizeBytes ?? 0), 0);
  const srcDuration = files.reduce((sum, f) => sum + (f.durationSec ?? 0), 0);
  const srcVideoKbps = Math.round((files[0]?.videoBitrate ?? files[0]?.bitrate ?? 0) / 1000);
  const srcAudioKbps = Math.round((files[0]?.audioBitrate ?? 0) / 1000);
  const scenePct = (scene: Scene) => {
    if (!srcDuration || !srcBytes) return null;
    const merged = { ...params, ...(scene.params as Partial<VideoParams>) };
    const bytes = estimateBytesFor(merged, srcDuration / (merged.speed || 1), srcVideoKbps, srcAudioKbps);
    return Math.round((bytes / srcBytes) * 100);
  };

  const start = async (extra?: MediaInfo[]) => {
    // 「加入文件」时新文件刚进 state，闭包里的 files 还是旧的，所以允许把这一批直接传进来。
    const list = extra && extra.length ? extra : files;
    if (!list.length) {
      toast("请先添加至少一个视频文件", "error");
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法开始转换", "error");
      return;
    }
    const segments = isSplit ? parseSegments(splitText) : null;
    if (isSplit && !segments) {
      toast("分段格式应为逐行「开始-结束」（秒），例如 0-30；开始时间 ≥ 0 且结束必须大于开始", "error");
      return;
    }
    if (isWatermark && params.watermark.enabled) {
      if (params.watermark.mode === "text") {
        if (!params.watermark.text.trim()) {
          toast("文字水印已开启，请填写水印文字", "error");
          return;
        }
        if (!params.watermark.fontPath.trim()) {
          toast("文字水印已开启，请先选择字体文件（ttf / otf / ttc）", "error");
          return;
        }
      } else if (!params.watermark.path.trim()) {
        toast("水印已开启，请先选择水印图片（png / jpg / jpeg / webp）", "error");
        return;
      }
    }
    if (isSubtitle && params.subtitle.enabled) {
      if (!params.subtitle.path.trim()) {
        toast("字幕已开启，请先选择字幕文件（srt / ass / ssa / vtt）", "error");
        return;
      }
      if (subtitleSoftContainerBad) {
        toast(
          `容器 ${containerSpec.label} 不承载内嵌字幕轨，请改 MP4/MKV/MOV 或改用烧录`,
          "error",
        );
        return;
      }
      if (subtitleSpeedConflict) {
        toast("变速时不能烧录字幕：请改为内嵌字幕，或把倍速设回 1", "error");
        return;
      }
      if (subtitleBurnBlocked) {
        toast("当前 FFmpeg 未包含 libass，无法烧录字幕：请改用内嵌字幕，或安装带 libass 的 FFmpeg", "error");
        return;
      }
    }
    setStarting(true);
    try {
      // 水印 / 字幕关闭时不携带对应字段，保持与原逻辑完全一致。
      const { watermark, subtitle, ...paramsWithoutExtras } = params;
      // 任务行只显示「配置字母 + 短名」：配置就是入队时套用的场景，字母按场景顺序 A/B/C/D。
      const jobParams = {
        ...paramsWithoutExtras,
        __cfg: {
          letter: activeScene ? letterOf(activeScene.id) : "A",
          // 没套预设就是「手动」（与底栏那颗配置 chip 同口径）。以前退回方法名前两字，
          // 任务表「配置」列显示成「视频」，看着像文件类型（U-18）。
          name: activeScene?.short ?? "手动",
        },
        ...(watermark.enabled ? { watermark } : {}),
        ...(isSubtitle && subtitle.enabled ? { subtitle } : {}),
      };
      // 任务行副信息（稿：`1920×1080 · 62.4 MB`）：探测结果随任务带走，列表不用再查。
      const metaOf = (f: MediaInfo) => ({
        __meta: { w: f.width ?? null, h: f.height ?? null, size: f.sizeBytes ?? 0 },
      });
      // 分割：每段一个 JobSpec；一个文件 × 一个时间段 = 一个任务，失败能直接定位。
      const specs = isSplit
        ? list
            .filter((f) => !f.error)
            .flatMap((f) =>
              (segments ?? []).map((segment, index) => ({
                kind: "video-split" as const,
                input: f.path,
                outputDir,
                params: {
                  ...jobParams,
                  ...metaOf(f),
                  container: params.container,
                  split: {
                    mode: params.split.mode,
                    container: params.container,
                    segmentIndex: index,
                    startSec: segment.startSec,
                    endSec: segment.endSec,
                  },
                },
                nameTemplate: naming.template.trim() || undefined,
                conflict: naming.conflict,
              })),
            )
        : list
            .filter((f) => !f.error)
            .map((f) => ({
              kind: "video-mp4" as const,
              input: f.path,
              outputDir,
              params: { ...jobParams, ...metaOf(f) },
              nameTemplate: naming.template.trim() || undefined,
              conflict: naming.conflict,
            }));
      if (!specs.length) {
        toast("列表中的文件都不可用（可能为空或损坏）", "error");
        return;
      }
      const jobs = await api.enqueue(specs);
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个任务`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /**
   * 「加入文件」只把文件放进清单，确认预览与参数后再点「开始」。
   * 原来选完立刻入队并清空清单，编辑台画出来就被清掉，等于白画。
   */
  const addFiles = async () => {
    await pick();
  };
  const START_VERB: Record<string, string> = {
    "video-split": "分割",
    "video-merge": "合并",
    "video-mux": "混流",
    "video-gif": "生成 GIF",
    "video-crop": "裁剪",
    "video-watermark": "加水印",
    "video-subtitle": "烧字幕",
  };
  const startLabel = `开始${START_VERB[methodId] ?? "转换"}`;

  // 底栏配置按钮：显示当前场景在配置里的字母（未套场景时显示 A）。
  const cfgLetter = activeScene ? letterOf(activeScene.id) : "A";
  const sourceBytes = files.reduce((sum, f) => sum + (f.sizeBytes ?? 0), 0);
  const sizePct = estimate && sourceBytes > 0 ? Math.round((estimate.bytes / sourceBytes) * 100) : null;

  /**
   * 编辑台：字幕方法的预览目的和别的不一样 —— 要看「字幕落在哪、多大、什么样式」，
   * 所以给的是画面（真帧）+ 视频轨 + 字幕轨，而不是一条胶片条。
   * 没文件、或还没探测到时长时不画：宁可不出现，也不拿假时长铺一条轨道。
   */
  const subtitleSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !isSubtitle || !firstFile) return null;
    const durationSec = firstFile.durationSec ?? 0;
    if (durationSec <= 0) return null;
    const sub = params.subtitle;
    const subName = sub.path ? sub.path.split(/[\\/]/).pop() ?? "字幕文件" : "";
    const aspect = firstFile.width && firstFile.height ? firstFile.width / firstFile.height : 16 / 9;
    const srcH = firstFile.height ?? 1080;
    const marginPct = Math.min(40, Math.max(0, (sub.marginV / srcH) * 100));
    const overlay = sub.enabled ? (
      <div
        className="pv-sub"
        style={{
          fontSize: `${sub.fontSizePct}cqh`,
          color: sub.color,
          top: sub.position === "top" ? `${marginPct}%` : sub.position === "middle" ? "50%" : undefined,
          bottom: sub.position === "bottom" ? `${marginPct}%` : undefined,
          transform: sub.position === "middle" ? "translateY(-50%)" : undefined,
          WebkitTextStroke: sub.outline > 0 ? `${(sub.outline * 0.05).toFixed(2)}cqh rgba(0,0,0,.72)` : undefined,
        }}
      >
        示例字幕 · 确认位置与字号
      </div>
    ) : null;
    return {
      durationSec,
      caption: "画面 + 字幕轨",
      media: { path: firstFile.path, aspect },
      overlay,
      tracks: [
        { name: "视频", icon: "film", clips: [{ from: 0, to: 1, label: firstFile.name }] },
        sub.path
          ? {
              name: "字幕",
              icon: "subtitle",
              clips: [
                { from: 0, to: 1, label: `${subName} · ${sub.mode === "hard" ? "烧录" : "轨内封装"}` },
              ],
            }
          : { name: "字幕", icon: "subtitle", clips: [], empty: "未选择字幕文件 · 选好后这里出现字幕轨" },
      ],
      note: sub.path
        ? `${sub.mode === "hard" ? "烧录进画面" : "封装为字幕轨"} · ${POSITION_LABEL[sub.position]} · 字号 ${sub.fontSizePct}% · 描边 ${sub.outline}`
        : "还没挂字幕文件：轨道留空，不占画面",
    };
  }, [editing, isSubtitle, firstFile, params.subtitle]);

  /**
   * 分割的预览目的完全不同：不是看画面，是「切在哪、切几段、每段多长」。
   * 所以轨道按分段切成块、切点单独画线，右下角只回答「共几段 · 最长一段多久」。
   */
  const splitSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !isSplit || !firstFile) return null;
    const durationSec = firstFile.durationSec ?? 0;
    if (durationSec <= 0) return null;
    const segments = parseSegments(splitText);
    const pct = (sec: number) => Math.min(1, Math.max(0, sec / durationSec));
    const blocks =
      segments && segments.length
        ? segments.map((seg, index) => ({
            from: pct(seg.startSec),
            to: pct(seg.endSec),
            label: `第 ${index + 1} 段`,
          }))
        : [{ from: 0, to: 1, label: firstFile.name }];
    const cuts = segments ? segments.map((seg) => pct(seg.endSec)).filter((v) => v > 0.001 && v < 0.999) : [];
    const longest = segments && segments.length ? Math.max(...segments.map((s) => s.endSec - s.startSec)) : 0;
    const tracks: StageTrack[] = [
      { name: "视频", icon: "film", clips: blocks },
      firstFile.audioCodec
        ? {
            name: "音频",
            icon: "wave",
            audio: true,
            clips: [{ from: 0, to: 1, label: `${firstFile.audioCodec} · 随每段一起切` }],
          }
        : { name: "音频", icon: "wave", audio: true, clips: [], empty: "源文件没有音频轨" },
    ];
    return {
      durationSec,
      caption: "切点 → 分段",
      media: {
        path: firstFile.path,
        aspect: firstFile.width && firstFile.height ? firstFile.width / firstFile.height : 16 / 9,
      },
      tracks,
      cuts,
      // 切点可直接拖：只动相邻两段的边界，松手才写回分段文本
      onCutMove: segments
        ? (index, at) => {
            const target = segments[index];
            if (!target) return;
            const t = Math.round(at * durationSec * 10) / 10;
            const min = Math.round((target.startSec + 0.1) * 10) / 10;
            const max = Math.round(((segments[index + 1]?.endSec ?? durationSec) - 0.1) * 10) / 10;
            if (t < min || t > max) return;
            const next = segments.map((seg, i) =>
              i === index ? { ...seg, endSec: t } : i === index + 1 ? { ...seg, startSec: t } : seg,
            );
            setSplitText(next.map((seg) => `${Math.round(seg.startSec * 10) / 10}-${Math.round(seg.endSec * 10) / 10}`).join("\n"));
          }
        : undefined,
      note: segments
        ? `共 ${segments.length} 段 · 最长 ${fmtTC(longest)} · 切点可拖动微调`
        : "还没填分段：按「开始-结束」逐行写，切点会立刻画在轨道上",
    };
  }, [editing, isSplit, firstFile, splitText]);

  /**
   * 取景类的预览目的：裁的是画面的哪一块、裁掉多少。
   * 自定义矩形直接在画面上框；按比例则给一个居中的内接框，先让人看见会切掉哪两条边。
   */
  const cropSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !isCrop || !firstFile) return null;
    const durationSec = firstFile.durationSec ?? 0;
    if (durationSec <= 0) return null;
    const srcAspect = firstFile.width && firstFile.height ? firstFile.width / firstFile.height : 16 / 9;
    const targetRatio =
      params.crop === "16:9" ? 16 / 9 : params.crop === "1:1" ? 1 : params.crop === "9:16" ? 9 / 16 : 0;
    const box: RectValue = rectCrop
      ? {
          x: params.cropXPct ?? 5,
          y: params.cropYPct ?? 5,
          w: params.cropWPct ?? 90,
          h: params.cropHPct ?? 90,
        }
      : targetRatio
        ? ratioRect(targetRatio, srcAspect)
        : { x: 0, y: 0, w: 100, h: 100 };
    const pxW = firstFile.width ? Math.max(2, Math.floor((firstFile.width * box.w) / 100 / 2) * 2) : null;
    const pxH = firstFile.height ? Math.max(2, Math.floor((firstFile.height * box.h) / 100 / 2) * 2) : null;
    return {
      durationSec,
      caption: rectCrop ? "框选 → 裁剪" : "比例 → 裁剪",
      media: { path: firstFile.path, aspect: srcAspect },
      overlay:
        rectCrop || targetRatio ? (
          <CropBox
            value={box}
            readOnly={!rectCrop}
            onChange={
              rectCrop
                ? (next) =>
                    setParams((prev) => ({
                      ...prev,
                      cropXPct: next.x,
                      cropYPct: next.y,
                      cropWPct: next.w,
                      cropHPct: next.h,
                    }))
                : undefined
            }
          />
        ) : undefined,
      tracks: [{ name: "视频", icon: "film", clips: [{ from: 0, to: 1, label: firstFile.name }] }],
      note: rectCrop
        ? pxW && pxH
          ? `裁剪后约 ${pxW} × ${pxH} px · 宽高自动取偶`
          : "按源画面百分比裁剪 · 宽高自动取偶"
        : params.crop === "source"
          ? "保持原始画面：整幅保留，不裁边"
          : `居中裁成 ${params.crop}${pxW && pxH ? ` · 约 ${pxW} × ${pxH} px` : " · 宽高自动取偶"}`,
    };
  }, [
    editing,
    isCrop,
    rectCrop,
    firstFile,
    params.crop,
    params.cropXPct,
    params.cropYPct,
    params.cropWPct,
    params.cropHPct,
  ]);

  /**
   * 水印的预览目的：它压在画面哪儿、多大、多透。
   * 文字按画高百分比 1:1 复现（与后端 drawtext 同一口径），图片拿不到尺寸只给短边占比的占位框；
   * 直接在画面上拖即切到 custom 像素坐标，九宫格仍在右栏可一键对齐。
   */
  const watermarkSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !isWatermark || !params.watermark.enabled || !firstFile) return null;
    const durationSec = firstFile.durationSec ?? 0;
    if (durationSec <= 0) return null;
    const wm = params.watermark;
    const fw = firstFile.width ?? 0;
    const fh = firstFile.height ?? 0;
    const where =
      wm.position === "custom"
        ? `自定义 ${Math.round(wm.x)}, ${Math.round(wm.y)}`
        : ({ nw: "左上", n: "上", ne: "右上", w: "左", c: "居中", e: "右", sw: "左下", s: "下", se: "右下" } as Record<string, string>)[
            wm.position
          ] ?? wm.position;
    // 预览左上角那个时间码和「左上/自定义偏左上的水印」会叠在一起：算一下水印左上角落在
    // 画面的哪一格，落进时间码那块就让时间码让位（只算边，不算宽高 —— 只要起点进入了就必然压住）。
    const leftEdge =
      wm.position === "custom"
        ? fw > 0
          ? wm.x / fw
          : 1
        : wm.position.includes("w")
          ? fw > 0
            ? wm.margin / fw
            : 0
          : wm.position.includes("e")
            ? 1
            : 0.5;
    const topEdge =
      wm.position === "custom"
        ? fh > 0
          ? wm.y / fh
          : 1
        : wm.position.includes("n")
          ? fh > 0
            ? wm.margin / fh
            : 0
          : wm.position.includes("s")
            ? 1
            : 0.5;
    const hideTimecode = leftEdge < 0.09 && topEdge < 0.07;
    return {
      durationSec,
      caption: wm.mode === "text" ? "文字水印落点" : "图片水印落点",
      media: { path: firstFile.path, aspect: fw && fh ? fw / fh : 16 / 9 },
      hideTimecode,
      overlay: (
        <WatermarkLayer
          mode={wm.mode}
          text={wm.text}
          opacity={wm.opacity}
          rotation={wm.rotation}
          fontSizePercent={wm.fontSizePercent}
          scalePercent={wm.scalePercent}
          position={wm.position}
          x={wm.x}
          y={wm.y}
          marginPx={wm.margin}
          fontColor={wm.fontColor}
          withStroke={wm.borderWidth > 0}
          frameWidth={fw}
          frameHeight={fh}
          onMove={(x, y) => {
            setWatermark("position", "custom");
            setWatermark("x", x);
            setWatermark("y", y);
          }}
        />
      ),
      tracks: [{ name: "视频", icon: "film", clips: [{ from: 0, to: 1, label: firstFile.name }] }],
      note:
        wm.mode === "text"
          ? `${wm.text.trim() ? `「${wm.text.trim()}」` : "还没填文字"} · 字号 ${wm.fontSizePercent}% 画高 · ${where} · 不透明度 ${wm.opacity.toFixed(2)}`
          : `图片按短边 ${wm.scalePercent}% 缩放（占位框为估算，实际以图片比例为准）· ${where} · 不透明度 ${wm.opacity.toFixed(2)}`,
    };
  }, [
    editing,
    isWatermark,
    firstFile,
    params.watermark.enabled,
    params.watermark.mode,
    params.watermark.text,
    params.watermark.position,
    params.watermark.x,
    params.watermark.y,
    params.watermark.fontSizePercent,
    params.watermark.scalePercent,
    params.watermark.opacity,
    params.watermark.rotation,
    params.watermark.margin,
  ]);

  const stageSpec = subtitleSpec ?? splitSpec ?? cropSpec ?? watermarkSpec;

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>{methodId === "video-watermark" ? "添加水印" : methodId === "video-subtitle" ? "添加字幕" : methodId === "video-compress" ? "视频压缩" : methodId === "video-crop" ? "画面裁剪" : methodId === "video-split" ? "视频分割" : "视频转码"}</h1>
            <p>{findMethod(methodId)?.desc}</p>
          </div>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {subtitleSpec ? (
          // 卡号必须是字面：注册表扫的是容器上的 data-pv 属性（写字面 id），传参的动态值扫不到（DT-559）。
          // 这里是同一个 wb-stage 按优先级分叉，DOM 层数不变。
          <div className="wb-stage" data-pv="vsub">
            <EditStage spec={subtitleSpec} />
          </div>
        ) : splitSpec ? (
          <div className="wb-stage" data-pv="vsp">
            <EditStage spec={splitSpec} />
          </div>
        ) : cropSpec ? (
          <div className="wb-stage" data-pv="vcrp">
            <EditStage spec={cropSpec} />
          </div>
        ) : watermarkSpec ? (
          <div className="wb-stage" data-pv="vwm">
            <EditStage spec={watermarkSpec} />
          </div>
        ) : files.length ? (
          // 没有预览台的方法（转码 / 压缩 / 加水印）：主区以前只剩一句说明，加了文件也看不到清单，
          // 想删一个文件只能全清。这里直接把输入清单铺在主区，和带预览台的方法一样能删、能排序。
          <div className="wb-stage">
            <FileTable list={list} />
          </div>
        ) : (
          <div className="wb-blank">
            <div className="wb-blank-h">
              <Icon name={isCheckMethod ? "gauge" : "watermark"} size={16} />
              <b>{isCheckMethod ? "转码与压缩只重排编码，画面本身不变" : "先加入文件，主区会列成输入清单"}</b>
            </div>
            <span>
              {isCheckMethod
                ? "先加入文件，再按当前参数预检：源与目标、会被放大的分辨率、不会更小的码率都会列出来"
                : "加进来的文件按行列出：大小、时长、参数异常都在行内，随时能撤掉某一个。"}
            </span>
          </div>
        )}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="film">
            {probeNotice ? <div className={`note ${probeNotice.level === "warn" ? "warn" : ""}`}>{probeNotice.text}</div> : null}

            <PresetBlock
              scenes={scenes}
              activeScene={activeScene}
              builtinCount={scenesFor(methodId).length}
              pct={scenePct}
              onApply={applyScene}
              onAdd={addScene}
              onRemove={removeScene}
                 onRename={renameScene}
            />

            <div className="sl">参数</div>
            <Field label="视频编码">
              <Segmented
                value={params.codec}
                onChange={(value) => {
                  set("codec", value);
                  set("encoder", "auto");
                }}
                options={codecOptions}
              />
            </Field>

          </Group>

          <Group title="" icon="compress">
            <Field label="码控方式">
              <Segmented
                value={params.rateMode}
                onChange={(value) => set("rateMode", value)}
                options={[
                  { value: "quality", label: "质量档位" },
                  { value: "bitrate", label: "自定义码率" },
                  { value: "source", label: "保持原始" },
                ]}
              />
            </Field>
            {params.rateMode === "quality" ? (
              <QualityTierField crf={params.quality} onChange={(crf) => set("quality", crf)} />
            ) : null}
            {params.rateMode === "bitrate" ? (
              <VideoBitrateField kbps={params.bitrateKbps} onChange={(kbps) => set("bitrateKbps", kbps)} />
            ) : null}
            <Field label="分辨率">
              <select className="select" value={params.resolution} onChange={(e) => set("resolution", e.target.value as VideoParams["resolution"])}>
                <option value="source">保持原始</option>
                <option value="2160">2160p</option>
                <option value="1440">1440p</option>
                <option value="1080">1080p</option>
                <option value="720">720p</option>
                <option value="480">480p</option>
              </select>
            </Field>
          </Group>

          <Group title="其余参数" icon="settings" count={8} collapsed open={!!isCrop}>
            <Field label="容器" tag={`输出 .${containerSpec.ext}`}>
              <Segmented
                value={params.container}
                onChange={(value) => {
                  const spec = findContainer(value);
                  const nextCodec = spec?.codecs.find((codec) => containerCodecs(caps, value).includes(codec));
                  set("container", value);
                  set("encoder", "auto");
                  if (nextCodec) set("codec", nextCodec);
                }}
                options={VIDEO_CONTAINERS.map((container) => {
                  const ok = containerAvailable(caps, container.id);
                  return {
                    value: container.id,
                    label: container.label,
                    disabled: !ok,
                    title: ok
                      ? `可用编码：${containerCodecs(caps, container.id).map((codec) => CODEC_LABELS[codec]).join(" / ")}`
                      : `本机没有可与 ${container.label} 搭配的编码器（需要 ${container.codecs.map((c) => CODEC_LABELS[c]).join(" / ")}）`,
                  };
                })}
              />
            </Field>
            <Field label="帧率">
              <select className="select" value={params.fps} onChange={(e) => set("fps", e.target.value as VideoParams["fps"])}>
                <option value="source">保持原始</option>
                <option value="30">30 fps</option>
                <option value="60">60 fps</option>
              </select>
            </Field>
            <div className="sl">编码器</div>

            <Field label="选择方式" tag="硬编优先">
              <Segmented<string>
                value={params.encoder === "auto" || params.encoder === "software" ? params.encoder : "manual"}
                onChange={(value) => {
                  if (value === "auto" || value === "software") set("encoder", value);
                }}
                options={[
                  { value: "auto", label: "自动（硬件优先）" },
                  { value: "software", label: "仅软件" },
                  ...(params.encoder !== "auto" && params.encoder !== "software"
                    ? [{ value: "manual" as const, label: "手动" }]
                    : []),
                ]}
              />
            </Field>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {caps ? (
                codecCaps.length ? (
                  codecCaps.map((encoder) => (
                    <button
                      type="button"
                      key={encoder.id}
                      className={`enc-option ${params.encoder === encoder.id ? "on" : ""} ${encoder.available ? "" : "unavailable"}`}
                      // 不可用的编码器以前只写了 cursor:not-allowed，但仍是可聚焦、可点击的按钮：
                      // 语义说不能点、操作上却能点（U-22）。这里落成真 disabled，Tab 也跳过。
                      disabled={!encoder.available}
                      aria-disabled={!encoder.available}
                      onClick={() => encoder.available && set("encoder", encoder.id)}
                      title={encoder.reason ?? ""}
                    >
                      <span className={`enc-dot ${encoder.available ? "ok" : "bad"}`} />
                      <span className="enc-meta">
                        <b>
                          {encoder.label}
                          {encoder.hardware ? " · 硬编" : ""}
                        </b>
                        <small>
                          {encoder.available
                            ? `id: ${encoder.id} · 试编通过`
                            : encoder.reason ?? "不可用"}
                        </small>
                      </span>
                    </button>
                  ))
                ) : null
              ) : null}
            </div>
            <div className="sl">播放</div>

            <SwitchRow
              label="硬件解码"
              hint={
                caps?.decodeAccels.some((d) => d.available)
                  ? `将使用 ${caps.decodeAccels.find((d) => d.available)?.label}（已用真实样本验证）`
                  : "本机未验证到可用的硬件解码方法，将使用软件解码"
              }
              on={params.hwDecode}
              onChange={(value) => set("hwDecode", value)}
              disabled={!caps?.decodeAccels.some((d) => d.available)}
            />
            <SwitchRow label="faststart" hint="把 moov 前置，便于网页边下边播" on={params.faststart} onChange={(value) => set("faststart", value)} />
            <div className="sl">输出命名</div>
            <OutputNaming naming={naming} onChange={setNaming} bare />

            {/* v12 稿把非常用参数全部收在同一个「其余参数（n）」里，没有第二层折叠；
                这里的画面调整 / 变速 / 音频 / 音量是小节标题，不是新的折叠。 */}
            <div className="sl">画面调整</div>

            <Field label="旋转" tag="顺时针">
              <Segmented
                value={params.rotation}
                onChange={(value) => set("rotation", value)}
                options={[
                  { value: "0", label: "不旋转" },
                  { value: "90", label: "90°" },
                  { value: "180", label: "180°" },
                  { value: "270", label: "270°" },
                ]}
              />
            </Field>
            {isCrop ? (
              <Field label="裁剪方式" tag={rectCrop ? "自定义矩形" : "居中"}>
                <Segmented
                  value={params.cropMode ?? "ratio"}
                  onChange={(value) => set("cropMode", value as "ratio" | "rect")}
                  options={[
                    { value: "ratio", label: "按比例" },
                    { value: "rect", label: "自定义矩形" },
                  ]}
                />
              </Field>
            ) : null}
            {!isCrop || !rectCrop ? (
              <Field label="裁剪比例" tag="居中">
                <select
                  className="select"
                  value={params.crop}
                  onChange={(e) => set("crop", e.target.value as VideoParams["crop"])}
                >
                  <option value="source">保持原始画面</option>
                  <option value="16:9">16:9（横屏）</option>
                  <option value="1:1">1:1（方形）</option>
                  <option value="9:16">9:16（竖屏）</option>
                </select>
              </Field>
            ) : (
              <Field label="框选裁剪区域" tag="百分比">
                <RectCropEditor
                  compact={Boolean(stageSpec)}
                  url={framePreview.url}
                  loading={framePreview.loading}
                  error={framePreview.error}
                  aspect={
                    firstFile?.width && firstFile?.height
                      ? firstFile.width / firstFile.height
                      : 16 / 9
                  }
                  sourceWidth={firstFile?.width}
                  sourceHeight={firstFile?.height}
                  value={{
                    x: params.cropXPct ?? 5,
                    y: params.cropYPct ?? 5,
                    w: params.cropWPct ?? 90,
                    h: params.cropHPct ?? 90,
                  }}
                  onChange={(next) =>
                    setParams((prev) => ({
                      ...prev,
                      cropXPct: next.x,
                      cropYPct: next.y,
                      cropWPct: next.w,
                      cropHPct: next.h,
                    }))
                  }
                />
              </Field>
            )}

            <div className="sl">变速</div>

            <Field label="倍速" tag={speedLabel(params.speed)}>
              <Segmented
                value={String(params.speed)}
                onChange={(value) => set("speed", Number(value))}
                options={SPEED_PRESETS.map((value) => ({
                  value: String(value),
                  label: speedLabel(value),
                }))}
              />
            </Field>
            <Field label="自定义倍速" tag="0.25–4.0">
              <input
                className="input"
                type="number"
                min={SPEED_MIN}
                max={SPEED_MAX}
                step={SPEED_STEP}
                value={params.speed}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  // 越界时不写入，保留上一次合法值。
                  if (next === 0 || (next >= SPEED_MIN && next <= SPEED_MAX)) set("speed", next);
                }}
              />
            </Field>
            <SwitchRow
              label="保持音高"
              hint={
                params.keepPitch
                  ? "用 atempo 链变速，音高不变（单次 0.5–2.0，超出自动链式串接）"
                  : "关闭后音高随速度变化：会先把音频重采样到 48 kHz，输出采样率固定 48 kHz"
              }
              on={params.keepPitch}
              onChange={(value) => set("keepPitch", value)}
            />

            <div className="sl">音频</div>

            <Field label="音轨">
              <Segmented
                value={params.audioMode}
                onChange={(value) => set("audioMode", value)}
                options={[
                  { value: "aac", label: "按容器转码" },
                  {
                    value: "copy",
                    label: "原样复制",
                    disabled: params.container === "webm" || params.speed !== 1 || params.volume.enabled,
                    title:
                      params.speed !== 1
                        ? "变速会改变音轨时长，不能原样复制"
                        : params.volume.enabled
                          ? "音量增益需要对音轨做滤镜，原样复制无法应用滤镜"
                          : params.container === "webm"
                            ? "WebM 只能封装 Opus / Vorbis，源音轨通常不兼容"
                            : undefined,
                  },
                  { value: "none", label: "移除" },
                ]}
              />
            </Field>
            {params.audioMode === "aac" ? (
              <AudioBitrateField
                mode={params.audioRateMode ?? "bitrate"}
                kbps={params.audioBitrateKbps}
                onChange={(mode, kbps) => {
                  // 同一控件既改模式也改数值，必须一起写入，避免模式与数值脱节。
                  setParams((prev) => ({
                    ...prev,
                    audioRateMode: mode === "" ? "bitrate" : mode,
                    audioBitrateKbps: kbps,
                  }));
                }}
              />
            ) : null}
            <div className="sl">音量</div>

            <SwitchRow
              label="启用音量增益"
              hint="音量＝相对增益：整条音轨统一放大/衰减固定 dB，不改变动态范围；响度归一化（音频卡）＝把整体拉到 -16 LUFS，两者互斥"
              on={params.volume.enabled}
              onChange={(value) =>
                setParams((prev) => ({
                  ...prev,
                  audioMode: value && prev.audioMode === "copy" ? "aac" : prev.audioMode,
                  volume: { ...prev.volume, enabled: value },
                }))
              }
            />
            {params.volume.enabled ? (
              <Field label={`增益 ${params.volume.gainDb > 0 ? "+" : ""}${params.volume.gainDb} dB`} tag="-20–20">
                <input
                  className="slider"
                  type="range"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={params.volume.gainDb}
                  disabled={params.volume.mute}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (next >= -20 && next <= 20) {
                      setParams((prev) => ({ ...prev, volume: { ...prev.volume, gainDb: next } }));
                    }
                  }}
                />
                <input
                  className="input"
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={params.volume.gainDb}
                  disabled={params.volume.mute}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (next >= -20 && next <= 20) {
                      setParams((prev) => ({ ...prev, volume: { ...prev.volume, gainDb: next } }));
                    }
                  }}
                />
              </Field>
            ) : null}
            <SwitchRow
              label="静音（移除音轨）"
              hint="静音时忽略增益，直接以 -an 丢弃音轨"
              on={params.volume.mute}
              onChange={(value) =>
                setParams((prev) => ({ ...prev, volume: { ...prev.volume, mute: value } }))
              }
            />

          </Group>


          {isWatermark ? (
            <Group title="水印" icon="watermark">
              <SwitchRow
                label="启用水印"
                hint="叠加图片或文字水印；关闭时不向 ffmpeg 传任何水印参数"
                on={params.watermark.enabled}
                onChange={(value) => setWatermark("enabled", value)}
              />
              {params.watermark.enabled ? (
                <>
                  <Field
                    label="水印类型"
                    tag={params.watermark.mode === "text" ? "drawtext 文字" : "图片叠加"}
                  >
                    <Segmented
                      value={params.watermark.mode}
                      onChange={(value) =>
                        setParams((prev) => ({
                          ...prev,
                          watermark: {
                            ...prev.watermark,
                            mode: value as "image" | "text",
                            // drawtext 不支持旋转：切到文字时强制归零，避免参数被静默忽略。
                            rotation: value === "text" ? 0 : prev.watermark.rotation,
                          },
                        }))
                      }
                      options={[
                        { value: "image", label: "图片水印" },
                        { value: "text", label: "文字水印" },
                      ]}
                    />
                  </Field>
                  {params.watermark.mode === "text" ? (
                    <>
                      <Field label="水印文字" tag="单行，最多 200 字">
                        <input
                          className="input"
                          type="text"
                          maxLength={200}
                          placeholder="例如：Transmutio 2026"
                          value={params.watermark.text}
                          onChange={(event) => setWatermark("text", event.target.value)}
                        />
                      </Field>
                      <Field label="字体文件" tag="ttf / otf / ttc（使用系统字体）">
                        <button
                          className="btn small"
                          type="button"
                          onClick={async () => {
                            const picked = await pickFontFile();
                            if (picked) setWatermark("fontPath", picked);
                          }}
                        >
                          选择字体文件
                        </button>
                        <div className="note" title={params.watermark.fontPath} style={{ wordBreak: "break-all" }}>
                          {params.watermark.fontPath ||
                            "尚未选择字体（中文建议 C:\\Windows\\Fonts\\msyh.ttc，缺失时任务会明确失败）"}
                        </div>
                      </Field>
                      <div className="row2">
                        <Field label={`字号 ${params.watermark.fontSizePercent}%`} tag="画面高度 %">
                          <input
                            className="input"
                            type="number"
                            min={1}
                            max={20}
                            step={0.5}
                            value={params.watermark.fontSizePercent}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              if (Number.isFinite(next)) setWatermark("fontSizePercent", next);
                            }}
                          />
                        </Field>
                        <Field label="描边宽度（px）" tag="0–20">
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={20}
                            step={1}
                            value={params.watermark.borderWidth}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              if (Number.isFinite(next)) setWatermark("borderWidth", Math.round(next));
                            }}
                          />
                        </Field>
                      </div>
                      <div className="row2">
                        <Field label="字体颜色" tag="#RRGGBB">
                          <input
                            className="input"
                            type="color"
                            value={params.watermark.fontColor}
                            onChange={(event) => setWatermark("fontColor", event.target.value)}
                          />
                        </Field>
                        <Field label="描边颜色" tag="#RRGGBB">
                          <input
                            className="input"
                            type="color"
                            value={params.watermark.borderColor}
                            onChange={(event) => setWatermark("borderColor", event.target.value)}
                          />
                        </Field>
                      </div>
                    </>
                  ) : (
                    <>
                      <Field label="水印图片" tag="png / jpg / jpeg / webp">
                        <button
                          className="btn small"
                          type="button"
                          onClick={async () => {
                            const picked = await pickWatermarkImage();
                            if (picked) setWatermark("path", picked);
                          }}
                        >
                          选择水印图片
                        </button>
                        <div className="note" title={params.watermark.path} style={{ wordBreak: "break-all" }}>
                          {params.watermark.path || "尚未选择水印图片"}
                        </div>
                      </Field>
                      <Field label={`缩放 ${params.watermark.scalePercent}%`} tag="相对短边 %">
                        <input
                          className="slider"
                          type="range"
                          min={5}
                          max={50}
                          step={1}
                          value={params.watermark.scalePercent}
                          onChange={(event) => setWatermark("scalePercent", Number(event.target.value))}
                        />
                      </Field>
                    </>
                  )}
                  <Field label="位置" tag={params.watermark.position === "custom" ? "自定义坐标" : "九宫格"}>
                    {WATERMARK_ROWS.map((row) => (
                      <Segmented
                        key={row.map((option) => option.value).join("-")}
                        value={params.watermark.position}
                        onChange={(value) => setWatermark("position", value)}
                        options={row}
                      />
                    ))}
                    <Segmented
                      value={params.watermark.position}
                      onChange={(value) => setWatermark("position", value)}
                      options={[{ value: "custom", label: "自定义坐标" }]}
                    />
                  </Field>
                  {params.watermark.position === "custom" ? (
                    <div className="row2">
                      <Field label="X（px）">
                        <input
                          className="input"
                          type="number"
                          step={1}
                          value={params.watermark.x}
                          onChange={(event) => setWatermark("x", Math.round(Number(event.target.value) || 0))}
                        />
                      </Field>
                      <Field label="Y（px）">
                        <input
                          className="input"
                          type="number"
                          step={1}
                          value={params.watermark.y}
                          onChange={(event) => setWatermark("y", Math.round(Number(event.target.value) || 0))}
                        />
                      </Field>
                    </div>
                  ) : null}
                  <Field label={`不透明度 ${params.watermark.opacity.toFixed(2)}`} tag="0–1">
                    <input
                      className="slider"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={params.watermark.opacity}
                      onChange={(event) => setWatermark("opacity", Number(event.target.value))}
                    />
                  </Field>
                  {params.watermark.mode === "image" ? (
                    <div className="row2">
                      <Field label="边距（px）">
                        <input
                          className="input"
                          type="number"
                          min={0}
                          step={1}
                          value={params.watermark.margin}
                          onChange={(event) => setWatermark("margin", Math.max(0, Math.round(Number(event.target.value) || 0)))}
                        />
                      </Field>
                      <Field label={`旋转 ${params.watermark.rotation}°`} tag="-180–180">
                        <input
                          className="input"
                          type="number"
                          min={-180}
                          max={180}
                          step={1}
                          value={params.watermark.rotation}
                          onChange={(event) => {
                            const next = Number(event.target.value);
                            if (Number.isFinite(next) && next >= -180 && next <= 180) setWatermark("rotation", Math.round(next));
                          }}
                        />
                      </Field>
                    </div>
                  ) : (
                    <Field label="边距（px）" tag="距画面边缘">
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step={1}
                        value={params.watermark.margin}
                        onChange={(event) => setWatermark("margin", Math.max(0, Math.round(Number(event.target.value) || 0)))}
                      />
                    </Field>
                  )}

                </>
              ) : null}
            </Group>
          ) : null}

          {isSubtitle ? (
            <Group title="字幕" icon="subtitle">
              <SwitchRow
                label="启用字幕"
                hint="关闭时不向 ffmpeg 传任何字幕参数，行为与未接入字幕时一致"
                on={params.subtitle.enabled}
                onChange={(value) => setSubtitle("enabled", value)}
              />
              {params.subtitle.enabled ? (
                <>
                  <Field label="字幕模式" tag={params.subtitle.mode === "hard" ? "烧录进画面" : "内嵌字幕轨"}>
                    <Segmented
                      value={params.subtitle.mode}
                      onChange={(value) =>
                        setParams((prev) => ({
                          ...prev,
                          subtitle: {
                            ...prev.subtitle,
                            mode: value,
                            // 烧录只支持一份字幕文件：切到 hard 时丢弃附加轨。
                            extraPaths: value === "hard" ? [] : prev.subtitle.extraPaths,
                          },
                        }))
                      }
                      options={[
                        { value: "soft", label: "内嵌", title: "字幕作为独立字幕轨封装进容器，可开关" },
                        {
                          value: "hard",
                          label: "烧录",
                          disabled: subtitleBurnUnavailable,
                          title: subtitleBurnUnavailable
                            ? "当前 FFmpeg 未包含 libass，无法烧录字幕"
                            : "把字幕渲染进画面，任意视频容器可用；变速时禁止",
                        },
                      ]}
                    />
                  </Field>
                  <Field label="主字幕文件" tag="srt / ass / ssa / vtt">
                    <button
                      className="btn small"
                      type="button"
                      onClick={async () => {
                        const picked = await pickSubtitleFile(false);
                        if (picked?.[0]) setSubtitle("path", picked[0]);
                      }}
                    >
                      选择字幕文件
                    </button>
                    <div className="note" title={params.subtitle.path} style={{ wordBreak: "break-all" }}>
                      {params.subtitle.path || "尚未选择字幕文件"}
                    </div>
                  </Field>
                  {params.subtitle.mode === "soft" ? (
                    <Field label="附加字幕轨" tag="可多选">
                      <button
                        className="btn small"
                        type="button"
                        onClick={async () => {
                          const picked = await pickSubtitleFile(true);
                          if (!picked?.length) return;
                          setParams((prev) => {
                            const existing = new Set([prev.subtitle.path, ...prev.subtitle.extraPaths]);
                            return {
                              ...prev,
                              subtitle: {
                                ...prev.subtitle,
                                extraPaths: [
                                  ...prev.subtitle.extraPaths,
                                  ...picked.filter((path) => path !== prev.subtitle.path && !existing.has(path)),
                                ],
                              },
                            };
                          });
                        }}
                      >
                        添加更多字幕轨
                      </button>
                      {params.subtitle.extraPaths.length ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          {params.subtitle.extraPaths.map((path) => (
                            <div key={path} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <code style={{ flex: 1, fontSize: "var(--ds-type-role-body)", wordBreak: "break-all" }} title={path}>
                                {path}
                              </code>
                              <button
                                className="btn small ghost"
                                type="button"
                                onClick={() =>
                                  setSubtitle(
                                    "extraPaths",
                                    params.subtitle.extraPaths.filter((item) => item !== path),
                                  )
                                }
                              >
                                删除
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </Field>
                  ) : null}
                  <Field label="字幕语言" tag="默认 chi">
                    <input
                      className="input"
                      value={params.subtitle.language}
                      placeholder="chi"
                      onChange={(event) => setSubtitle("language", event.target.value)}
                    />
                  </Field>
                  {params.subtitle.mode === "soft" ? (
                    <SwitchRow
                      label="标为默认轨"
                      hint="给主字幕加 disposition:default，播放器默认选中该字幕"
                      on={params.subtitle.defaultTrack}
                      onChange={(value) => setSubtitle("defaultTrack", value)}
                    />
                  ) : null}
                  {params.subtitle.mode === "hard" ? (
                    <>
                      <Field label={`字号 ${params.subtitle.fontSizePct.toFixed(1)}%`} tag="画面高度 %">
                        <input
                          className="slider"
                          type="range"
                          min={1}
                          max={20}
                          step={0.5}
                          value={params.subtitle.fontSizePct}
                          onChange={(event) => setSubtitle("fontSizePct", Number(event.target.value))}
                        />
                      </Field>
                      <Field label={`描边 ${params.subtitle.outline}`} tag="0–6">
                        <input
                          className="slider"
                          type="range"
                          min={0}
                          max={6}
                          step={1}
                          value={params.subtitle.outline}
                          onChange={(event) => setSubtitle("outline", Number(event.target.value))}
                        />
                      </Field>
                      <Field label="位置">
                        <Segmented
                          value={params.subtitle.position}
                          onChange={(value) => setSubtitle("position", value)}
                          options={[
                            { value: "bottom", label: "底部" },
                            { value: "middle", label: "居中" },
                            { value: "top", label: "顶部" },
                          ]}
                        />
                      </Field>
                      <div className="row2">
                        <Field label="字幕颜色" tag="#RRGGBB">
                          <input
                            className="input"
                            value={params.subtitle.color}
                            onChange={(event) => {
                              const next = event.target.value;
                              if (/^#[0-9a-fA-F]{0,6}$/.test(next)) setSubtitle("color", next.toUpperCase());
                            }}
                            onBlur={() =>
                              setSubtitle(
                                "color",
                                /^#[0-9a-fA-F]{6}$/.test(params.subtitle.color)
                                  ? params.subtitle.color.toUpperCase()
                                  : SUBTITLE_DEFAULTS.color,
                              )
                            }
                          />
                        </Field>
                        <Field label="取色">
                          <input
                            className="input"
                            type="color"
                            value={
                              /^#[0-9a-fA-F]{6}$/.test(params.subtitle.color)
                                ? params.subtitle.color
                                : SUBTITLE_DEFAULTS.color
                            }
                            onChange={(event) => setSubtitle("color", event.target.value.toUpperCase())}
                          />
                        </Field>
                      </div>
                      <Field label="垂直边距（px）">
                        <input
                          className="input"
                          type="number"
                          min={0}
                          step={1}
                          value={params.subtitle.marginV}
                          onChange={(event) =>
                            setSubtitle("marginV", Math.max(0, Math.round(Number(event.target.value) || 0)))
                          }
                        />
                      </Field>
                    </>
                  ) : null}

                </>
              ) : null}
            </Group>
          ) : null}







          {isSplit ? (
            <Group
              title="分割"
              icon="split"
              hint="每行生成一个独立任务（文件名自动加 -partN）：任一段失败可在任务中心单独定位。输出容器沿用上方「目标格式」所选容器。流复制只能切在关键帧，起点偏移属正常；需要帧级准确请选重编码。"
            >
              <Field label="分割模式" tag={params.split.mode === "copy" ? "快，关键帧对齐" : "慢，帧级准确"}>
                <Segmented
                  value={params.split.mode}
                  onChange={(value) =>
                    setParams((prev) => ({ ...prev, split: { ...prev.split, mode: value as "copy" | "encode" } }))
                  }
                  options={[
                    {
                      value: "copy",
                      label: "流复制",
                      title: "直接复制音视频流，速度快；只能切在关键帧，起点会有 GOP 量级的偏移",
                    },
                    {
                      value: "encode",
                      label: "重编码",
                      title: "重编码视频，切点帧级准确（±1 帧），速度较慢",
                    },
                  ]}
                />
              </Field>
              <Field label="分段" tag="每行 开始-结束（秒）">
                <textarea
                  className="input"
                  rows={4}
                  value={splitText}
                  placeholder={"0-30\n30-60"}
                  onChange={(event) => setSplitText(event.target.value)}
                  style={{ resize: "vertical", fontFamily: "inherit" }}
                />
              </Field>
            </Group>
          ) : null}



          {isSplit ? (
            <CommandFold
              kind="video-split"
              input={firstFile?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={{
                ...params,
                split: {
                  ...params.split,
                  mode: params.split.mode,
                  container: params.container,
                  startSec: parseSegments(splitText)?.[0]?.startSec ?? 0,
                  endSec: parseSegments(splitText)?.[0]?.endSec ?? 0,
                },
              }}
            />
          ) : (
            <CommandFold
              kind="video-mp4"
              input={firstFile?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />
          )}

          <div className="ds-drop">{<DropZone kind="video" busy={busy} onPick={pick} filled={files.length > 0} />}</div>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        {/* v12 稿的 .add：一个胶囊里左「加入文件」右「配置切换」，中间一条分隔线；
            「预检」放在胶囊外右侧，所以外面再套一层 .addrow */}
        <div className="addrow">
          <div className="add">
            <button
              className="main"
              onClick={files.length ? () => void start() : addFiles}
              disabled={starting || busy || subtitleBlocked}
              title={
                subtitleSoftContainerBad
                  ? `容器 ${containerSpec.label} 不承载内嵌字幕轨，请改 MP4/MKV/MOV 或改用烧录`
                  : subtitleSpeedConflict
                    ? "变速时不能烧录字幕"
                    : subtitleBurnBlocked
                      ? "当前 FFmpeg 未包含 libass，无法烧录字幕"
                      : files.length
                        ? `按当前参数处理 ${files.length} 个文件`
                        : "选择文件后先放进清单"
              }
            >
              <Icon name={files.length ? "play" : "plus"} size={13} />
              {starting ? "正在入队…" : files.length ? startLabel : "加入文件"}
            </button>
            <div className="sw" title={activeScene ? `当前用预设「${activeScene.name}」，换预设去右栏` : "当前没套预设，参数就是右栏的值"}>
              <i className="cd">{activeScene ? letterOf(activeScene.id) : "A"}</i>
              {activeScene?.short ?? "手动"}
              {activeScene ? (
                <button
                  type="button"
                  className="swx"
                  onClick={() => setSceneId("custom")}
                  title="不使用预设，参数回到右栏手改的值"
                  aria-label="不使用预设"
                >
                  <Icon name="close" size={10} />
                </button>
              ) : null}
            </div>
          </div>
          {isCheckMethod ? (
            <button
              type="button"
              className="precheck"
              onClick={() => setPrecheckOpen(true)}
              disabled={!files.length || busy}
              title={files.length ? `按当前参数预检 ${files.length} 个文件（只读，不入队）` : "先加入文件再预检"}
            >
              <Icon name="gauge" size={13} />
              预检
            </button>
          ) : null}
        </div>
        <div className="fh">
          {busyCount ? (
            <>队列还有 {busyCount} 个任务，参数改动只影响之后加入的文件</>
          ) : estimate ? (
            <>
              每个文件约原体积 <b>{sizePct ?? "—"}%</b> · 共 {formatBytes(estimate.bytes)} · 时长{" "}
              {formatDuration(estimate.duration)}
            </>
          ) : files.length ? (
            <>已加入 {files.length} 个文件 · 确认预览后点「{startLabel}」</>
          ) : (
            // 这里不再复述「拖文件进来 / 点加入文件」——投放区自己已经写了一遍同样的操作（U-07）。
            // 空态这行只讲一件投放区没讲的事：参数是即时生效的。
            "参数实时生效，加入前后都能改"
          )}
        </div>
      </div>
      {isCheckMethod ? (
        <PrecheckSheet
          open={precheckOpen}
          title={`预检 · ${findMethod(methodId)?.title ?? "视频转码"}`}
          summary={precheck}
          commands={precheckCmds}
          loadingCommands={precheckBusy}
          onClose={() => setPrecheckOpen(false)}
        />
      ) : null}
    </div>
  );
}
