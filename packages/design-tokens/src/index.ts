/**
 * @transmutio/design-tokens
 * 共享设计令牌：颜色 / 字号 / 圆角 / 间距 / 尺寸。
 * 只依赖数据与纯函数，不依赖 UI 框架，便于后续被其它工程直接复用。
 */

export type ThemeMode = "dark" | "light";
/** 明暗偏好：「跟随系统」在运行时解析成 ThemeMode，只决定亮度基调。 */
export type Brightness = ThemeMode | "system";
export type PaletteId = "graphite" | "ocean" | "amber" | "forest";
/**
 * 皮肤：与「明暗」「配色」正交的第三条轴，决定数值出自哪套官方规范。
 * brand = 项目自有配色（四色板）；hig = Apple HIG，数值取自官方 macOS UI Kit。
 */
export type SkinId = "brand" | "hig";

export interface ColorTokens {
  bg: string;
  bg2: string;
  surf: string;
  surf2: string;
  surf3: string;
  line: string;
  lineStrong: string;
  fg: string;
  fg2: string;
  fg3: string;
  accent: string;
  accentSoft: string;
  accent2: string;
  /**
   * 强调底上的文字色。深色基调的强调色是亮色（#F0AE55 之类），白字只有 1.9:1，
   * 必须压深墨；浅色基调的强调色够深，白字才达标。所以这一项必须随配色 × 明暗各自给，
   * 不能像以前那样在 CSS 里写死 #fff / #04110f。
   */
  onAccent: string;
  ok: string;
  warn: string;
  danger: string;
  shadow: string;
}

export const darkColors: ColorTokens = {
  bg: "#0A0E14",
  bg2: "#0D131B",
  surf: "#121A24",
  surf2: "#17212D",
  surf3: "#1E2937",
  line: "#233040",
  lineStrong: "#2E3D50",
  fg: "#E9EFF8",
  fg2: "#A7B4C6",
  fg3: "#8393AC",
  accent: "#2ED3B7",
  accentSoft: "rgba(46,211,183,0.14)",
  accent2: "#4F8CFF",
  onAccent: "#04110F",
  ok: "#3DDC97",
  warn: "#F5A524",
  danger: "#F0546A",
  shadow: "0 18px 44px rgba(0,0,0,0.45)",
};

export const lightColors: ColorTokens = {
  bg: "#EDF1F6",
  bg2: "#F6F8FB",
  surf: "#FFFFFF",
  surf2: "#F2F6FA",
  surf3: "#E3EAF3",
  line: "#D9E3EF",
  lineStrong: "#C4D2E3",
  fg: "#15202B",
  fg2: "#4A5A6E",
  fg3: "#58687C",
  accent: "#0A8571",
  accentSoft: "rgba(10,133,113,0.12)",
  accent2: "#2E6FE0",
  onAccent: "#FFFFFF",
  ok: "#0F7F59",
  warn: "#96600A",
  danger: "#D22F4A",
  shadow: "0 14px 34px rgba(20,40,70,0.12)",
};

/** 与上一轮设计稿保持一致的字号阶梯（px）。 */
export const typography = {
  fontFamily: '"Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
  monoFamily: '"JetBrains Mono", "Cascadia Mono", "Consolas", monospace',
  size: { display: 20, title: 14, body: 12.5, caption: 11, micro: 10 },
  weight: { regular: 400, medium: 500, semibold: 600, bold: 700 },
  lineHeight: { tight: 1.25, normal: 1.5 },
} as const;

export const radius = { control: 8, card: 14, window: 20, pill: 999 } as const;

export const spacing = { grid: 4, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const layout = {
  topBar: 58,
  sideNav: 236,
  taskCenter: 352,
  inspector: 402,
  statusBar: 30,
} as const;

export interface ThemeDefinition {
  mode: ThemeMode;
  colors: ColorTokens;
}

/** 默认配色（石墨）。 */
export const themes: Record<ThemeMode, ThemeDefinition> = {
  dark: { mode: "dark", colors: darkColors },
  light: { mode: "light", colors: lightColors },
};

export interface PaletteDefinition {
  id: PaletteId;
  /** 展示名：能看出气质差异，不做「主题 1/2/3」。 */
  name: string;
  hint: string;
  dark: ColorTokens;
  light: ColorTokens;
}

/**
 * 四套完整色板：背景、表面、边框、主次文字、强调色、状态色、悬停/选中用的 soft 色一起换。
 * 每一套都同时提供浅色与深色两份，明暗偏好与配色方案可任意组合。
 */
export const palettes: Record<PaletteId, PaletteDefinition> = {
  graphite: {
    id: "graphite",
    name: "石墨",
    hint: "冷灰中性 · 青绿强调",
    dark: darkColors,
    light: lightColors,
  },
  ocean: {
    id: "ocean",
    name: "深海",
    hint: "蓝调沉着 · 冷光强调",
    dark: {
      bg: "#070F1C",
      bg2: "#0B1626",
      surf: "#101D31",
      surf2: "#152540",
      surf3: "#1B2E4C",
      line: "#22375A",
      lineStrong: "#2D4671",
      fg: "#E6EEFB",
      fg2: "#A9BCDA",
      fg3: "#8699BA",
      accent: "#5AA6FF",
      accentSoft: "rgba(90,166,255,0.16)",
      accent2: "#59E0C6",
      onAccent: "#04101F",
      ok: "#4BD6A0",
      warn: "#F2AE45",
      danger: "#F2687E",
      shadow: "0 18px 44px rgba(2,10,26,0.55)",
    },
    light: {
      bg: "#E9F1FB",
      bg2: "#F4F8FF",
      surf: "#FFFFFF",
      surf2: "#EDF3FC",
      surf3: "#DCE7F7",
      line: "#D2E0F2",
      lineStrong: "#B4C8E4",
      fg: "#0F1E33",
      fg2: "#3E5677",
      fg3: "#506583",
      accent: "#1A64CC",
      accentSoft: "rgba(26,100,204,0.12)",
      accent2: "#0B8D7B",
      onAccent: "#FFFFFF",
      ok: "#12865C",
      warn: "#8F5600",
      danger: "#BE2A46",
      shadow: "0 14px 34px rgba(18,52,96,0.14)",
    },
  },
  amber: {
    id: "amber",
    name: "暖砂",
    hint: "米纸暖调 · 琥珀强调",
    dark: {
      bg: "#14100C",
      bg2: "#1A1510",
      surf: "#221B13",
      surf2: "#2A2119",
      surf3: "#33281E",
      line: "#3F3225",
      lineStrong: "#54422F",
      fg: "#F7EEE2",
      fg2: "#CDBBA6",
      fg3: "#A5917B",
      accent: "#F0AE55",
      accentSoft: "rgba(240,174,85,0.16)",
      accent2: "#8FB4D8",
      onAccent: "#1A1206",
      ok: "#6CC48F",
      warn: "#F0B44F",
      danger: "#EE7568",
      shadow: "0 18px 44px rgba(12,8,4,0.5)",
    },
    light: {
      bg: "#F7F1E8",
      bg2: "#FCF8F1",
      surf: "#FFFFFF",
      surf2: "#F6EEE1",
      surf3: "#EDE1D0",
      line: "#E3D5C2",
      lineStrong: "#CBB89E",
      fg: "#2A2118",
      fg2: "#584634",
      fg3: "#755E49",
      accent: "#9C5B06",
      accentSoft: "rgba(156,91,6,0.12)",
      accent2: "#2A6AA3",
      onAccent: "#FFFFFF",
      ok: "#186E45",
      warn: "#815100",
      danger: "#B0332C",
      shadow: "0 14px 34px rgba(70,50,20,0.14)",
    },
  },
  forest: {
    id: "forest",
    name: "苔原",
    hint: "绿灰低饱和 · 薄荷强调",
    dark: {
      bg: "#0A1210",
      bg2: "#0E1815",
      surf: "#13201C",
      surf2: "#182A24",
      surf3: "#1E332C",
      line: "#284237",
      lineStrong: "#345548",
      fg: "#E7F2ED",
      fg2: "#ABC5BA",
      fg3: "#889F91",
      accent: "#4BD79C",
      accentSoft: "rgba(75,215,156,0.15)",
      accent2: "#83C2FF",
      onAccent: "#04120C",
      ok: "#4BD79C",
      warn: "#EFB055",
      danger: "#F0707A",
      shadow: "0 18px 44px rgba(4,14,10,0.5)",
    },
    light: {
      bg: "#ECF3EE",
      bg2: "#F5FAF6",
      surf: "#FFFFFF",
      surf2: "#EEF6F1",
      surf3: "#DFEBE3",
      line: "#D2E1D7",
      lineStrong: "#B6CCBE",
      fg: "#14261D",
      fg2: "#3C5949",
      fg3: "#526B5D",
      accent: "#0C8159",
      accentSoft: "rgba(12,129,89,0.12)",
      accent2: "#2A69A8",
      onAccent: "#FFFFFF",
      ok: "#0F724C",
      warn: "#8C5A00",
      danger: "#B42B44",
      shadow: "0 14px 34px rgba(16,54,36,0.14)",
    },
  },
};

/**
 * HIG 皮肤色值。逐项来源见 design-system/tools/hig-metrics/hig-spec.json，
 * 括号内标注取值出处，未标注 = custom（kit 未覆盖，按 §8 记为偏离）。
 * kit：Apple macOS 27 Design Resources（hig-macos，2026-03 版）。
 */
export const higColors: Record<ThemeMode, ColorTokens> = {
  light: {
    bg: "#F6F6F6", // custom：kit 只给窗口底 #FFFFFF，内容区底色无出处
    bg2: "#F6F6F6", // custom：顶栏与内容区同色，HIG 标题栏不使用渐变
    surf: "#FFFFFF", // kit Window Backgrounds/Light
    surf2: "#F6F6F6", // custom：侧栏底
    surf3: "#DCDCDC", // custom：控件填充（近似 Fills/Light/2，kit 为 0.08 白/黑叠加）
    line: "rgba(0,0,0,0.10)", // kit Fills/Light/1 Primary
    lineStrong: "rgba(60,60,67,0.29)", // kit Separators/Light
    fg: "rgba(0,0,0,0.85)", // kit Labels/Light/1
    fg2: "rgba(0,0,0,0.50)", // kit Labels/Light/2
    fg3: "rgba(0,0,0,0.25)", // kit Labels/Light/3
    accent: "#007AFF", // custom：kit 无 accent swatch，取系统蓝
    accentSoft: "rgba(0,122,255,0.12)", // custom：选中弱底，取 HIG 蓝 12%（kit 无对应 swatch）
    accent2: "#0064E1", // custom：选中实底
    onAccent: "#FFFFFF", // kit 填充按钮上的白字；底用 accent2（白/系统蓝只有 4.02:1，达不到 AA）
    ok: "#34C759", // kit System Colors/Light/4 Green
    warn: "#FF8D28", // kit System Colors/Light/2 Orange
    danger: "#FF383C", // kit System Colors/Light/1 Red
    shadow: "0 4px 16px rgba(0,0,0,0.12), 0 0 0 0.5px rgba(0,0,0,0.08)", // custom
  },
  dark: {
    bg: "#1E1E1E", // kit Window Backgrounds/Dark
    bg2: "#1E1E1E",
    surf: "#1E1E1E",
    surf2: "#282828", // custom
    surf3: "#464646", // custom
    line: "rgba(255,255,255,0.10)", // kit Fills/Dark/1 Primary
    lineStrong: "rgba(255,255,255,0.14)", // custom：kit 无暗色 Separators
    fg: "#FFFFFF", // kit Labels/Dark/1
    fg2: "rgba(255,255,255,0.55)", // kit Labels/Dark/2
    fg3: "rgba(255,255,255,0.25)", // kit Labels/Dark/3
    accent: "#007AFF", // custom
    accentSoft: "rgba(0,122,255,0.22)", // custom：暗色下蓝 22%，保证选中行可辨
    accent2: "#0059D1", // custom
    onAccent: "#FFFFFF", // kit 填充按钮白字；底用 accent2（白/系统蓝 3.6:1，不达 AA）
    ok: "#30D158", // kit System Colors/Dark/4 Green
    warn: "#FF9230", // kit System Colors/Dark/2 Orange
    danger: "#FF4245", // kit System Colors/Dark/1 Red
    shadow: "0 8px 26px rgba(0,0,0,0.55), 0 0 0 0.5px rgba(255,255,255,0.10)", // custom
  },
};

export const paletteIds = Object.keys(palettes) as PaletteId[];
export const skinIds: SkinId[] = ["brand", "hig"];

export function isSkinId(value: unknown): value is SkinId {
  return value === "brand" || value === "hig";
}

export function isPaletteId(value: unknown): value is PaletteId {
  return typeof value === "string" && value in palettes;
}

/** 「跟随系统」在这里落地：只影响亮度，配色方案保持用户所选。 */
export function resolveMode(brightness: Brightness, systemPrefersDark: boolean): ThemeMode {
  if (brightness === "system") return systemPrefersDark ? "dark" : "light";
  return brightness;
}

export function paletteColors(palette: PaletteId, mode: ThemeMode): ColorTokens {
  return palettes[palette][mode];
}

const CSS_VAR_MAP: Array<[keyof ColorTokens, string]> = [
  ["bg", "--ff-bg"],
  ["bg2", "--ff-bg2"],
  ["surf", "--ff-surf"],
  ["surf2", "--ff-surf2"],
  ["surf3", "--ff-surf3"],
  ["line", "--ff-line"],
  ["lineStrong", "--ff-line-strong"],
  ["fg", "--ff-fg"],
  ["fg2", "--ff-fg2"],
  ["fg3", "--ff-fg3"],
  ["accent", "--ff-accent"],
  ["accentSoft", "--ff-accent-soft"],
  ["accent2", "--ff-accent2"],
  ["onAccent", "--ff-on-accent"],
  ["ok", "--ff-ok"],
  ["warn", "--ff-warn"],
  ["danger", "--ff-danger"],
  ["shadow", "--ff-shadow"],
];

/** 一组色值 → CSS 变量声明文本。 */
export function colorsToCss(colors: ColorTokens): string {
  return CSS_VAR_MAP.map(([key, cssVar]) => `${cssVar}: ${colors[key]};`).join("\n");
}

/** 输出 CSS 变量声明文本，宿主工程可直接注入 :root。 */
export function themeToCss(mode: ThemeMode, palette: PaletteId = "graphite"): string {
  const colors = paletteColors(palette, mode);
  const lines = [colorsToCss(colors)];
  lines.push(`--ff-font: ${typography.fontFamily};`);
  lines.push(`--ff-font-mono: ${typography.monoFamily};`);
  return lines.join("\n");
}

/**
 * 全部配色的 CSS：亮度由 [data-theme] 决定，色板由 [data-palette] 决定，两者正交。
 * 深色是默认（html 规则），浅色覆盖在 [data-theme="light"]；每套配色再各自覆盖，
 * 组合选择器优先级更高，保证「深色 + 任意配色」与「浅色 + 任意配色」都成立。
 * 皮肤（[data-skin]）最后输出，优先级高于配色：选了 HIG 时配色让位，只保留明暗。
 */
export function allThemeCss(): string {
  const parts = [`html{${themeToCss("dark", "graphite")}}`, `html[data-theme="light"]{${themeToCss("light", "graphite")}}`];
  for (const id of paletteIds) {
    if (id === "graphite") continue;
    parts.push(`html[data-palette="${id}"]{${themeToCss("dark", id)}}`);
    parts.push(`html[data-palette="${id}"][data-theme="light"]{${themeToCss("light", id)}}`);
  }
  parts.push(`html[data-skin="hig"]{${colorsToCss(higColors.dark)}}`);
  parts.push(`html[data-skin="hig"][data-theme="light"]{${colorsToCss(higColors.light)}}`);
  return parts.join("\n");
}

/** 运行时切换：亮度写 data-theme，配色写 data-palette，皮肤写 data-skin，样式全部由 CSS 变量接管。 */
export function applyTheme(palette: PaletteId, mode: ThemeMode, root?: HTMLElement, skin: SkinId = "brand"): void {
  const el = root ?? (typeof document !== "undefined" ? document.documentElement : undefined);
  if (!el) return;
  el.setAttribute("data-theme", mode);
  el.setAttribute("data-palette", palette);
  el.setAttribute("data-skin", skin);
  el.style.colorScheme = mode === "dark" ? "dark" : "light";
}

export function formatBytes(bytes: number, fractionDigits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : fractionDigits)} ${units[idx]}`;
}

/**
 * 时间码（U-88）：全站唯一实现。整秒读数四舍五入，`tenths` 时保留一位小数。
 * 不足一小时 `1:05`，超过 `1:02:03`；带小数时小数位固定一位、秒位补零到两位（`0:00.4`）。
 * 只有「不知道时长」（null / 非数 / 负数）才给 `—`；0 秒写 `0:00`，不冒充未知。
 */
export function formatDuration(seconds?: number | null, tenths = false): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const scale = tenths ? 10 : 1;
  const total = Math.round(seconds * scale);
  const h = Math.floor(total / (3600 * scale));
  const m = Math.floor((total % (3600 * scale)) / (60 * scale));
  const s = total % (60 * scale);
  const pad = (n: number) => String(n).padStart(2, "0");
  const sec = tenths ? `${pad(Math.floor(s / 10))}.${s % 10}` : pad(s);
  return h > 0 ? `${h}:${pad(m)}:${sec}` : `${m}:${sec}`;
}

export function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}
