/**
 * 预设块：「预设 + 数量 + ＋」→ chips → 说明。
 * 点一下换整套参数；自建预设常驻一个删除 ×，右键还给一层「删除这个预设」菜单。
 * 内置预设不可删（删了等于改内置定义），只保留套用。
 */
import { useEffect, useRef, useState } from "react";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Icon } from "./Icon";
import { registerSurface } from "../lib/surfaceMenu";
import type { Scene } from "../lib/scenes";

export interface PresetBlockProps {
  scenes: Scene[];
  activeScene: Scene | null;
  /** 前 N 条是内置预设，不可删。 */
  builtinCount: number;
  /** chip 右侧的「≈N%」，没有就不显示。 */
  pct?: (scene: Scene) => number | null;
  onApply: (scene: Scene) => void;
  onAdd: () => void;
  onRemove?: (scene: Scene) => void;
}

export function PresetBlock({ scenes, activeScene, builtinCount, pct, onApply, onAdd, onRemove }: PresetBlockProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; scene: Scene } | null>(null);

  const isCustom = (scene: Scene) => {
    const index = scenes.findIndex((item) => item.id === scene.id);
    return index >= 0 && index >= builtinCount;
  };

  const menuEntries = (scene: Scene): MenuEntry[] => {
    const entries: MenuEntry[] = [];
    if (onRemove && isCustom(scene)) {
      entries.push({
        type: "item",
        id: "remove-preset",
        label: "删除这个预设",
        icon: "trash",
        danger: true,
        onSelect: () => onRemove(scene),
      });
    }
    if (!entries.length) {
      entries.push({ type: "item", id: "locked", label: "内置预设不能删除", disabled: true, onSelect: () => {} });
    }
    return entries;
  };

  // 参数栏右键（U-34）：登记预设动作。App 在 .inspector 上接住右键后再来取这一份，
  // 所以「存为预设 / 删当前预设」跟 ＋ 与 × 是同一套实现，不是另做一份。
  const surfaceRef = useRef({
    activeName: null as string | null,
    total: 0,
    custom: 0,
    save: () => {},
    removeActive: undefined as (() => void) | undefined,
  });
  surfaceRef.current = {
    activeName: activeScene?.name ?? null,
    total: scenes.length,
    custom: Math.max(0, scenes.length - builtinCount),
    save: onAdd,
    removeActive:
      onRemove && activeScene && isCustom(activeScene) ? () => onRemove(activeScene) : undefined,
  };
  useEffect(() => registerSurface("scenes", () => surfaceRef.current), []);

  return (
    <div className="sec">
      <div className="sl">
        预设<span className="sn">{scenes.length}</span>
        <button type="button" className="addps" onClick={onAdd} title="把当前参数存为预设" aria-label="新增预设">
          ＋
        </button>
      </div>
      {scenes.length ? (
        <div className="ps-list">
          {scenes.map((scene) => {
            const custom = isCustom(scene);
            const ratio = pct ? pct(scene) : null;
            return (
              <div className={`ps-cell${custom ? " custom" : ""}`} key={scene.id}>
                <button
                  type="button"
                  className={`ps${activeScene?.id === scene.id ? " on" : ""}`}
                  title={scene.why}
                  onClick={() => onApply(scene)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, scene });
                  }}
                >
                  <span className="pn">{scene.name}</span>
                  {ratio != null ? <span className="pv">≈{ratio}%</span> : null}
                </button>
                {custom && onRemove ? (
                  <button
                    type="button"
                    className="psrm"
                    onClick={() => onRemove(scene)}
                    title="删除这个预设"
                    aria-label={`删除预设 ${scene.name}`}
                  >
                    <Icon name="close" size={10} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      <div className="ph">
        {activeScene?.why ?? (scenes.length ? "选一个预设，参数会一次改好，之后仍可手改" : "无预设 · 直接调参数")}
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.scene)} onClose={() => setMenu(null)} label="预设菜单" />
      ) : null}
    </div>
  );
}
