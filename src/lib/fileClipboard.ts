/**
 * 队列剪贴板：只搬列表项，不复制/移动磁盘文件。
 *
 * - 复制：记住路径，并把路径文本写入系统剪贴板；
 * - 剪切：同上，额外标记为「待移动」，列表里标灰；
 * - 粘贴：把项移到落点（没有落点则末尾），粘贴后清掉剪切标记。
 *
 * 状态放在模块级，跨面板切换仍然有效；React 侧用 useSyncExternalStore 订阅。
 *
 * 跟系统剪贴板打交道一律走主进程命令（`clipboard_read_text` / `clipboard_write_text`）：
 * WebView2 里 `navigator.clipboard.readText()` 要 `clipboard-read` 权限，用户点授权时页面会重载、
 * 剪贴板内容跟着清空，读到的就是空——入口看着有、点了只提示「没有可用的文件路径」。
 * 页面侧的 `navigator.clipboard` / `execCommand` 只留作命令不可用时的兜底。
 */
import { invoke } from "@tauri-apps/api/core";

export type QueueClipboardMode = "copy" | "cut";

export interface QueueClipboard {
  mode: QueueClipboardMode;
  paths: string[];
}

let state: QueueClipboard | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeQueueClipboard(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getQueueClipboard(): QueueClipboard | null {
  return state;
}

export function setQueueClipboard(mode: QueueClipboardMode, paths: readonly string[]): void {
  state = paths.length ? { mode, paths: [...paths] } : null;
  emit();
}

export function clearQueueClipboard(): void {
  if (!state) return;
  state = null;
  emit();
}

/** 系统剪贴板：写路径文本。主进程命令优先，失败再退回页面侧，最后才静默降级（内部剪贴板仍然可用）。 */
export async function writePathsToClipboard(paths: readonly string[]): Promise<boolean> {
  const text = paths.join("\n");
  try {
    if (await invoke<boolean>("clipboard_write_text", { text })) return true;
  } catch {
    /* 命令不可用（浏览器里跑前端）就走下面的兜底 */
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限或安全上下文问题，走下面的兜底 */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** 从系统剪贴板文本导入路径（换行分隔）；读不到就返回空数组。 */
export async function readPathsFromClipboard(): Promise<string[]> {
  let text = "";
  try {
    text = await invoke<string>("clipboard_read_text");
  } catch {
    /* 命令不可用时退回页面侧读取（无头 / 开发直连浏览器） */
  }
  if (!text) {
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return [];
    }
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}
