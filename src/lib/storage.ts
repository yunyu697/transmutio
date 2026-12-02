/**
 * localStorage 命名空间：只读写 `transmutio:*`。
 *
 * 没有前缀回退、没有迁移、没有历史键清理：本应用只认自己写入的键。
 */
export const STORAGE_PREFIX = "transmutio:";

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readNamespaced(key: string, storage: Storage | null = safeStorage()): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}

export function writeNamespaced(key: string, value: string, storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_PREFIX + key, value);
  } catch {
    /* 隐私模式 / 配额不足：静默降级为不持久化 */
  }
}

export function removeNamespaced(key: string, storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_PREFIX + key);
  } catch {
    /* ignore */
  }
}

/** 供 settings 包使用的 StorageAdapter（结构化类型即可，不额外 import 类型）。 */
export function createNamespacedStorage() {
  return {
    getItem: (key: string) => readNamespaced(key),
    setItem: (key: string, value: string) => writeNamespaced(key, value),
    removeItem: (key: string) => removeNamespaced(key),
  };
}
