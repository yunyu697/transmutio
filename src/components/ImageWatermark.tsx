import type { ImageParams, MediaInfo } from "../lib/api";
import { Help } from "./Help";
import { Icon } from "./Icon";
import { imageFinalDims } from "../lib/imageGeometry";
import { pct } from "../lib/measure";

/**
 * 图片加水印的预览目的：不是「水印好不好看」，而是「落在哪、多大、离边有多远」。
 *
 * 图片读不到像素，所以画幅是空白框（按真实宽高比），水印按后端规则画上去：
 * 基准是**输出画面**（裁 → 旋 → 最长边缩放之后），尺寸取短边百分比，留白是绝对像素。
 * 图片水印的真实宽高比读不到，占位框按正方形画，注脚里写明。
 */

const ANCHORS: Record<string, { left?: string; right?: string; top?: string; bottom?: string; tx?: string; ty?: string }> = {
  nw: { left: "0", top: "0" },
  n: { left: "50%", top: "0", tx: "-50%" },
  ne: { right: "0", top: "0" },
  w: { left: "0", top: "50%", ty: "-50%" },
  c: { left: "50%", top: "50%", tx: "-50%", ty: "-50%" },
  e: { right: "0", top: "50%", ty: "-50%" },
  sw: { left: "0", bottom: "0" },
  s: { left: "50%", bottom: "0", tx: "-50%" },
  se: { right: "0", bottom: "0" },
};

const LABEL: Record<string, string> = {
  nw: "左上",
  n: "上",
  ne: "右上",
  w: "左",
  c: "居中",
  e: "右",
  sw: "左下",
  s: "下",
  se: "右下",
  custom: "自定义坐标",
};

const DOTS = ["nw", "n", "ne", "w", "c", "e", "sw", "s", "se"];

export function ImageWatermark({
  files,
  params,
  onRemove,
  onAnchor,
}: {
  files: MediaInfo[];
  params: ImageParams;
  onRemove?: (path: string) => void;
  /** 点九宫格圆点：直接改右栏的位置参数 */
  onAnchor?: (position: string) => void;
}) {
  const wm = params.watermark;
  const anchor = wm.position || "se";

  const rows = files.map((file) => {
    const dims = imageFinalDims(params, file.width ?? 0, file.height ?? 0);
    const short = Math.min(dims.w, dims.h);
    return { file, dims, short, wmPx: Math.round((short * wm.scalePercent) / 100) };
  });

  const known = rows.filter((row) => row.dims.known);
  const minPx = known.length ? Math.min(...known.map((row) => row.wmPx)) : 0;
  const maxPx = known.length ? Math.max(...known.map((row) => row.wmPx)) : 0;
  const marginPct = known.length
    ? (wm.margin / Math.min(...known.map((row) => row.short))) * 100
    : 0;

  return (
    <div data-pv="iw" className="pv-stage iw">
      <div className="cb-head">
        <div className="cb-title">
          <b>水印落点</b>
          <span>
            图片水印 · 短边 {wm.scalePercent}% · {LABEL[anchor] ?? "右下"} · 边距 {wm.margin} px
          </span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 · 水印 {minPx}
          {maxPx !== minPx ? `–${maxPx}` : ""} px · 留白 {wm.margin} px
          <br />
          基准是输出画面（裁 → 旋 → 缩放之后）
        </div>
      </div>

      {!wm.enabled ? (
        <div className="iw-off">
          水印现在是关闭的：不会叠加任何东西，按钮也还停在「加入文件」。下面是「启用后」会落在哪——在右栏打开「启用水印」并选好图片，按钮才会变成「开始加水印」。
        </div>
      ) : !wm.path ? (
        <div className="iw-off">已启用水印，但还没选水印图片：这样开始只会白转一遍。先在右栏「水印图片」里选一张。</div>
      ) : null}

      <ul className="iw-rows">
        {rows.map(({ file, dims, wmPx }) => {
          const scale = dims.known ? Math.min(168 / dims.w, 112 / dims.h) : 0;
          const fw = Math.max(24, Math.round(dims.w * scale));
          const fh = Math.max(18, Math.round(dims.h * scale));
          const gap = Math.round(wm.margin * scale);
          const side = Math.max(5, Math.round(wmPx * scale));
          const pos = anchor === "custom" ? null : ANCHORS[anchor] ?? ANCHORS.se;
          return (
            <li key={file.path} className="iw-row">
              <div className="iw-name">
                <b title={file.path}>{file.name}</b>
                <span className="iw-why">
                  {dims.known
                    ? `输出 ${dims.w}×${dims.h}${dims.factor < 1 ? `（缩到最长边 ${params.maxEdge}）` : ""} · 水印 ${wmPx} px = 短边 ${Math.min(dims.w, dims.h)} × ${wm.scalePercent}%`
                    : "读不到尺寸，无法推算落点"}
                </span>
                <span className="iw-dim">
                  {LABEL[anchor] ?? "右下"}
                  {anchor === "custom" ? ` ${wm.x}, ${wm.y}` : ""}
                  {` · 边距 ${wm.margin} px（短边 ${pct(marginPct)}）`}
                </span>
              </div>

              <div className={`iw-frame${wm.enabled ? "" : " off"}`} style={{ width: fw, height: fh }}>
                {DOTS.map((dot) => (
                  <i
                    key={dot}
                    className={`iw-dot d-${dot}${anchor === dot ? " on" : ""}`}
                    title={LABEL[dot]}
                    onClick={() => onAnchor?.(dot)}
                  />
                ))}
                <i
                  className="iw-box"
                  title={`水印占位 ${wmPx} px（按短边 ${wm.scalePercent}%）`}
                  style={{
                    width: side,
                    height: side,
                    opacity: wm.enabled ? wm.opacity : 0.45,
                    ...(pos
                      ? {
                          left: pos.left,
                          right: pos.right,
                          top: pos.top,
                          bottom: pos.bottom,
                          margin: gap,
                          transform: `translate(${pos.tx ?? "0"}, ${pos.ty ?? "0"})`,
                        }
                      : {
                          left: Math.round((wm.x || 0) * scale),
                          top: Math.round((wm.y || 0) * scale),
                        }),
                  }}
                />
              </div>

              {onRemove ? (
                <button
                  type="button"
                  className="rm"
                  onClick={() => onRemove(file.path)}
                  title={`移出 ${file.name}`}
                  aria-label={`移出 ${file.name}`}
                >
                  <Icon name="close" size={11} />
                </button>
              ) : (
                <i aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ul>

      <Help>
        位置与尺寸按后端同序推算：先 裁 → 旋 → 缩到最长边，再以「输出画面」为基准叠水印。图片水印按输出画面短边百分比缩放，留白是绝对像素——画面越大，同样的 24 px 越贴边（点九宫格圆点可直接换锚点，自定义坐标是输出画面的左上角像素，超出画面会被收紧）。
        前端读不到水印图片的宽高比，占位框按正方形画；实际会按水印图比例缩放，短边等于这里标的边长。
      </Help>
    </div>
  );
}
