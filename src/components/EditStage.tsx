import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { api } from "../lib/api";
import { Icon } from "./Icon";

/**
 * 编辑台：上半是画面（取真实帧），下半是多轨时间轴。
 *
 * 这个组件只负责「怎么画、怎么拖」，不管「画什么」：轨道、选区、注脚都由调用它的
 * 面板按方法自己构造 —— 转 GIF 的轨道和加字幕的轨道本来就不是一回事，
 * 统一成一副骨架就会变成「每个功能都长得一样」的假预览。
 */

/** 轨道片段：from/to 是整条时间轴的比例（0..1），不是秒。 */
export interface StageClip {
  from: number;
  to: number;
  label: string;
  /**
   * 这一块自己的波形包络（0..1 幅值，后端 `audio_peaks` 给）。
   * 画在块内部、只按块的宽度拉伸 —— 多块拼接时每块一条，不能整轨铺一条：
   * 合并/混音里三个文件接成一条轨，铺满整轨的波形会把三段的峰画到彼此头上。
   */
  wave?: number[] | null;
}

export interface StageTrack {
  name: string;
  /** Icon 名（film / wave / subtitle / music …）。 */
  icon: string;
  audio?: boolean;
  clips: StageClip[];
  /** 空轨说明：例如字幕还没挂文件时写「未选择字幕文件」。 */
  empty?: string;
  /** 块可拖动换序（合并的拼接顺序就靠这个改）；要配 onReorder 才生效。 */
  reorder?: boolean;
}

export interface StageMedia {
  path: string;
  /** 画幅比；缺省 16:9。 */
  aspect?: number | null;
  /** 音频类没有画面，改显示文件卡片。 */
  audioOnly?: boolean;
  title?: string;
  meta?: string;
  /** 卡片右侧那句灰色小字（缺省说明看时间轴）。 */
  hint?: string;
}

export interface StageSpec {
  durationSec: number;
  tracks: StageTrack[];
  media?: StageMedia | null;
  /** 画面上的叠加层（字幕样例、水印落点…）。 */
  overlay?: ReactNode;
  /** 可选区间（比例）；给了 onSelection 才能拖。 */
  selection?: { from: number; to: number } | null;
  onSelection?: (from: number, to: number) => void;
  /** 切点（比例）。给了 onCutMove 才能拖，拖动松手才回调一次。 */
  cuts?: number[];
  onCutMove?: (index: number, at: number) => void;
  /** 块拖动换序：from/to 是该轨 clips 里的下标，松手时回调一次。 */
  onReorder?: (from: number, to: number) => void;
  /** 右下角「参数 → 结果」的因果注脚。 */
  note?: string;
  /** 预览头标签。 */
  caption?: string;
  /** 画面左上角的时间码要不要藏起来（水印落在同一个角上时让位）。 */
  hideTimecode?: boolean;
  onSeek?: (sec: number) => void;
}

/** 时间码：不足一小时用 m:ss，超过用 h:mm:ss。 */
export function fmtTC(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** 取一帧：拖动过程中不取，松手后 debounce 一次，避免拖一次跑几十次 ffmpeg。 */
function usePreviewFrame(path: string | undefined, sec: number, enabled: boolean) {
  const [state, setState] = useState<{ url: string | null; loading: boolean; error: string | null }>({
    url: null,
    loading: false,
    error: null,
  });
  const key = `${path ?? ""}|${Math.round(sec * 10)}`;
  useEffect(() => {
    if (!enabled || !path) {
      setState({ url: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ url: prev.url, loading: true, error: null }));
    const timer = window.setTimeout(() => {
      api
        .previewFrame(path, sec, 1280)
        .then((url) => {
          if (!cancelled) setState({ url, loading: false, error: null });
        })
        .catch((err) => {
          if (!cancelled) setState({ url: null, loading: false, error: String(err) });
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // key 已包含 path 与取整后的秒数，单独依赖它即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return state;
}

/** 把幅值数组折成一条上下对称的闭合包络；viewBox 固定 1000×100，靠 preserveAspectRatio 拉伸。 */
export function wavePath(peaks: number[]): string {
  const count = peaks.length;
  if (count < 2) return "";
  const step = 1000 / (count - 1);
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = (i * step).toFixed(1);
    // 静音段留一条 1px 级的底线，否则整段没有痕迹，看着像没读到文件
    const h = Math.max(0.012, Math.min(1, peaks[i] || 0)) * 47;
    top.push(`${x},${(50 - h).toFixed(1)}`);
    bottom.push(`${x},${(50 + h).toFixed(1)}`);
  }
  return `M${top.join("L")}L${bottom.reverse().join("L")}Z`;
}

export function EditStage({ spec }: { spec: StageSpec }) {
  const dur = Math.max(1, spec.durationSec || 0);
  const [pos, setPos] = useState(0);
  /** 拖动中：只移动播放头，不触发取帧。 */
  const [scrubbing, setScrubbing] = useState(false);
  const [frameSec, setFrameSec] = useState(0);
  const [sel, setSel] = useState(spec.selection ?? null);
  const laneRef = useRef<HTMLDivElement | null>(null);

  // 外部（换文件 / 换方法 / 改参数）改选区时同步进来。
  useEffect(() => {
    setSel(spec.selection ?? null);
  }, [spec.selection?.from, spec.selection?.to]);

  // 换文件时播放头回到开头，避免停在上一个文件的 60% 位置。
  useEffect(() => {
    setPos(0);
    setFrameSec(0);
  }, [spec.media?.path]);

  const frame = usePreviewFrame(spec.media?.path, frameSec, Boolean(spec.media && !spec.media.audioOnly));
  const aspect = spec.media?.aspect && spec.media.aspect > 0 ? spec.media.aspect : 16 / 9;

  const fracOf = (clientX: number) => {
    const el = laneRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const commitPos = (t: number) => {
    setPos(t);
    setScrubbing(false);
    setFrameSec(t * dur);
    spec.onSeek?.(t * dur);
  };

  const movePos = (t: number) => {
    setPos(t);
    setScrubbing(true);
  };

  const edgeDrag = useRef<null | "l" | "r" | "all">(null);
  const dragOrigin = useRef(0);

  const onLaneDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const handle = target.closest(".pv-g") as HTMLElement | null;
    const insideSel = Boolean(target.closest(".pv-sel"));
    const t = fracOf(event.clientX);

    if (handle && sel) {
      edgeDrag.current = handle.classList.contains("l") ? "l" : "r";
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (insideSel && sel && spec.onSelection) {
      // 抓选区中段：整体平移，两端不越界。
      edgeDrag.current = "all";
      dragOrigin.current = t;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    movePos(t);
  };

  const onLaneMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const mode = edgeDrag.current;
    const t = fracOf(event.clientX);
    if (mode && sel && spec.onSelection) {
      if (mode === "l") setSel({ from: Math.min(t, sel.to - 0.002), to: sel.to });
      else if (mode === "r") setSel({ from: sel.from, to: Math.max(t, sel.from + 0.002) });
      else {
        const width = sel.to - sel.from;
        const next = Math.min(1 - width, Math.max(0, sel.from + (t - dragOrigin.current)));
        dragOrigin.current = t;
        setSel({ from: next, to: next + width });
      }
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) movePos(t);
  };

  const onLaneUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (edgeDrag.current) {
      edgeDrag.current = null;
      if (sel && spec.onSelection) spec.onSelection(sel.from, sel.to);
      return;
    }
    if (scrubbing) commitPos(pos);
  };

  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const next = Math.min(1, Math.max(0, pos + (event.key === "ArrowRight" ? step : -step)));
      commitPos(next);
    }
  };

  /** 落点在哪个块：按块的横向中点判，落在哪个块就算插到它位置上。 */
  const dropIndex = (clips: StageClip[], t: number) => {
    for (let i = 0; i < clips.length; i += 1) {
      if (t < (clips[i].from + clips[i].to) / 2) return i;
    }
    return Math.max(0, clips.length - 1);
  };

  // —— 块拖动换序：按下先记着，移动超过 5px 才算拖，否则当成普通 seek ——
  const clipDrag = useRef<{ track: number; index: number; x0: number; live: boolean } | null>(null);
  const [clipDrop, setClipDrop] = useState<{ track: number; from: number; at: number } | null>(null);

  const onClipDown = (event: React.PointerEvent<HTMLDivElement>, trackIndex: number, ci: number) => {
    const track = spec.tracks[trackIndex];
    if (!track?.reorder || !spec.onReorder) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    clipDrag.current = { track: trackIndex, index: ci, x0: event.clientX, live: false };
  };

  const onClipMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = clipDrag.current;
    if (!drag) return;
    if (!drag.live) {
      if (Math.abs(event.clientX - drag.x0) < 5) return;
      drag.live = true;
    }
    const clips = spec.tracks[drag.track].clips;
    setClipDrop({ track: drag.track, from: drag.index, at: dropIndex(clips, fracOf(event.clientX)) });
  };

  const onClipUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = clipDrag.current;
    clipDrag.current = null;
    setClipDrop(null);
    if (!drag) return;
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    if (!drag.live) {
      // 没拖动：沿用手势的老意思，把播放头移到这里
      commitPos(fracOf(event.clientX));
      return;
    }
    const clips = spec.tracks[drag.track].clips;
    const to = dropIndex(clips, fracOf(event.clientX));
    if (to !== drag.index) spec.onReorder?.(drag.index, to);
  };

  // —— 切点拖动：拖动中先本地预览位置，松手才回调 ——
  const [cutDrag, setCutDrag] = useState<{ index: number; at: number } | null>(null);

  const onCutDown = (event: React.PointerEvent<HTMLElement>, ci: number) => {
    if (!spec.onCutMove) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setCutDrag({ index: ci, at: spec.cuts?.[ci] ?? 0 });
  };

  const onCutMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!cutDrag) return;
    setCutDrag({ index: cutDrag.index, at: fracOf(event.clientX) });
  };

  const onCutUp = (event: React.PointerEvent<HTMLElement>) => {
    if (!cutDrag) return;
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    spec.onCutMove?.(cutDrag.index, fracOf(event.clientX));
    setCutDrag(null);
  };

  const marks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ t, text: fmtTC(t * dur) }));

  return (
    <div className={`pv-stage tmedit${spec.media?.audioOnly ? " audio" : ""}`}>
      <div className="pv-view">
        {spec.media?.audioOnly ? (
          <div className="pv-audioface">
            <Icon name="wave" size={18} />
            <div>
              <b>{spec.media.title ?? "音频"}</b>
              <span>{spec.media.meta ?? ""}</span>
            </div>
            <em>{spec.media.hint ?? "音频文件没有画面 · 看下方时间轴"}</em>
          </div>
        ) : (
          <div
            className="pv-canvas"
            style={{ "--ar": aspect } as CSSProperties}
          >
            {frame.url ? <img className="pv-frame" src={frame.url} alt="" draggable={false} /> : null}
            {frame.loading ? <span className="pv-wait">正在取帧…</span> : null}
            {frame.error ? <span className="pv-wait err">{frame.error}</span> : null}
            {spec.overlay}
            {spec.hideTimecode ? null : <span className="pv-tc">{fmtTC(pos * dur)}</span>}
          </div>
        )}
      </div>

      <div className="pv-tl2">
        <div className="pv-ruler">
          {marks.map((m) => (
            <span key={m.t} style={{ left: `${m.t * 100}%` }}>
              {m.text}
            </span>
          ))}
        </div>

        {spec.tracks.map((track, index) => (
          <div className="pv-trow" key={`${track.name}-${index}`}>
            <span className="pv-tname" title={track.name}>
              <Icon name={track.icon} size={11} />
              {track.name}
            </span>
            <div
              className="pv-lane"
              ref={index === 0 ? laneRef : undefined}
              role="slider"
              tabIndex={index === 0 ? 0 : -1}
              aria-label={`${track.name}轨，播放头 ${fmtTC(pos * dur)}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pos * 100)}
              onPointerDown={onLaneDown}
              onPointerMove={onLaneMove}
              onPointerUp={onLaneUp}
              onKeyDown={onKey}
            >
              {track.clips.map((clip, ci) => (
                <div
                  className={[
                    "pv-clip",
                    track.audio ? "audio" : "",
                    track.reorder && spec.onReorder ? "movable" : "",
                    clipDrop && clipDrop.track === index && clipDrop.from === ci ? "drag" : "",
                    clipDrop && clipDrop.track === index && clipDrop.at === ci && clipDrop.from !== ci ? "target" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  key={ci}
                  style={{ left: `${clip.from * 100}%`, width: `${(clip.to - clip.from) * 100}%` }}
                  title={track.reorder ? `${clip.label}（拖动可换顺序）` : clip.label}
                  onPointerDown={(event) => onClipDown(event, index, ci)}
                  onPointerMove={onClipMove}
                  onPointerUp={onClipUp}
                >
                  {clip.wave && clip.wave.length > 1 ? (
                    <svg className="pv-wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                      <path d={wavePath(clip.wave)} />
                    </svg>
                  ) : null}
                  <span className="pv-clip-t">{clip.label}</span>
                </div>
              ))}
              {track.empty ? <span className="pv-empty">{track.empty}</span> : null}
              {index === 0
                ? (spec.cuts ?? []).map((c, ci) => {
                    const at = cutDrag?.index === ci ? cutDrag.at : c;
                    return (
                      <i
                        className={`pv-cut${spec.onCutMove ? " can-drag" : ""}${cutDrag?.index === ci ? " drag" : ""}`}
                        key={ci}
                        style={{ left: `${at * 100}%` }}
                        aria-hidden="true"
                        onPointerDown={spec.onCutMove ? (event) => onCutDown(event, ci) : undefined}
                        onPointerMove={spec.onCutMove ? onCutMove : undefined}
                        onPointerUp={spec.onCutMove ? onCutUp : undefined}
                      />
                    );
                  })
                : null}
              {index === 0 && sel ? (
                <div
                  className="pv-sel"
                  style={{ left: `${sel.from * 100}%`, width: `${(sel.to - sel.from) * 100}%` }}
                >
                  {spec.onSelection ? (
                    <>
                      <i className="pv-g l" />
                      <i className="pv-g r" />
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ))}

        <div
          className={`pv-play2${scrubbing ? " live" : ""}`}
          style={{ left: `calc(68px + (100% - 82px) * ${pos.toFixed(4)})` }}
          aria-hidden="true"
        />
        {spec.note ? <span className="pv-tnote">{spec.note}</span> : null}
      </div>
    </div>
  );
}
