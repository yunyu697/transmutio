import { formatBytes } from "@transmutio/design-tokens";
import { Help } from "./Help";
import { Icon } from "./Icon";
import { bytes } from "../lib/measure";
import { imageFinalDims } from "../lib/imageGeometry";
import type { ImageParams, MediaInfo } from "../lib/api";

/**
 * 图片批量转换的预览目的：格式换过去会发生什么，而不是画面长什么样。
 *
 * 前端读不到编码结果，所以这里不编体积数字：只把「有依据的走向」摆出来——
 * 有损/无损、透明会不会丢、质量档对这个格式有没有用、是不是同格式白转一圈。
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
  const quality = QUALITY_FORMATS.includes(target);

  /** 转换和压缩/缩放/裁剪共用 `build_image`，别的算子也会落在同一张图上，必须一起说清。 */
  const extraOps = [
    params.maxEdge > 0 ? `长边缩到 ${params.maxEdge}` : "",
    params.rotation !== "0" ? `旋转 ${params.rotation}°` : "",
    params.cropMode !== "none" ? `裁剪 ${params.cropMode === "ratio" ? params.cropRatio : "自定义矩形"}` : "",
  ].filter(Boolean);

  const rows = files.map((file) => {
    const from = imageExt(file.path);
    const trend = trendOf(from, target);
    const changes = from !== target;
    const dims = imageFinalDims(params, file.width ?? 0, file.height ?? 0);
    const outNote =
      extraOps.length && dims.known && dims.w > 0 && dims.h > 0 ? `输出 ${dims.w}×${dims.h}` : "";
    const alphaNote = !ALPHA_FORMATS.includes(target)
      ? ALPHA_FORMATS.includes(from)
        ? "透明会丢（JPG 没有 alpha）"
        : "JPG 无 alpha 通道"
      : ALPHA_FORMATS.includes(from)
        ? "源若带透明则保留"
        : "源本身无透明";
    const qualityNote = quality ? `质量 ${params.quality} 生效` : "质量档对该格式无效";
    return { file, from, trend, changes, alphaNote, qualityNote, outNote };
  });

  const changed = rows.filter((row) => row.changes).length;
  const same = rows.length - changed;
  const totalBytes = rows.reduce((sum, row) => sum + (row.file.sizeBytes ?? 0), 0);
  const allSame = rows.length > 0 && changed === 0;

  return (
    <div data-pv="conv" className="pv-stage fp">
      <div className="cb-head">
        <div className="cb-title">
          <b>格式去向</b>
          <span>
            → {LABEL[target] ?? target.toUpperCase()} ·{" "}
            {quality ? `质量 ${params.quality}` : "该格式不读质量档"}
          </span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 · {changed} 张换格式{same > 0 ? `、${same} 张同格式重编码` : ""}
          <br />
          源合计 {formatBytes(totalBytes)} · 体积以编码结果为准
        </div>
      </div>

      {extraOps.length ? (
        <div className="fp-also">
          这批不只换格式：还会 {extraOps.join("、")} —— 行内「输出」已含这些算子，转出来的画面会被改。
        </div>
      ) : null}
      {target === "bmp" || target === "tiff" ? (
        <div className="fp-warn">
          {LABEL[target]} 基本不做压缩（FFmpeg 侧没有可调压缩参数），批量转出来的体积常见是原图的数倍；要压小请选 JPG / WebP。
        </div>
      ) : null}
      {allSame ? (
        <div className="fp-warn">
          这批全是 {LABEL[target] ?? target.toUpperCase()} → {LABEL[target] ?? target.toUpperCase()}：只是重新编码一遍，有损格式会再掉一次画质，体积不一定变小。
        </div>
      ) : null}

      <ul className="fp-rows">
        {rows.map(({ file, from, trend, alphaNote, qualityNote, outNote }) => (
          <li key={file.path} className="fp-row">
            <div className="fp-name">
              <b title={file.path}>{file.name}</b>
              <span className="fp-why">
                {from ? LABEL[from] ?? from.toUpperCase() : "未知格式"} → {LABEL[target] ?? target.toUpperCase()}
                {from === target ? " · 格式没变" : ""}
              </span>
              <span className="fp-dim">
                源 {bytes(file.sizeBytes)} · {alphaNote} · {qualityNote}
                {outNote ? ` · ${outNote}` : ""}
              </span>
            </div>
            <em className={`fp-tag ${trend.dir}`}>{trend.label}</em>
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
        ))}
      </ul>

      <Help>
        体积不预估：结果由编码器决定，这里只给有依据的走向（换成无损格式通常变大、从无损换有损通常变小）。
        质量档只对 JPG / WebP 生效；PNG 固定压缩级别 6；BMP / TIFF 没有可调参数。
        透明只有 PNG / WebP / TIFF / BMP 能带，转 JPG 一定丢；源图是否有透明前端读不到，所以「源本身无透明」按扩展名判断。
        方向会在「按 EXIF 自动校正」开启时烘进像素，其余 EXIF（相机、时间、GPS）不保证保留。
      </Help>
    </div>
  );
}
