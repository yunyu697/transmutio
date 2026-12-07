/**
 * 视频转图片序列的「抽帧样张」：用真帧回答「抽的是哪些时刻、一共出多少张、名到几号」。
 * 时间上等分取 6 格，帧号按当前 fps 折算——改 fps 只换标签，不重新取帧。
 */

import { useEffect, useState } from "react";
import { api, type MediaInfo } from "../lib/api";
import type { FramesBatch, FramesPlan } from "../lib/framesPlan";
import { fmtTC } from "./EditStage";

/** 带一位小数的时间码：抽帧的间隔常常小于 1 秒，整秒读数会让人以为张数算错了。 */
function fmtSec(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10));
  const s = Math.floor(tenths / 10);
  const mm = Math.floor(s / 60);
  return `${mm}:${String(s % 60).padStart(2, "0")}.${tenths % 10}`;
}

interface Shot {
  url: string | null;
  loading: boolean;
  error: string | null;
}

const IDLE: Shot = { url: null, loading: false, error: null };

export function FramesPlanCard({ file, plan, batch }: { file: MediaInfo; plan: FramesPlan; batch?: FramesBatch }) {
  const secs = plan.samples.map((sample) => Math.round(sample.sec * 10) / 10);
  const secsKey = secs.join(",");
  const [shots, setShots] = useState<Record<number, Shot>>({});

  useEffect(() => {
    let alive = true;
    const list = secsKey ? secsKey.split(",").map(Number) : [];
    if (!list.length) {
      setShots({});
      return;
    }
    setShots(Object.fromEntries(list.map((sec) => [sec, { ...IDLE, loading: true }])));
    // 一次取 6 帧会同时起 6 个 ffmpeg，错开 120ms 起跑，别把解码器顶满
    const timers = list.map((sec, index) =>
      window.setTimeout(() => {
        api
          .previewFrame(file.path, sec, 480)
          .then((url) => {
            if (alive) setShots((prev) => ({ ...prev, [sec]: { url, loading: false, error: null } }));
          })
          .catch((error) => {
            if (alive) {
              setShots((prev) => ({ ...prev, [sec]: { url: null, loading: false, error: String(error) } }));
            }
          });
      }, 120 * index),
    );
    return () => {
      alive = false;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
    // secsKey 已经是「每个取样时刻」，fps 变了只改帧号标签、不重取帧
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.path, secsKey]);

  const ar = file.width && file.height ? file.width / file.height : 16 / 9;
  const perTick = plan.count ? Math.max(1, Math.ceil(plan.count / 48)) : 1;

  return (
    <div data-pv="fm" className="pv-stage fm">
      <div className="fm-head">
        <div className="fm-title">
          <b>
            {batch && batch.rows.length > 1
              ? `${batch.rows.length} 个视频 · ${batch.total === null ? "张数待定" : `约 ${batch.total} 张`}`
              : plan.count === null
                ? "张数未定"
                : `约 ${plan.count} 张`}
          </b>
          <span>
            {batch && batch.rows.length > 1 ? `抽样 ${file.name} · ` : ""}
            {file.durationSec ? fmtTC(file.durationSec) : "时长未知"} × {plan.fps} fps
            {plan.intervalMs ? ` · 每 ${plan.intervalMs} ms 一帧` : ""}
          </span>
        </div>
        <div className="fm-meta">
          <span>
            {plan.outW && plan.outH ? `输出 ${plan.outW}×${plan.outH}` : "输出尺寸待定"} · {plan.ext.toUpperCase()}
            {batch && batch.rows.length > 1 ? (batch.templated ? " · 整批连续编号" : " · 每片各自编号") : ""}
          </span>
          <span className="fm-name">
            {batch && batch.templated && batch.rows.length > 1 && batch.nameFrom && batch.nameTo
              ? `${batch.nameFrom} → ${batch.nameTo}`
              : `${plan.nameFrom} → ${plan.nameTo}`}
          </span>
        </div>
      </div>

      {plan.warnings.length ? (
        <div className="fm-warn">
          {plan.warnings.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      ) : null}

      <div className="fm-strip">
        {plan.samples.map((sample) => {
          const sec = Math.round(sample.sec * 10) / 10;
          const shot = shots[sec] ?? IDLE;
          return (
            <figure className="fm-cell" key={`${sample.index}-${sec}`}>
              <div className="fm-shot" style={{ aspectRatio: String(ar) }}>
                {shot.url ? <img src={shot.url} alt="" draggable={false} /> : null}
                {!shot.url && shot.loading ? <span className="fm-wait">取帧…</span> : null}
                {!shot.url && shot.error ? <span className="fm-wait err">取不到</span> : null}
              </div>
              <figcaption>
                <b>#{String(sample.index).padStart(4, "0")}</b>
                <span>{fmtSec(sample.sec)}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>

      {plan.count ? (
        <div className="fm-bar" aria-hidden="true">
          <div className="fm-ticks">
            {Array.from({ length: Math.min(48, plan.count) }, (_, index) => (
              <i key={index} />
            ))}
          </div>
          <div className="fm-axis">
            <span>0:00</span>
            <span>{`每格 ≈ ${perTick} 帧`}</span>
            <span>{file.durationSec ? fmtTC(file.durationSec) : "片尾"}</span>
          </div>
        </div>
      ) : (
        <div className="fm-bar off">没有时长就没有刻度：张数不估，抽到片尾为止。</div>
      )}

      <div className="fm-foot">
        {plan.notes.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
    </div>
  );
}
