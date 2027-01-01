/**
 * 外部拖入的路由表。
 *
 * 系统拖放事件在窗口级只发生一次，但一个面板里可能同时挂载多个文件列表
 * （音频面板 3 个、高级面板 5 个）。这里用一个模块级注册表把「一次 drop」
 * 按坐标路由到命中的那个列表，避免每个 useMediaFiles 各订阅一次、把同一批
 * 文件同时塞进多个列表。
 *
 * 三层概念：
 *   - controller：面板里的一个文件队列（由 useMediaFiles 注册），负责真正 addPaths；
 *   - layer：一个挂载中的 FileTable（由视图注册），提供「客户端坐标 → 插入下标」；
 *   - 默认 controller：最早注册的那个，任何 layer 都没命中时兜底（等同于追加到末尾）。
 */

export type DropPoint = { x: number; y: number };

/** 文件夹展开结果（与 `api.expandDirs` 同形）：路由层先展开一次，再按类型分拣。 */
export interface DropExpandedPaths {
  files: string[];
  directories: number;
  truncated: boolean;
}

export type DropExpander = (paths: string[]) => Promise<DropExpandedPaths>;

export type DropController = {
  id: string;
  addPaths: (paths: string[], at?: number, pre?: DropExpandedPaths) => void | Promise<void>;
  /**
   * 这个队列认哪些扩展名（小写、不带点）。同一面板同时挂多个队列、又没有列表视图
   * 命中拖放坐标时（如混流的视频清单 + 音频清单），按扩展名把文件分给对应队列。
   * 不声明则保持旧规则：整批交给最早注册的默认队列。
   */
  extensions?: string[];
};

export type DropLayer = {
  id: string;
  controllerId: string;
  /** 命中返回插入下标；不在该列表范围内返回 null。 */
  hitTest: (clientX: number, clientY: number) => number | null;
};

const controllers: DropController[] = [];
const layers: DropLayer[] = [];

/** 注册一个文件队列；同 id 重复注册只更新，不打乱「默认 controller」的顺序。 */
export function registerDropController(controller: DropController): () => void {
  const index = controllers.findIndex((item) => item.id === controller.id);
  if (index >= 0) controllers[index] = { ...controllers[index], ...controller };
  else controllers.push(controller);
  return () => {
    const at = controllers.findIndex((item) => item.id === controller.id);
    if (at >= 0) controllers.splice(at, 1);
  };
}

/** 注册一个挂载中的列表视图；后注册的在上层，命中测试优先使用它。 */
export function registerDropLayer(layer: DropLayer): () => void {
  const index = layers.findIndex((item) => item.id === layer.id);
  if (index >= 0) layers[index] = layer;
  else layers.push(layer);
  return () => {
    const at = layers.findIndex((item) => item.id === layer.id);
    if (at >= 0) layers.splice(at, 1);
  };
}

/** 命中的 controller + 插入下标；下标为 null 表示追加到末尾。 */
export function resolveDropTarget(
  point: DropPoint | null,
): { controller: DropController; index: number | null } | null {
  if (!controllers.length) return null;
  if (point) {
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const layer = layers[i];
      const index = layer.hitTest(point.x, point.y);
      if (index == null) continue;
      const controller = controllers.find((item) => item.id === layer.controllerId);
      if (controller) return { controller, index };
    }
  }
  return { controller: controllers[0], index: null };
}

/** 扩展名（小写、不带点）；没有扩展名（含文件夹）返回空串。 */
export function dropExtOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/**
 * 没有命中任何列表视图时，把一次拖放的文件分批交给各队列：
 *   - 只有一个队列，或没有任何队列声明 extensions：整批给最早注册的默认队列（旧行为）；
 *   - 多个队列且声明了 extensions：按扩展名分拣，谁认哪类就给谁；
 *     谁都不认的文件（含文件夹）并进第一个队列，让它照旧报「已跳过」。
 */
export function partitionDropPaths(
  paths: string[],
  controllers: DropController[],
): { controller: DropController; paths: string[] }[] {
  if (!controllers.length) return [];
  if (controllers.length === 1 || !controllers.some((item) => item.extensions?.length)) {
    return [{ controller: controllers[0], paths }];
  }
  const buckets: string[][] = controllers.map(() => []);
  for (const path of paths) {
    const ext = dropExtOf(path);
    const matched: number[] = [];
    if (ext) {
      controllers.forEach((controller, index) => {
        if (controller.extensions?.includes(ext)) matched.push(index);
      });
    }
    if (matched.length) matched.forEach((index) => buckets[index].push(path));
    else buckets[0].push(path);
  }
  return controllers
    .map((controller, index) => ({ controller, paths: buckets[index] }))
    .filter((batch) => batch.paths.length > 0);
}

/** 把一次系统拖放投递给命中的队列；没有任何队列时返回 false。 */
export async function routeDrop(
  paths: string[],
  point: DropPoint | null,
  expand?: DropExpander,
): Promise<boolean> {
  if (!controllers.length) return false;
  if (point) {
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const layer = layers[i];
      const index = layer.hitTest(point.x, point.y);
      if (index == null) continue;
      const controller = controllers.find((item) => item.id === layer.controllerId);
      if (controller) {
        await controller.addPaths(paths, index);
        return true;
      }
    }
  }
  // 多队列按类型分拣时，文件夹要先展开再分：文件夹本身没有扩展名，直接分会被整个并进第一个队列。
  const routedByKind = controllers.length > 1 && controllers.some((item) => item.extensions?.length);
  if (routedByKind && expand) {
    const expanded = await expand(paths);
    if (expanded.files.length === 0) {
      // 只有空文件夹（或拖到不存在的路径）：交给默认队列重走原有展开，照旧报「文件夹里没有文件」。
      await controllers[0].addPaths(paths, undefined);
      return true;
    }
    const batches = partitionDropPaths(expanded.files, controllers);
    for (let i = 0; i < batches.length; i += 1) {
      const batch = batches[i];
      // 「来自 N 个文件夹 / 截断」只挂第一批，避免两路各报一遍同一句。
      await batch.controller.addPaths(batch.paths, undefined, {
        files: batch.paths,
        directories: i === 0 ? expanded.directories : 0,
        truncated: i === 0 ? expanded.truncated : false,
      });
    }
    return true;
  }
  for (const batch of partitionDropPaths(paths, controllers)) {
    await batch.controller.addPaths(batch.paths, undefined);
  }
  return true;
}

/** 仅供单测：清空注册表，避免用例之间互相污染。 */
export function resetDropRegistry(): void {
  controllers.length = 0;
  layers.length = 0;
}
