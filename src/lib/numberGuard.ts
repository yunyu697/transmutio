/**
 * 数字输入守卫（U-24）。
 *
 * 26 屏一共 46 个 `type="number"`，每个都自带 `min` / `max`，但浏览器只拦箭头与表单提交，
 * 手输照样放行：CRF 填 999（上限 34）、并发填 999（上限 4）都静默接受，最后原样拼进 FFmpeg 命令。
 * 逐个控件重写是 46 次重复，且以后新加的控件还会漏，所以在 App 根节点接住 `input` / `blur`，
 * 按控件自己的 `min` / `max` 执行一次：
 *
 *   - 编辑中越界：`aria-invalid="true"` + `data-num-invalid`（CSS 转告警边框），`title` 临时换成允许范围，
 *     读屏与鼠标悬停都能知道为什么红；
 *   - 失焦：夹回边界，用原生 value setter + `input` 事件把夹回值写回 React 状态（不是只改 DOM 字面），
 *     并 toast 说清「允许 0–34，已按 34 采用」——用户不会以为自己的值被吃了。
 *
 * 空值不判越界：清空重填的中间态不该立刻飘红。
 */
const NATIVE_VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
const TITLE_KEY = "numTitle";

/** 只处理真正能改的 number 输入；其余控件一律让路。 */
export function numberTarget(event: { target: EventTarget | null }): HTMLInputElement | null {
  const el = event.target;
  if (!(el instanceof HTMLInputElement)) return null;
  if (el.type !== "number" || el.disabled || el.readOnly) return null;
  return el;
}

function boundsOf(el: HTMLInputElement): { min: number | null; max: number | null } {
  const min = el.min === "" ? Number.NaN : Number(el.min);
  const max = el.max === "" ? Number.NaN : Number(el.max);
  return {
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}

export function clampNumber(value: number, min: number | null, max: number | null): number {
  let next = value;
  if (min != null && next < min) next = min;
  if (max != null && next > max) next = max;
  return next;
}

function outOfRange(value: number, min: number | null, max: number | null): boolean {
  return (min != null && value < min) || (max != null && value > max);
}

/** 「0–34」/「≥1」/「≤8」；没有边界时返回空串（调用方据此不提示）。 */
export function rangeText(min: number | null, max: number | null): string {
  if (min != null && max != null) return `${min}–${max}`;
  if (min != null) return `≥ ${min}`;
  if (max != null) return `≤ ${max}`;
  return "";
}

/** 字段名：优先 aria-label，其次所属 .field 的 label 首段文字（跳过「硬编」这类标签块）。 */
function fieldLabel(el: HTMLInputElement): string {
  const explicit = el.getAttribute("aria-label");
  if (explicit) return explicit;
  const label = el.closest(".field")?.querySelector("label");
  const text = label?.childNodes[0]?.textContent?.trim() ?? "";
  return text || "这个数字";
}

/**
 * 越界要说人话，不能只换个红边框：`title` 只在鼠标停住时出现，键盘用户和「不知道自己错在哪」的人拿不到。
 * 所以在所属 `.field` 上挂一行 `data-issue`，由 CSS 的 `::after` 画成字段下方那一行提示（U-83）。
 * 一个字段只有这一种提示形状：边框 + 一行字 + title（悬停补充），不再往别处（Toast/主区）复制同一句话。
 */
function markInvalid(el: HTMLInputElement, invalid: boolean, text = "") {
  const field = el.closest(".field");
  if (invalid) {
    el.setAttribute("aria-invalid", "true");
    el.dataset.numInvalid = "1";
    // 记下原 title，别把控件本来的说明永久覆盖掉。
    if (el.dataset[TITLE_KEY] == null) el.dataset[TITLE_KEY] = el.getAttribute("title") ?? "";
    el.title = text ? `只能填 ${text}` : el.title;
    if (field) {
      if (text) field.setAttribute("data-num-issue", `只能填 ${text}`);
      else field.removeAttribute("data-num-issue");
    }
    return;
  }
  if (el.getAttribute("aria-invalid") === "true") el.removeAttribute("aria-invalid");
  delete el.dataset.numInvalid;
  field?.removeAttribute("data-num-issue");
  const original = el.dataset[TITLE_KEY];
  if (original != null) {
    if (original) el.title = original;
    else el.removeAttribute("title");
    delete el.dataset[TITLE_KEY];
  }
}

function writeThrough(el: HTMLInputElement, value: number) {
  if (NATIVE_VALUE) {
    NATIVE_VALUE.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  el.value = String(value);
}

/** 受控输入把越界值夹回边界时用：不是错误，是「你的值被换成了什么」。 */
function markClamped(el: HTMLInputElement, value: number, text: string) {
  if (el.getAttribute("aria-invalid") === "true") el.removeAttribute("aria-invalid");
  delete el.dataset.numInvalid;
  const field = el.closest(".field");
  if (field && text) field.setAttribute("data-num-issue", `已按 ${value} 采用（只能填 ${text}）`);
}

/** 编辑中：只做标记，不动用户正在敲的字。 */
export function guardNumberInput(event: { target: EventTarget | null }) {
  const el = numberTarget(event);
  if (!el) return;
  const value = el.valueAsNumber;
  if (!Number.isFinite(value)) {
    markInvalid(el, false);
    return;
  }
  const { min, max } = boundsOf(el);
  const bad = outOfRange(value, min, max);
  markInvalid(el, bad, bad ? rangeText(min, max) : "");
  if (!bad) return;
  // 面板的 onChange 常常自己 clamp（CRF 填 999 → state 变 34，且不再触发 input 事件），
  // 于是这一帧还是「越界红」，下一帧字段已经显示 34：不复查就会出现「值合法、旁边却说只能填 16–34」
  // 的假红。等这一帧过去按**当前值**重判，夹回时说「已按 N 采用」（U-83）。
  requestAnimationFrame(() => {
    const next = el.valueAsNumber;
    if (!Number.isFinite(next) || outOfRange(next, min, max)) return;
    markClamped(el, next, rangeText(min, max));
  });
}

/** 失焦：夹回边界并说明原因；值本来就在范围内就只是清标记。 */
export function guardNumberBlur(
  event: { target: EventTarget | null },
  note: (text: string, kind?: "ok" | "error" | "info") => void,
) {
  const el = numberTarget(event);
  if (!el) return;
  const value = el.valueAsNumber;
  if (!Number.isFinite(value)) {
    markInvalid(el, false);
    return;
  }
  const { min, max } = boundsOf(el);
  const clamped = clampNumber(value, min, max);
  if (clamped !== value) {
    const name = fieldLabel(el);
    writeThrough(el, clamped);
    note(`${name}只能填 ${rangeText(min, max)}，已按 ${clamped} 采用`, "info");
  }
  markInvalid(el, false);
}
