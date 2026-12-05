import type { ImageParams } from "./api";

/**
 * 图片输出几何的唯一真源（与后端 `args.rs::image_base_dims` / `build_image` 的滤镜顺序一致）：
 * EXIF 摆正 → 裁剪 → 手动旋转 → 最长边等比缩放（只缩不放）。
 *
 * 所有「算新尺寸」的预览（缩放画幅、水印落点、压缩预算）都必须走这里，
 * 否则各自挑一个参数推公式，同一个面板两处会给出不同的真话。
 */

/** 与后端 `crop_dimensions` 同口径：比例裁剪取内接矩形，宽高取偶。 */
export function cropRatioDims(ratio: string, w: number, h: number): [number, number] {
  let cw = w;
  let ch = h;
  if (ratio === "16:9") {
    cw = Math.min(w, Math.floor((h * 16) / 9));
    ch = Math.min(h, Math.floor((w * 9) / 16));
  } else if (ratio === "1:1") {
    const side = Math.min(w, h);
    cw = side;
    ch = side;
  } else if (ratio === "9:16") {
    cw = Math.min(w, Math.floor((h * 9) / 16));
    ch = Math.min(h, Math.floor((w * 16) / 9));
  } else if (ratio === "4:3") {
    cw = Math.min(w, Math.floor((h * 4) / 3));
    ch = Math.min(h, Math.floor((w * 3) / 4));
  }
  const even = (value: number, limit: number) => Math.max(2, Math.min(limit, Math.floor(value / 2) * 2 || 2));
  return [even(cw, w), even(ch, h)];
}

export interface ImageFinalDims {
  /** 源尺寸是否可知（读不到就是 0） */
  known: boolean;
  /** 输出画面（裁剪/旋转/缩放之后），水印就在这里定位 */
  w: number;
  h: number;
  /** 裁剪是否真的改了尺寸 */
  cropped: boolean;
  /** 是否做了 90/270 旋转 */
  rotated: boolean;
  /** 最长边缩放系数，1 = 不缩 */
  factor: number;
}

export interface CropWindow {
  mode: "none" | "ratio" | "custom";
  /** 矩形左上角与宽高（源图像素；ratio 模式为居中内接） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 自定义矩形越界 / 宽高为 0：后端会在入队阶段直接拒绝 */
  invalid: boolean;
  /** 这个矩形等于整张图（裁了等于没裁） */
  full: boolean;
}

/**
 * 裁剪窗口的唯一真源（与 `build_image` 一致：EXIF 摆正 → crop → rotation → scale）。
 * ratio 就是 ffmpeg 不带 x/y 的居中裁剪；custom 是像素矩形，后端按源图边界校验越界。
 */
export function cropWindow(params: ImageParams, srcW: number, srcH: number): CropWindow | null {
  if (srcW <= 0 || srcH <= 0) return null;
  if (params.cropMode === "ratio") {
    const [cw, ch] = cropRatioDims(params.cropRatio, srcW, srcH);
    return {
      mode: "ratio",
      x: Math.floor((srcW - cw) / 2),
      y: Math.floor((srcH - ch) / 2),
      w: cw,
      h: ch,
      invalid: false,
      full: cw === srcW && ch === srcH,
    };
  }
  if (params.cropMode === "custom") {
    const w = params.cropW || 0;
    const h = params.cropH || 0;
    const x = params.cropX || 0;
    const y = params.cropY || 0;
    return {
      mode: "custom",
      x,
      y,
      w,
      h,
      invalid: w <= 0 || h <= 0 || x + w > srcW || y + h > srcH,
      full: w >= srcW && h >= srcH && x === 0 && y === 0,
    };
  }
  return { mode: "none", x: 0, y: 0, w: srcW, h: srcH, invalid: false, full: true };
}

export function imageFinalDims(params: ImageParams, srcW: number, srcH: number): ImageFinalDims {
  const known = srcW > 0 && srcH > 0;
  let w = srcW;
  let h = srcH;
  let cropped = false;

  const win = known ? cropWindow(params, srcW, srcH) : null;
  if (win) {
    cropped = !win.full;
    // custom 用用户填的像素（越界交给后端拒绝），ratio 用居中内接
    w = Math.max(1, win.w || w);
    h = Math.max(1, win.h || h);
  }

  const rotated = params.rotation === "90" || params.rotation === "270";
  if (rotated) [w, h] = [h, w];

  let factor = 1;
  const long = Math.max(w, h);
  if (known && params.maxEdge > 0 && long > 0) factor = Math.min(1, params.maxEdge / long);

  return {
    known,
    w: known ? Math.max(1, Math.round(w * factor)) : 0,
    h: known ? Math.max(1, Math.round(h * factor)) : 0,
    cropped,
    rotated,
    factor,
  };
}
