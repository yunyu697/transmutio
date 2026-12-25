import { useEffect, useRef } from "react";

/**
 * 关闭确认（P-44）：还有任务在跑时点关闭，不直接退，先问一句。
 *
 * 为什么要问：`queued|running` 的任务进程一退就没了，下次启动只会被标成「中断」，
 * 而用户视角是「我只关了窗，回来任务全废了」。这里把选择权交回去——
 * 想等就继续跑，想走就走，代价写在按钮上，不用读一段说明。
 *
 * 默认落在「继续跑」：误触关闭的人最需要的是这次别退。
 */
export function CloseGuard({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    keepRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="settings-backdrop" onMouseDown={onCancel}>
      <div
        className="confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="close-guard-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <b id="close-guard-title">还有 {pending} 个任务在跑</b>
        <p>退出会把这些任务标记为中断。</p>
        <div className="confirm-actions">
          <button ref={keepRef} type="button" className="btn" onClick={onCancel}>
            继续跑
          </button>
          <button type="button" className="btn danger" onClick={onConfirm}>
            退出并中断
          </button>
        </div>
      </div>
    </div>
  );
}
