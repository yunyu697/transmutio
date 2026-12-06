/**
 * 图片序列转视频的「序列卡」：先回答「这堆图能不能读成一条序列」，
 * 再回答「几张、成片多长、统一成多大画幅」。
 * 顺序按文件名编号排——后端的帧顺序由编号决定，和加入清单的顺序无关。
 */

import type { MediaInfo } from "../lib/api";
import { seqCells, type SeqPlan } from "../lib/seqPlan";
import { fmtTC } from "./EditStage";

/** 不足一秒的成片按毫秒读（24 张以下很常见），否则写出「0.1 s」等于没写。 */
function fmtLen(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  return seconds < 60 ? `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s` : fmtTC(seconds);
}

export function SeqPlanCard({ files, plan }: { files: MediaInfo[]; plan: SeqPlan }) {
  const { cells, hidden } = seqCells(files);

  return (
    <div className="pv-stage sq">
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
            {plan.padded ? " · 不足的补黑边" : ""}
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

      <div className="sq-strip">
        {cells.map((cell) => {
          const ar = cell.file.width && cell.file.height ? cell.file.width / cell.file.height : 16 / 9;
          return (
            <figure className="sq-cell" key={cell.file.path}>
              <div className="sq-shot" style={{ aspectRatio: String(ar) }}>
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
        <p>画幅统一是「等比缩进 + 居中补黑」，不裁切；混合比例想把黑边去掉，先用「画面裁剪」把尺寸做成一致。</p>
      </div>
    </div>
  );
}
