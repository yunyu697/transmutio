import { formatBytes } from "@transmutio/design-tokens";

/**
 * 数值的单位与精度只有一处定义（U-87）。
 *
 * 之前每个组件各写一套 `(x / 1e6).toFixed(n)` 与 `Math.round(...)%`，
 * 同一个量在表头与行里精度不同（`1.6 MP` vs `1.44 MP`、`-38%` vs `56.3%`），
 * 同一个体积变化还有「原体积的 62%」与「-38%」两种写法。这里收口：
 * - 体积：沿用 `formatBytes`（design-tokens 唯一实现，B 取整、KB 以上一位小数）
 * - 像素总量：一律两位小数，表头汇总与行明细同精度
 * - 相对比例：最多一位小数、尾随 `.0` 去掉，符号由 `withSign` 决定
 */

export { formatBytes };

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
