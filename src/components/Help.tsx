import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface HelpProps {
  /** 气泡里说什么。只放「为什么」「边界」「后端会怎样」这类解释，不放操作步骤。 */
  children: ReactNode;
}

/**
 * 解释用的小问号（U-66）。
 *
 * 界面上只留一个 `?`，解释文字收进气泡：以前这些内容直接铺在一个虚框或脚注里，
 * 空态时主区被一大块「说明墙」占满，用户要的是「能看到空」「要看时再看为什么」。
 *
 * 内容始终在 DOM 里（气泡收起时靠 CSS 收高度），所以文本探针与门禁仍读得到原文，
 * 只是不再占版面；点击问号就地展开，Esc 或点旁边收起。
 *
 * 可及名固定为「说明」：问号是辅助解释，不能复述操作词（曾写成「加入文件之后能看到什么」，
 * 让 getByRole("button", { name: "加入文件" }) 这类子串匹配先命中问号，点了问号而没点按钮）。
 */
export function Help({ children }: HelpProps) {
  const [open, setOpen] = useState(false);
  /** 上方放不下气泡时改成向下展开（引导页卡头贴着视口顶，向上展开会被裁掉）。 */
  const [drop, setDrop] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) {
      setDrop(false);
      return;
    }
    const q = wrap.current?.getBoundingClientRect();
    const body = wrap.current?.querySelector(".help-body") as HTMLElement | null;
    if (!q) return;
    const need = (body?.scrollHeight ?? 0) + 6;
    setDrop(q.top - need < 8);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span className={`help ${open ? "on" : ""} ${drop ? "drop" : ""}`} ref={wrap}>
      <button
        type="button"
        className="help-q"
        aria-label="说明"
        aria-expanded={open}
        aria-controls={id}
        title="说明"
        onClick={() => setOpen((value) => !value)}
      >
        ?
      </button>
      <span className="help-body" id={id} role="note">
        {children}
      </span>
    </span>
  );
}
