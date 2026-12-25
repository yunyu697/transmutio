import type { ImageParams, MediaInfo } from "../lib/api";
import { Help } from "./Help";
import { Icon } from "./Icon";
import { cropWindow, imageFinalDims } from "../lib/imageGeometry";
import { dims as dimsText, pct as pctText } from "../lib/measure";

/**
 * 图片裁剪的预览目的：不是「裁得好看」，而是「裁掉哪一块、留下多大、会不会被后端拒绝」。
 *
 * 图片读不到像素，所以画的是源画幅 + 一个裁剪窗：窗外压暗、窗内亮起来，
 * 窗的位置与尺寸全部来自 `cropWindow`（与后端同序：EXIF → crop → rotation → scale）。
 */

const MODE_LABEL: Record<string, string> = {
  none: "不裁剪",
  ratio: "按比例 · 居中内接",
  custom: "自定义矩形 · 原点左上",
};

/* 比例（百分数值，0–100）：与 `measure.pct` 的「格式化」不是一件事，名字分开。 */
const ratioOf = (value: number, max: number) => (max > 0 ? (value / max) * 100 : 0);

export function ImageCrop({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: ImageParams;
  onRemove?: (path: string) => void;
}) {
  const rows = files.map((file) => {
    const w0 = file.width ?? 0;
    const h0 = file.height ?? 0;
    const win = cropWindow(params, w0, h0);
    const dims = imageFinalDims(params, w0, h0);
    // 越界就是「不会产出」，不给它编一个百分比——100% 以上只是把错误数字摆得更显眼
    const kept = win && !win.invalid ? ratioOf(win.w * win.h, w0 * h0) : null;
    const sideCut = win ? Math.floor((w0 - win.w) / 2) : 0;
    const vertCut = win ? Math.floor((h0 - win.h) / 2) : 0;
    return { file, w0, h0, win, dims, kept, sideCut, vertCut, known: w0 > 0 && h0 > 0 };
  });

  const known = rows.filter((row) => row.known && row.win);
  const valid = known.filter((row) => !row.win?.invalid);
  const invalidCount = known.length - valid.length;
  const minKept = valid.length ? Math.min(...valid.map((row) => row.kept ?? 0)) : 0;
  const maxKept = valid.length ? Math.max(...valid.map((row) => row.kept ?? 0)) : 0;
  const outputs = valid.map((row) => row.dims);
  const minOut = outputs.length
    ? outputs.reduce((a, b) => (a.w * a.h <= b.w * b.h ? a : b))
    : null;
  const maxOut = outputs.length
    ? outputs.reduce((a, b) => (a.w * a.h >= b.w * b.h ? a : b))
    : null;

  return (
    <div data-pv="crop" className="pv-stage fc">
      <div className="cb-head">
        <div className="cb-title">
          <b>裁剪窗口</b>
          <span>
            {MODE_LABEL[params.cropMode] ?? "按比例 · 居中内接"}
            {params.cropMode === "ratio" ? ` · ${params.cropRatio}` : ""}
            {params.maxEdge > 0 ? ` · 裁后再缩到最长边 ${params.maxEdge}` : ""}
          </span>
        </div>
        <div className="cb-sum">
          {invalidCount > 0 ? (
            <>
              {rows.length} 张 · <b>{invalidCount} 张</b>矩形越界，后端会拒绝
            </>
          ) : (
            <>
              {rows.length} 张 · 保留面积{" "}
              {minKept === maxKept ? pctText(minKept) : `${pctText(minKept)}–${pctText(maxKept)}`}
            </>
          )}
          <br />
          {minOut && maxOut
            ? `${invalidCount > 0 ? `落得下的 ${valid.length} 张：` : "输出 "}${minOut.w}×${minOut.h}${
                minOut === maxOut ? "" : ` 到 ${maxOut.w}×${maxOut.h}`
              }`
            : "没有一张落得下"}
        </div>
      </div>

      <ul className="fc-rows">
        {rows.map(({ file, w0, h0, win, dims, kept, sideCut, vertCut, known: ok }) => {
          const scale = ok && win ? Math.min(168 / w0, 112 / h0) : 0;
          const fw = Math.max(24, Math.round(w0 * scale));
          const fh = Math.max(18, Math.round(h0 * scale));
          const wx = win ? Math.round(win.x * scale) : 0;
          const wy = win ? Math.round(win.y * scale) : 0;
          // 越界的矩形按「画面内还能看见的那部分」画，别让超出的边被 overflow 裁成「铺满全图」
          const visW = win ? Math.max(0, Math.min(win.w, w0 - win.x)) : w0;
          const visH = win ? Math.max(0, Math.min(win.h, h0 - win.y)) : h0;
          const ww = Math.max(2, Math.round(visW * scale));
          const wh = Math.max(2, Math.round(visH * scale));
          // 一行的状态只有一处出口（U-85）：越界以前在这行说三遍——`.fc-why` 报矩形、`.fc-dim` 报「越界」、
          // `.fc-warn` 再整句复述并重复"后端会拒绝"（整批的后果已由表头 `.cb-sum` 说过）。
          // 现在 `.fc-dim` 是唯一的行内状态行：说结果，越界时说**改多少才落得下**。
          const bad = !!win?.invalid;
          const dim = !win
            ? "输出未知"
            : win.invalid
              ? win.w <= 0 || win.h <= 0
                ? "宽或高为 0"
                : win.w > w0 || win.h > h0
                  // 尺寸就超了：「x 最多…」这种说法在这个分支会算成 0，等于什么都没说
                  ? `宽高超过源图 ${w0}×${h0}`
                  : `越界：x 最多 ${w0 - win.w}、y 最多 ${h0 - win.h}`
              : // 「裁了等于没裁」不进这一行：`.fc-why` 已经写了「左右各裁 0 px、上下各裁 0 px」，
                // 这一行只留客观结果（保留多少、输出多大）。
                `保留 ${win.w}×${win.h}（${pctText(kept ?? 0)}） · 输出 ${dims.w}×${dims.h}${
                  dims.factor < 1 ? `（缩到 ${params.maxEdge}）` : ""
                }`;
          return (
            <li key={file.path} className="fc-row">
              <div className="fc-name">
                <b title={file.path}>{file.name}</b>
                <span className="fc-why">
                  {!win
                    ? "读不到尺寸，无法推算裁剪窗"
                    : win.mode === "none"
                      ? `不裁剪 · 整幅 ${w0}×${h0} 原样进入旋转与缩放`
                      : win.mode === "ratio"
                        ? `居中内接 ${params.cropRatio} · 左右各裁 ${sideCut} px、上下各裁 ${vertCut} px`
                        : `x ${win.x}, y ${win.y} · ${dimsText(win.w, win.h)}`}
                </span>
                <span className={`fc-dim${bad ? " bad" : ""}`}>{dim}</span>
              </div>

              <div className="fc-frame" style={{ width: fw, height: fh }}>
                <i
                  className={`fc-win${win && win.mode === "none" ? " none" : ""}${win?.invalid ? " bad" : ""}`}
                  style={{ left: wx, top: wy, width: ww, height: wh }}
                  title={win ? `保留 ${win.w}×${win.h}` : ""}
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
        裁剪窗按后端同序推算：EXIF 摆正 → 裁剪 → 旋转 → 缩到最长边；「按比例」是居中内接、宽高取偶（奇数尺寸 ffmpeg 会报错），所以比例不一定严格等于所选值（差 1–2 px）。
        自定义矩形用源图像素、原点左上，宽高必须大于 0 且完整落在源图内，越界会在入队阶段被拒绝——这里提前标出来，不等到跑失败。
        前端读不到 EXIF 方向：开着「按 EXIF 自动校正」时，裁剪窗是按校正后的画面切的，宽高可能已交换。
      </Help>
    </div>
  );
}
