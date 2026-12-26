/**
 * 预设块：「预设 + 数量 + ＋」→ chips → 说明。
 * 点一下换整套参数；自建预设常驻一个删除 ×，右键还给一层「删除这个预设 / 重命名…」菜单，
 * 选中 chip 按 F2 也能改名。内置预设不可删、也不可改名（改了等于改内置定义），只保留套用。
 */
import { useEffect, useId, useRef, useState } from "react";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Icon } from "./Icon";
import { registerSurface } from "../lib/surfaceMenu";
import { SCENE_NAME_MAX, type Scene } from "../lib/scenes";
import { pctInt } from "../lib/measure";

export interface PresetBlockProps {
  scenes: Scene[];
  activeScene: Scene | null;
  /** 前 N 条是内置预设，不可删。 */
  builtinCount: number;
  /** chip 右侧的「≈N%」，没有就不显示。返回的是百分数值（38 表示 38%），画成文本走 `pctInt`。 */
  scenePct?: (scene: Scene) => number | null;
  onApply: (scene: Scene) => void;
  onAdd: () => void;
  onRemove?: (scene: Scene) => void;
  /** 改名：返回错误文案表示不改（空名 / 超长 / 重名），返回 null 表示已改。 */
  onRename?: (scene: Scene, name: string) => string | null;
}

export function PresetBlock({
  scenes,
  activeScene,
  builtinCount,
  scenePct,
  onApply,
  onAdd,
  onRemove,
  onRename,
}: PresetBlockProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; scene: Scene } | null>(null);
  const [edit, setEdit] = useState<{ id: string; draft: string; error: string | null } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hintId = useId();

  const isCustom = (scene: Scene) => {
    const index = scenes.findIndex((item) => item.id === scene.id);
    return index >= 0 && index >= builtinCount;
  };

  const startRename = (scene: Scene) => {
    if (!onRename || !isCustom(scene)) return;
    setMenu(null);
    setEdit({ id: scene.id, draft: scene.name, error: null });
  };

  /** 提交改名：错误就地显示在说明行，不关输入框，用户可以直接改。 */
  const commitRename = () => {
    if (!edit || !onRename) return;
    const scene = scenes.find((item) => item.id === edit.id);
    if (!scene) {
      setEdit(null);
      return;
    }
    const error = onRename(scene, edit.draft);
    setEdit(error ? { ...edit, error } : null);
  };

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [edit?.id]);

  /**
   * 说明行只在有内容时占一行（U-72），且只放「改名 / 错误 / 一个预设都没有」三种状态。
   * 选中预设时不再把 `scene.why` 铺一行（P-48）：chip 本身已经写着选中的是哪一档，
   * 「这一档为什么这么选」属于悬停解释，留在 chip 的 title 里就够了。
   */
  const hintText = edit
    ? edit.error ?? `改名 ${edit.draft.trim().length}/${SCENE_NAME_MAX} · 回车保存，Esc 取消`
    : scenes.length
      ? ""
      : "无预设";

  const menuEntries = (scene: Scene): MenuEntry[] => {
    const entries: MenuEntry[] = [];
    if (onRename && isCustom(scene)) {
      entries.push({
        type: "item",
        id: "rename-preset",
        label: "重命名…",
        icon: "pencil",
        shortcut: "F2",
        onSelect: () => startRename(scene),
      });
    }
    if (onRemove && isCustom(scene)) {
      if (entries.length) entries.push({ type: "separator", id: "sep-preset" });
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
  // 所以「存为预设 / 改名 / 删当前预设」跟 ＋ 与 × 是同一套实现，不是另做一份。
  const surfaceRef = useRef({
    activeName: null as string | null,
    total: 0,
    custom: 0,
    save: () => {},
    removeActive: undefined as (() => void) | undefined,
    renameActive: undefined as (() => void) | undefined,
  });
  surfaceRef.current = {
    activeName: activeScene?.name ?? null,
    total: scenes.length,
    custom: Math.max(0, scenes.length - builtinCount),
    save: onAdd,
    removeActive:
      onRemove && activeScene && isCustom(activeScene) ? () => onRemove(activeScene) : undefined,
    renameActive:
      onRename && activeScene && isCustom(activeScene) ? () => startRename(activeScene) : undefined,
  };
  useEffect(() => registerSurface("scenes", () => surfaceRef.current), []);


  return (
    <div className="sec">
      <div className="sl">
        预设<span className="sn">{scenes.length}</span>
        <button type="button" className="addps" onClick={onAdd} title="把当前参数存为预设" aria-label="新增预设">
          <Icon name="plus" size={12} />
        </button>
      </div>
      {scenes.length ? (
        <div className="ps-list">
          {scenes.map((scene) => {
            const custom = isCustom(scene);
            const ratio = scenePct ? scenePct(scene) : null;
            if (edit && edit.id === scene.id) {
              return (
                <div className="ps-cell custom editing" key={scene.id}>
                  <input
                    ref={inputRef}
                    className="ps ps-edit"
                    value={edit.draft}
                    maxLength={SCENE_NAME_MAX}
                    aria-label={`预设名 ${scene.name}`}
                    aria-invalid={edit.error ? "true" : undefined}
                    aria-describedby={hintId}
                    onChange={(event) => setEdit({ ...edit, draft: event.target.value, error: null })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        setEdit(null);
                      }
                    }}
                    onBlur={commitRename}
                  />
                </div>
              );
            }
            return (
              <div className={`ps-cell${custom ? " custom" : ""}`} key={scene.id}>
                <button
                  type="button"
                  className={`ps${activeScene?.id === scene.id ? " on" : ""}`}
                  title={custom && onRename ? `${scene.why} · 右键或 F2 可重命名` : scene.why}
                  onClick={() => onApply(scene)}
                  onKeyDown={(event) => {
                    if (event.key === "F2") {
                      event.preventDefault();
                      startRename(scene);
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, scene });
                  }}
                >
                  <span className="pn">{scene.name}</span>
                  {ratio != null ? <span className="pv">≈{pctInt(ratio)}</span> : null}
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
      {hintText ? (
        <div className={edit?.error ? "ph bad" : "ph"} id={hintId} aria-live={edit?.error ? "polite" : undefined}>
          {hintText}
        </div>
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.scene)} onClose={() => setMenu(null)} label="预设菜单" />
      ) : null}
    </div>
  );
}
