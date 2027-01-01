import { useEffect, useMemo, useRef, useState } from "react";
import type { Job } from "../lib/api";
import { findMethod } from "../catalog";
import { cfgOf, methodOf } from "../lib/cfgMark";
import { sceneLetter, scenesFor, type Scene } from "../lib/scenes";
import { bitrate, bytes } from "../lib/measure";

/** 一个可选目标配置：某个方法下的一套场景（= 一套参数 + 字母短名）。 */
export interface CfgOption {
  key: string;
  kind: string;
  methodId: string;
  scene: Scene;
  letter: string;
  /** 这套配置能换的行数（同一方法的选中行）。 */
  rows: number;
  /** 其中现在就用着这套配置的行数。 */
  used: number;
}

const KIND_LABEL: Record<string, string> = {
  video: "视频",
  audio: "音频",
  image: "图片",
};

const CODEC_LABEL: Record<string, string> = {
  h264: "H.264",
  hevc: "HEVC",
  av1: "AV1",
  vp9: "VP9",
  vp8: "VP8",
  aac: "AAC",
  mp3: "MP3",
  flac: "FLAC",
  wav: "WAV",
  opus: "Opus",
  png: "PNG",
  jpg: "JPEG",
  jpeg: "JPEG",
  webp: "WebP",
  avif: "AVIF",
  heic: "HEIC",
  gif: "GIF",
};

/**
 * 稿的 cfgBrief（v12 稿 913–925）：把一套配置的关键三档压成一行。
 * 稿里是 p.codec / p.res / p.q / p.fmt / p.br / p.cap，这里对工程真实字段名。
 */
function briefOf(params: Record<string, unknown>): string {
  const items: string[] = [];
  const pick = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  const codec = pick("codec");
  if (codec && codec !== "copy") items.push(CODEC_LABEL[codec] ?? codec.toUpperCase());
  if (codec === "copy") items.push("不重编码");
  const resolution = pick("resolution");
  if (resolution && resolution !== "source") {
    items.push(/^\d+$/.test(resolution) ? `${resolution}p` : resolution);
  }
  if (params.rateMode === "quality" && typeof params.quality === "number") {
    items.push(`q${params.quality}`);
  }
  if (params.rateMode === "bitrate" && typeof params.bitrateKbps === "number") {
    items.push(bitrate(params.bitrateKbps as number));
  }
  if (typeof params.targetBytes === "number") {
    items.push(`≤${bytes(params.targetBytes as number)}`);
  }
  const format = pick("format") || pick("container");
  if (format && format !== "source") items.push(format.toUpperCase());
  return items.slice(0, 3).join(" · ") || "默认参数";
}

function bucketLabel(kind: string): string {
  if (kind.startsWith("video-") || kind === "video") return KIND_LABEL.video;
  if (kind.startsWith("audio-") || kind === "audio") return KIND_LABEL.audio;
  return KIND_LABEL.image;
}

function buildOptions(jobs: Job[]): CfgOption[] {
  const methods: string[] = [];
  for (const job of jobs) {
    const method = methodOf(job);
    if (!methods.includes(method)) methods.push(method);
  }
  const options: CfgOption[] = [];
  for (const methodId of methods) {
    const rows = jobs.filter((job) => methodOf(job) === methodId);
    for (const scene of scenesFor(methodId)) {
      const letter = sceneLetter(methodId, scene.id);
      options.push({
        key: `${methodId}:${scene.id}`,
        kind: rows[0]?.kind ?? methodId,
        methodId,
        scene,
        letter,
        rows: rows.length,
        used: rows.filter((job) => {
          const mark = cfgOf(job);
          return mark.name === scene.short && mark.letter === letter;
        }).length,
      });
    }
  }
  return options;
}

/**
 * v12 稿的「批量换配置」独立弹层（`.cmod`）：把已选的行换成另一套配置。
 * 只换参数与配置标记，不动源文件、不自动重跑；方法不同的行由后端单独报数跳过。
 */
export function CfgSheet({
  jobs,
  onClose,
  onApplied,
}: {
  jobs: Job[];
  onClose: () => void;
  onApplied: (option: CfgOption) => Promise<void> | void;
}) {
  const options = useMemo(() => buildOptions(jobs), [jobs]);
  const [pick, setPick] = useState<string | null>(options.length === 1 ? options[0].key : null);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scopes = useMemo(() => {
    const kinds: string[] = [];
    for (const job of jobs) {
      const label = bucketLabel(job.kind);
      if (!kinds.includes(label)) kinds.push(label);
    }
    return kinds.join(" · ");
  }, [jobs]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  // 焦点进层：稿是「第一个配置，否则取消」。
  useEffect(() => {
    const first = listRef.current?.querySelector<HTMLElement>("[data-cfg]");
    (first ?? document.getElementById("cfmCancel"))?.focus({ preventScroll: true });
  }, []);

  /** 单选组按方向键换选并跟随焦点（稿 1397–1405）。 */
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const els = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-cfg]") ?? []);
    if (!els.length) return;
    event.preventDefault();
    const index = els.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const next = els[Math.min(els.length - 1, Math.max(0, index + step))];
    if (next) {
      setPick(next.dataset.cfg ?? null);
      next.focus({ preventScroll: true });
    }
  };

  const current = options.find((option) => option.key === pick) ?? null;

  return (
    <div
      className="cmod open"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="cmod-box" role="dialog" aria-modal="true" aria-label="批量换配置">
        <div className="cmod-h">
          <b>把 {jobs.length} 行换成哪套配置</b>
          <em>
            已选 {jobs.length} 行（{scopes}）。换配置只改参数与输出位置，不动源文件；
            功能不同的行会跳过并单独报数。
          </em>
        </div>
        <div className="cmod-list" role="radiogroup" aria-label="目标配置" ref={listRef} onKeyDown={onKeyDown}>
          {options.length ? (
            options.map((option) => {
              const on = pick === option.key;
              const title = findMethod(option.methodId)?.title ?? option.methodId;
              return (
                <button
                  key={option.key}
                  type="button"
                  className="copt"
                  role="radio"
                  data-cfg={option.key}
                  data-on={on ? "1" : "0"}
                  aria-checked={on}
                  onClick={() => setPick(option.key)}
                >
                  <span className="rd" aria-hidden="true" />
                  <span className="nm">
                    <b>
                      {option.letter} · {option.scene.short} · {title}
                    </b>
                    <em>
                      {briefOf(option.scene.params)} · 不改输出位置
                    </em>
                  </span>
                  <span className="rt">
                    {option.rows} 行可换{option.used ? ` · 现用 ${option.used}` : ""}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="ph" style={{ padding: 10 }}>
              这个方法还没有内置配置
            </div>
          )}
        </div>
        <div className="cmod-f">
          <span className="ph">
            {options.length > 1 ? "先选一套，再点「换配置」；" : "确认后生效；"}Esc 取消。
          </span>
          <button type="button" className="btn small ghost" id="cfmCancel" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="btn small primary"
            id="cfmApply"
            disabled={!current || busy}
            onClick={async () => {
              if (!current) return;
              setBusy(true);
              try {
                await onApplied(current);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "换配置中…" : "换配置"}
          </button>
        </div>
      </div>
    </div>
  );
}
