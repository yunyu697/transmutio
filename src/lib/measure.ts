import { formatBytes, formatDuration } from "@transmutio/design-tokens";

/**
 * 数值的单位与精度只有一处定义（U-87 / U-88 / U-89 / U-90）。
 *
 * 之前每个组件各写一套 `(x / 1e6).toFixed(n)` 与 `Math.round(...)%`，
 * 同一个量在表头与行里精度不同（`1.6 MP` vs `1.44 MP`、`-38%` vs `56.3%`），
 * 同一个体积变化还有「原体积的 62%」与「-38%」两种写法。这里收口：
 * - 体积：`bytes`（`formatBytes` 的实际调用点也只在 `bytes` 里面，组件层不许直连 design-tokens）
 * - 像素总量：一律两位小数，表头汇总与行明细同精度
 * - 相对比例：`pct` 最多一位小数、尾随 `.0` 去掉，符号由 `withSign` 决定；
 *   进度/占比/输入镜像走 `pctInt`（整数百分比），不在组件里手拼 `%`
 * - 时长：**读数**一律走 `dur`（<1 s 毫秒、1–60 s 一位小数秒、≥60 s 自动回时间码），
 *   `timecode` 只留给位置（时间轴刻度、起点/终点、播放头），组件层不许直连 design-tokens
 * - 尺寸：`dims` 一处拼「宽×高」，不带空格、不带单位，读不到给 `—`；
 *   单值像素走 `pxOf`（`32 px`），组件里不许自己写 `" px"` 或 `"x"` 当乘号
 * - 码率：`bitrate` 一处换单位（≥1000 kbps 走 Mbps），探测到的 bps 先过 `bitrateOfBps`
 * - 帧率：`framerate` 一处定小数位（最多两位、尾随零去掉）
 * - 未知：全站只写 `—`，不再出现「尺寸未知 / 体积未知 / 时长未知 / 画幅未知」
 *
 * 直连 `@transmutio/design-tokens` 的 `formatBytes` / `formatDuration` 由
 * `scripts/check-measure-imports.mjs` 拦下（发版门禁里跑）。
 */

/** 未知值的唯一写法。 */
export const UNKNOWN = "—";

/** 体积，未知给 `—`（0 B 仍是 `0 B`）。 */
export function bytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return UNKNOWN;
  return formatBytes(value);
}

/**
 * 成对尺寸，如 `1920×1080`；任一边读不到给 `—`。
 * **成对尺寸全站只有这一种写法**：`×` 两侧不留空格、不带 ` px` 后缀（单位在旁边的标签里）。
 */
export function dims(w?: number | null, h?: number | null): string {
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return UNKNOWN;
  return `${Math.round(w)}×${Math.round(h)}`;
}

/** 单值像素读数，如 `32 px`（数字与单位之间一个空格）。读不到给 `—`。 */
export function pxOf(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return UNKNOWN;
  return `${Math.round(value)} px`;
}

/**
 * 码率，输入 kbps：`6.8 Mbps`、`320 kbps`。
 * ≥1000 kbps 换成 Mbps 并留一位小数（尾随 `.0` 去掉），否则整数 kbps —— 换单位只在这里做。
 */
export function bitrate(kbps?: number | null): string {
  if (kbps == null || !Number.isFinite(kbps) || kbps <= 0) return UNKNOWN;
  if (kbps < 1000) return `${Math.round(kbps)} kbps`;
  const mbps = kbps / 1000;
  return `${Number.isInteger(mbps) ? mbps : mbps.toFixed(1)} Mbps`;
}

/** 探测到的源码率（bps）转同一写法：先取整到 kbps，再走 `bitrate`。 */
export function bitrateOfBps(bps?: number | null): string {
  if (bps == null || !Number.isFinite(bps) || bps <= 0) return UNKNOWN;
  return bitrate(Math.round(bps / 1000));
}

/** 帧率，如 `30 fps`、`29.97 fps`；最多两位小数、尾随零去掉，读不到给 `—`。 */
export function framerate(fps?: number | null): string {
  if (fps == null || !Number.isFinite(fps) || fps <= 0) return UNKNOWN;
  const rounded = Math.round(fps * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0$/, "")} fps`;
}

/** 时间码，如 `1:05`、`1:02:03`；`tenths` 时 `1:05.4`。未知或非正值给 `—`。 */
export { formatDuration as timecode };

/**
 * 时长读数：不足 1 秒走整毫秒（`500 ms`），1 秒以上走一位小数（`3.6 s`、`8 s`），
 * 满 60 秒回到整秒时间码（`1:05`）。未知或非正值与 `bytes` 同口径：0 写 `0 s`。
 * 位置（时间轴刻度、播放头、区间起止）仍走 `timecode`，两者不要混用。
 */
export function dur(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "0 s";
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  const tenths = Math.round(seconds * 10);
  if (tenths >= 600) return formatDuration(seconds);
  const value = tenths / 10;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} s`;
}

/**
 * 同一句话里的时长要同族：以这一句的合计（或任一同族参照）决定用哪种写法。
 * `42 s + 1:08 + 25 s` 这种把两种单位混进一个加法的写法一律不许出现——
 * 参照 ≥60 秒时整句回到时间码（`0:42 + 1:08 + 0:25 = 2:15`）。
 */
export function durFamily(reference: number | null | undefined, seconds?: number | null): string {
  const ref = reference != null && Number.isFinite(reference) ? reference : 0;
  return ref >= 60 ? formatDuration(seconds) : dur(seconds);
}

/** 像素总量，如 `1.44 MP`。未知或非正值给 `—`。 */
export function mp(pixels?: number | null): string {
  if (pixels == null || !Number.isFinite(pixels) || pixels <= 0) return "—";
  return `${(pixels / 1e6).toFixed(2)} MP`;
}

/**
 * 百分比读数分两族，**按对象选，不按喜好选**：
 * - **进度 / 占比 / 输入镜像**（任务进度、下载进度、体积占比、用户设的缩放与字号档位）→ `pctInt`
 * - **变化量 / 相对差异**（预估体积差、减少率）→ `pct`（最多一位小数）
 *
 * 进度类必须是整数：一位小数会在每一帧刷新时跳动，读数变成噪声。
 */
export function pctInt(value: number, withSign = false): string {
  if (!Number.isFinite(value)) return UNKNOWN;
  const rounded = Math.round(value);
  const sign = rounded > 0 ? (withSign ? "+" : "") : rounded < 0 ? "-" : "";
  return `${sign}${Math.abs(rounded)}%`;
}

/**
 * 相对比例，如 `56.3%`、`-25%`。
 * @param value 百分数值（38.4 表示 38.4%）
 * @param withSign 正数是否也带 `+`（说「变化」时用）
 */
export function pct(value: number, withSign = false): string {
  if (!Number.isFinite(value)) return UNKNOWN;
  const rounded = Math.abs(value) < 0.05 ? 0 : value;
  let body = Math.abs(rounded).toFixed(1);
  if (body.endsWith(".0")) body = body.slice(0, -2);
  const sign = rounded > 0 ? (withSign ? "+" : "") : rounded < 0 ? "-" : "";
  return `${sign}${body}%`;
}
