import { Help } from "./Help";
import { Icon } from "./Icon";
import { bytes, dims } from "../lib/measure";
import { imageFinalDims } from "../lib/imageGeometry";
import type { ImageParams, MediaInfo } from "../lib/api";

/**
 * 图片批量转换的预览目的：格式换过去会发生什么，而不是画面长什么样。
 *
 * 前端读不到编码结果，所以这里不编体积数字：只把「有依据的走向」摆出来——
 * 有损/无损、透明会不会丢、是不是同格式白转一圈。
 * 批 AH（P-103）：浅底单行表（定稿 design/format-plan.html），整批信息只说一次，
 * 同格式行不重复写「格式没变」，透明风险只在涉及行标「丢透明」。
 */

const LABEL: Record<string, string> = {
  jpg: "JPG",
  png: "PNG",
  webp: "WebP",
  bmp: "BMP",
  tiff: "TIFF",
};

/** 后端的编码器事实：只有 jpg / webp 读质量档；png 固定压缩级别 6；bmp / tiff 没有压缩参数。 */
const QUALITY_FORMATS = ["jpg", "webp"];
/** JPG 没有 alpha 通道，透明只能被丢弃。 */
const ALPHA_FORMATS = ["png", "webp", "tiff", "bmp"];

export const imageExt = (path: string) => {
  const raw = path.split(/[\\/]/).pop() ?? "";
  const dot = raw.lastIndexOf(".");
  if (dot < 0) return "";
  const ext = raw.slice(dot + 1).toLowerCase();
  return ext === "jpeg" ? "jpg" : ext === "tif" ? "tiff" : ext;
};

type Trend = { label: string; dir: "down" | "up" | "same" | "unclear" };

function trendOf(from: string, to: string): Trend {
  if (!from || from === to) return { label: "同格式重编码", dir: "same" };
  // WebP 本身就是比 JPG / PNG 更省的编码，反着转通常只会更大。
  if (to === "jpg") return from === "webp" ? { label: "可能变大", dir: "up" } : { label: "通常变小", dir: "down" };
  if (to === "webp") return { label: "通常变小", dir: "down" };
  if (to === "png") return from === "bmp" || from === "tiff" ? { label: "可能变小", dir: "down" } : { label: "通常变大", dir: "up" };
  return { label: "大幅变大", dir: "up" };
}

export function FormatPlan({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: ImageParams;
  onRemove?: (path: string) => void;
}) {
  const target = params.format;
  const targetLabel = LABEL[target] ?? target.toUpperCase();
  const quality = QUALITY_FORMATS.includes(target);

  /** 转换和压缩/缩放/裁剪共用 `build_image`，别的算子也会落在同一张图上，必须一起说清。 */
  const extraOps = [
    params.maxEdge > 0 ? `长边缩到 ${params.maxEdge}` : "",
    params.rotation !== "0" ? `旋转 ${params.rotation}°` : "",
    params.cropMode !== "none" ? `裁剪 ${params.cropMode === "ratio" ? params.cropRatio : "自定义矩形"}` : "",
  ].filter(Boolean);
  const hasExtra = extraOps.length > 0;

  const rows = files.map((file) => {
    const from = imageExt(file.path);
    const trend = trendOf(from, target);
    const changes = from !== target;
    const finalDim = imageFinalDims(params, file.width ?? 0, file.height ?? 0);
    const outText = hasExtra && finalDim.known && finalDim.w > 0 && finalDim.h > 0 ? dims(finalDim.w, finalDim.h) : "—";
    const risk = !ALPHA_FORMATS.includes(target) && ALPHA_FORMATS.includes(from);
    return { file, from, trend, changes, risk, outText };
  });

  const changed = rows.filter((row) => row.changes).length;
  const same = rows.length - changed;
  const totalBytes = rows.reduce((sum, row) => sum + (row.file.sizeBytes ?? 0), 0);
  const allSame = rows.length > 0 && changed === 0;

  return (
    <div data-pv="conv" className={`pv-stage fp fp-plan${hasExtra ? " has-extra" : ""}`}>
      <div className="fp-plan-top">
        <div className="fp-plan-head">
          <div className="fp-plan-title">
            <b>格式去向</b>
            <Help>
              体积不预估：结果由编码器决定，这里只给有依据的走向（换成无损格式通常变大、从无损换有损通常变小）。
              质量档只对 JPG / WebP 生效；PNG 固定压缩级别 6；BMP / TIFF 没有可调参数。
              透明只有 PNG / WebP / TIFF / BMP 能带；行内「丢透明」表示源格式支持透明而目标 JPG 不带 alpha，透明像素会被丢掉（源像素是否真带透明前端读不到，按扩展名提示）。
              方向会在「按 EXIF 自动校正」开启时烘进像素，其余 EXIF（相机、时间、GPS）不保证保留。
            </Help>
            <span className="fp-plan-target">
              → {targetLabel} · {quality ? `质量 ${params.quality}` : "不读质量档"}
            </span>
          </div>
          <div className="fp-plan-sum">
            <b>{rows.length} 张</b>
            <span className="sep">·</span>源 {bytes(totalBytes)}
            {changed > 0 && same > 0 ? (
              <>
                <span className="sep">·</span>
                {changed} 张换格式
              </>
            ) : null}
          </div>
        </div>
        {hasExtra ? <div className="fp-plan-also">还会 {extraOps.join("、")} · 行内尺寸已按算子折算</div> : null}
        {target === "bmp" || target === "tiff" ? (
          <div className="fp-plan-warn">
            {targetLabel} 基本不做压缩，转出来常见是原图的数倍；要压小请选 JPG / WebP。
          </div>
        ) : null}
        {allSame ? (
          <div className="fp-plan-warn">
            全是 {targetLabel} → {targetLabel}：只重新编码一遍，{quality ? "有损格式会再掉一次画质，" : ""}体积不一定变小。
          </div>
        ) : null}
      </div>

      <div className="fp-scroll">
        <div className="fp-plan-cols" aria-hidden="true">
          <span>文件</span>
          <span>源大小</span>
          {hasExtra ? <span>输出尺寸</span> : null}
          <span>变化</span>
          <span />
        </div>
        <ul className="fp-rows">
          {rows.map(({ file, from, trend, changes, risk, outText }) => {
            const why = (
              <>
                {changes ? (
                  <>
                    <span className="fp-flow">
                      {from ? LABEL[from] ?? from.toUpperCase() : "未知格式"} → {targetLabel}
                    </span>
                    <span className={`fp-trend${trend.dir === "up" ? " up" : ""}`}> · {trend.label}</span>
                  </>
                ) : null}
                {risk ? <span className="fp-risk">{changes ? " · " : ""}丢透明</span> : null}
              </>
            );
            return (
              <li key={file.path} className="fp-row">
                <div className="fp-name">
                  <b title={file.path}>{file.name}</b>
                </div>
                <span className="fp-size">{bytes(file.sizeBytes)}</span>
                {hasExtra ? <span className="fp-out">{outText}</span> : null}
                <span className="fp-why" title={changes || risk ? undefined : "同格式重编码"}>
                  {why}
                </span>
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
                  <span />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
