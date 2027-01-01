import { createSettingsStore } from "@transmutio/settings";
import { createI18n, mergeCatalogs, baseCatalogs, type MessageCatalogs } from "@transmutio/i18n";
import type { Brightness, PaletteId, SkinId, ThemeMode } from "@transmutio/design-tokens";
import { applyTheme, higColors, isPaletteId, isSkinId, paletteColors, resolveMode } from "@transmutio/design-tokens";
import { invoke } from "@tauri-apps/api/core";
import { createNamespacedStorage } from "./storage";

export interface Settings {
  /** 明暗基调：浅色 / 深色 / 跟随系统。只管亮度，不含配色。 */
  brightness: Brightness;
  /** 配色方案：一套完整色板，和明暗可任意组合。 */
  palette: PaletteId;
  /** 皮肤：决定色值出自哪套配色。brand = 四套自有色板；hig = 默认配色（系统色系）。 */
  skin: SkinId;
  /** 紧凑模式：开启后界面间距收窄一档；与配色、明暗正交。 */
  compactMode: boolean;
  concurrency: number;
  outputDir: string;
  ffmpegPath: string;
  /** 首次引导页展示的下载源（空则用内置官方页面） */
  ffmpegSourceUrl: string;
  /** 内置下载器使用的来源 id；空 = 官方优先、失败按清单顺序回退 */
  ffmpegDownloadSource: string;
  allowGplEncoders: boolean;
  /** 队列态是否手动收起任务列表（窄窗会自动收起，与这条无关）。默认展开。 */
  taskListCollapsed: boolean;
  lastSection: string;
  /** 左栏折叠态（64px rail）；持久化，重启后保持。 */
  navCollapsed: boolean;
  /** 每个方法上次使用的预设 id（按方法粒度记忆）。 */
  lastPresetId: Record<string, string>;
  /** 输出位置模式：source = 与源文件相同目录；custom = 自定义目录。 */
  outputDirMode: "source" | "custom";
  /** 批次全部完成后的动作；shutdown 还需环境变量才真正执行。 */
  afterAction: "none" | "open-folder" | "shutdown";
  // 队列级暂停不在这里：它是运行态，真身在数据根 `queue-paused.txt`，
  // 由 api.getPaused / api.setPaused 直读直写（放进来会落进便携档与安装档共用的
  // localStorage，DT-2521）。
}

/** 中文词典：本工程的界面语言。en-US 仅保留骨架（未逐条翻译）。 */
export const zhCatalog: MessageCatalogs["zh-CN"] = {
  "app.name": "Transmutio",
  "app.tagline": "格式转换",
  "nav.video": "视频",
  "nav.audio": "音频",
  "nav.image": "图片",
  "top.search": "搜索转换方法…",
  "top.addFiles": "添加文件",
  "top.tasks": "任务中心",
  "top.settings": "设置",
  "top.theme": "切换主题",
  "action.start": "开始转换",
  "action.back": "返回",
  "action.add": "添加文件",
  "action.clearFinished": "清空已完成",
  "action.openFolder": "打开目录",
  "state.queued": "排队中",
  "state.running": "转换中",
  "state.done": "已完成",
  "state.failed": "失败",
  "state.cancelled": "已取消",
  "state.skipped": "已跳过",
  "badge.implemented": "可用",
  "badge.unimplemented": "未实现",
  "empty.tasks": "还没有任务。选择一条转换方法并添加文件即可开始。",
  "empty.files": "拖入文件，或点击「添加文件」。",
};

export const enCatalog: MessageCatalogs["en-US"] = {
  "app.name": "Transmutio",
  "app.tagline": "Media Converter",
  "nav.video": "Video",
  "nav.audio": "Audio",
  "nav.image": "Image",
  "top.search": "Search methods…",
  "top.addFiles": "Add files",
  "top.tasks": "Tasks",
  "top.settings": "Settings",
  "top.theme": "Toggle theme",
  "action.start": "Start",
  "action.back": "Back",
  "action.add": "Add files",
  "action.clearFinished": "Clear finished",
  "action.openFolder": "Open folder",
  "state.queued": "Queued",
  "state.running": "Running",
  "state.done": "Done",
  "state.failed": "Failed",
  "state.cancelled": "Cancelled",
  "state.skipped": "Skipped",
  "badge.implemented": "Ready",
  "badge.unimplemented": "Not implemented",
  "empty.tasks": "No tasks yet. Pick a method and add files to begin.",
  "empty.files": "Drop files here, or click “Add files”.",
};

export const i18n = createI18n({
  locale: "zh-CN",
  fallbackLocale: "zh-CN",
  catalogs: mergeCatalogs(baseCatalogs, { "zh-CN": zhCatalog, "en-US": enCatalog }),
});

export const settingsStore = createSettingsStore<Settings>({
  key: "settings",
  defaults: {
    brightness: "dark",
    palette: "graphite",
    skin: "hig",
    compactMode: false,
    concurrency: 4,
    outputDir: "",
    ffmpegPath: "",
    ffmpegSourceUrl: "",
    ffmpegDownloadSource: "",
    allowGplEncoders: false,
    taskListCollapsed: false,
    lastSection: "video",
    navCollapsed: false,
    lastPresetId: {},
    outputDirMode: "source",
    afterAction: "none",
  },
  storage: createNamespacedStorage(),
  version: 1,
  sanitize: (value) => {
    // 旧版本的 theme 只有 light/dark，直接升级成 brightness，避免用户偏好丢失。
    const legacyTheme = (value as unknown as { theme?: unknown }).theme;
    return {
      ...value,
      concurrency: Math.min(8, Math.max(1, Number(value.concurrency) || 4)),
      brightness:
        value.brightness === "light" || value.brightness === "dark" || value.brightness === "system"
          ? value.brightness
          : legacyTheme === "light"
            ? "light"
            : "dark",
      palette: isPaletteId(value.palette) ? value.palette : "graphite",
      // 旧版本没有 skin 字段：默认落到 hig（默认配色）。
      skin: isSkinId(value.skin) ? value.skin : "hig",
      compactMode: Boolean((value as { compactMode?: unknown }).compactMode),
    };
  },
});

/** 系统是否偏好深色；无 matchMedia（测试环境）时按深色处理。 */
export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function syncTheme(brightness: Brightness, palette: PaletteId, skin: SkinId = "brand", compactMode = false): ThemeMode {
  const mode = resolveMode(brightness, systemPrefersDark());
  applyTheme(palette, mode, undefined, skin);
  // 间距只有两档（标准 / 紧凑），只由设置里的紧凑模式决定，不跟随配色、明暗或系统主题。
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-density", compactMode ? "compact" : "normal");
  }
  // 只有 Tauri 内需要同步原生标题栏；浏览器预览与无头测试没有 __TAURI_INTERNALS__。
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return mode;
  // 标题栏跟随皮肤取色：HIG 下窗口底与顶栏同色，避免出现渐变接缝。
  const { bg, bg2 } = skin === "hig" ? higColors[mode] : paletteColors(palette, mode);
  // bg = 页面底色；bg2 = 顶栏渐变起点，用作标题栏颜色，避免内容区与标题栏出现色差线。
  // 明暗要传「设置值」而不是解析结果：「跟随系统」必须原样交给原生层去跟系统，
  // 传 light/dark 等于替系统做决定，之后系统再变就再也跟不上（U-70）。
  void invoke("set_window_chrome", { theme: brightness === "system" ? "system" : mode, bg, caption: bg2 }).catch(() => {
    /* 平台不支持标题栏配色时静默回退到 light/dark 标题栏，不影响使用 */
  });
  return mode;
}
