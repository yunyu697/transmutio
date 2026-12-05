/// 面板参数持久化：按「面板:方法」隔离，避免不同方法的默认值互相污染。
import { readNamespaced, writeNamespaced } from "./storage";

const PREFIX = "panel:";

export function loadPanelPrefs<T extends object>(key: string, defaults: T): T {
  const raw = readNamespaced(PREFIX + key);
  if (!raw) return defaults;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return defaults;
    return { ...defaults, ...(parsed as Partial<T>) };
  } catch {
    return defaults;
  }
}

export function savePanelPrefs<T extends object>(key: string, value: T): void {
  try {
    writeNamespaced(PREFIX + key, JSON.stringify(value));
  } catch {
    // 隐私模式 / 配额不足时静默降级为「不持久化」，不影响本次转换。
  }
}

/** 这个方法此前有没有保存过参数（决定「首次进入」还是「回到上次」）。 */
export function hasPanelPrefs(key: string): boolean {
  return readNamespaced(PREFIX + key) != null;
}

/**
 * 首次进入某个方法时套第一条场景：v12 稿进入方法就选中一条目标场景，
 * 参数跟着场景走；只要用户改过一次（本地已有参数），就保持他自己的值。
 */
export function applyFirstScene<T extends object>(
  key: string,
  params: T,
  scene: { params: Record<string, unknown> } | undefined,
): T {
  if (!scene || hasPanelPrefs(key)) return params;
  return { ...params, ...(scene.params as Partial<T>) };
}

/** 场景选中态初值：参数与某个场景一致就点亮它，否则首次进入点亮第一条场景，其余是手改态。 */
export function initialSceneId(
  key: string,
  scenes: { id: string; params: Record<string, unknown> }[],
  params?: object,
): string {
  if (params) {
    const self = params as Record<string, unknown>;
    const hit = scenes.find((scene) =>
      Object.keys(scene.params).every((k) => JSON.stringify(scene.params[k]) === JSON.stringify(self[k])),
    );
    if (hit) return hit.id;
  }
  if (hasPanelPrefs(key)) return "custom";
  return scenes[0]?.id ?? "custom";
}
