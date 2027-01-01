/**
 * 右键表面登记表（U-34）。
 *
 * 主区与参数栏的右键菜单不能用 DOM 去「点那个按钮」——菜单项必须是真动作。
 * 所以由真正持有状态的两个地方登记自己：`useMediaFiles` 登记文件动作、
 * `PresetBlock` 登记预设动作；App 只负责在 `.mid` 上接住右键并把两套动作渲染成菜单。
 *
 * 同一时刻只有一个方法面板挂载，所以按「种类」存一份就够；用 provider 函数而不是快照，
 * 保证菜单打开那一刻读到的是最新参数（文件数、排序、当前预设都会变）。
 */
export interface FilesSurface {
  count: number;
  pick: () => void;
  clear: () => void;
  sort: { key: string; dir: string } | null;
  sortBy: (key: string, dir: string) => void;
  restore: () => void;
  /** 没有文件表格、只有预览台的面板（如混流双清单）传 false：右键菜单不渲染排序两项。 */
  sortable?: boolean;
}

export interface ScenesSurface {
  /** 当前生效的预设名；null = 手动（没有预设被选中）。 */
  activeName: string | null;
  /** 当前预设有几条、其中自建几条。 */
  total: number;
  custom: number;
  save: () => void;
  /** 仅当当前生效的是自建预设时给，用于「重命名当前预设」。 */
  renameActive?: () => void;
  /** 仅当当前生效的是自建预设时给，用于「删除当前预设」。 */
  removeActive?: () => void;
}

type Kind = "files" | "scenes";

const providers: { files: (() => FilesSurface) | null; scenes: (() => ScenesSurface) | null } = {
  files: null,
  scenes: null,
};

export function registerSurface<K extends Kind>(kind: K, provider: () => K extends "files" ? FilesSurface : ScenesSurface) {
  providers[kind] = provider as never;
  return () => {
    // 只清掉自己那一份：新面板先挂载再让旧面板卸载时，不能把新的抹掉。
    if (providers[kind] === (provider as never)) providers[kind] = null;
  };
}

export function filesSurface(): FilesSurface | null {
  return providers.files ? providers.files() : null;
}

export function scenesSurface(): ScenesSurface | null {
  return providers.scenes ? providers.scenes() : null;
}
