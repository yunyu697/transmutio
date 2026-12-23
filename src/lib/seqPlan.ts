/**
 * 图片序列转视频的「序列校验 + 时序」计划：
 * 这个方法最容易失败的地方不是编码，而是**这批图能不能被读成一条序列**——
 * 文件名末尾要有编号、前缀与位数一致、扩展名一致、编号连续不缺口，缺一张 ffmpeg 就会读错或直接报错。
 * 所以预览先照 `args::validate_sequence` 逐条判，再报张数、成片时长与统一后的画幅。
 */

import type { MediaInfo, SeqParams } from "./api";

export const SEQ_FPS_MIN = 1;
export const SEQ_FPS_MAX = 60;

/** 后端 `build_seq_video`：fps 为 0 时按 25 算，其余钳到 1..60。 */
const SEQ_FPS_FALLBACK = 25;

export interface SeqCheck {
  key: "naming" | "prefix" | "ext" | "gap" | "size";
  label: string;
  ok: boolean;
  detail: string;
}

export interface SeqPlan {
  count: number;
  /** 实际生效 fps（0 视为 25，与后端同口径） */
  fps: number;
  fpsRejected: boolean;
  /** 成片时长（秒）：每张 1 帧，所以是 count / fps */
  seconds: number | null;
  perFrameMs: number | null;
  prefix: string | null;
  digits: number | null;
  first: number | null;
  last: number | null;
  ext: string | null;
  /** 统一后的输出画幅；达不到（同尺寸策略下尺寸不一）时为 null */
  target: { w: number; h: number } | null;
  /** 尺寸不一致时需要处理的画面（补黑边或裁切） */
  padded: boolean;
  /** pad（补黑边）| crop（裁切填满） */
  fit: "pad" | "crop";
  /** 尺寸不同的张数 */
  mixed: number;
  checks: SeqCheck[];
  /** 阻断项：任意一条成立，后端必拒，按钮要禁用 */
  problems: string[];
  warnings: string[];
}

const stemOf = (name: string) => name.replace(/\.\w+$/, "");
const extOf = (name: string) => (name.match(/\.(\w+)$/)?.[1] ?? "").toLowerCase();
const trailingDigits = (stem: string) => (stem.match(/(\d+)$/)?.[1] ?? "");

export function seqPlan(files: MediaInfo[], params: SeqParams): SeqPlan | null {
  if (!files.length) return null;

  const rawFps = Math.round(Number(params.fps));
  const fps = rawFps > 0 ? Math.min(SEQ_FPS_MAX, Math.max(SEQ_FPS_MIN, rawFps)) : SEQ_FPS_FALLBACK;
  const fpsRejected = rawFps <= 0 || rawFps > SEQ_FPS_MAX;
  const count = files.length;
  const perFrameMs = Math.round(1000 / fps); // 毫秒只写整数（U-88）：一帧 33.3 ms 这种读数没有意义
  const seconds = count / fps;

  const problems: string[] = [];
  const warnings: string[] = [];

  // —— 命名：末尾编号 + 共同前缀 + 位数 + 扩展名（逐条对齐 validate_sequence）——
  const tails = files.map((file) => trailingDigits(stemOf(file.name)));
  const nameless = files.filter((_, index) => !tails[index]);
  const namingOk = nameless.length === 0;
  if (!namingOk) {
    const firstBad = nameless[0]?.name ?? files[0]?.name ?? "首张";
    problems.push(`${firstBad} 的文件名末尾没有编号：后端靠「前缀 + 编号」拼序列，读不了这堆图。`);
  }

  const firstTail = tails[0] ?? "";
  const prefix = namingOk && firstTail ? stemOf(files[0].name).slice(0, stemOf(files[0].name).length - firstTail.length) : null;
  const digits = firstTail ? firstTail.length : null;

  const prefixBad = namingOk
    ? files.filter((file) => {
        const stem = stemOf(file.name);
        const tail = trailingDigits(stem);
        return !tail || tail.length !== digits || stem.slice(0, stem.length - tail.length) !== prefix;
      })
    : [];
  const prefixOk = namingOk && prefixBad.length === 0;
  if (namingOk && prefixOk && digits && digits > 1) {
    warnings.push(`编号是 ${digits} 位定长：不足要补零（${prefix}0001），补成 ${prefix}1 会被当成另一个前缀。`);
  }
  // 命名已经不通时只报「没有编号」这一条：此时 prefixBad 必为空，不能再拿它的第 0 项写第二句
  // （旧代码在这里读 prefixBad[0].name，拖进一个不带编号的文件就把整个窗口打成白屏）。
  if (namingOk && !prefixOk) {
    const odd = prefixBad[0]?.name ?? files[0]?.name ?? "首张";
    problems.push(`${odd} 与序列前缀「${prefix}」对不上：同一批图的文件名必须是「${prefix}」+ ${digits} 位编号。`);
  }

  const exts = files.map((file) => extOf(file.name));
  const ext = exts[0] ?? null;
  const extBad = files.filter((_, index) => exts[index] !== ext);
  const extOk = extBad.length === 0;
  if (!extOk) {
    problems.push(`${extBad[0].name} 的扩展名和首张 .${ext} 不一致：序列里扩展名必须统一。`);
  }

  // —— 编号连续：排序后必须正好是一段连续整数，且首张编号就是最小号 ——
  const numbers = namingOk && prefixOk ? files.map((file) => Number(trailingDigits(stemOf(file.name)))) : [];
  const sorted = [...numbers].sort((a, b) => a - b);
  const first = sorted.length ? sorted[0] : null;
  const last = sorted.length ? sorted[sorted.length - 1] : null;
  let gapOk = numbers.length > 0;
  let gapText = "编号连续";
  if (numbers.length) {
    const missing: number[] = [];
    for (let index = 0; index < numbers.length; index += 1) {
      const expected = (first as number) + index;
      if (sorted[index] !== expected) {
        missing.push(expected);
        break;
      }
    }
    gapOk = missing.length === 0;
    if (!gapOk) {
      const pad = String(missing[0]).padStart(digits ?? 4, "0");
      gapText = `缺 ${prefix ?? ""}${pad}.${ext ?? ""}`;
      problems.push(`序列编号不连续：缺 ${prefix ?? ""}${pad}.${ext ?? ""}，后端会直接拒绝（可以补文件，或先把缺口那段拆开跑）。`);
      warnings.push("编号连续是硬要求：ffmpeg 按「前缀 + 连续编号」读帧，中间缺一张就会读错位或报错。");
    }
  }
  const startOk = numbers.length > 0 && numbers[0] === first;
  if (numbers.length && !startOk) {
    problems.push(`首张是 ${files[0].name}，但列表里最小号不是它：起始编号必须来自列表第一张。`);
  }

  // —— 尺寸统一：source 要求全同；first / max / fixed 会 scale + pad ——
  const dims = files.map((file) => ({ w: file.width ?? 0, h: file.height ?? 0 })).filter((d) => d.w > 0 && d.h > 0);
  const known = dims[0];
  const mixed = known ? dims.filter((d) => d.w !== known.w || d.h !== known.h).length : 0;
  let target: { w: number; h: number } | null = null;
  let sizeOk = true;
  let sizeDetail = "";
  const mode = params.sizeMode || "source";
  if (!dims.length) {
    sizeOk = false;
    sizeDetail = "读不到图片尺寸";
    problems.push("读不到任何一张图的尺寸：无法确定输出画幅。");
  } else if (mode === "source") {
    target = { ...dims[0] };
    sizeOk = mixed === 0;
    sizeDetail = sizeOk ? `全部 ${target.w}×${target.h}` : `${mixed} 张尺寸不同`;
    if (!sizeOk) {
      const odd = files[dims.findIndex((d) => d.w !== known.w || d.h !== known.h)] ?? files[0];
      problems.push(
        `尺寸统一选了「要求同尺寸」，但 ${odd.name} 是 ${odd.width}×${odd.height}、首张是 ${known.w}×${known.h}：后端会拒单，改成「按首帧」或「自定义」。`,
      );
    }
  } else if (mode === "first") {
    target = { ...dims[0] };
    sizeDetail = `按首帧 ${target.w}×${target.h}`;
  } else if (mode === "max") {
    target = { w: Math.max(...dims.map((d) => d.w)), h: Math.max(...dims.map((d) => d.h)) };
    sizeDetail = `取最大 ${target.w}×${target.h}`;
  } else if (mode === "fixed") {
    const w = Math.round(Number(params.width));
    const h = Math.round(Number(params.height));
    if (!w || !h) {
      sizeOk = false;
      sizeDetail = "宽高必须大于 0";
      problems.push("自定义尺寸的宽或高是 0：后端会拒绝，先填上。");
    } else {
      target = { w, h };
      sizeDetail = `自定义 ${w}×${h}`;
    }
  }

  const padded = Boolean(target && mixed > 0);
  const fit: "pad" | "crop" = params.fit === "crop" ? "crop" : "pad";
  if (padded && sizeOk && known) {
    const oddFile = files[dims.findIndex((d) => d.w !== known.w || d.h !== known.h)] ?? files[0];
    if (fit === "crop") {
      const info = seqFitInfo(oddFile, target, "crop");
      const cutX = info ? Math.round(info.crop.x) : 0;
      const cutY = info ? Math.round(info.crop.y) : 0;
      const which = [
        cutX ? `左右各裁 ${cutX} px` : "",
        cutY ? `上下各裁 ${cutY} px` : "",
      ]
        .filter(Boolean)
        .join("、");
      warnings.push(
        `有 ${mixed} 张尺寸和统一画幅不同：「裁切填满」会把它们等比放大到铺满 ${target!.w}×${target!.h}，再居中裁掉超出部分（${oddFile.name} ${which}）。`,
      );
    } else {
      warnings.push(
        `有 ${mixed} 张尺寸和统一画幅不同：它们会被等比缩进 ${target!.w}×${target!.h} 并居中补黑边（不裁切）。`,
      );
    }
  }
  if (mode === "max" && known) {
    const maxW = Math.max(...dims.map((d) => d.w));
    const maxH = Math.max(...dims.map((d) => d.h));
    if (maxW / maxH !== known.w / known.h) {
      warnings.push(`「取最大」是宽、高各自取最大（${maxW}×${maxH}），比例可能和任何一张都不同——等于每张都补黑边。`);
    }
  }
  if (fpsRejected) {
    warnings.push(`帧率 ${rawFps} 超出 ${SEQ_FPS_MIN}–${SEQ_FPS_MAX}：后端会按 ${fps} 算，成片时长也会跟着变。`);
  }
  if (count === 1) {
    warnings.push("只有 1 张：成片就是一闪而过的一帧，长度等于 1 ÷ 帧率。");
  }

  const checks: SeqCheck[] = [
    {
      key: "naming",
      label: "命名带编号",
      ok: namingOk,
      detail: namingOk ? `${count} 张都以编号结尾` : `${nameless.length} 张没有编号`,
    },
    {
      key: "prefix",
      label: "前缀与位数一致",
      ok: prefixOk,
      detail: prefixOk ? `${prefix} + ${digits} 位` : `${prefixBad.length} 张对不上`,
    },
    {
      key: "ext",
      label: "扩展名一致",
      ok: extOk,
      detail: extOk ? `.${ext}` : `${extBad.length} 张不一致`,
    },
    { key: "gap", label: "编号连续", ok: gapOk, detail: gapText },
    { key: "size", label: "画幅统一", ok: sizeOk, detail: sizeDetail || "—" },
  ];

  return {
    count,
    fps,
    fpsRejected,
    seconds,
    perFrameMs,
    prefix,
    digits,
    first,
    last,
    ext,
    target,
    padded,
    fit,
    mixed,
    checks,
    problems,
    warnings,
  };
}

/**
 * 单张图在统一画幅里的实际几何——照 ffmpeg 的两套滤镜算，供卡面画「保留窗」与读裁切量：
 * pad 走 `force_original_aspect_ratio=decrease` + `pad`（缩进、四周留黑）；
 * crop 走 `force_original_aspect_ratio=increase` + `crop`（放大铺满、居中裁掉超出部分）。
 * `crop`/`bars` 都是输出像素，`kept` 是画面上最终留下的那块。
 */
export function seqFitInfo(
  file: MediaInfo,
  target: { w: number; h: number } | null,
  fit: "pad" | "crop",
) {
  const w = file.width ?? 0;
  const h = file.height ?? 0;
  if (!target || !w || !h) return null;
  const scale =
    fit === "crop"
      ? Math.max(target.w / w, target.h / h)
      : Math.min(target.w / w, target.h / h);
  const drawnW = w * scale;
  const drawnH = h * scale;
  return {
    scale,
    drawnW,
    drawnH,
    crop: { x: Math.max(0, (drawnW - target.w) / 2), y: Math.max(0, (drawnH - target.h) / 2) },
    bars: { x: Math.max(0, (target.w - drawnW) / 2), y: Math.max(0, (target.h - drawnH) / 2) },
    kept: { w: Math.min(target.w, drawnW), h: Math.min(target.h, drawnH) },
  };
}

/**
 * 序列条取样：块数多时不必全画（每块已经只有十几像素宽）。
 * 顺序按编号升序——后端的帧顺序由编号决定，和「加入清单的顺序」无关。
 */
export function seqCells(files: MediaInfo[], take = 14) {
  const noOf = (file: MediaInfo) => {
    const tail = trailingDigits(stemOf(file.name));
    return tail ? Number(tail) : Number.NaN;
  };
  const sorted = [...files].sort((a, b) => {
    const na = noOf(a);
    const nb = noOf(b);
    return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : 0;
  });
  return {
    cells: sorted.slice(0, take).map((file) => ({ file, no: noOf(file) })),
    hidden: Math.max(0, sorted.length - take),
  };
}
