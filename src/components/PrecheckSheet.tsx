import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import type { PrecheckSummary } from "../lib/videoPrecheck";

/**
 * 「按需预检」浮层：转码 / 压缩这类不改画面的方法不常驻预览，
 * 点「预检」才把「这批文件按当前参数会怎样」摊开——
 * 逐文件的源 → 目标、真实提醒、以及执行期同一组 build_* 生成的等效命令。
 * 浮层只读：不写文件、不入队，关掉就什么都不留。
 */

export interface PrecheckCommand {
  name: string;
  text: string | null;
  error: string | null;
}

export interface PrecheckSheetProps {
  open: boolean;
  title: string;
  summary: PrecheckSummary;
  commands: PrecheckCommand[];
  loadingCommands: boolean;
  onClose: () => void;
}

const VERDICT_LABEL: Record<string, string> = { ok: "可转", note: "有提醒", bad: "会失败" };

export function PrecheckSheet({ open, title, summary, commands, loadingCommands, onClose }: PrecheckSheetProps) {
  /** 刚复制过哪条：name → 成败。1.4 s 后自己消失，不做「永久已复制」的假状态。 */
  const [copied, setCopied] = useState<{ name: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied((cur) => (cur === copied ? null : cur)), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  /**
   * 复制一条命令。优先 Clipboard API；无头 / 非安全上下文会抛，
   * 退回「隐藏 textarea + execCommand」——两条路都失败才报失败，不假装复制成功。
   */
  const copy = async (name: string, text: string) => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const box = document.createElement("textarea");
        box.value = text;
        box.setAttribute("readonly", "");
        box.style.position = "fixed";
        box.style.top = "-1000px";
        box.style.opacity = "0";
        document.body.appendChild(box);
        box.select();
        ok = document.execCommand("copy");
        box.remove();
      } catch {
        ok = false;
      }
    }
    setCopied({ name, ok });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const blocked = summary.bad;
  const failedCmds = commands.filter((cmd) => !cmd.text).length;

  return (
    <div className="ds-modal-backdrop" onPointerDown={onClose}>
      <div
        className="ds-modal wide pc-sheet" data-pv="pc"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header>
          <Icon name="gauge" size={15} />
          <div className="pc-title">
            <b>{title}</b>
            <span>{summary.paramLine}</span>
          </div>
          <span className="pc-sum">
            {[
              `${summary.rows.length} 个文件`,
              summary.ok ? `${summary.ok} 个可转` : null,
              summary.note ? `${summary.note} 个有提醒` : null,
              blocked ? `${blocked} 个会失败` : null,
              `${commands.length} 条命令`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <button type="button" className="ds-modal-close" onClick={onClose} aria-label="关闭预检" title="关闭（Esc）">
            <Icon name="close" size={13} />
          </button>
        </header>

        <div className="ds-modal-body">
          <div className="pc-list">
            {summary.rows.map((row) => (
              <div className="pc-row" key={row.file.path} data-verdict={row.verdict}>
                <div className="pc-name">
                  <b title={row.file.path}>{row.file.name}</b>
                  <span className={`pc-chip ${row.verdict}`}>{VERDICT_LABEL[row.verdict]}</span>
                </div>
                <div className="pc-line">
                  <span className="pc-k">源</span>
                  <span className="pc-v">{row.source}</span>
                </div>
                <div className="pc-line">
                  <span className="pc-k">目标</span>
                  <span className="pc-v">{row.target}</span>
                </div>
                {row.notes.map((note, index) => (
                  <div className={`pc-note ${note.level}`} key={`${row.file.path}-${index}`}>
                    {note.text}
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div className="pc-cmds">
            <div className="pc-cmds-head">
              等效命令
              <span>
                执行期同一组 build_* 生成，只把输出换成占位符
                {failedCmds ? ` · ${failedCmds} 条生不出来` : ""}
              </span>
            </div>
            {loadingCommands ? <div className="pc-cmd-load">正在按当前参数生成命令…</div> : null}
            {!loadingCommands && !commands.length ? <div className="pc-cmd-load">还没有文件。</div> : null}
            {commands.map((cmd) => (
              <div className="pc-cmd" key={cmd.name}>
                <div className="pc-cmd-name">
                  <span>{cmd.name}</span>
                  <button
                    type="button"
                    className="pc-copy"
                    data-copied={copied?.name === cmd.name ? (copied.ok ? "1" : "0") : undefined}
                    disabled={!cmd.text}
                    onClick={() => void copy(cmd.name, cmd.text ?? "")}
                    title={cmd.text ? `复制 ${cmd.name} 的命令` : "这条命令没生成出来，没有可复制的文本"}
                    aria-label={`复制 ${cmd.name} 的命令`}
                  >
                    {copied?.name === cmd.name ? (copied.ok ? "已复制" : "复制失败") : "复制"}
                  </button>
                </div>
                <pre>{cmd.text ?? `生成失败：${cmd.error ?? "后端没有给出这条命令"}`}</pre>
              </div>
            ))}
          </div>
        </div>

        <footer className="pc-foot">
          <div className="pc-notes">
            预检只读：不写文件、不入队 · 源信息取首条视频流与首条音频流 ·
            码率与分辨率只报「源 vs 目标」，不预估体积 · 「质量档位」的体积以编码结果为准
          </div>
          <button type="button" className="pc-close" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  );
}
