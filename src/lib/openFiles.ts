/**
 * 从外部送进来的文件（命令行、资源管理器「发送到」、第二个实例转交）按扩展名判类型，
 * 决定该落到哪个方法。只做「这是视频/音频/图片」的判断，不猜具体要转成什么。
 */

export type OpenKind = "video" | "audio" | "image";

const EXTENSIONS: Record<OpenKind, string[]> = {
  video: ["mp4", "mkv", "mov", "avi", "webm", "flv", "wmv", "m4v", "ts", "mpg", "mpeg", "3gp"],
  audio: ["mp3", "aac", "m4a", "wav", "flac", "ogg", "opus", "wma", "amr"],
  image: ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "gif", "avif"],
};

/** 每种类型默认进哪个方法：只挑「放进来就能用」的那个，不替用户选参数。 */
export const PRIMARY_METHOD: Record<OpenKind, string> = {
  video: "video-mp4",
  audio: "audio-aac",
  image: "image-convert",
};

export function kindOfPath(path: string): OpenKind | null {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  for (const kind of Object.keys(EXTENSIONS) as OpenKind[]) {
    if (EXTENSIONS[kind].includes(ext)) return kind;
  }
  return null;
}

/**
 * 一批文件的类型：多数票，平票取先出现的那个。
 * 混装时只把主类型的文件交给面板，剩下的一律走「已跳过 N 个」的既有提示。
 */
export function dominantKind(paths: string[]): OpenKind | null {
  const counts: Record<OpenKind, number> = { video: 0, audio: 0, image: 0 };
  const firstSeen: OpenKind[] = [];
  for (const path of paths) {
    const kind = kindOfPath(path);
    if (!kind) continue;
    counts[kind] += 1;
    if (!firstSeen.includes(kind)) firstSeen.push(kind);
  }
  let best: OpenKind | null = null;
  let bestCount = 0;
  for (const kind of firstSeen) {
    if (counts[kind] > bestCount) {
      best = kind;
      bestCount = counts[kind];
    }
  }
  return best;
}

/** 只留主类型的文件（其余交给既有跳过提示，不在两处各说一遍）。 */
export function filterByKind(paths: string[], kind: OpenKind): string[] {
  return paths.filter((path) => kindOfPath(path) === kind);
}
