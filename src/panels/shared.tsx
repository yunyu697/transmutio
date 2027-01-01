import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, type BatchRenameResult, type MediaInfo } from "../lib/api";
import { registerDropController, routeDrop, type DropExpandedPaths } from "../lib/fileDropTarget";
import { expandNotes } from "../lib/openFiles";
import { registerSurface } from "../lib/surfaceMenu";
import { moveBlock, sortEntries, type SortDir, type SortKey } from "../lib/fileQueue";
import { Icon } from "../components/Icon";
import { Help } from "../components/Help";
import {
  AUDIO_BITRATE_TIERS,
  CRF_MAX,
  CRF_MIN,
  CRF_TIERS,
  tierForCrf,
  tierForKbps,
  type BitrateTier,
} from "../lib/rateTiers";

export type FileKind = "video" | "audio" | "image";

/** 添加文件时每批探测的张数：探完一批就上屏一批，不等整批回来（P-98）。 */
const ADD_CHUNK = 24;

const FILTERS: Record<FileKind, { name: string; extensions: string[] }[]> = {
  video: [{ name: "视频", extensions: ["mp4", "mkv", "mov", "avi", "webm", "flv", "wmv", "m4v", "ts", "mpg", "mpeg", "3gp"] }],
  audio: [{ name: "音频", extensions: ["mp3", "aac", "m4a", "wav", "flac", "ogg", "opus", "wma", "amr"] }],
  image: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "gif", "avif"] }],
};

export interface MediaFilesController {
  /** 该队列在外部拖放路由表里的身份，供 FileTable 注册命中测试。 */
  dropId: string;
  files: MediaInfo[];
  busy: boolean;
  notice: string | null;
  /** 最初的添加顺序（恢复添加顺序用）。 */
  addedOrder: string[];
  /** 当前排序；null = 自定义顺序。 */
  sort: { key: SortKey; dir: SortDir } | null;
  /** 重复拖入的路径 + 触发令牌（供列表闪烁提示）。 */
  duplicatePaths: string[];
  duplicateToken: number;
  /** `pre`：路由层已经展开好的文件与目录计数（多队列按类型分拣时传入），自己不再重复展开。 */
  addPaths: (paths: string[], at?: number, pre?: DropExpandedPaths) => Promise<void>;
  pick: () => Promise<MediaInfo[]>;
  remove: (path: string) => void;
  removeMany: (paths: string[]) => void;
  clear: () => void;
  move: (paths: string[], toIndex: number) => void;
  rename: (path: string, name: string) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
  renameMany: (args: {
    paths: string[];
    template: string;
    start: number;
    pad: number;
    dryRun: boolean;
  }) => Promise<BatchRenameResult>;
  refresh: () => Promise<void>;
  sortBy: (key: SortKey, dir: SortDir) => void;
  restoreAddedOrder: () => void;
}

/**
 * 窗口级拖放桥：整个窗口只订阅一次系统拖放，再按坐标路由到命中的队列。
 * 之前每个 useMediaFiles 各订阅一次，一个面板挂多个列表时，一次拖放会把
 * 同一批文件同时塞进多个列表。
 */
let windowDropBridgeStarted = false;

function startWindowDropBridge() {
  if (windowDropBridgeStarted) return;
  windowDropBridgeStarted = true;
  void (async () => {
    try {
      const webview = getCurrentWebview();
      await webview.onDragDropEvent((event) => {
        const payload = event.payload as {
          type: string;
          paths?: string[];
          position?: { x: number; y: number };
        };
        // 拖入反馈（第十八轮）：投放区不再占界面位置，改成拖动时整窗浮一层提示。
        // enter/over 都置真（不同平台 enter 只来一次），leave/drop 收掉。
        if (payload.type === "enter" || payload.type === "over") {
          window.dispatchEvent(new CustomEvent("transmutio:drop-hover", { detail: true }));
          return;
        }
        if (payload.type === "leave" || payload.type === "drop") {
          window.dispatchEvent(new CustomEvent("transmutio:drop-hover", { detail: false }));
        }
        if (payload.type !== "drop" || !payload.paths?.length) return;
        const ratio = window.devicePixelRatio || 1;
        const point =
          payload.position == null
            ? null
            : { x: payload.position.x / ratio, y: payload.position.y / ratio };
        void routeDrop(payload.paths, point, (list) => api.expandDirs(list));
      });
    } catch {
      // 订阅失败时允许下次挂载重试。
      windowDropBridgeStarted = false;
    }
  })();
}

export function useMediaFiles(
  kind: FileKind | FileKind[],
  options?: {
    /** 个别方法的后端只认一部分扩展名（如转 AVIF 不收 gif / avif），给它自己的对话框过滤。 */
    only?: string[];
    /** 单个面板挂多份清单（混流的视频 + 音频）时，由面板自己登记合并后的右键表面；各清单传 false。 */
    surface?: boolean;
  },
): MediaFilesController {
  const kinds = Array.isArray(kind) ? kind : [kind];
  const only = options?.only?.length ? options.only.join(",") : "";
  const surface = options?.surface !== false;
  const dropId = useId();
  const extensions = useMemo(
    () => Array.from(new Set(kinds.flatMap((k) => FILTERS[k].flatMap((filter) => filter.extensions)))),
    // kinds 由调用方字面量传入，数组等价于同一组过滤条件
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kinds.join(",")],
  );
  const [files, setFiles] = useState<MediaInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [addedOrder, setAddedOrder] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(null);
  const [duplicatePaths, setDuplicatePaths] = useState<string[]>([]);
  const [duplicateToken, setDuplicateToken] = useState(0);
  // 同步镜像：读取最新列表时不依赖上一次渲染的闭包。
  const filesRef = useRef<MediaInfo[]>([]);
  const addedRef = useRef<string[]>([]);

  const commitFiles = useCallback((next: MediaInfo[]) => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const commitAdded = useCallback((next: string[]) => {
    addedRef.current = next;
    setAddedOrder(next);
  }, []);

  const addPaths = useCallback(
    async (paths: string[], at?: number, pre?: DropExpandedPaths) => {
      if (!paths.length) return;
      setBusy(true);
      try {
        // 拖进来的可能是文件夹（P-37）：先展开成文件列表，再走既有的探测与按方法过滤。
        // 多队列按类型分拣时路由层已展开好（P-107），直接用传进来的结果，不再重复展开。
        const expanded = pre ?? (await api.expandDirs(paths));
        const seen = new Set(filesRef.current.map((f) => f.path));
        let skipped = 0;
        let added = 0;
        const duplicates: string[] = [];
        // 分块探测、探完一块提交一块（P-98）：166 张图整批探完要十几秒，全量回来才提交的话
        // 这段时间主区和底栏都是空的。块内并发由后端 probe_files 负责，块与块按顺序来。
        for (let from = 0; from < expanded.files.length; from += ADD_CHUNK) {
          const infos = await api.probeFiles(expanded.files.slice(from, from + ADD_CHUNK));
          const fresh: MediaInfo[] = [];
          for (const info of infos) {
            if (!kinds.includes(info.kind as FileKind)) skipped += 1;
            else if (seen.has(info.path)) duplicates.push(info.path);
            else {
              seen.add(info.path);
              fresh.push(info);
            }
          }
          if (!fresh.length) continue;
          const current = filesRef.current;
          const index =
            at == null ? current.length : Math.max(0, Math.min(current.length, at + added));
          commitFiles([...current.slice(0, index), ...fresh, ...current.slice(index)]);
          commitAdded([...addedRef.current, ...fresh.map((f) => f.path)]);
          if (!added) setSort(null);
          added += fresh.length;
        }
        // 文件夹展开的结果要如实说出来：从哪来、有没有截断、里面是不是根本没有文件。
        // 拼法收在 openFiles.ts 的 expandNotes（有纯函数用例）：这句最容易被改坏，机侧又只看得到拼好的那一句。
        const notes = expandNotes({
          directories: expanded.directories,
          truncated: expanded.truncated,
          expanded: expanded.files.length,
          skipped,
          duplicates: duplicates.length,
        });
        setNotice(notes.length ? notes.join("；") : null);
        if (duplicates.length) {
          setDuplicatePaths(duplicates);
          setDuplicateToken((token) => token + 1);
        }
      } catch (error) {
        setNotice(`读取文件信息失败：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setBusy(false);
      }
    },
    // kinds 由调用方字面量传入，数组等价于同一组过滤条件
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kinds.join(","), commitFiles, commitAdded],
  );

  const pick = useCallback(async () => {
    const filters = only
      ? kinds.map((k) => ({ name: FILTERS[k][0]?.name ?? "文件", extensions: only.split(",") }))
      : kinds.flatMap((k) => FILTERS[k]);
    const picked = await open({ multiple: true, directory: false, filters });
    if (!picked) return [];
    const paths = Array.isArray(picked) ? picked : [picked];
    await addPaths(paths);
    // 返回这次真正进列表的文件（跳过 / 重复的不算），供「加入文件」立刻入队。
    return filesRef.current.filter((f) => paths.includes(f.path));
  }, [addPaths, kinds.join(","), only]);

  const remove = useCallback(
    (path: string) => {
      commitFiles(filesRef.current.filter((f) => f.path !== path));
      commitAdded(addedRef.current.filter((p) => p !== path));
    },
    [commitFiles, commitAdded],
  );

  const removeMany = useCallback(
    (paths: string[]) => {
      const drop = new Set(paths);
      commitFiles(filesRef.current.filter((f) => !drop.has(f.path)));
      commitAdded(addedRef.current.filter((p) => !drop.has(p)));
    },
    [commitFiles, commitAdded],
  );

  const clear = useCallback(() => {
    commitFiles([]);
    commitAdded([]);
    setSort(null);
    setDuplicatePaths([]);
    // 清空清单后，上一批拖入留下的「来自 N 个文件夹 / 已跳过 N 个…」不再对应当前清单，一起收掉。
    setNotice(null);
  }, [commitFiles, commitAdded]);

  /** 拖动排序：选中项整理成连续块整体插入。 */
  const move = useCallback(
    (paths: string[], toIndex: number) => {
      const current = filesRef.current;
      if (!current.length) return;
      const byPath = new Map(current.map((f) => [f.path, f]));
      const order = moveBlock(current.map((f) => f.path), new Set(paths), toIndex);
      commitFiles(order.map((path) => byPath.get(path)!).filter(Boolean));
      setSort(null);
    },
    [commitFiles],
  );

  /** 真改磁盘文件名：成功后把该行路径替换掉并重新探测；失败时列表保持原样。 */
  const rename = useCallback(
    async (path: string, name: string) => {
      try {
        const result = await api.renameSourceFile(path, name);
        let info: MediaInfo | undefined;
        try {
          info = (await api.probeFiles([result.to]))[0];
        } catch {
          // 探测失败不影响改名结果：先按新路径改名，元数据下轮刷新再补。
        }
        const fallback: MediaInfo | undefined = filesRef.current.find((f) => f.path === path);
        commitFiles(
          filesRef.current.map((f) =>
            f.path !== path
              ? f
              : (info ?? {
                  ...(fallback ?? f),
                  path: result.to,
                  name: result.name,
                  ext: result.name.split(".").pop()?.toLowerCase() ?? f.ext,
                }),
          ),
        );
        commitAdded(addedRef.current.map((p) => (p === path ? result.to : p)));
        return { ok: true, newPath: result.to };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    [commitFiles, commitAdded],
  );

  const renameMany = useCallback(
    async (args: { paths: string[]; template: string; start: number; pad: number; dryRun: boolean }) => {
      const result = await api.batchRenameSourceFiles(args);
      if (!result.applied) return result;
      const mapping = new Map(result.plans.map((plan) => [plan.from, plan.to]));
      let infos: MediaInfo[] = [];
      try {
        infos = await api.probeFiles(result.plans.map((plan) => plan.to));
      } catch {
        // 探测失败时保留旧元数据，只换路径与名字。
      }
      const byPath = new Map(infos.map((info) => [info.path, info]));
      commitFiles(
        filesRef.current.map((f) => {
          const next = mapping.get(f.path);
          if (!next) return f;
          const info = byPath.get(next);
          const name = next.split(/[\\/]/).pop() ?? f.name;
          return info ?? { ...f, path: next, name, ext: name.split(".").pop()?.toLowerCase() ?? f.ext };
        }),
      );
      commitAdded(addedRef.current.map((p) => mapping.get(p) ?? p));
      return result;
    },
    [commitFiles, commitAdded],
  );

  /** 刷新：重新探测当前列表里的所有源文件（只更新元数据，不改顺序）。 */
  const refresh = useCallback(async () => {
    const current = filesRef.current;
    if (!current.length) return;
    setBusy(true);
    try {
      const infos = await api.probeFiles(current.map((f) => f.path));
      const byPath = new Map(infos.map((info) => [info.path, info]));
      commitFiles(current.map((f) => byPath.get(f.path) ?? f));
      setNotice(null);
    } catch (error) {
      setNotice(`刷新失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }, [commitFiles]);

  const sortBy = useCallback(
    (key: SortKey, dir: SortDir) => {
      commitFiles(sortEntries(filesRef.current, key, dir));
      setSort({ key, dir });
    },
    [commitFiles],
  );

  const restoreAddedOrder = useCallback(() => {
    const rank = new Map(addedRef.current.map((path, index) => [path, index]));
    commitFiles(
      [...filesRef.current].sort(
        (a, b) => (rank.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.path) ?? Number.MAX_SAFE_INTEGER),
      ),
    );
    setSort(null);
  }, [commitFiles]);

  useEffect(() => {
    return registerDropController({ id: dropId, addPaths, extensions });
  }, [dropId, addPaths, extensions]);

  useEffect(() => {
    startWindowDropBridge();
  }, []);

  // 主区右键菜单（U-34）：登记文件动作，App 那边的右键菜单会取这一份。
  // 用 ref 存最新值、只登记一次，避免每次 files 变化都重订阅。
  const surfaceRef = useRef<{
    count: number;
    pick: () => unknown;
    clear: () => void;
    sortBy: (key: string, dir: string) => void;
    restore: () => void;
    sort: { key: string; dir: string } | null;
  }>({ count: 0, pick, clear, sortBy: sortBy as unknown as (key: string, dir: string) => void, restore: restoreAddedOrder, sort: null });
  surfaceRef.current = {
    count: files.length,
    pick,
    clear,
    sortBy: (key: string, dir: string) => sortBy(key as SortKey, dir as SortDir),
    restore: restoreAddedOrder,
    sort: sort as { key: string; dir: string } | null,
  };
  useEffect(() => {
    if (!surface) return;
    return registerSurface("files", () => surfaceRef.current);
  }, [surface]);

  return {
    dropId,
    files,
    busy,
    notice,
    addedOrder,
    sort,
    duplicatePaths,
    duplicateToken,
    addPaths,
    pick,
    remove,
    removeMany,
    clear,
    move,
    rename,
    renameMany,
    refresh,
    sortBy,
    restoreAddedOrder,
  };
}

// 第十八轮删掉了整块「拖文件到这里」投放区：它占掉面板里最贵的空白，而窗口级拖放桥
// （startWindowDropBridge）本来就把整窗任意坐标的拖入路由到当前方法——留着只是把
// 「全窗口可拖」画成一个假的小格子。空态文案改由文件列表自己的空态承担。

/** 列表视图实现见 components/FileTable；这里保留导出，面板调用点不用改。 */
export { FileTable } from "../components/FileTable";

/**
 * 输出位置：放在开始按钮上方，可就地更改。
 * 传 `"@source"` 表示与源文件同目录；此时隐藏「使用源文件夹」，
 * 自定义目录时给出一键切回源目录的入口（不需要重新手选）。
 */
export function OutputDirBar({
  outputDir,
  onChange,
}: {
  outputDir: string;
  onChange: (dir: string) => void;
}) {
  const isSource = !outputDir || outputDir === "@source";
  const pickDir = async () => {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string") onChange(picked);
  };
  // v12 稿的 .ofield：整条「输出 · 位置 ▾」，点 ▾ 才展开改位置，不占两行按钮。
  return (
    <details className="ofield">
      <summary title={isSource ? "输出到源文件夹" : outputDir}>
        <span className="k">输出</span>
        <span className="v">{isSource ? "源文件夹" : outputDir}</span>
        <Icon name="chevron-down" size={12} className="faint" />
      </summary>
      <div className="ofield-menu">
        <button className={isSource ? "on" : undefined} onClick={() => onChange("@source")}>
          源文件夹
        </button>
        <button onClick={pickDir}>选择文件夹…</button>
      </div>
    </details>
  );
}

/**
 * 参数分组。`collapsed` 用于「次要参数」：默认只露一行标题，
 * 点开才展开内容（原生 details，展开状态不需要额外状态管理）。
 */
export function Group({
  title,
  icon,
  children,
  collapsed,
  hint,
  count,
  open,
}: {
  title: string;
  icon: string;
  children: ReactNode;
  collapsed?: boolean;
  hint?: string;
  /** 折叠头尾部的项目数，按 v12 稿写成 `(n)`。 */
  count?: number;
  /** 首次渲染即展开（该组已有非默认参数时用）。 */
  open?: boolean;
}) {
  const head = (
    <span className="group-head" title={hint}>
      <Icon name={icon} size={14} />
      {title}
      {count != null ? <em className="gcount">({count})</em> : null}
    </span>
  );
  if (collapsed) {
    // v12 稿的「其余参数」只有左侧 8px 折叠箭头（.car，展开转 90°），没有图标也没有右侧箭头
    const foldHead = (
      <span className="group-head" title={hint}>
        {title}
        {count != null ? <em className="gcount">({count})</em> : null}
      </span>
    );
    return (
      <details className="group fold" open={open || undefined}>
        <summary>
          <Icon name="chevron-right" size={8} className="car" />
          {foldHead}
        </summary>
        <div className="group-body">{children}</div>
      </details>
    );
  }
  // title 为空：不画分组标题，参数直接平铺（v12 稿的中栏就是一条连续参数区）。
  return (
    <section className={`group ${title ? "" : "bare"}`}>
      {title ? <header>{head}</header> : null}
      <div className="group-body">{children}</div>
    </section>
  );
}

/**
 * v12 稿（1069–1074）的「等效命令」折叠：与「其余参数」同一种折叠头，
 * 展开后是一块等宽命令。命令由后端用执行期同一组 build_* 生成，
 * 前端不做任何参数拼接；该方法没有可预览的命令时整块不出现。
 */
export function CommandFold({
  kind,
  input,
  inputs,
  outputDir,
  params,
  open,
}: {
  kind: string;
  input?: string;
  inputs?: string[];
  outputDir?: string;
  params: Record<string, unknown>;
  /** 首次渲染即展开。 */
  open?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const signature = JSON.stringify({ kind, input, inputs, outputDir, params });

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .previewCommand({ kind, input, inputs, outputDir, params })
        .then((next) => {
          if (cancelled) return;
          setText(next);
          setFailed(null);
          setReady(true);
        })
        .catch((err) => {
          if (cancelled) return;
          setText(null);
          setFailed(String(err));
          setReady(true);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // signature 已包含全部入参，避免每次渲染都重新请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  if (!ready || (!text && !failed)) return null;
  return (
    <details className="group fold cmdfold" open={open || undefined}>
      <summary>
        <Icon name="chevron-right" size={8} className="car" />
        <span className="group-head">等效命令</span>
      </summary>
      <div className="group-body">
        <pre className="cmd">{text ?? failed}</pre>
      </div>
    </details>
  );
}

export function Field({
  label,
  tag,
  tone,
  hint,
  help,
  aside,
  children,
}: {
  label: string;
  tag?: string;
  /** tag 的语气：`hw` 硬件、`danger` 状态异常（如「未生效」，与输入框 aria-invalid 同一支色）。省略时按旧的 `硬编` 约定推。 */
  tone?: "hw" | "danger";
  hint?: string;
  /** 要解释的「为什么 / 边界」：收进标签后的问号，不进版面（U-97，同一结论不在屏幕上出现两次）。 */
  help?: string;
  /** 标签行右侧的只读状态：与标签同一行，不额外占高度（避免切换设置状态时撑动下方字段）。 */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const tagClass = tone ? `tag ${tone}` : tag === "硬编" ? "tag hw" : "tag";
  return (
    <div className="field">
      <label title={hint}>
        {label}
        {tag ? <span className={tagClass}>{tag}</span> : null}
        {help ? <Help>{help}</Help> : null}
        {aside ? <span className="field-aside">{aside}</span> : null}
      </label>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  /** icon 只做前缀图形，不改变控件高与内距；不带 icon 的选项与旧行为一致。 */
  options: { value: T; label: string; icon?: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          className={option.value === value ? "on" : ""}
          onClick={() => !option.disabled && onChange(option.value)}
          disabled={option.disabled}
          title={option.title}
          type="button"
        >
          {option.icon ? <span className="seg-icon">{option.icon}</span> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 恒定质量档位控件：档位名给人看，CRF 数值给人微调。
 * v12 稿的中栏只允许「参数 + 其余参数 / 效果」两层，所以 CRF 不再单独藏一层折叠，
 * 直接跟档位排在同一行（右侧窄数字框）。
 */
export function QualityTierField({
  crf,
  onChange,
  label = "画质档位",
}: {
  crf: number;
  onChange: (crf: number) => void;
  label?: string;
}) {
  const tier = tierForCrf(crf);
  return (
    <Field
      label={label}
      // 不再挂 `CRF n` 角标：右边那个数字框印的就是同一个值，两处并排只会让人以为它们各管一件事（U-73）。
      hint={`${tier.hint} 当前档位「${tier.name}」对应 CRF ${tier.min}–${tier.max}；数值越小越清晰、体积越大。`}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <select
          className="select"
          style={{ flex: 1, minWidth: 0 }}
          value={tier.id}
          onChange={(event) => {
            const next = CRF_TIERS.find((item) => item.id === event.target.value);
            if (next) onChange(next.defaultCrf);
          }}
        >
          {CRF_TIERS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ width: 60 }}
          type="number"
          min={CRF_MIN}
          max={CRF_MAX}
          aria-label="手动 CRF"
          value={crf}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next) && next > 0) {
              onChange(Math.min(CRF_MAX, Math.max(CRF_MIN, Math.round(next))));
            }
          }}
        />
      </div>
    </Field>
  );
}

/** 自定义码率：直接填写 kbps（裸数字，不再套档位名）。 */
export function VideoBitrateField({
  kbps,
  onChange,
}: {
  kbps: number;
  onChange: (kbps: number) => void;
}) {
  return (
    <Field label="自定义码率（kbps）">
      <input
        className="input"
        type="number"
        min={300}
        step={100}
        value={kbps}
        onChange={(event) => onChange(Math.max(300, Number(event.target.value) || 0))}
      />
    </Field>
  );
}

export type AudioRateMode = "source" | "bitrate" | "";

const audioModeOf = (mode: AudioRateMode): AudioRateMode => (mode === "source" ? "source" : "bitrate");

/**
 * 音频码率控件：已删除「默认」选项，只剩两种语义——
 * 保持原始 = 用源音轨码率做目标，输出体积接近源；探测不到源码率时回落 128 kbps；
 * 固定档位 = 传选定 kbps（直接显示数字）。
 */
export function AudioBitrateField({
  mode,
  kbps,
  onChange,
  tiers = AUDIO_BITRATE_TIERS,
  allowSource = true,
}: {
  mode: AudioRateMode;
  kbps: number;
  onChange: (mode: AudioRateMode, kbps: number) => void;
  tiers?: BitrateTier[];
  /** 换轨等场景源码率不属于同一路流，可关闭「保持原始」。 */
  allowSource?: boolean;
}) {
  const current = allowSource ? audioModeOf(mode) : "bitrate";
  const tier = tierForKbps(tiers, kbps);
  const value = current === "source" ? "source" : (tier?.id ?? "custom");
  const hint =
    current === "source"
      ? "保持原始：沿用源文件的音频码率，输出体积接近源；读取不到源码率时按 128 kbps 编码。"
      : "固定档位：按所选码率编码，体积可预期。";
  return (
    <>
      <Field label="音频码率" hint={hint}>
        <select
          className="select"
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "source") {
              onChange("source", kbps);
              return;
            }
            const picked = tiers.find((item) => item.id === next);
            if (picked) onChange("bitrate", picked.kbps);
          }}
        >
          {allowSource ? <option value="source">保持原始</option> : null}
          {tiers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          {current === "bitrate" && !tier ? <option value="custom">自定义（{kbps} kbps）</option> : null}
        </select>
      </Field>
    </>
  );
}

export function SwitchRow({
  label,
  hint,
  on,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="switchrow">
      <div>
        {/* U-112：开关的说明不再常驻。以前 `hint` 直接铺在标签下面，右栏一屏能堆出四五行灰字
            （「为每张图片叠加同一张水印图；关闭时不向 ffmpeg 传任何水印参数」这种），
            而它讲的是「会不会发生什么」——要看时看就够。问号里内容仍在 DOM，门禁与探针读得到原文。 */}
        <div className="switchrow-head">
          <span style={{ fontSize: "var(--ds-type-role-body)" }}>{label}</span>
          {hint ? <Help>{hint}</Help> : null}
        </div>
      </div>
      <button
        type="button"
        className={`switch ${on ? "on" : ""}`}
        onClick={() => !disabled && onChange(!on)}
        disabled={disabled}
        aria-pressed={on}
        aria-label={label}
      />
    </div>
  );
}

export interface NamingPrefs {
  template: string;
  conflict: "suffix" | "skip" | "overwrite";
}

/// 输出命名模板 + 冲突策略。供所有面板复用，避免每个面板各写一份。
export function OutputNaming({
  naming,
  onChange,
  bare,
}: {
  naming: NamingPrefs;
  onChange: (next: NamingPrefs) => void;
  /** 嵌在别的分组里时用：不画自己的分组标题。 */
  bare?: boolean;
}) {
  return (
    <Group title={bare ? "" : "输出命名"} icon="folder">
      <Field label="命名模板" tag="{name} {date} {index} {ext}">
        <input
          className="input"
          value={naming.template}
          placeholder="{name}"
          onChange={(e) => onChange({ ...naming, template: e.target.value })}
        />
      </Field>
      <Field label="同名冲突">
        <select
          className="select"
          value={naming.conflict}
          onChange={(e) => onChange({ ...naming, conflict: e.target.value as NamingPrefs["conflict"] })}
        >
          <option value="suffix">加序号（默认，安全）</option>
          <option value="skip">跳过（保留已有文件）</option>
          <option value="overwrite">覆盖（先备份旧文件）</option>
        </select>
      </Field>
    </Group>
  );
}
