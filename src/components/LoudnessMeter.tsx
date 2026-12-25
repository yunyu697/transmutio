import type { MediaInfo } from "../lib/api";
import { dur } from "../lib/measure";

/**
 * 音量标准化的预览：这里没有「多长」也没有「顺序」，要回答的是「这批素材现在多响、会不会被削」。
 * 所以不用时间轴，用一根电平尺：每个文件一条采样峰值，横轴上标着 -16 LUFS 目标与 -1.5 dBTP 上限。
 *
 * 数据只来自解码后的采样峰值（audio_peaks），不是 LUFS 积分响度 —— LUFS 与真峰值由 ffmpeg 的 loudnorm
 * 在成片时测量，界面不能替它报一个数。所以尺上只写「峰值」，响度目标只作为刻度出现。
 */
const LO = -48;
const HI = 0;
const TARGET_LUFS = -16;
const TP_LIMIT = -1.5;
const TICKS = [-48, -36, -24, -16, -6, 0];

/* dB 落在刻度尺上的位置（0–100）：不是读数格式器，名字与 `measure.pct` 分开。 */
const posOf = (db: number) => Math.max(0, Math.min(100, ((db - LO) / (HI - LO)) * 100));
const fmtDb = (db: number) => (db === -Infinity ? "-∞" : db.toFixed(1));

function peakDb(wave: number[] | null | undefined): number | null {
  if (!wave || !wave.length) return null;
  let max = 0;
  for (const value of wave) if (value > max) max = value;
  return max <= 0 ? -Infinity : 20 * Math.log10(max);
}

export function LoudnessMeter({
  files,
  waves,
  normalize,
  gainOn,
  gainDb,
  mute,
}: {
  files: MediaInfo[];
  waves: Record<string, number[] | null>;
  normalize: boolean;
  gainOn: boolean;
  gainDb: number;
  mute: boolean;
}) {
  const rows = files.map((file) => {
    const peak = peakDb(waves[file.path]);
    const after = peak == null || peak === -Infinity ? peak : peak + (gainOn ? gainDb : 0);
    return { file, peak, after };
  });
  const measured = rows.filter((row) => row.peak != null && row.peak !== -Infinity);
  const loudest = measured.length ? measured.reduce((a, b) => (a.peak! >= b.peak! ? a : b)) : null;
  const quietest = measured.length ? measured.reduce((a, b) => (a.peak! <= b.peak! ? a : b)) : null;
  const span =
    loudest && quietest && loudest.peak! !== quietest.peak!
      ? Math.abs(loudest.peak! - quietest.peak!)
      : 0;

  return (
    <div data-pv="lv" className="pv-stage lv">
      <div className="lv-head">
        <div className="lv-title">
          <b>{normalize ? `统一到 ${TARGET_LUFS} LUFS` : "不做响度归一"}</b>
          <span>
            真峰值上限 {TP_LIMIT} dBTP · LRA 11 · 由 loudnorm 在成片时测量，尺上读数只到采样峰值
          </span>
        </div>
        <div className="lv-sum">
          {measured.length
            ? `${measured.length} 个文件 · 峰值跨度 ${span.toFixed(1)} dB · 最响 ${fmtDb(loudest!.peak!)} dBFS`
            : "还没有读到波形"}
        </div>
      </div>

      <div className="lv-scale" aria-hidden="true">
        <i />
        <i />
        <div>
          {TICKS.map((tick) => (
            <span key={tick} style={{ left: `${posOf(tick)}%` }} className={tick === TARGET_LUFS ? "on" : ""}>
              {tick}
            </span>
          ))}
        </div>
        <i />
        <i />
      </div>

      <div className="lv-rows">
        {rows.map(({ file, peak, after }) => {
          const over = after != null && after !== -Infinity && after > TP_LIMIT;
          const verdict = mute
            ? "输出静音"
            : peak == null
              ? "未读到波形"
              : over
                ? `峰顶 ${fmtDb(after!)} 超上限，会被压到 ${TP_LIMIT} 以下`
                : gainOn
                  ? `增益后 ${fmtDb(after!)} dBFS，仍在上限内`
                  : normalize
                    ? "会被 loudnorm 拉到同一响度"
                    : "只重编码，不改响度";
          return (
            <div className="lv-row" key={file.path}>
              <b title={file.path}>{file.name}</b>
              <span className="lv-dur">{dur(file.durationSec ?? 0)}</span>
              <div className={`lv-track${over ? " over" : ""}${peak == null ? " blind" : ""}`}>
                {peak != null && peak !== -Infinity ? (
                  <i className="lv-bar" style={{ width: `${posOf(after!)}%` }} />
                ) : (
                  <i className="lv-bar blind" />
                )}
                <i className="lv-mark target" style={{ left: `${posOf(TARGET_LUFS)}%` }} title={`${TARGET_LUFS} LUFS`} />
                <i className="lv-mark tp" style={{ left: `${posOf(TP_LIMIT)}%` }} title={`${TP_LIMIT} dBTP 上限`} />
              </div>
              <span className="lv-db">
                {peak == null ? "—" : peak === -Infinity ? "-∞" : `${fmtDb(peak)} dBFS`}
                {gainOn && peak != null && peak !== -Infinity ? ` → ${fmtDb(after!)}` : ""}
              </span>
              <span className={`lv-verdict${over ? " over" : ""}`}>{verdict}</span>
            </div>
          );
        })}
      </div>

      <div className="lv-note">
        尺上两条竖线分别是响度目标（{TARGET_LUFS} LUFS）与真峰值上限（{TP_LIMIT} dBTP）；条长是当前文件的采样峰值，
        {gainOn ? "已叠加音量增益。" : "不包含任何自动增益预测。"}
      </div>
    </div>
  );
}
