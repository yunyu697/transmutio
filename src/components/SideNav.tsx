import { sections, type MethodDef, type SectionDef } from "../catalog";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icon";

export interface SideNavProps {
  activeSection: string;
  activeMethodId: string | null;
  collapsed: boolean;
  search: string;
  taskCount: number;
  tasksOpen: boolean;
  /** 解析后的亮度：true = 深色，只用于太阳/月亮图标方向。 */
  dark: boolean;
  onSelectSection: (section: SectionDef) => void;
  /** 选中一个方法（左栏方法列表）。 */
  onPickMethod: (method: MethodDef) => void;
  onSearch: (value: string) => void;
  onToggleCollapsed: () => void;
  onToggleTasks: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

/**
 * 左栏 = 分区 + 当前分区的方法列表（v12 稿的 .rail）。
 * 方法选中态是黑底白字（暗色反相），与稿一致；分区用浅底。
 * 折叠态只保留分区图标轨，方法仍在，点分区即落到该分区第一个方法。
 */
export function SideNav({
  activeSection,
  activeMethodId,
  collapsed,
  search,
  taskCount,
  tasksOpen,
  dark,
  onSelectSection,
  onPickMethod,
  onSearch,
  onToggleCollapsed,
  onToggleTasks,
  onToggleTheme,
  onOpenSettings,
}: SideNavProps) {
  const current = sections.find((section) => section.id === activeSection) ?? sections[0];

  return (
    <nav className={`sidenav ${collapsed ? "rail" : ""}`} aria-label="转换分区">
      {collapsed ? (
        <div className="rail-scroll">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className={`railbtn ${activeSection === section.id ? "active" : ""}`}
              title={section.name}
              aria-label={section.name}
              aria-current={activeSection === section.id ? "true" : undefined}
              onClick={() => onSelectSection(section)}
            >
              <Icon name={section.icon} size={17} />
            </button>
          ))}
        </div>
      ) : (
        <>
          <label className="searchbox">
            <Icon name="search" size={13} />
            <input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder="搜索功能…"
              aria-label="搜索功能"
            />
            <kbd className="kbd">/</kbd>
          </label>

          <div className="side-scroll">
            <div className="side-group">
              {sections.map((section) => {
                const open = activeSection === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    className={`grow ${open ? "active" : ""}`}
                    onClick={() => onSelectSection(section)}
                    aria-current={open ? "true" : undefined}
                    title={section.hint}
                  >
                    <Icon name={section.icon} size={16} />
                    <span>{section.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="side-group">
              <div className="side-label">{current.name}功能</div>
              {current.methods.map((method) => (
                <button
                  key={method.id}
                  type="button"
                  className={`side-method ${activeMethodId === method.id ? "active" : ""}`}
                  onClick={() => onPickMethod(method)}
                  aria-current={activeMethodId === method.id ? "true" : undefined}
                  title={method.desc}
                >
                  <Icon name={method.icon} size={16} />
                  <span>{method.title}</span>
                  {method.implemented ? null : <em className="todo">待</em>}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {collapsed ? (
        <div className="rail-foot">
          <button
            type="button"
            className={`railbtn ${tasksOpen ? "active" : ""}`}
            title="任务中心"
            aria-label="任务中心"
            onClick={onToggleTasks}
          >
            <Icon name="queue" size={17} />
            {taskCount > 0 ? <span className="badge-dot">{taskCount}</span> : null}
          </button>
          <button type="button" className="railbtn" title="设置" aria-label="设置" onClick={onOpenSettings}>
            <Icon name="settings" size={17} />
          </button>
        </div>
      ) : (
        <div className="side-foot">
          <div className="iconrow">
            <button
              type="button"
              className={`sibtn ${tasksOpen ? "active" : ""}`}
              title="任务中心"
              aria-label="任务中心"
              onClick={onToggleTasks}
            >
              <Icon name="queue" size={16} />
              {taskCount > 0 ? <span className="badge-dot">{taskCount}</span> : null}
            </button>
            <button type="button" className="sibtn" title="设置" aria-label="设置" onClick={onOpenSettings}>
              <Icon name="settings" size={16} />
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="collapse"
        title={collapsed ? "展开侧栏" : "收起侧栏"}
        aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
        aria-expanded={!collapsed}
        onClick={onToggleCollapsed}
      >
        <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={14} />
      </button>
    </nav>
  );
}
