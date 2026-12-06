/**
 * 图片序列转视频的「序列卡」：先回答「这堆图能不能读成一条序列」，
 * 再回答「几张、成片多长、统一成多大画幅」。
 * 顺序按文件名编号排——后端的帧顺序由编号决定，和加入清单的顺序无关。
 */

import type { MediaInfo } from "../lib/api";
import { seqCells, seqFitInfo, type SeqPlan } from "../lib/seqPlan";
import { fmtTC } from "./EditStage";

/** 不足一秒的成片按毫秒读（24 张以下很常见），否则写出「0.1 s」等于没写。 */
function fmtLen(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  return seconds < 60 ? `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s` : fmtTC(seconds);
}

export function SeqPlanCard({ files, plan }: { files: MediaInfo[]; plan: SeqPlan }) {
  const { cells, hidden } = seqCells(files);

  return (
    <div data-pv="sq" className="pv-stage sq">
      <div className="sq-head">
        <div className="sq-title">
          <b>
            {plan.count} 张 · {fmtLen(plan.seconds ?? 0)}
          </b>
          <span>
            {plan.fps} fps · 每张 {plan.perFrameMs} ms
          </span>
        </div>
        <div className="sq-meta">
          <span>
            {plan.target ? `输出 ${plan.target.w}×${plan.target.h}` : "输出画幅待定"}
            {plan.padded ? (plan.fit === "crop" ? " · 多余部分裁掉" : " · 不足的补黑边") : ""}
          </span>
          <span className="sq-name">
            {plan.prefix !== null
              ? `${plan.prefix}${String(plan.first ?? 1).padStart(plan.digits ?? 4, "0")} → ${plan.prefix}${String(plan.last ?? plan.count).padStart(plan.digits ?? 4, "0")}`
              : "命名不成立"}
          </span>
        </div>
      </div>

      {plan.problems.length ? (
        <div className="sq-warn bad">
          {plan.problems.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      ) : plan.warnings.length ? (
        <div className="sq-warn">
          {plan.warnings.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      ) : null}

      <div className={`sq-strip${cells.length <= 2 ? " few" : ""}`}>
        {cells.map((cell) => {
          const ar = cell.file.width && cell.file.height ? cell.file.width / cell.file.height : 16 / 9;
          const info = plan.target ? seqFitInfo(cell.file, plan.target, plan.fit) : null;
          const cropping = Boolean(
            plan.fit === "crop" && info && (info.crop.x > 0.5 || info.crop.y > 0.5),
          );
          const clip = cropping && info
            ? [
                Math.round(info.crop.x) ? `左右各裁 ${Math.round(info.crop.x)} px` : "",
                Math.round(info.crop.y) ? `上下各裁 ${Math.round(info.crop.y)} px` : "",
              ]
                .filter(Boolean)
                .join("、")
            : "";
          const keep = cropping && info
            ? {
                left: `${((1 - info.kept.w / info.drawnW) / 2) * 100}%`,
                top: `${((1 - info.kept.h / info.drawnH) / 2) * 100}%`,
                width: `${(info.kept.w / info.drawnW) * 100}%`,
                height: `${(info.kept.h / info.drawnH) * 100}%`,
              }
            : null;
          return (
            <figure className="sq-cell" key={cell.file.path}>
              <div
                className="sq-shot"
                style={{ aspectRatio: String(ar) }}
                title={
                  cropping && info
                    ? `裁切填满：${clip}（虚线内是保留部分）`
                    : undefined
                }
              >
                {keep ? <i className="sq-keep" style={keep} aria-hidden="true" /> : null}
                <span>{Number.isFinite(cell.no) ? String(cell.no).padStart(plan.digits ?? 4, "0") : "—"}</span>
              </div>
              <figcaption>
                {cell.file.width && cell.file.height ? `${cell.file.width}×${cell.file.height}` : "尺寸未知"}
              </figcaption>
            </figure>
          );
        })}
        {hidden ? <div className="sq-more">{`+${hidden}`}</div> : null}
      </div>

      <div className="sq-checks">
        {plan.checks.map((check) => (
          <div className={`sq-check${check.ok ? "" : " ng"}`} key={check.key}>
            <i aria-hidden="true" />
            <b>{check.label}</b>
            <span>{check.detail}</span>
          </div>
        ))}
      </div>

      <div className="sq-foot">
        <p>每张图出 1 帧：成片时长 = 张数 ÷ 帧率，改帧率只改快慢，不改顺序。</p>
        <p>顺序由文件名编号决定，和加入清单的顺序无关；编号必须从列表第一张起连续，缺一张后端就会拒单。</p>
        <p>画幅统一默认「等比缩进 + 居中补黑」；混合比例想铺满就把「多余部分」改成裁切填满——居中裁掉超出部分，不拉伸。</p>
      </div>
    </div>
  );
}
