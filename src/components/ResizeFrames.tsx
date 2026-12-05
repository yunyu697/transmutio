import type { ImageParams, MediaInfo } from "../lib/api";

/**
 * 图片缩放的预览目的：不是「画面好不好看」（图片读不到像素，画不出来就不画），
 * 而是「缩成多大、按哪条边缩、会不会根本不缩」。
 *
 * 画幅框按真实宽高比画、两框共用同一比例尺，所以「新框比原框小多少」是可以直接看出来的；
 * 数字只用确定几何：后端 image_base_dims 是 裁 → 旋 → min(1, 最长边/上限) 等比缩，只缩不放。
 */

/** 与后端 crop_dimensions 同口径：比例裁剪取内接矩形，宽高取偶。 */
function ratioDims(ratio: string, w: number, h: number): [number, number] {
  let cw = w;
  let ch = h;
  if (ratio === "16:9") {
    cw = Math.min(w, Math.floor((h * 16) / 9));
    ch = Math.min(h, Math.floor((w * 9) / 16));
  } else if (ratio === "1:1") {
    const side = Math.min(w, h);
    cw = side;
    ch = side;
  } else if (ratio === "9:16") {
    cw = Math.min(w, Math.floor((h * 9) / 16));
    ch = Math.min(h, Math.floor((w * 16) / 9));
  } else if (ratio === "4:3") {
    cw = Math.min(w, Math.floor((h * 4) / 3));
    ch = Math.min(h, Math.floor((w * 3) / 4));
  }
  return [Math.max(2, Math.min(w, Math.floor(cw / 2) * 2 || 2)), Math.max(2, Math.min(h, Math.floor(ch / 2) * 2 || 2))];
}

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
    const known = w0 > 0 && h0 > 0;
    // 裁 → 旋 → 缩，与后端 filters 的顺序一致；EXIF 摆正读不到，这里按入口尺寸算。
    let w = w0;
    let h = h0;
    let cropped = false;
    if (known && params.cropMode === "ratio") {
      const [cw, ch] = ratioDims(params.cropRatio, w, h);
      cropped = cw !== w || ch !== h;
      w = cw;
      h = ch;
    } else if (known && params.cropMode === "custom") {
      const cw = Math.max(2, Math.min(w, params.cropW || w));
      const ch = Math.max(2, Math.min(h, params.cropH || h));
      cropped = cw !== w || ch !== h;
      w = cw;
      h = ch;
    }
    const rotated = params.rotation === "90" || params.rotation === "270";
    if (rotated) [w, h] = [h, w];
    const long = Math.max(w, h);
    const factor = known && edge && long > 0 ? Math.min(1, edge / long) : 1;
    const outW = known ? Math.max(1, Math.round(w * factor)) : null;
    const outH = known ? Math.max(1, Math.round(h * factor)) : null;
    const before = known ? w * h : 0;
    const after = known && outW && outH ? outW * outH : 0;
    return {
      file,
      known,
      w0,
      h0,
      w,
      h,
      outW,
      outH,
      factor,
      cropped,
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
    <div className="pv-stage rf">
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
                      ? "上限是「保持原尺寸」：不缩放，只重编码格式与质量"
                      : shrinks
                        ? `长边 ${Math.max(row.w, row.h)} 超上限 ${edge}，等比 ×${factor.toFixed(2)}${cropped ? "（先裁剪）" : ""}${rotated ? "（先旋转）" : ""}`
                        : `长边 ${Math.max(row.w, row.h)} 未超上限 ${edge}，不缩放`}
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
                  ×
                </button>
              ) : (
                <i aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ul>

      {edge && rows.length > 0 && shrinkCount === 0 && unknown < rows.length ? (
        <div className="rf-warn">
          上限 {edge} 没有小过这批图的最长边：这次不会缩放任何一张，只按格式与质量重编码。
          想真的变小，就把最长边调到比它们更小的值。
        </div>
      ) : null}
      {!edge ? (
        <div className="rf-warn">
          最长边是「保持原尺寸」：所有图都不缩放，只做格式与质量重编码。要缩尺寸请在右栏「尺寸」里选一个上限。
        </div>
      ) : null}

      <div className="cb-note">
        几何按后端同序推算：EXIF 摆正 → 裁剪 → 手动旋转 → 等比缩放到最长边（取「上限 / 最长边」与 1 的较小者，只缩不放）。
        裁剪与旋转会先改宽高，所以「原 → 新」里可能包含这两步。EXIF 方向要读文件才知道，前端读不到，
        带旋转标记的图实际宽高可能和这里差一次互换。像素量按宽×高算，与压缩后的体积无关。
      </div>
    </div>
  );
}
