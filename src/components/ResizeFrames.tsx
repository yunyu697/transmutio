import type { ImageParams, MediaInfo } from "../lib/api";
import { Help } from "./Help";
import { Icon } from "./Icon";
import { imageFinalDims, cropWindow } from "../lib/imageGeometry";

/**
 * 图片缩放的预览目的：不是「画面好不好看」（图片读不到像素，画不出来就不画），
 * 而是「缩成多大、按哪条边缩、会不会根本不缩」。
 *
 * 画幅框按真实宽高比画、两框共用同一比例尺，所以「新框比原框小多少」是可以直接看出来的；
 * 尺寸一律由 `imageFinalDims` 给（与后端同序），不在这里另写一套公式。
 */

export function ResizeFrames({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: ImageParams;
  onRemove?: (path: string) => void;
}) {
  const edge = params.maxEdge > 0 ? params.maxEdge : 0;

  const rows = files.map((file) => {
    const w0 = file.width ?? 0;
    const h0 = file.height ?? 0;
    const dims = imageFinalDims(params, w0, h0);
    const { known, factor } = dims;
    // 「原框」是裁/旋之后、缩放之前的画面；缩放后的尺寸只在 imageFinalDims 里算一次
    const win = known ? cropWindow(params, w0, h0) : null;
    const beforeW = win ? win.w : w0;
    const beforeH = win ? win.h : h0;
    const rotated = params.rotation === "90" || params.rotation === "270";
    const [pw, ph] = rotated ? [beforeH, beforeW] : [beforeW, beforeH];
    const before = known ? pw * ph : 0;
    const after = known ? dims.w * dims.h : 0;
    return {
      file,
      known,
      w0,
      h0,
      w: pw,
      h: ph,
      outW: known ? dims.w : null,
      outH: known ? dims.h : null,
      factor,
      cropped: win ? !win.full : false,
      rotated,
      before,
      after,
      shrinks: factor < 1,
    };
  });

  const totalBefore = rows.reduce((sum, row) => sum + row.before, 0);
  const totalAfter = rows.reduce((sum, row) => sum + row.after, 0);
  const shrinkCount = rows.filter((row) => row.shrinks).length;
  const unknown = rows.filter((row) => !row.known).length;

  // 同一行里两框共用比例尺（原框最长边固定 60px），跨行只靠数字比较。
  const boxes = (row: (typeof rows)[number]) => {
    const base = Math.max(row.w, row.h, 1);
    const k = 84 / base;
    const sw = Math.max(6, Math.round(row.w * k));
    const sh = Math.max(6, Math.round(row.h * k));
    const dw = Math.max(4, Math.round((row.outW ?? row.w) * k));
    const dh = Math.max(4, Math.round((row.outH ?? row.h) * k));
    return { sw, sh, dw, dh };
  };

  return (
    <div data-pv="rf" className="pv-stage rf">
      <div className="cb-head">
        <div className="cb-title">
          <b>缩放画幅</b>
          <span>按最长边等比缩放 · 只缩不放 · 每张图独立处理</span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 ·{" "}
          {unknown === rows.length
            ? "尺寸未知"
            : shrinkCount === 0
              ? "都不会缩放"
              : `${shrinkCount} 张会缩小${rows.length - shrinkCount > 0 ? `、${rows.length - shrinkCount} 张不变` : ""}`}
          {edge ? ` · 长边上限 ${edge}` : " · 上限保持原尺寸"}
          {totalBefore > 0 && totalAfter > 0 ? (
            <>
              <br />
              总像素 {(totalBefore / 1e6).toFixed(1)} MP → <b>{(totalAfter / 1e6).toFixed(1)} MP</b>
              {totalAfter < totalBefore ? `（${Math.round((totalAfter / totalBefore) * 100)}%）` : ""}
            </>
          ) : null}
        </div>
      </div>

      <ul className="rf-rows">
        {rows.map((row) => {
          const { file, known, outW, outH, factor, cropped, rotated, shrinks } = row;
          const { sw, sh, dw, dh } = boxes(row);
          return (
            <li key={file.path} className="rf-row">
              <div className="rf-name">
                <b title={file.path}>{file.name}</b>
                <span className="rf-why">
                  {!known
                    ? "读不到尺寸，无法推算缩放"
                    : !edge
                      ? // U-86：「不缩放」表头与 `.rf-dim` 的「（原样）」各说过一次，行内只说设定
                        "上限是「保持原尺寸」"
                      : shrinks
                        ? `长边 ${Math.max(row.w, row.h)} 超上限 ${edge}，等比 ×${factor.toFixed(2)}${cropped ? "（先裁剪）" : ""}${rotated ? "（先旋转）" : ""}`
                        : // U-86：「不缩放」由表头说一次，行内只给这一行自己的数字
                        `长边 ${Math.max(row.w, row.h)} 未超上限 ${edge}`}
                </span>
              </div>

              <div className="rf-pair" aria-hidden="true">
                <i className="rf-box src" style={{ width: sw, height: sh }} title="原尺寸" />
                <span className="rf-arrow">→</span>
                <i className={`rf-box dst${shrinks ? " shrink" : ""}`} style={{ width: dw, height: dh }} title="缩放后" />
              </div>

              <div className="rf-meta">
                <span className="rf-dim">
                  {known ? `${row.w0}×${row.h0}` : "未知"}
                  {known && (outW !== row.w0 || outH !== row.h0) ? ` → ${outW}×${outH}` : ""}
                  {known && !shrinks && !cropped && !rotated ? "（原样）" : ""}
                </span>
                <span className="rf-px">
                  {known
                    ? shrinks
                      ? `${(row.before / 1e6).toFixed(2)} MP → ${(row.after / 1e6).toFixed(2)} MP · ${-Math.round((1 - row.after / row.before) * 100)}%`
                      : `${(row.before / 1e6).toFixed(2)} MP 不变`
                    : "—"}
                </span>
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

      {/* U-86：「都不会缩放」「上限保持原尺寸」表头已经写过，这一条只说调到多少才会缩 */}
      {edge && rows.length > 0 && shrinkCount === 0 && unknown < rows.length ? (
        <div className="rf-warn">
          上限 {edge} 没有小过这批图的最长边：把最长边调到比它更小的值才会缩。
        </div>
      ) : null}
      {/* U-86：这一屏不缩的事表头与行内都写过了，这一条只留出口 */}
      {!edge ? (
        <div className="rf-warn">要缩尺寸就在右栏「尺寸」里选一个上限。</div>
      ) : null}

      <Help>
        几何按后端同序推算：EXIF 摆正 → 裁剪 → 手动旋转 → 等比缩放到最长边（取「上限 / 最长边」与 1 的较小者，只缩不放）。
        裁剪与旋转会先改宽高，所以「原 → 新」里可能包含这两步。EXIF 方向要读文件才知道，前端读不到，
        带旋转标记的图实际宽高可能和这里差一次互换。像素量按宽×高算，与压缩后的体积无关。
      </Help>
    </div>
  );
}
