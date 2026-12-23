import { formatBytes } from "@transmutio/design-tokens";
import { pct as pctText } from "../lib/measure";
import { Help } from "./Help";
import { Icon } from "./Icon";
import type { ImageParams, MediaInfo } from "../lib/api";

/**
 * 图片压缩的预览目的：不是「看画面」（图片没有读图通道，画不出来就别画），
 * 而是「压到多少、哪些压不到、会不会反而变大」。
 *
 * 只给两类确定数字：
 * - 目标体积：target 模式由后端按 targetKb / 原图百分比算出来，是确定的；
 * - 分辨率：设了最长边时按 min(1, 最长边/max(w,h)) 等比缩，是确定几何。
 * 固定质量模式不预估体积——那需要编码器试编，估算值只会骗人。
 */
export function CompressBudget({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: ImageParams;
  onRemove?: (path: string) => void;
}) {
  const c = params.compress;
  const targetMode = c.mode === "target";
  const png = params.format === "png";
  const edge = params.maxEdge > 0 ? params.maxEdge : 0;

  const rows = files.map((file) => {
    const src = file.sizeBytes ?? 0;
    const target =
      targetMode && src > 0
        ? c.targetMode === "absolute"
          ? Math.max(1, Math.round(c.targetKb * 1024))
          : Math.max(1, Math.round((src * c.targetPercent) / 100))
        : null;
    const pct = target && src > 0 ? (target / src) * 100 : null;
    const long = Math.max(file.width ?? 0, file.height ?? 0);
    const scale = edge && long > 0 ? Math.min(1, edge / long) : 1;
    const outW = file.width ? Math.max(1, Math.round(file.width * scale)) : null;
    const outH = file.height ? Math.max(1, Math.round(file.height * scale)) : null;
    const resized = scale < 1 && outW && outH;
    return { file, src, target, pct, outW, outH, resized };
  });

  const totalSrc = rows.reduce((sum, row) => sum + row.src, 0);
  const totalTarget = rows.every((row) => row.target != null)
    ? rows.reduce((sum, row) => sum + (row.target ?? 0), 0)
    : null;
  const totalPct = totalTarget && totalSrc ? (totalTarget / totalSrc) * 100 : null;

  // 目标比源还大：后端会选到质量 100，重编码后可能比原图更大，必须提前说。
  const bigger = rows.filter((row) => row.target != null && row.src > 0 && row.target >= row.src);

  return (
    <div data-pv="cb" className="pv-stage cb">
      <div className="cb-head">
        <div className="cb-title">
          <b>压缩预算</b>
          <span>{targetMode ? "按目标体积 · 每张图独立处理" : "按固定质量 · 每张图独立处理"}</span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 · 源 {formatBytes(totalSrc)}
          {totalTarget != null ? (
            <>
              {" → "}
              <b>目标 {formatBytes(totalTarget)}</b>
              {totalPct != null ? `（较原体积 ${pctText(totalPct - 100, true)}）` : ""}
            </>
          ) : (
            <> · 固定质量 {c.quality}，体积以编码结果为准</>
          )}
        </div>
      </div>

      <div className="cb-cols" aria-hidden="true">
        <span>文件</span>
        <span>源</span>
        {targetMode ? (
          <>
            <span>目标体积占比</span>
            <span>变化</span>
            <span>目标</span>
          </>
        ) : (
          <>
            <span className="cb-cols-unk">体积</span>
            <span>目标</span>
          </>
        )}
        <span />
      </div>

      <ul className="cb-rows">
        {rows.map(({ file, src, target, pct, outW, outH, resized }) => (
          <li key={file.path} className="cb-row">
            <div className="cb-name">
              <b title={file.path}>{file.name}</b>
              <span className="cb-dim">
                {file.width && file.height ? `${file.width}×${file.height}` : "尺寸未知"}
                {resized ? ` → ${outW}×${outH}` : ""}
                {resized ? "（按最长边缩放）" : ""}
              </span>
              <span className="cb-why">
                {targetMode
                  ? png
                    ? `PNG 单次最高压缩（含调色板），目标是 ${formatBytes(target ?? 0)}`
                    : `质量 100→下限二分，落在 ${formatBytes(target ?? 0)} 的 ±5% 内即收敛`
                  : `固定质量 ${c.quality} 重编码，体积不预估`}
              </span>
            </div>
            <span className="cb-src">{formatBytes(src)}</span>
            {target != null && pct != null ? (
              <>
                <span className={`cb-bar${pct > 100 ? " over" : ""}`}>
                  <i style={{ width: `${Math.min(100, Math.max(1, pct))}%` }} />
                </span>
                <span className={`cb-pct${pct > 100 ? " over" : ""}`}>
                  {pctText(pct - 100, true)}
                </span>
                <span className="cb-dst">{formatBytes(target)}</span>
              </>
            ) : (
              <>
                <span className="cb-unk">体积未知 · 不预估</span>
                <span className="cb-dst">质量 {c.quality}</span>
              </>
            )}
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

      {bigger.length ? (
        <div className="cb-warn">
          {bigger.length} 张的源文件已经小于目标体积：后端会选到最高质量重编码，结果可能比原图更大。
          真在意体积的话，把这批的目标再调低，或改成「固定质量」。
        </div>
      ) : null}

      <Help>
        目标体积是确定的（按 KB 或原图百分比算）；固定质量模式不预估体积。
        二分只到各格式的最低质量：仍压不到目标时会保留下限产物并标「未达标」，不会偷偷缩尺寸。
        分辨率只在你设了「最长边」时改变。所有输出都以实际编码后的字节为准。
      </Help>
    </div>
  );
}
