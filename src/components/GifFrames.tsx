import { useRef, useState } from "react";
import { dur, framerate, UNKNOWN } from "../lib/measure";
import { Help } from "./Help";
import { Icon } from "./Icon";
import type { ImageGifParams, MediaInfo } from "../lib/api";

/**
 * 图片转 GIF 的预览目的：不是「哪张图好看」，而是「播出来是什么顺序、每张停多久、会不会被拉伸」。
 *
 * 帧没有逐帧时长参数：后端 concat 清单给每张图写 `duration 1/fps`，所以每帧停留时长完全由 fps 决定，
 * 总时长 = 张数 / fps。画幅方面后端按 `scale=目标宽:-2` 缩放每一帧，再由 concat 统一到首帧尺寸——
 * 画幅不一致时后加的图会被拉成首图那张画幅，不会留黑边（已用两帧 1920×1080 + 600×600 实测：白帧四角仍是白）。
 */


const ratioOf = (file: MediaInfo) => {
  const w = file.width ?? 0;
  const h = file.height ?? 0;
  if (!w || !h) return null;
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h) || 1;
  return `${w / d}:${h / d}`;
};

export function GifFrames({
  files,
  gif,
  onMove,
  onRemove,
}: {
  files: MediaInfo[];
  gif: ImageGifParams;
  onMove?: (from: number, to: number) => void;
  onRemove?: (path: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; x0: number; live: boolean } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const fps = Math.min(30, Math.max(1, Math.round(gif.fps || 10)));
  const per = 1 / fps;
  const total = files.length * per;
  const first = files[0];
  const firstWidth = first?.width ?? 0;
  const targetWidth = gif.maxWidth > 0 ? gif.maxWidth : firstWidth;

  const ratios = files.map(ratioOf);
  const distinct = Array.from(new Set(ratios.filter(Boolean) as string[]));
  const mixed = distinct.length > 1;

  /** 松手位置 → 插入下标：按每格中心判断，落在第 i 格左半边就插到 i。 */
  const dropIndex = (clientX: number): number => {
    const strip = stripRef.current;
    if (!strip) return files.length;
    const tiles = Array.from(strip.querySelectorAll<HTMLElement>(".gf-tile"));
    for (let i = 0; i < tiles.length; i += 1) {
      const rect = tiles[i].getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return i;
    }
    return tiles.length;
  };

  const onDown = (event: React.PointerEvent<HTMLElement>, index: number) => {
    if (!onMove) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = { from: index, x0: event.clientX, live: false };
  };

  const onMoveHandler = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state) return;
    if (!state.live) {
      if (Math.abs(event.clientX - state.x0) < 5) return;
      state.live = true;
    }
    setDropAt(dropIndex(event.clientX));
  };

  const onUp = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    drag.current = null;
    setDropAt(null);
    if (!state) return;
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    if (!state.live || !onMove) return;
    const to = dropIndex(event.clientX);
    if (to !== state.from) onMove(state.from, to);
  };

  const loopText =
    gif.loopCount === 0 ? "循环 0（无限）" : `循环 ${gif.loopCount}（共 ${gif.loopCount + 1} 遍 · ${dur(total * (gif.loopCount + 1))}）`;

  /* U-138：原来写 `目标宽 {targetWidth || "—"} px`，宽度没算出来时屏幕上就是「目标宽 — px」，
     一个带单位的假读数。没值就不写这一段，第二行剩下的部分照旧拼。 */
  const frameFact = distinct.length === 1 ? `画幅 ${distinct[0]}` : mixed ? "" : `画幅 ${UNKNOWN}`;
  const sizeFact = targetWidth
    ? `目标宽 ${targetWidth} px${gif.maxWidth > 0 ? "（右栏设定）" : "（首图宽）"}`
    : "";
  const secondLine = [sizeFact, frameFact].filter(Boolean).join(" · ");

  return (
    <div data-pv="gf" className="pv-stage gf">
      <div className="cb-head">
        <div className="cb-title">
          <b>帧序</b>
          <span>
            {framerate(fps)} · 每帧 {dur(per)} · 拖动换序
          </span>
        </div>
        <div className="cb-sum">
          {files.length} 帧 · 一遍 {dur(total)} · {loopText}
          {secondLine ? (
            <>
              <br />
              {secondLine}
            </>
          ) : null}
        </div>
      </div>

      {/* U-86：表头已经给出帧数、按钮自己写着「加入文件」，警告只说还差几张 */}
      {files.length < 2 ? <div className="fp-warn">还差 {2 - files.length} 张才能成片。</div> : null}
      {mixed ? (
        <div className="fp-warn">
          画幅不一致（{distinct.join(" / ")}）：后端会按首帧画幅统一，后加的图是被拉伸到这张画幅，不是留黑边。
          想保持比例，先在这批图上用「裁剪」或「缩放」统一。
        </div>
      ) : null}
      {gif.maxWidth > 0 && firstWidth > 0 && gif.maxWidth > firstWidth ? (
        <div className="fp-warn">
          目标宽 {gif.maxWidth} 比首图 {firstWidth} 还宽：这一步只是放大，画面会变糊、体积会明显变大。
        </div>
      ) : null}
      {/* U-86：缺什么表头已经写了（「目标宽 — px（首图宽）」+「画幅未知」），这里只给出口 */}
      {first && firstWidth === 0 ? (
        <div className="fp-warn">先在右栏填「最大宽度」，否则后端会拒绝。</div>
      ) : null}

      <div className="gf-strip" ref={stripRef}>
        {files.map((file, index) => {
          const box = (() => {
            const w = file.width ?? 0;
            const h = file.height ?? 0;
            if (!w || !h) return { width: 40, height: 30 };
            const scale = Math.min(56 / w, 42 / h);
            return { width: Math.max(10, Math.round(w * scale)), height: Math.max(8, Math.round(h * scale)) };
          })();
          return (
            <div
              key={file.path}
              className={`gf-tile${dropAt === index ? " drop" : ""}`}
              onPointerDown={(event) => onDown(event, index)}
              onPointerMove={onMoveHandler}
              onPointerUp={onUp}
              title={onMove ? "拖动换序：GIF 按这个顺序播放" : file.name}
            >
              <span className="gf-n">{String(index + 1).padStart(2, "0")}</span>
              <span className="gf-box" style={{ width: box.width, height: box.height }} />
              <span className="gf-name">{file.name}</span>
              <span className="gf-time">{dur(per)}</span>
              {onRemove ? (
                <button
                  type="button"
                  className="rm"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => onRemove(file.path)}
                  title={`移出 ${file.name}`}
                  aria-label={`移出 ${file.name}`}
                >
                  <Icon name="close" size={11} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <Help>
        每帧停留 = 1 / 帧率，所有帧统一（后端按 `duration 1/fps` 写清单，没有逐帧时长）；张数不变时改帧率只会改每帧停留，不改顺序。
        播放顺序就是这里从左到右的顺序（加入时的顺序），拖动可改；入队时不再按文件名重排。
        帧数上限就是图片张数，尾帧不会重复一次。画幅以首帧为准，其余帧被缩放到同一尺寸。
        抖动开启时用 `sierra2_4a`，两遍调色板（palettegen + paletteuse）；关闭更锐利但可能出现色带。
        GIF 体积不预估：它随画面复杂度变化很大，这里只给确定的时长与尺寸。
      </Help>
    </div>
  );
}
