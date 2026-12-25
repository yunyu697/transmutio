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

/** 文件夹展开后要如实说出来的几件事（顺序即界面上的拼接顺序）。 */
export interface ExpandNotesInput {
  /** 这次展开的文件夹个数 */
  directories: number;
  /** 后端判定「到上限了」（EXPAND_MAX_FILES / EXPAND_MAX_DEPTH） */
  truncated: boolean;
  /** 展开后拿到的文件总数（去重前） */
  expanded: number;
  /** 按当前方法过滤掉的个数 */
  skipped: number;
  /** 已在清单里的个数 */
  duplicates: number;
}

/**
 * 把「从文件夹里拿到多少、丢了多少」拼成一句提示。
 *
 * 单独立成纯函数是因为它最容易被改坏又最难在机侧看出来：一条漏了，用户看到的就是
 * 「拖了文件夹，什么都没发生」。机侧只能读到拼好的那一句，缺哪条得靠这里的用例挡。
 *
 * 「文件夹里没有文件」只在真的一个文件都没展开出来时才说：同时拖了文件和一个空文件夹时
 * 说这句是假话（那个文件就在清单里）。
 */
export function expandNotes(input: ExpandNotesInput): string[] {
  const notes: string[] = [];
  if (input.directories > 0) notes.push(`来自 ${input.directories} 个文件夹`);
  if (input.truncated) notes.push(`文件过多，只展开了前 ${input.expanded} 个`);
  if (input.directories > 0 && input.expanded === 0) notes.push("文件夹里没有文件");
  if (input.skipped > 0) notes.push(`已跳过 ${input.skipped} 个不受支持的文件`);
  if (input.duplicates > 0) notes.push(`${input.duplicates} 个文件已在列表中`);
  return notes;
}
