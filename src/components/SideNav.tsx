import { sections, type MethodDef, type SectionDef } from "../catalog";
import { Icon } from "./Icon";

export interface SideNavProps {
  activeSection: string;
  activeMethodId: string | null;
  collapsed: boolean;
  search: string;
  onSelectSection: (section: SectionDef) => void;
  /** 选中一个方法（左栏方法列表）。 */
  onPickMethod: (method: MethodDef) => void;
  onSearch: (value: string) => void;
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
  onSelectSection,
  onPickMethod,
  onSearch,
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
          <label className="searchbox" title="按 / 或 Ctrl+K 聚焦搜索，Esc 清空">
            <Icon name="search" size={13} />
            <input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                // Esc 只清空并退出搜索，不冒泡去关别的层
                event.stopPropagation();
                if (search) onSearch("");
                else event.currentTarget.blur();
              }}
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

      {/* 左栏没有底栏：设置与主题都在顶栏右侧并排（U-64）。
          以前这里只剩一颗齿轮，下面还压着一条空白带，看着像「这一栏没做完」。 */}
    </nav>
  );
}
