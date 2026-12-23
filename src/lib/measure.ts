import { formatBytes, formatDuration } from "@transmutio/design-tokens";

/**
 * 数值的单位与精度只有一处定义（U-87 / U-88）。
 *
 * 之前每个组件各写一套 `(x / 1e6).toFixed(n)` 与 `Math.round(...)%`，
 * 同一个量在表头与行里精度不同（`1.6 MP` vs `1.44 MP`、`-38%` vs `56.3%`），
 * 同一个体积变化还有「原体积的 62%」与「-38%」两种写法。这里收口：
 * - 体积：沿用 `formatBytes`（design-tokens 唯一实现，B 取整、KB 以上一位小数）
 * - 像素总量：一律两位小数，表头汇总与行明细同精度
 * - 相对比例：最多一位小数、尾随 `.0` 去掉，符号由 `withSign` 决定
 * - 时长：绝对时长与位置走 `timecode`，短间隔走 `dur`，两处都只有这一个实现
 */

export { formatBytes };

/** 时间码，如 `1:05`、`1:02:03`；`tenths` 时 `1:05.4`。未知或非正值给 `—`。 */
export { formatDuration as timecode };

/**
 * 不足一分钟的短时长（帧间隔、单帧停留、批总时长、截取长度）。
 * 不足 1 秒走整毫秒（`500 ms`），1 秒以上走一位小数（`0.5 s`、`8 s`），满 60 秒回到时间码（`1:05.4`）。
 */
export function dur(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "0 s";
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  const tenths = Math.round(seconds * 10);
  if (tenths >= 600) return formatDuration(seconds, true);
  const value = tenths / 10;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} s`;
}

/** 像素总量，如 `1.44 MP`。未知或非正值给 `—`。 */
export function mp(pixels?: number | null): string {
  if (pixels == null || !Number.isFinite(pixels) || pixels <= 0) return "—";
  return `${(pixels / 1e6).toFixed(2)} MP`;
}

/**
 * 相对比例，如 `56.3%`、`-25%`。
 * @param value 百分数值（38.4 表示 38.4%）
 * @param withSign 正数是否也带 `+`（说「变化」时用）
 */
export function pct(value: number, withSign = false): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.abs(value) < 0.05 ? 0 : value;
  let body = Math.abs(rounded).toFixed(1);
  if (body.endsWith(".0")) body = body.slice(0, -2);
  const sign = rounded > 0 ? (withSign ? "+" : "") : rounded < 0 ? "-" : "";
  return `${sign}${body}%`;
}
