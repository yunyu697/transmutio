import type { CollageParams, MediaInfo } from "../lib/api";
import { dims, UNKNOWN } from "../lib/measure";
import { Help } from "./Help";
import { Icon } from "./Icon";

/**
 * 图片拼图的预览目的：不是「拼起来好不好看」，而是「每张图落在哪一格、会被裁还是留底、整张画布多大」。
 *
 * 几何全部照 `args::build_collage` 的算法来（不改一行后端）：
 * - 列 1..8；行填 0 时按张数向上取整，否则 1..8；
 * - 张数 > 列×行 直接拒绝（后端原话：「N 张图片放不进 CxR 的网格」）；
 * - contain = `scale=…:decrease` + `pad` 居中，余下由底色填；cover = `scale=…:increase` + `crop` 居中裁；
 * - 画布 = 列×单元格宽 + 间距×（列−1），行同理。
 *
 * 两个诚实红线：空格会填底色（不是缩小画布）；后端不读 EXIF 方向，带旋转标记的手机竖拍图会躺倒。
 */

const clampInt = (value: number, min: number, max: number, fallback: number) => {
  const n = Math.round(Number.isFinite(value) ? value : fallback);
  return Math.min(max, Math.max(min, n));
};

const validColor = (value: string) => /^#?[0-9a-fA-F]{6}$/.test(value.trim());

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

const ratioOf = (file: MediaInfo) => {
  const w = file.width ?? 0;
  const h = file.height ?? 0;
  if (!w || !h) return null;
  const d = gcd(w, h) || 1;
  return `${w / d}:${h / d}`;
};

/** 单元格里这张图会怎么塞：返回画法、说明，以及塞完的盒子（单位：单元格内 px）。 */
function fitOf(file: MediaInfo, cellW: number, cellH: number, mode: string) {
  const w = file.width ?? 0;
  const h = file.height ?? 0;
  if (!w || !h || !cellW || !cellH) {
    return { boxW: cellW, boxH: cellH, text: `${UNKNOWN} · 按原样塞进格子`, overflow: false };
  }
  const imgR = w / h;
  const cellR = cellW / cellH;
  const same = Math.abs(imgR - cellR) < 0.005;
  if (mode === "cover") {
    if (same) return { boxW: cellW, boxH: cellH, text: "裁剪填满 · 比例相同，不裁", overflow: false };
    if (imgR > cellR) {
      const shown = cellH * imgR;
      const cut = Math.round((shown - cellW) / 2);
      return { boxW: shown, boxH: cellH, text: `裁剪填满 · 左右各裁 ${cut} px`, overflow: true };
    }
    const shown = cellW / imgR;
    const cut = Math.round((shown - cellH) / 2);
    return { boxW: cellW, boxH: shown, text: `裁剪填满 · 上下各裁 ${cut} px`, overflow: true };
  }
  if (same) return { boxW: cellW, boxH: cellH, text: "完整显示 · 正好铺满", overflow: false };
  if (imgR > cellR) {
    const shown = cellW / imgR;
    const pad = Math.round((cellH - shown) / 2);
    return { boxW: cellW, boxH: shown, text: `完整显示 · 上下各留底 ${pad} px`, overflow: false };
  }
  const shown = cellH * imgR;
  const pad = Math.round((cellW - shown) / 2);
  return { boxW: shown, boxH: cellH, text: `完整显示 · 左右各留底 ${pad} px`, overflow: false };
}

export function CollageLayout({
  files,
  params,
  onRemove,
}: {
  files: MediaInfo[];
  params: CollageParams;
  onRemove?: (path: string) => void;
}) {
  const cols = clampInt(params.cols, 1, 8, 2);
  const autoRows = Math.max(1, Math.ceil(files.length / cols));
  const rows = params.rows === 0 ? autoRows : clampInt(params.rows, 1, 8, autoRows);
  const cellW = Math.max(0, Math.round(params.cellWidth));
  const cellH = Math.max(0, Math.round(params.cellHeight));
  const gap = Math.max(0, Math.round(params.gap));
  const capacity = cols * rows;
  const over = files.length - capacity;
  const blanks = Math.max(0, capacity - files.length);

  const canvasW = cols * cellW + Math.max(0, cols - 1) * gap;
  const canvasH = rows * cellH + Math.max(0, rows - 1) * gap;
  const broken = cellW === 0 || cellH === 0;
  const colorOk = validColor(params.background);
  const bg = colorOk ? (params.background.trim().startsWith("#") ? params.background.trim() : `#${params.background.trim()}`) : "#FFFFFF";

  // 画在卡上要缩到能放下：最宽 690、最高 320（卡内可用宽约 725，留点边），再按真实比例算格子与间距。
  const scale = broken ? 0 : Math.min(1, 690 / Math.max(1, canvasW), 320 / Math.max(1, canvasH));
  const gridW = Math.round(canvasW * scale);
  const gridH = Math.round(canvasH * scale);
  const cellPxW = Math.max(1, Math.round(cellW * scale));
  const cellPxH = Math.max(1, Math.round(cellH * scale));
  const gapPx = Math.round(gap * scale);

  const cells = Array.from({ length: capacity }, (_, index) => files[index] ?? null);
  const unknown = files.filter((file) => !file.width || !file.height).length;

  return (
    <div data-pv="cl" className="pv-stage cl">
      <div className="cb-head">
        <div className="cb-title">
          <b>拼图版式</b>
          <span>
            {cols} 列 × {rows} 行 · 单元格 {cellW}×{cellH} · 间距 {gap} px{params.rows === 0 ? "（行数自动）" : ""}
          </span>
        </div>
        <div className="cb-sum">
          {files.length} 张 · {cols}×{rows} 格{blanks ? `（${blanks} 格空着）` : ""}
          {over > 0 ? `（${over} 张放不下）` : ""} · 画布 {dims(canvasW, canvasH)}{" "}
          <br />
          {params.format.toUpperCase()}
          {params.format === "png" ? " · 不读质量档" : ` · 质量 ${params.quality}`} · 适配 {params.fit === "cover" ? "裁剪填满" : "完整显示"}
        </div>
      </div>

      {/* U-86：放不下几张、网格多大，表头的「（N 张放不下）」已经写了；这里只说后果与两个出口 */}
      {over > 0 ? (
        <div className="fp-warn">
          放不下的 {over} 张后端会直接拒绝整批：把「行数」改到 ≥ {Math.ceil(files.length / cols)}，或先移出 {over} 张。
        </div>
      ) : null}
      {broken ? (
        <div className="fp-warn">单元格宽或高是 0：后端会拒绝「拼图单元格的宽高必须大于 0」。</div>
      ) : null}
      {!colorOk ? (
        <div className="fp-warn">
          底色「{params.background}」不是合法的 #RRGGBB：后端会直接报错。这里先按白色画给你看。
        </div>
      ) : null}

      {broken ? null : (
        <div className="cl-paper" style={{ width: gridW, height: gridH, background: bg, gap: gapPx }}>
          {cells.map((file, index) => {
            const cellStyle = { width: cellPxW, height: cellPxH };
            if (!file) {
              return (
                <div key={`blank-${index}`} className="cl-cell blank" style={cellStyle}>
                  <span className="cl-blank">空</span>
                </div>
              );
            }
            const fit = fitOf(file, cellW, cellH, params.fit);
            const boxW = Math.max(1, Math.round(fit.boxW * scale));
            const boxH = Math.max(1, Math.round(fit.boxH * scale));
            return (
              <div
                key={file.path}
                className={`cl-cell${fit.overflow ? " crop" : ""}`}
                style={cellStyle}
                title={`${file.name} · ${ratioOf(file) ?? "?"} · ${fit.text}`}
              >
                <span className="cl-img" style={{ width: boxW, height: boxH }} />
                <span className="cl-idx">{String(index + 1).padStart(2, "0")}</span>
                <span className="cl-name">{file.name}</span>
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
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <div className="cl-rows">
        {files.map((file, index) => {
          const fit = fitOf(file, cellW, cellH, params.fit);
          const lost = index >= capacity;
          return (
            <div key={file.path} className={`cl-row${lost ? " lost" : ""}`} title={`${file.name} · ${fit.text}`}>
              <span className="cl-n">{String(index + 1).padStart(2, "0")}</span>
              <span className="cl-f">{file.name}</span>
              <span className="cl-r">{ratioOf(file) ?? "?"}</span>
              <span className="cl-w">
                {lost ? "放不下 · 不会拼进这张" : `格 ${index + 1} · ${fit.text}`}
              </span>
            </div>
          );
        })}
        {blanks ? (
          <div className="cl-row blank">
            <span className="cl-n">—</span>
            <span className="cl-f">
              {blanks} 格空着（格 {files.length + 1}
              {blanks > 1 ? `–${capacity}` : ""}）
            </span>
            <span className="cl-r">底色</span>
            <span className="cl-w">不会缩小画布，空格填 {colorOk ? bg.toUpperCase() : "#FFFFFF"}</span>
          </div>
        ) : null}
      </div>

      {unknown ? (
        <div className="cl-hint">有 {unknown} 张读不到宽高：画法先按整格估，真正拼的时候由 ffmpeg 自己算。</div>
      ) : null}

      <Help>
        画布 = 列 × 单元格宽 + 间距 ×（列 − 1），行同理；行数填 0 时按张数向上取整（{files.length} 张 ÷ {cols} 列 → {autoRows} 行）。
        完整显示是整张缩进格子、余下填底色；裁剪填满会先放大到盖住格子再居中裁掉溢出——同一张图两种方式差的就是这些边。
        张数超过格子后端直接拒绝，不会自动加行。空格填底色，不是把画布裁小。
        后端不读 EXIF 方向：手机竖拍（带旋转标记）的图会按原始像素摆，可能躺倒，先在系统里转正或用「批量缩放」过一遍。
        只输出一张图，体积不预估。
      </Help>
    </div>
  );
}
