/** 任务行的「配置」标记：入队时写进 job.params.__cfg（字母 + 短名 + 方法名）。 */
import type { Job } from "./api";
import { findMethod } from "../catalog";

export const CFG_TONES = 4;

export interface CfgMark {
  letter: string;
  name: string;
  tone: number;
}

export function cfgOf(job: Job): CfgMark {
  const raw = (job.params as Record<string, unknown> | undefined)?.__cfg;
  if (raw && typeof raw === "object") {
    const item = raw as { letter?: unknown; name?: unknown };
    const letter = typeof item.letter === "string" ? item.letter.slice(0, 1).toUpperCase() : "";
    if (letter) {
      const tone = Math.max(0, letter.charCodeAt(0) - 65) % CFG_TONES;
      return { letter, name: typeof item.name === "string" && item.name ? item.name : letter, tone };
    }
  }
  const title = findMethod(job.kind)?.title ?? job.kind;
  const short = title.replace(/^(添加|视频|音频|图片|转)/g, "").slice(0, 2) || title.slice(0, 2);
  return { letter: "A", name: short, tone: 0 };
}

/**
 * 这个任务出自哪个方法。视频/音频的 kind 就是方法名；图片四个方法共用 kind="image"，
 * 只能读入队时写下的 __cfg.method，老任务没有就退回 kind。
 */
export function methodOf(job: Job): string {
  const raw = (job.params as Record<string, unknown> | undefined)?.__cfg;
  if (raw && typeof raw === "object") {
    const method = (raw as { method?: unknown }).method;
    if (typeof method === "string" && method) return method;
  }
  return job.kind;
}
