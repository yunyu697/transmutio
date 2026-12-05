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

export function imageFinalDims(params: ImageParams, srcW: number, srcH: number): ImageFinalDims {
  const known = srcW > 0 && srcH > 0;
  let w = srcW;
  let h = srcH;
  let cropped = false;

  if (known && params.cropMode === "ratio") {
    const [cw, ch] = cropRatioDims(params.cropRatio, w, h);
    cropped = cw !== w || ch !== h;
    w = cw;
    h = ch;
  } else if (known && params.cropMode === "custom") {
    const cw = Math.max(2, Math.min(w, params.cropW || w));
    const ch = Math.max(2, Math.min(h, params.cropH || h));
    cropped = cw !== w || ch !== h;
    w = cw;
    h = ch;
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
