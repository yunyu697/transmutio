/**
 * 场景表：v12 稿的中栏「场景」是方法级的预设，一组参数 + 一句人话理由。
 * 数据照稿的 `const PRESETS = [...]`（v12 稿 652–670 行）逐条落地，按方法过滤。
 *
 * 与 Rust 的 device_presets 区别：那份是「设备兼容档」（iPhone / Android / PSP / BlackBerry），
 * 给的是容器与分辨率的硬兼容组合；这里给的是「用户想干什么」——原画、微信、播客、网页图。
 * 两者不能互相冒充，中栏只显示这一份。
 *
 * 稿里的参数键（q / res / cap / fmt / br …）是稿自己的缩写，这里一律换成工程真实字段
 * （quality / resolution / bitrateKbps / format …），不做名字兼容层。
 */
export interface Scene {
  id: string;
  /** 适用的方法 id（同一个场景可被多种方法共用，例如 mp3 / aac 都是音频转码）。 */
  methodIds: string[];
  /** 任务行里的配置短名，2 个字。 */
  short: string;
  /** chips 上的名字。 */
  name: string;
  /** chips 的 title，也是给人看的理由。 */
  why: string;
  /** 写入面板参数的部分（字段名必须与面板真实参数一致）。 */
  params: Record<string, unknown>;
}

/** 配置色标：同一方法内的第 n 个场景依次取 A/B/C/D 四种色。 */
export function sceneLetter(methodId: string, sceneId: string): string {
  const list = scenesFor(methodId);
  const index = list.findIndex((scene) => scene.id === sceneId);
  return String.fromCharCode(65 + (Math.max(0, index) % 4));
}

export function sceneTone(methodId: string, sceneId: string): number {
  const list = scenesFor(methodId);
  const index = list.findIndex((scene) => scene.id === sceneId);
  return Math.max(0, index) % 4;
}

export function scenesFor(methodId: string): Scene[] {
  return SCENES.filter((scene) => scene.methodIds.includes(methodId));
}

export function sceneById(id: string): Scene | null {
  return SCENES.find((scene) => scene.id === id) ?? null;
}

/** 用户自己存的场景（稿的「＋」），按方法隔离持久化在 localStorage。 */
export function loadCustomScenes(methodId: string): Scene[] {
  try {
    const raw = localStorage.getItem(`transmutio:scenes:${methodId}`);
    const parsed = raw ? (JSON.parse(raw) as Scene[]) : [];
    return Array.isArray(parsed) ? parsed.filter((scene) => scene && scene.id && scene.name) : [];
  } catch {
    return [];
  }
}

export function saveCustomScenes(methodId: string, list: Scene[]) {
  try {
    localStorage.setItem(`transmutio:scenes:${methodId}`, JSON.stringify(list));
  } catch {
    // 存不进去（配额满 / 隐私模式）就当本次生效，不打断入队。
  }
}

/** 自建预设名的长度上限：chip 一行放得下 12 个字（内置最长的「统一 1080p 补黑边」正好 12）。 */
export const SCENE_NAME_MAX = 12;

/**
 * 改名前的校验：空名、超长、与同方法的其它预设重名一律拒。
 * 重名必须拒——否则两个 chip 长得一模一样，套用哪一个全凭运气。
 * 返回 null 表示可以改。
 */
export function sceneNameError(name: string, others: Scene[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "名字不能为空";
  if ([...trimmed].length > SCENE_NAME_MAX) return `最多 ${SCENE_NAME_MAX} 个字`;
  if (others.some((scene) => scene.name === trimmed)) return `已有同名预设「${trimmed}」`;
  return null;
}

/**
 * 改名：只动名字（short 是任务行里的配置色标字母，由面板自己算），params 一个字都不碰，
 * 所以改完名字仍是同一套参数，不会因为你重命名而变成「手动」。
 *
 * `others` 要传「本方法的全部预设」（内置 + 自建），否则内置已占用的名字拦不住，
 * 面板里会出现两个一模一样的 chip。
 */
export function renameSceneInList(
  list: Scene[],
  id: string,
  raw: string,
  others: Scene[] = list,
): { list: Scene[]; name: string; error: null } | { list: null; name: null; error: string } {
  const name = raw.trim();
  const taken = others.filter((scene) => scene.id !== id);
  const error = sceneNameError(name, taken);
  if (error) return { list: null, name: null, error };
  return { list: list.map((scene) => (scene.id === id ? { ...scene, name } : scene)), name, error: null };
}

/** 改名并落盘：校验不过就什么都不写，成功才覆盖该方法的自建预设。 */
export function renameCustomScene(key: string, list: Scene[], id: string, raw: string, others: Scene[] = list) {
  const res = renameSceneInList(list, id, raw, others);
  if (!res.list) return res;
  saveCustomScenes(key, res.list);
  return res;
}

export const SCENES: Scene[] = [
  // ---- 视频压缩：只想小一点 / 发微信 / 长期归档 ----
  {
    id: "orig",
    methodIds: ["video-compress"],
    short: "原画",
    name: "保画质分享",
    why: "只想小一点，画质别动",
    params: { codec: "h264", rateMode: "quality", quality: 20, resolution: "source" },
  },
  {
    id: "wx",
    methodIds: ["video-compress"],
    short: "微信",
    name: "微信发送",
    why: "压到 25MB 内、720p，微信直接发",
    params: { codec: "h264", rateMode: "quality", quality: 23, resolution: "720" },
  },
  {
    id: "arch",
    methodIds: ["video-compress"],
    short: "归档",
    name: "归档省空间",
    why: "长期存档，体积优先，能播就行",
    params: { codec: "hevc", rateMode: "quality", quality: 28, resolution: "1080" },
  },
  // ---- 视频转码（工程里是 video-mp4）：分发 / 网页嵌入 ----
  {
    id: "dist",
    methodIds: ["video-mp4"],
    short: "分发",
    name: "通用分发",
    why: "任何设备都能播的 MP4",
    params: { container: "mp4", codec: "h264", rateMode: "quality", quality: 20 },
  },
  {
    id: "webm",
    methodIds: ["video-mp4"],
    short: "网页",
    name: "网页嵌入",
    why: "放官网或落地页，浏览器直接播",
    params: { container: "webm", codec: "vp9", rateMode: "quality", quality: 23 },
  },
  // ---- 画面裁剪：竖屏 ----
  {
    id: "vert",
    methodIds: ["video-crop"],
    short: "竖版",
    name: "竖版 9:16",
    why: "裁成竖屏；裁完仍需再压一次",
    params: { crop: "9:16", cropMode: "ratio" },
  },
  // ---- 视频合并：同参直拼（面板字段 mode=copy 即流复制不重编码）----
  {
    id: "concat",
    methodIds: ["video-merge"],
    short: "直拼",
    name: "同参直拼",
    why: "参数一致时秒拼，不重编码",
    params: { mode: "copy" },
  },
  // ---- 音频转码：上架 / 归档 / 转写 ----
  {
    id: "podcast",
    methodIds: ["audio-aac"],
    short: "播客",
    name: "播客上架",
    why: "各平台都收的格式与码率",
    params: { format: "mp3", bitrateKbps: 192, rateMode: "bitrate", sampleRate: "source" },
  },
  {
    id: "lossless",
    methodIds: ["audio-aac"],
    short: "无损",
    name: "无损归档",
    why: "母带归档，不再二次有损",
    params: { format: "flac", rateMode: "source", sampleRate: "source" },
  },
  {
    id: "asr",
    methodIds: ["audio-aac"],
    short: "转写",
    name: "语音转写",
    why: "给转写工具，文件小、单声道够用",
    params: { format: "mp3", bitrateKbps: 128, rateMode: "bitrate", channels: "mono" },
  },
  // ---- 图片：配图 / 统一长边 / 头像与竖图 ----
  {
    id: "webimg",
    methodIds: ["image-compress"],
    short: "网页图",
    name: "网页配图",
    why: "文章配图，WebP 且保留细节",
    params: {
      format: "webp",
      quality: 90,
      compress: { mode: "target", targetMode: "absolute", targetKb: 2048 },
    },
  },
  {
    id: "edge1920",
    methodIds: ["image-resize"],
    short: "1920",
    name: "长边 1920",
    why: "统一长边，不放大劣化",
    params: { maxEdge: 1920 },
  },
  {
    id: "avatar",
    methodIds: ["image-crop"],
    short: "头像",
    name: "头像 1:1",
    why: "社交头像，居中裁成方图",
    params: { cropMode: "ratio", cropRatio: "1:1" },
  },
  {
    id: "imgvert",
    methodIds: ["image-crop"],
    short: "竖图",
    name: "竖版 9:16",
    why: "朋友圈与竖屏封面",
    params: { cropMode: "ratio", cropRatio: "9:16" },
  },
  // ---- 图片序列转视频：一条「原尺寸直出」，一条「统一 1080p 补黑边」。
  //      这一屏以前是 0 个内置预设，右栏只剩「无预设 · 直接调参数」，像是功能缺了半边。----
  {
    id: "seqKeep",
    methodIds: ["image-seq-video"],
    short: "原尺寸",
    name: "按首帧定尺寸",
    why: "序列图本来就同尺寸，直接 24fps 直出，不缩放",
    params: { fps: 24, sizeMode: "first", fit: "pad", encoder: "auto", quality: 20 },
  },
  {
    id: "seq1080",
    methodIds: ["image-seq-video"],
    short: "1080p",
    name: "统一 1080p 补黑边",
    why: "尺寸不一的截图拼成一条片子，先统一画幅再压",
    params: { fps: 24, sizeMode: "fixed", width: 1920, height: 1080, fit: "pad", encoder: "auto", quality: 23 },
  },
  // ---- 动图 / 试听：走独立面板（GifPanel / ImagePanel 的 gif 分支 / AudioTrim），数据先备好 ----
  {
    id: "meme",
    methodIds: ["video-gif"],
    short: "表情",
    name: "表情包",
    why: "短片段、窄一点，发聊天窗口",
    params: { fps: 15, width: 480 },
  },
  {
    id: "imggif",
    methodIds: ["image-gif"],
    short: "动图",
    name: "网页动图",
    why: "多图合成，0.2 秒一帧",
    params: { fps: 5, maxWidth: 480, loopCount: 0 },
  },
  {
    id: "clip30",
    methodIds: ["audio-trim"],
    short: "试听",
    name: "试听 30 秒",
    why: "截前 30 秒做样音",
    params: { startSec: 0, endSec: 30, format: "mp3", bitrateKbps: 128 },
  },
  // ---- 音频合并 / 混音：两个面板共用 AudioOutputParams（只有输出规格与响度），
  //      没有「直接拼接」开关——合并必逐路统一采样率与声道后 concat，所以场景只落在输出档。----
  {
    id: "mrgTalk",
    methodIds: ["audio-merge"],
    short: "有声",
    name: "有声书合辑",
    why: "几段录音电平不一，合并后统一响度",
    params: { format: "mp3", bitrateKbps: 192, rateMode: "bitrate", normalize: true },
  },
  {
    id: "mrgMaster",
    methodIds: ["audio-merge"],
    short: "母带",
    name: "无损母带",
    why: "各段本来就无损，合并不再二次有损",
    params: { format: "flac", rateMode: "source", normalize: false },
  },
  {
    id: "mixPod",
    methodIds: ["audio-mix"],
    short: "播客",
    name: "播客对谈",
    why: "人声与垫乐混成一轨，按片上架码率",
    params: { format: "mp3", bitrateKbps: 192, rateMode: "bitrate", normalize: true },
  },
  {
    id: "mixMaster",
    methodIds: ["audio-mix"],
    short: "母带",
    name: "混音母带",
    why: "留无损，后面还要再剪一刀",
    params: { format: "flac", rateMode: "source", normalize: false },
  },
  // ---- 变速 / 变调：默认取 1.5× —— 1× 的预览是「3:12 → 3:12」，等于没画。----
  {
    id: "spdFast",
    methodIds: ["audio-speed"],
    short: "快剪",
    name: "1.5× 快剪",
    why: "听感还清楚，时长直接砍掉三分之一",
    params: { speed: 1.5, keepPitch: true, format: "mp3", bitrateKbps: 192 },
  },
  {
    id: "spdSlow",
    methodIds: ["audio-speed"],
    short: "放慢",
    name: "0.75× 放慢",
    why: "跟读、逐句校对用",
    params: { speed: 0.75, keepPitch: true, format: "mp3", bitrateKbps: 192 },
  },
  // ---- 音量标准化：后端是 EBU R128 的开关（布尔），目标值固定 -16 LUFS（args.rs 注释写死），
  //      所以场景只分「归一到 -16」与「相对增益」，不做一个界面上不存在的目标值旋钮。----
  {
    id: "volLoud",
    methodIds: ["audio-volume"],
    short: "对齐",
    name: "-16 LUFS 上架",
    why: "平台通用的播出响度，后端按 EBU R128 归到 -16 LUFS",
    params: { normalize: true, format: "mp3", bitrateKbps: 192 },
  },
  {
    id: "volBoost",
    methodIds: ["audio-volume"],
    short: "增益",
    name: "轻度提升 +6 dB",
    why: "录音偏小，抬一点但不动响度归一",
    params: { normalize: false, volume: { enabled: true, gainDb: 6, mute: false }, format: "mp3", bitrateKbps: 192 },
  },
];
