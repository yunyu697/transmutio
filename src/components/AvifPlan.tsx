import { formatBytes } from "@transmutio/design-tokens";
import { Help } from "./Help";
import { Icon } from "./Icon";
import type { AvifParams, MediaInfo } from "../lib/api";
import { imageExt } from "./FormatPlan";

/**
 * 图片转 AVIF 的预览目的：不是「转完长什么样」（画面不变），而是
 * 「哪些会失败、体积往哪走、透明和元数据还在不在、尺寸会不会变」。
 *
 * 后端事实（src-tauri/src/avif.rs，纯 ravif，不走 FFmpeg）：
 * - 输入白名单 jpg/jpeg/png/webp/bmp/tif/tiff：gif 没编解码器、avif 不能当输入，两者都会被拒「不支持的输入格式」；
 * - 解码后 `to_rgba8` 再 `encode_rgba`：透明保留，EXIF/ICC 全部丢；
 * - 不做缩放/旋转/裁剪，也不读 EXIF 方向；
 * - 只写副本，输出 `<原名>.avif`，同名自动 ` (1)`，不覆盖。
 */

const LABEL: Record<string, string> = {
  jpg: "JPG",
  png: "PNG",
  webp: "WebP",
  bmp: "BMP",
  tiff: "TIFF",
  gif: "GIF",
  avif: "AVIF",
};

/** 白名单外的两种：gif 没编解码器、avif 不能当输入。后端都回「不支持的输入格式」。 */
const NOT_ACCEPTED = ["gif", "avif"];

const name = (ext: string) => LABEL[ext] ?? (ext ? ext.toUpperCase() : "未知格式");

type Verdict = { label: string; dir: "down" | "up" | "bad" | "same" };

/** 只看扩展名给方向：AVIF 在同质量下通常比 JPG / WebP 更小，但从不报具体数字。 */
function verdictOf(from: string): Verdict {
  if (NOT_ACCEPTED.includes(from)) return { label: "会被拒", dir: "bad" };
  if (!from) return { label: "走向不明", dir: "same" };
  if (from === "bmp" || from === "tiff") return { label: "大幅变小", dir: "down" };
  if (from === "png") return { label: "通常变小", dir: "down" };
  return { label: "通常更小", dir: "down" };
}

export function AvifPlan({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: AvifParams;
  onRemove?: (path: string) => void;
}) {
  const rows = files.map((file) => {
    const from = imageExt(file.path);
    const verdict = verdictOf(from);
    const dim = file.width && file.height ? `${file.width}×${file.height}` : "尺寸未知";
    return { file, from, verdict, dim };
  });

  const blockedRows = rows.filter((row) => row.verdict.dir === "bad");
  const totalBytes = rows.reduce((sum, row) => sum + (row.file.sizeBytes ?? 0), 0);
  const lowQuality = params.quality <= 30;
  const fastSpeed = params.speed >= 9;

  return (
    <div data-pv="avif" className="pv-stage fp">
      <div className="cb-head">
        <div className="cb-title">
          <b>AVIF 去向</b>
          <span>
            质量 {params.quality} · 速度 {params.speed} · 纯 Rust ravif（不用 FFmpeg）
          </span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 · {rows.length - blockedRows.length} 张能转
          {blockedRows.length ? `、${blockedRows.length} 张会被拦` : ""}
          <br />
          源合计 {formatBytes(totalBytes)} · 体积以编码结果为准
        </div>
      </div>

      {blockedRows.length ? (
        <div className="fp-warn">
          {blockedRows.map((row) => row.file.name).join("、")} 进不了 AVIF：这一版只认 jpg / jpeg / png / webp / bmp / tif / tiff，.gif（解码器没编进来）和 .avif（不能当输入）都会被拒「不支持的输入格式」。先把它们转成 PNG / JPG 再来，或从清单里移出。
        </div>
      ) : null}
      {lowQuality ? (
        <div className="fp-warn">
          质量 {params.quality} 已很低：AVIF 在平涂区会出现明显块状噪点，而且不会再缩小多少。要压小优先调「速度」，别一路降质量。
        </div>
      ) : null}
      {fastSpeed ? (
        <div className="fp-warn">
          速度 {params.speed}：编码快，但压缩率明显下降——同体积下画质更差，适合先试参数，不适合出成品。
        </div>
      ) : null}

      <ul className="fp-rows">
        {rows.map(({ file, from, verdict, dim }) => (
          <li key={file.path} className={`fp-row${verdict.dir === "bad" ? " bad" : ""}`}>
            <div className="fp-name">
              <b title={file.path}>{file.name}</b>
              <span className="fp-why">
                {name(from)} → AVIF
                {/* 被拦的结果由 `.fp-dim` 的「不进编码」说一次（U-86：行内两行分工，
                    这一行说方向与画面，那一行说结果），卡级警告已经按文件名列过谁能转 */}
                {verdict.dir === "bad" ? "" : " · 画面不变、尺寸不变"}
              </span>
              <span className="fp-dim">
                源 {file.sizeBytes ? formatBytes(file.sizeBytes) : "体积未知"} · {dim} ·{" "}
                {verdict.dir === "bad" ? "不进编码" : "透明保留 · EXIF 不保留"}
              </span>
            </div>
            <em className={`fp-tag ${verdict.dir}`}>{verdict.label}</em>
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
        体积不预估：方向来自编码器常识（AVIF 同质量通常比 JPG / WebP 小、比 BMP / TIFF 小得多），具体以编码结果为准。
        这条链路只做「换成 AVIF」——不缩放、不旋转、不裁剪；也不读 EXIF 方向，手机竖拍（带旋转标记）的图可能躺倒，先在系统里转正或用「图片批量缩放」过一遍。
        解码后只剩像素：拍摄时间、GPS、相机型号、ICC 都不保留；带透明的图会保留 alpha。
        只写副本，源文件不动；输出「原名.avif」，同名自动加 ` (1)`，不覆盖。
      </Help>
    </div>
  );
}
