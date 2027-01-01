import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { createTaskQueue } from "@transmutio/task-queue";
import { api, type Capabilities, type FlavorInfo, type Job, type ToolsInfo } from "./lib/api";
import { settingsStore, syncTheme, type Settings } from "./lib/settings";
import { createTauriTransport } from "./lib/tauriTransport";
import { crashReporter, logger } from "./lib/telemetry";
import { findMethod, sections, type MethodDef, type SectionDef } from "./catalog";
import { SideNav } from "./components/SideNav";
import { Icon } from "./components/Icon";
import { MethodGrid } from "./components/MethodGrid";
import { TaskList } from "./components/TaskList";
import { SettingsSheet } from "./components/SettingsSheet";
import { CloseGuard } from "./components/CloseGuard";
import { ContextMenu, type MenuEntry } from "./components/ContextMenu";
import { filesSurface, scenesSurface } from "./lib/surfaceMenu";
import { guardNumberBlur, guardNumberInput } from "./lib/numberGuard";
import { SetupWizard } from "./components/SetupWizard";
import { VideoPanel } from "./panels/VideoPanel";
import { AudioPanel } from "./panels/AudioPanel";
import { ImagePanel } from "./panels/ImagePanel";
import { AvifPanel, CollagePanel, ExifPanel, FramesPanel, HeicPanel, SequencePanel } from "./panels/AdvancedPanels";
import { applyPreset, lastPresetFor, panelKeyFor } from "./lib/presets";
import { readNamespaced, writeNamespaced } from "./lib/storage";
import { dominantKind, filterByKind, PRIMARY_METHOD, type OpenKind } from "./lib/openFiles";
import { routeDrop } from "./lib/fileDropTarget";

type ToastKind = "ok" | "error" | "info";
interface Toast {
  id: number;
  text: string;
  kind: ToastKind;
  action?: { label: string; run: () => void };
}

const DEFAULT_SECTION = sections[0];

export default function App() {
  const [settings, setSettings] = useState<Readonly<Settings>>(() => settingsStore.get());
  const [activeSection, setActiveSection] = useState<string>(() => {
    const saved = settingsStore.get().lastSection;
    return sections.some((section) => section.id === saved) ? saved : DEFAULT_SECTION.id;
  });
  const [activeMethod, setActiveMethod] = useState<MethodDef | null>(null);
  /**
   * 阶段：编辑态只看方法 + 预览（任务列表让位），队列态回到三栏看进度。
   * 「编辑时列表没用、入队后才有用」—— 这条不是折叠，是换工作区。
   */
  const [phase, setPhase] = useState<"edit" | "queue">("edit");
  const [search, setSearch] = useState("");
  /** 队列态手动收起任务列表。默认展开——入队后正是要盯进度的时刻，收起得是用户主动按的。 */
  const [tasksCollapsed, setTasksCollapsed] = useState(() => settingsStore.get().taskListCollapsed);
  /** 窄窗时任务列表改成覆盖抽屉（宽度不够并排两列，硬排只会把配置栏压成 150px）。 */
  const [tasksOverlay, setTasksOverlay] = useState(false);
  // 整窗拖入：拖动时浮一层提示，松手即进当前方法的文件列表（第十八轮）。
  const [dropHover, setDropHover] = useState(false);
  /** 抽屉本体：焦点陷阱与「关闭归还焦点」都按它算可聚焦集合。 */
  const tasksDrawerRef = useRef<HTMLDivElement | null>(null);
  /** 窗口是否窄到放不下「配置栏 ≥ 560 + 列表列 ≥ 320」：240 + 560 + 320 = 1120，留一点余量取 1240。 */
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 1240px)").matches);
  /** 右侧任务列表的当前行（单选用）。批量动作走独立弹层，不在行内堆按钮。 */
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 主区/参数栏的右键菜单（U-34）：一处渲染，两套条目按落点决定。 */
  const [surfaceMenu, setSurfaceMenu] = useState<{
    x: number;
    y: number;
    label: string;
    entries: MenuEntry[];
  } | null>(null);
  /** 解析后的亮度（「跟随系统」已折算成 light/dark），只用于图标方向，配色由 data-palette 决定。 */
  const [resolvedDark, setResolvedDark] = useState(() => syncTheme(settingsStore.get().brightness, settingsStore.get().palette, settingsStore.get().skin, settingsStore.get().compactMode) === "dark");
  const [tools, setTools] = useState<ToolsInfo | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [flavor, setFlavor] = useState<FlavorInfo | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [probing, setProbing] = useState(false);
  /**
   * 队列级暂停的镜像：真身在后端数据根 `queue-paused.txt`（`api.getPaused` / `api.setPaused`）。
   * 刻意不放进 settings（那份落 localStorage，便携档与安装档共用，暂停值会跨档漂——DT-2521）。
   */
  const [queuePaused, setQueuePaused] = useState(false);
  /** 首次能力探测是否已有结果。未完成前不渲染引导页，避免每次启动先闪一下引导页再跳主界面。 */
  const [bootDone, setBootDone] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  /**
   * toast 堆的底边距。底栏（`.bottombar`）高度随方法变（有没有预检行、估算行），
   * 写死 48px 会让 toast 叠进底栏、压在「加入文件」上（U-05/U-20）。这里跟着底栏实时量。
   */
  const [toastBottom, setToastBottom] = useState<number | null>(null);
  /** 应用预设后递增，用于重建面板以读取新的 localStorage 参数。 */
  const [presetNonce, setPresetNonce] = useState(0);
  /** 命令行 / 第二个实例送进来的文件，还没投进任何面板队列时暂存在这里。 */
  const pendingOpen = useRef<string[]>([]);
  /** 每次取到新路径递增，用来触发一次投递尝试。 */
  const [openToken, setOpenToken] = useState(0);
  /** 关闭被拦下的任务数（null = 没弹确认）。后端点关闭时发 `app:close-blocked`。 */
  const [closePending, setClosePending] = useState<number | null>(null);
  /** 已经提示过「这批文件不在当前方法里」的签名，避免同一批反复弹。 */
  const openNotice = useRef("");

  const taskQueue = useMemo(() => createTaskQueue(createTauriTransport()), []);
  const taskState = useSyncExternalStore(
    (listener) => taskQueue.subscribe(listener),
    () => taskQueue.getState(),
  );

  const toast = useCallback(
    (text: string, kind: ToastKind = "info", action?: Toast["action"]) => {
      const id = ++toastSeq.current;
      setToasts((prev) => [...prev.slice(-2), { id, text, kind, action }]);
      window.setTimeout(
        () => {
          setToasts((prev) => prev.filter((item) => item.id !== id));
        },
        kind === "error" ? 6000 : action ? 8000 : 4000,
      );
    },
    [],
  );

  const patchSettings = useCallback((patch: Partial<Settings>) => {
    settingsStore.set(patch);
    setSettings(settingsStore.get());
  }, []);

  /**
   * 静默切方法：外部送进来的文件要有个落点，但不该顺带弹「已载入上次预设」——
   * 那会把「文件已加入 / 已跳过」的反馈挤掉。预设只在用户自己点方法时才载入。
   */
  const adoptMethod = useCallback(
    (method: MethodDef) => {
      setActiveSection(method.sectionId);
      setSearch("");
      setPhase("edit");
      patchSettings({ lastSection: method.sectionId });
      setActiveMethod(method);
    },
    [patchSettings],
  );

  // 主题：明暗、配色、皮肤、间距分档各自持久化，运行时解析成 data-theme + data-palette + data-skin + data-density
  useEffect(() => {
    setResolvedDark(syncTheme(settings.brightness, settings.palette, settings.skin, settings.compactMode) === "dark");
  }, [settings.brightness, settings.palette, settings.skin, settings.compactMode]);

  // 「跟随系统」时监听系统配色变化，只影响亮度，配色方案保持不变
  useEffect(() => {
    if (settings.brightness !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const resync = () => setResolvedDark(syncTheme("system", settings.palette, settings.skin, settings.compactMode) === "dark");
    const onChange = () => resync();
    media.addEventListener("change", onChange);
    // WebView2 在窗口被遮挡/最小化时可能收不到（或延迟）change：回到前台、可见、重新聚焦时各补一次，
    // 保证「系统切了但应用没动」最多持续到你切回来那一刻（U-70）。
    window.addEventListener("focus", resync);
    document.addEventListener("visibilitychange", resync);
    return () => {
      media.removeEventListener("change", onChange);
      window.removeEventListener("focus", resync);
      document.removeEventListener("visibilitychange", resync);
    };
  }, [settings.brightness, settings.palette, settings.skin, settings.compactMode]);

  const toggleBrightness = useCallback(() => {
    patchSettings({ brightness: resolvedDark ? "light" : "dark" });
  }, [patchSettings, resolvedDark]);

  // 窄窗判定：队列态要「配置栏 ≥ 560 + 列表列 ≥ 320 + 侧栏 240」= 1120 才排得下，
  // 1120 以下列表列就没有正经宽度了（量到过 14px 的残条），所以阈值取 1240 留余量。
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 1240px)");
    const onChange = () => setNarrow(media.matches);
    setNarrow(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  // 变宽之后抽屉里的列表没意义了，顺手收起，避免「桌面宽窗里还浮着一层列表」。
  useEffect(() => {
    if (!narrow) setTasksOverlay(false);
  }, [narrow]);

  /** 顶栏「全部功能」：把焦点送进侧栏搜索框。侧栏收不收起只由用户按开关决定，这里不再自动展开。 */
  const openAllMethods = useCallback(() => {
    window.setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(".searchbox input");
      input?.focus();
      input?.select();
    }, 80);
  }, []);

  useEffect(() => {
    const unsubscribe = settingsStore.subscribe((value) => setSettings(value));
    return unsubscribe;
  }, []);

  // 并发数写回后端
  useEffect(() => {
    void api.setConcurrency(settings.concurrency).catch((error) => {
      logger.warn("setConcurrency failed", { error: String(error) });
    });
  }, [settings.concurrency]);

  // 队列级暂停：真身在后端数据根，启动时读一次镜像过来（不读 localStorage）。
  useEffect(() => {
    // 一次性清掉旧键：这个字段以前落在 localStorage（便携档与安装档共用同一份），
    // 现在真身在 `queue-paused.txt`。留着旧值只会让下一个人以为它还有效——DT-2521 的
    // 现场证据就是这么留在机器上的。
    try {
      const raw = readNamespaced("settings");
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if ("queuePaused" in parsed) {
          delete parsed.queuePaused;
          writeNamespaced("settings", JSON.stringify(parsed));
        }
      }
    } catch {
      /* 坏 JSON 交给 settings 包自己的 sanitize 兜 */
    }
    void api
      .getPaused()
      .then((value) => setQueuePaused(value))
      .catch((error) => logger.warn("getPaused failed", { error: String(error) }));
  }, []);

  // 暂停状态由后端广播：真身在数据根，界面只是镜像，任何路径改了都要跟。
  useEffect(() => {
    const unlisten = listen<boolean>("queue:paused", (event) => {
      if (typeof event.payload === "boolean") setQueuePaused(event.payload);
    });
    return () => {
      void unlisten.then((off) => off()).catch(() => {});
    };
  }, []);

  // 切换暂停：先给手感，再以后端落盘后的返回值为准；写失败要退回原状态并说话，
  // 否则界面显示「已暂停」而队列照跑——这正是这一批要消灭的那种假状态。
  const togglePause = useCallback(
    (value: boolean) => {
      setQueuePaused(value);
      void api.setPaused(value).then(
        (saved) => setQueuePaused(saved),
        (error) => {
          logger.warn("setPaused failed", { error: String(error) });
          setQueuePaused(!value);
          toast(`暂停状态没改成功：${error}`, "error");
        },
      );
    },
    [toast],
  );

  // 批次完成动作写回后端（none / open-folder / shutdown）。
  useEffect(() => {
    void api.setAfterAction(settings.afterAction).catch((error) => {
      logger.warn("setAfterAction failed", { error: String(error) });
    });
  }, [settings.afterAction]);

  // 崩溃上报挂载
  useEffect(() => {
    const uninstall = crashReporter.install();
    logger.info("app boot", { platform: navigator.platform, language: navigator.language });
    return uninstall;
  }, []);

  useEffect(() => {
    void getVersion().then((value) => setAppVersion(value || "")).catch(() => setAppVersion(""));
  }, []);

  // 面板里应用预设后重建面板，让 useState 初始化读到新参数。
  useEffect(() => {
    const onApplied = () => setPresetNonce((value) => value + 1);
    window.addEventListener("transmutio:preset-applied", onApplied);
    return () => window.removeEventListener("transmutio:preset-applied", onApplied);
  }, []);

  /**
   * U-31：`/` 与 Ctrl/⌘+K 聚焦左栏搜索。
   * 左栏收起时先展开再聚焦（要等 React 把输入框挂上，所以双 rAF）；
   * `/` 只在非输入态生效——在输入框里打斜杠是正常输入，不能抢。
   */
  useEffect(() => {
    const focusSearch = () => {
      if (settingsStore.get().navCollapsed) patchSettings({ navCollapsed: false });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>(".searchbox input");
          if (!input) return;
          input.focus();
          input.select();
        });
      });
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (!event.altKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        focusSearch();
        return;
      }
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        focusSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [patchSettings]);

  const bootTools = useCallback(
    async (customPath: string, force: boolean) => {
      setProbing(true);
      try {
        const info = await api.resolveTools(customPath || undefined);
        setTools(info);
        // 工具路径一确定就放开首屏：是否进引导页只取决于 tools，
        // 编码器探测可能很慢（首次要试编），不能压着首屏一起等。
        setBootDone(true);
        try {
          const capabilities = await api.probeCapabilities(customPath || undefined, settingsStore.get().allowGplEncoders, force);
          setCaps(capabilities);
        } catch (error) {
          // 本机根本没有 ffmpeg 时探测必然失败，引导页的黄条已经在说这件事，
          // 再叠一条红框 toast 只是噪音（U-95）；有 ffmpeg 却探测失败才是真异常，往上抛。
          if (info.ffmpeg) throw error;
          logger.warn("capability probe skipped", { message: error instanceof Error ? error.message : String(error) });
        }
        return info;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("tools probe failed", { message });
        toast(`初始化失败：${message}`, "error");
        setBootDone(true);
        return null;
      } finally {
        setProbing(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void api.flavorInfo()
      .then(setFlavor)
      .catch((error) => logger.warn("flavor info failed", { error: String(error) }));
  }, []);

  useEffect(() => {
    void bootTools(settingsStore.get().ffmpegPath, false);
    // 仅启动时执行一次；后续通过「重新探测」或设置页应用路径触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reprobe = useCallback(
    (force: boolean) => {
      void bootTools(settingsStore.get().ffmpegPath, force).then(() => toast("已重新探测硬件编码能力", "ok"));
    },
    [bootTools, toast],
  );

  /**
   * 右键表面（U-34）：主区 → 文件动作；参数栏 → 预设动作。
   * 行内、预设 chip、输入框、已经自己处理过（defaultPrevented）的地方一律让路，
   * 否则一层右键会弹出两层菜单。
   */
  const openSurfaceMenu = (event: React.MouseEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("input, textarea, select, [contenteditable='true'], .ctx-panel, .settings-backdrop")) return;
    const inInspector = !!target.closest(".inspector");
    const inMain = !!target.closest(".wb-main");
    if (!inInspector && !inMain) return;

    const entries: MenuEntry[] = [];
    if (inInspector) {
      const sc = scenesSurface();
      if (sc) {
        entries.push({
          type: "item",
          id: "scene-current",
          label: sc.activeName ? `当前预设：${sc.activeName}` : "当前：手动调参",
          disabled: true,
          onSelect: () => {},
        });
        entries.push({ type: "item", id: "scene-save", label: "把当前参数存为预设", onSelect: sc.save });
        if (sc.renameActive) {
          entries.push({
            type: "item",
            id: "scene-rename",
            label: "重命名当前预设…",
            icon: "pencil",
            onSelect: sc.renameActive,
          });
        }
        if (sc.removeActive) {
          entries.push({
            type: "item",
            id: "scene-remove",
            label: "删除当前预设",
            icon: "trash",
            danger: true,
            onSelect: sc.removeActive,
          });
        }
      }
    } else {
      const fs = filesSurface();
      if (fs) {
        entries.push({ type: "item", id: "add", label: "加入文件…", icon: "folder", onSelect: () => void fs.pick() });
        if (fs.sortable !== false) {
          entries.push({
            type: "item",
            id: "sort-name",
            label: "按文件名排序",
            checked: fs.sort?.key === "name",
            // 0/1 条时排序什么也不会变，别给一个点下去没反应的菜单项。
            hint: fs.count < 2 ? "清单不足 2 条" : undefined,
            disabled: fs.count < 2,
            onSelect: () => fs.sortBy("name", "asc"),
          });
          entries.push({
            type: "item",
            id: "restore-order",
            label: "恢复添加顺序",
            hint: fs.sort ? undefined : "已是添加顺序",
            disabled: !fs.sort,
            onSelect: fs.restore,
          });
        }
        entries.push({ type: "separator", id: "sep-files" });
        entries.push({
          type: "item",
          id: "clear",
          label: "清空清单",
          icon: "trash",
          danger: true,
          hint: fs.count ? `${fs.count} 条` : undefined,
          disabled: fs.count === 0,
          onSelect: fs.clear,
        });
      }
    }
    if (!entries.length) return;
    event.preventDefault();
    setSurfaceMenu({
      x: event.clientX,
      y: event.clientY,
      label: inInspector ? "参数菜单" : "主区菜单",
      entries,
    });
  };

  const currentSection = sections.find((section) => section.id === activeSection) ?? DEFAULT_SECTION;
  const query = search.trim().toLowerCase();

  const visibleMethods = useMemo(() => {
    if (!query) return currentSection.methods;
    const all = sections.flatMap((section) =>
      section.methods.filter(
        (method) => method.title.toLowerCase().includes(query) || method.desc.toLowerCase().includes(query),
      ),
    );
    return all;
  }, [currentSection, query]);

  const selectSection = (section: SectionDef) => {
    setActiveSection(section.id);
    setActiveMethod(null);
    setSearch("");
    setPhase("edit");
    patchSettings({ lastSection: section.id });
  };

  const pickMethod = (method: MethodDef) => {
    if (!method.implemented) {
      toast(`「${method.title}」本版尚未实现，已保留入口但不会执行转换。`, "info");
      return;
    }
    setActiveSection(method.sectionId);
    setSearch("");
    setPhase("edit");
    patchSettings({ lastSection: method.sectionId });

    // 启动默认载入该「方法」上次用过的预设；带撤销，避免覆盖刚调好的参数。
    const preset = lastPresetFor(method.id);
    if (preset) {
      const key = panelKeyFor(method.id);
      const before = key ? readNamespaced("panel:" + key) : null;
      applyPreset(preset);
      setPresetNonce((value) => value + 1);
      toast(`已载入上次预设「${preset.name}」`, "info", {
        label: "撤销",
        run: () => {
          if (!key) return;
          if (before === null) writeNamespaced("panel:" + key, "{}");
          else writeNamespaced("panel:" + key, before);
          setPresetNonce((value) => value + 1);
        },
      });
    }
    setActiveMethod(method);
  };

  const enqueued = (jobs: Job[]) => {
    jobs.forEach((job) => taskQueue.track(job));
    void taskQueue.refresh();
    // 加入就是把文件交给队列：这时用户才需要看列表，编辑态自动让位。
    setPhase("queue");
  };

  /**
   * 任务列表的开关各只有一个入口（第十八轮）：
   *   开 = 顶栏「队列」胶囊（列表收起时、或编辑态里才出现）；关 = 列表页签行右端的 ×。
   * 以前左栏底部还有一颗「任务中心」，它切的是 `tasksCollapsed` 而不是「看不看得见列表」：
   * 编辑态里列表本来就不显示，窄窗里列表本来就在抽屉，于是这颗按钮常常点了没反应——已删。
   */
  // 拖放桥（panels/shared 的 startWindowDropBridge）在拖动进出窗口时播报，这里只负责画那一层。
  useEffect(() => {
    const onHover = (event: Event) => setDropHover(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener("transmutio:drop-hover", onHover);
    return () => window.removeEventListener("transmutio:drop-hover", onHover);
  }, []);
  const openTasks = () => {
    setPhase("queue");
    if (narrow) setTasksOverlay(true);
    else {
      setTasksCollapsed(false);
      patchSettings({ taskListCollapsed: false });
    }
  };
  const closeTasks = () => {
    if (tasksOverlay) {
      setTasksOverlay(false);
      return;
    }
    setTasksCollapsed(true);
    patchSettings({ taskListCollapsed: true });
  };

  const ffmpegReady = Boolean(tools?.ffmpeg?.exists);
  // GPL 变体编译期固定 allowGpl=true；LGPL 版仍看本机设置（release 下无效）。
  const effectiveAllowGpl = Boolean(flavor?.id === "gpl" || settings.allowGplEncoders);
  const gplBlocked = Boolean(tools && !tools.build.lgplOk && !effectiveAllowGpl);
  // GPL 版必须配 GPL 构建：当前是 LGPL 构建时同样进入引导页。
  const gplBuildMissing = Boolean(
    flavor?.requireGplBuild && tools?.ffmpeg?.exists && tools.build.lgplOk && !tools.build.nonfree,
  );
  const needsSetup = !ffmpegReady || gplBlocked || gplBuildMissing;
  const running = taskState.stats.running + taskState.stats.queued;

  // 输出位置：默认写回源目录（后端以 @source 解析），自定义时使用表单路径。
  const outputDir = settings.outputDirMode === "custom" ? settings.outputDir : "@source";

  // 视图标识：变化时重建容器并重放一次入场动画（搜索输入不参与，避免每敲一个字闪一次）。
  const shownMethod =
    activeMethod ?? currentSection.methods.find((method) => method.implemented) ?? currentSection.methods[0] ?? null;
  const viewKey = activeMethod
    ? `method:${activeMethod.id}`
    : query
      ? "search"
      : `method:${shownMethod?.id ?? "none"}`;

  /**
   * 后端只发「有新路径」的信号，内容在这里取：冷启动时 WebView 还没加载完，
   * 直接推内容会丢；由前端来取，重复通知也不会重复入列。
   */
  const pullOpenPaths = useCallback(async () => {
    let paths: string[] = [];
    try {
      // 后端正常回数组；探针 mock 没这条命令时会回 null，一个「没有外部文件」的正常状态
      // 不该在页面里抛异常，所以这里按数组收。
      const taken = await api.takeOpenPaths();
      if (Array.isArray(taken)) paths = taken;
    } catch {
      return;
    }
    if (!paths.length) return;
    pendingOpen.current = [
      ...pendingOpen.current,
      ...paths.filter((path) => !pendingOpen.current.includes(path)),
    ];
    setOpenToken((token) => token + 1);
  }, []);

  useEffect(() => {
    void pullOpenPaths();
    const subscription = listen("open:paths", () => {
      void pullOpenPaths();
    });
    return () => {
      void subscription.then((off) => off());
    };
  }, [pullOpenPaths]);

  // 托盘「新建任务」：窗口已还原，这里直接把文件选择器打开，挑中的走与拖文件同一条入列链路。
  // 屏幕外验收时后端发 picker=false（系统对话框会抢前台，破坏「取证不占前台」），
  // 这条路径只回执、不弹框；回执里的 picker 字段让探针能分辨「刻意不弹」和「接线断了」。
  useEffect(() => {
    const subscription = listen<{ picker?: boolean }>("tray:new-task", (event) => {
      const offer = event.payload?.picker === true;
      void (async () => {
        if (!offer) {
          void api.ackTrayEvent("tray:new-task", "suppressed").catch(() => {});
          return;
        }
        let picked: string | string[] | null = null;
        try {
          const { open } = await import("@tauri-apps/plugin-dialog");
          picked = await open({ multiple: true, directory: false });
        } catch {
          picked = null;
        }
        void api.ackTrayEvent("tray:new-task", "offered").catch(() => {});
        const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
        if (!paths.length) return;
        pendingOpen.current = [
          ...pendingOpen.current,
          ...paths.filter((path) => !pendingOpen.current.includes(path)),
        ];
        setOpenToken((token) => token + 1);
      })();
    });
    return () => {
      void subscription.then((off) => off());
    };
  }, []);

  // 后端拦下了关闭（还有任务在跑）：弹一次确认，让用户自己决定退不退。
  useEffect(() => {
    const subscription = listen<number>("app:close-blocked", (event) => {
      setClosePending(event.payload ?? 0);
    });
    return () => {
      void subscription.then((off) => off());
    };
  }, []);

  // 外部送进来的文件：先按类型选落点，再等面板把队列注册好之后投进去。
  useEffect(() => {
    if (!openToken) return;
    const paths = pendingOpen.current;
    if (!paths.length) return;
    const kind = dominantKind(paths) as OpenKind | null;
    const target = kind ? findMethod(PRIMARY_METHOD[kind]) : null;
    if (!kind || !target) {
      pendingOpen.current = [];
      toast("这些文件不支持，没有加入", "error");
      return;
    }
    const here = (activeMethod?.sectionId ?? null) as OpenKind | null;
    if (here !== kind) {
      // 冷启动：还没进任何方法，直接进该类型的主方法，别让人先点一下才看见文件。
      if (here === null) {
        adoptMethod(target);
        return;
      }
      // 运行中当前方法不处理这类文件：不擅自换方法（会清掉面板里已加的文件），只给出口。
      const signature = `${kind}:${paths.join("|")}`;
      if (openNotice.current !== signature) {
        openNotice.current = signature;
        toast(`这 ${paths.length} 个文件属于${target.title}`, "info", {
          label: `切到${target.title}`,
          run: () => adoptMethod(target),
        });
      }
      return;
    }
    // 分区对上了：投给当前方法的队列；面板刚重建时可能还没注册，重试几次再放弃。
    const batch = filterByKind(paths, kind);
    let tries = 0;
    let timer = window.setTimeout(function deliver() {
      void routeDrop(batch, null).then((ok) => {
        if (ok) {
          pendingOpen.current = pendingOpen.current.filter((path) => !batch.includes(path));
          openNotice.current = "";
          return;
        }
        if (tries++ < 3) timer = window.setTimeout(deliver, 150);
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [openToken, activeMethod, adoptMethod, toast]);

  const renderPanel = () => {
    // 搜索态才出结果列表；常态下中栏永远是「当前方法」的参数面板，
    // 方法入口只在左栏，与设计稿一致。
    if (!activeMethod && query) {
      return (
        <MethodGrid
          title={`搜索：${search}`}
          subtitle={`在所有分区中找到 ${visibleMethods.length} 个方法`}
          methods={visibleMethods}
          onPick={pickMethod}
          onUnimplemented={pickMethod}
        />
      );
    }
    if (!shownMethod) return null;
    const common = {
      outputDir,
      ffmpegReady,
      // 队列里有任务在跑时，中栏底栏改说「参数改动只影响之后加入的文件」（v12 稿的提示）。
      busyCount: running,
      // "@source" 是「使用源文件夹」的哨兵值：只切模式，不清掉上次记住的自定义目录。
      onChangeOutputDir: (dir: string) =>
        dir === "@source"
          ? patchSettings({ outputDirMode: "source" })
          : patchSettings({ outputDir: dir, outputDirMode: "custom" }),
      onEnqueued: enqueued,
      // 编辑台只在编辑态出现：队列态中栏窄回 312，编辑台在这里没有位置。
      editing: phase === "edit",
      toast,
      onBack: () => setActiveMethod(null),
    };
    const panelKey = `${shownMethod.id}:${presetNonce}`;
    if (shownMethod.panel === "video")
      return <VideoPanel key={panelKey} methodId={shownMethod.id} caps={caps} {...common} />;
    if (shownMethod.panel === "audio")
      return <AudioPanel key={panelKey} methodId={shownMethod.id} caps={caps} {...common} />;
    if (shownMethod.panel === "image") return <ImagePanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "sequence")
      return <SequencePanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "frames") return <FramesPanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "collage")
      return <CollagePanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "exif") return <ExifPanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "avif") return <AvifPanel key={panelKey} methodId={shownMethod.id} {...common} />;
    if (shownMethod.panel === "heic") return <HeicPanel key={panelKey} methodId={shownMethod.id} {...common} />;
    return null;
  };

  // 底栏高度随方法/相位变（有没有预检按钮与估算行）：toast 堆跟着它抬起来，
  // 永远落在底栏上方，不压「加入文件」（U-05/U-20）。
  useEffect(() => {
    if (!bootDone || needsSetup) {
      setToastBottom(null);
      return;
    }
    const bar = document.querySelector<HTMLElement>(".bottombar");
    if (!bar) {
      setToastBottom(null);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = bar.getBoundingClientRect().top;
      // 布局还没落位时 top 会是 0（甚至负数），照它算会把 toast 堆顶出视口。
      if (top < 120) return;
      setToastBottom(Math.round(window.innerHeight - top) + 12);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    const ro = new ResizeObserver(schedule);
    ro.observe(bar);
    window.addEventListener("resize", schedule);
    const late = window.setTimeout(schedule, 150);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(late);
    };
  }, [bootDone, needsSetup, phase, shownMethod?.id]);

  /** 状态栏只报数量（U-76）：以前把六个软编全名串在底栏里，1400 宽下占掉三分之一。
      名字进 title，选编码器时右栏本来就逐个标了可用与否。 */
  const softEncoderIds = caps
    ? caps.videoEncoders
        .filter((encoder) => encoder.available && encoder.allowed && !encoder.hardware)
        .map((encoder) => encoder.id)
    : [];
  const hardEncoders = caps
    ? caps.videoEncoders.filter((encoder) => encoder.available && encoder.allowed && encoder.hardware).length
    : 0;

  /**
   * 队列相位的列怎么分（U-19）：配置栏是主工作面，任务列表是有界副列。
   * 以前队列态把配置栏压到 312px，量到面板主区只剩 150px、参数栏 311，
   * 说明块折两行——那是「批次为中心的工作台」，配置栏反成配角。
   * 现在：配置栏 ≥ 560（面板自身最小可用宽：参数栏 320 + 主区 240），
   * 列表列 clamp(320, 30%, 440)；窗口放不下两列时列表收进抽屉，靠顶栏胶囊开。
   */
  const tasksHidden = phase === "queue" && (tasksCollapsed || narrow);

  /**
   * 抽屉开着时接管 Esc 与 Tab——和点背板、点右上角关闭同一个出口。
   * 抽屉是模态（role=dialog + 背板），键盘也必须当模态：不接管 Tab 时，
   * 20 步里有 17 步落到遮罩背后的主界面上（U-54）。打开时把焦点搬进来，
   * 关闭时（三种出口都汇到这里）还给打开它的那颗胶囊。
   */
  useEffect(() => {
    if (!tasksOverlay) return;
    const drawer = tasksDrawerRef.current;
    if (!drawer) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () =>
      [...drawer.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetWidth > 0 && el.offsetHeight > 0 && !el.hasAttribute("inert"));
    // 打开即进场：先落在关闭按钮上（抽屉里第一个可操作项），读屏也好有个落点。
    (drawer.querySelector<HTMLElement>(".tasks-drawer-close") ?? focusables()[0])?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setTasksOverlay(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const now = document.activeElement as HTMLElement | null;
      const at = now ? items.indexOf(now) : -1;
      if (at === -1) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0]).focus();
        return;
      }
      if (!event.shiftKey && at === items.length - 1) {
        event.preventDefault();
        items[0].focus();
        return;
      }
      if (event.shiftKey && at === 0) {
        event.preventDefault();
        items[items.length - 1].focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [tasksOverlay]);

  /** 列表节点：列里与抽屉里共用同一份元素描述，props 只写一处（只有列里带 ×）。 */
  const taskListNode = (closeable: boolean) => (
    <TaskList
      tasks={taskState.tasks}
      stats={taskState.stats}
      selected={selectedTask}
      onSelect={setSelectedTask}
      onCancel={(id) => {
        void taskQueue.cancel(id).catch((error) => toast(`取消失败：${error}`, "error"));
      }}
      onRetry={(id) => {
        void taskQueue.retry(id).catch((error) => toast(`重试失败：${error}`, "error"));
      }}
      onOpenOutput={(id) => {
        void taskQueue.openOutput(id).catch((error) => toast(`打开目录失败：${error}`, "error"));
      }}
      onOpenLog={(id) => {
        void api.openJobLog(id).catch((error) => toast(`打开日志失败：${error}`, "error"));
      }}
      onClearFinished={() => {
        void api
          .removeFinished()
          .then(() => taskQueue.refresh())
          .catch((error) => toast(`清理失败：${error}`, "error"));
      }}
      onRemoveOne={(id) => {
        void api
          .removeJobs([id])
          .then(async (removed) => {
            await taskQueue.refresh();
            if (!removed.length) toast("这个任务正在跑，先取消再移除", "info");
          })
          .catch((error) => toast(`移除失败：${error}`, "error"));
      }}
      onClearAll={() => {
        const ids = taskState.tasks.map((job) => job.id);
        if (!ids.length) return;
        void api
          .removeJobs(ids)
          .then(async (removed) => {
            await taskQueue.refresh();
            const skipped = ids.length - removed.length;
            toast(
              skipped ? `已清掉 ${removed.length} 行，${skipped} 行正在跑未清` : `已清掉 ${removed.length} 行`,
              skipped ? "info" : "ok",
            );
          })
          .catch((error) => toast(`清空失败：${error}`, "error"));
      }}
      concurrency={settings.concurrency}
      onConcurrency={(value) => patchSettings({ concurrency: value })}
      paused={queuePaused}
      onPause={togglePause}
      onRecfg={async (target) => {
        try {
          const report = await api.recfgJobs({
            ids: target.ids,
            kind: target.kind,
            letter: target.letter,
            name: target.name,
            params: target.params,
          });
          await taskQueue.refresh();
          const skipped = report.skippedKind + report.skippedRunning + report.skippedMissing;
          toast(
            skipped
              ? `已把 ${report.changed} 行换成 ${target.label}，${skipped} 行跳过`
              : `已把 ${report.changed} 行换成 ${target.label}`,
            skipped ? "info" : "ok",
          );
        } catch (error) {
          toast(`换配置失败：${error}`, "error");
        }
      }}
      onClose={closeable ? closeTasks : undefined}
      onRemove={async (ids) => {
        try {
          // remove_jobs 返回的是「真删掉的 id」，不是「留下的 id」——以前这行把它当 kept 用，
          // 于是提示永远是反的（删光了还说「N 行正在跑未移除」）。
          const removed = await api.removeJobs(ids);
          await taskQueue.refresh();
          const skipped = ids.length - removed.length;
          if (removed.length || skipped) {
            toast(
              skipped ? `已移除 ${removed.length} 行，${skipped} 行正在跑未移除` : `已移除 ${removed.length} 行`,
              skipped ? "info" : "ok",
            );
          }
        } catch (error) {
          toast(`移除失败：${error}`, "error");
        }
      }}
    />
  );

  return (
    <div
      className="app"
      // 数字输入守卫（U-24）：在根节点统一按控件自己的 min/max 执行，46 个输入一起管住。
      onInputCapture={guardNumberInput}
      onBlurCapture={(event) => guardNumberBlur(event, toast)}
    >      {/* 投放区不再占面板位置：拖动时整窗浮一层，松手即入当前方法的清单 */}
      {dropHover ? (
        <div className="dropveil" aria-hidden="true">
          <span>松手即加入当前方法的文件列表</span>
        </div>
      ) : null}
      {bootDone && !needsSetup ? (
        <header className="top">
          <button
            type="button"
            className="ibtn"
            title={settings.navCollapsed ? "显示侧栏" : "隐藏侧栏"}
            aria-label={settings.navCollapsed ? "显示侧栏" : "隐藏侧栏"}
            aria-pressed={!settings.navCollapsed}
            onClick={() => patchSettings({ navCollapsed: !settings.navCollapsed })}
          >
            <Icon name="sidebar" size={16} />
          </button>
          <div className="brand">
            Transmutio
          </div>
          <span className="sp" />
          <button
            type="button"
            className="pill"
            title={`引擎：FFmpeg ${tools?.ffmpegVersion ?? "未检测"} · ${
              caps?.videoEncoders.filter((item) => item.available && item.allowed && item.hardware).length ?? 0
            } 个硬件编码器可用`}
          >
            <span className="eng" data-ok={ffmpegReady ? "1" : "0"}>
              <i />
            </span>
            <span>{ffmpegReady ? "就绪" : "未就绪"}</span>
          </button>
          {phase === "edit" || tasksHidden ? (
            <button
              type="button"
              className="pill qpill"
              // 一个动作：把列表真的摆出来（编辑态切到队列相、窄窗开抽屉、宽窗把列展开），
              // 不再「切一个看不见的状态」。
              onClick={openTasks}
              title={`${queuePaused ? "已暂停 · " : ""}正在跑 ${taskState.stats.running} · 排队 ${taskState.stats.queued} · 列表共 ${taskState.stats.total} 条（点开任务列表）`}
              aria-label={`任务队列：${queuePaused ? "已暂停，" : ""}${taskState.stats.running} 在跑，${taskState.stats.queued} 排队`}
            >
              <span
                className="qdot"
                aria-hidden="true"
                data-busy={taskState.stats.running > 0 ? "1" : "0"}
                data-qpause={queuePaused ? "1" : "0"}
              />
              {/* 「队列」后面只跟状态，不再复述一遍数字：以前是「队列 N」+「N 在跑」，
                  同一个数在同一颗胶囊里出现两次（U-17）。
                  暂停压在最前：1080 档任务列表是抽屉，列表里的状态条收起时 rect 为 0，
                  这颗常驻胶囊才是「队列不跑了」唯一一定看得见的地方。 */}
              <span>队列</span>
              <span className="qfaint">
                {[
                  queuePaused ? "已暂停" : "",
                  taskState.stats.running ? `${taskState.stats.running} 在跑` : "",
                  taskState.stats.queued ? `${taskState.stats.queued} 排队` : "",
                ]
                  .filter(Boolean)
                  .join(" · ") || "空闲"}
              </span>
              <Icon name="chevron-right" size={11} />
            </button>
          ) : null}
          {settings.navCollapsed ? null : (
            // 收起态侧栏只渲染分组图标，搜索框不存在；这时留着就是点不动的死按钮。
            <button type="button" className="pill" onClick={openAllMethods} title="搜索全部功能（⌘K）">
              <Icon name="grid" size={13} />
              全部功能
              <kbd className="kbd">⌘K</kbd>
            </button>
          )}
          <button
            type="button"
            className="ibtn"
            title={resolvedDark ? "切换到浅色模式" : "切换到深色模式"}
            aria-label={resolvedDark ? "切换到浅色模式" : "切换到深色模式"}
            onClick={toggleBrightness}
          >
            <Icon name={resolvedDark ? "sun" : "moon"} size={16} />
          </button>
          {/* 设置紧挨主题：左栏底部那条已经删掉，顶栏这一对是唯一的「全局」入口（U-64）。 */}
          <button
            type="button"
            className="ibtn"
            title="设置"
            aria-label="设置"
            onClick={() => setSettingsOpen(true)}
          >
            <Icon name="settings" size={16} />
          </button>
        </header>
      ) : null}
      <div
        className={`body ${settings.navCollapsed ? "rail" : ""} ${!bootDone || needsSetup ? "plain" : ""} ${
          tasksHidden ? "tasks-hidden" : ""
        }`}
        // 相位要如实写：引导页也是 "edit" 的话，三栏相位规则（含 .rail 的 64px 第一列）会把
        // SetupWizard 整个塞进侧栏那一列，文字被压成一列竖排。
        data-phase={!bootDone ? "boot" : needsSetup ? "setup" : phase}
      >
        {!bootDone ? (
          // 首次探测未完成：只铺应用底色，不渲染引导页（否则每次启动都会先闪一下引导页再跳主界面）。
          <div className="app-boot" aria-hidden="true" />
        ) : needsSetup ? (
          <SetupWizard
            tools={tools}
            flavor={flavor}
            settings={settings}
            probing={probing}
            onPatch={patchSettings}
            onReprobe={() => void bootTools(settingsStore.get().ffmpegPath, true)}
            onInstalled={(info) => {
              const path = info.ffmpeg?.path ?? "";
              patchSettings({ ffmpegPath: path });
              void bootTools(path, true);
            }}
            onDevOverride={() => {
              patchSettings({ allowGplEncoders: true });
              void bootTools(settingsStore.get().ffmpegPath, true);
            }}
            toast={toast}
          />
        ) : (
          <>
            <SideNav
              activeSection={activeSection}
              activeMethodId={shownMethod?.id ?? null}
              collapsed={settings.navCollapsed}
              search={search}
              onSelectSection={selectSection}
              onPickMethod={pickMethod}
              onSearch={setSearch}
            />
            <section className="mid" aria-label="配置" onContextMenu={openSurfaceMenu}>
              <div className="view" key={viewKey}>
                {renderPanel()}
              </div>
              {surfaceMenu ? (
                <ContextMenu
                  x={surfaceMenu.x}
                  y={surfaceMenu.y}
                  entries={surfaceMenu.entries}
                  label={surfaceMenu.label}
                  onClose={() => setSurfaceMenu(null)}
                />
              ) : null}
            </section>
            {tasksOverlay ? null : taskListNode(true)}
          </>
        )}
      </div>

      {/* 窄窗 / 手动收起时的任务列表：同一份节点放进右侧抽屉，配置栏不再被压窄（U-19）。 */}
      {tasksOverlay && bootDone && !needsSetup ? (
        <div className="drawer-backdrop" onPointerDown={() => setTasksOverlay(false)}>
          <div
            className="drawer tasks-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="任务列表"
            ref={tasksDrawerRef}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {/* 抽屉要有可见出口：只靠点背板，用户得先猜这里能点外面。Esc 同样可关。 */}
            <button
              type="button"
              className="iconbtn tasks-drawer-close"
              title="收起任务列表"
              aria-label="收起任务列表"
              onClick={() => setTasksOverlay(false)}
            >
              <Icon name="close" size={14} />
            </button>
            {taskListNode(false)}
          </div>
        </div>
      ) : null}

      <div className="statusbar">
        <span>
          <span className={`dot ${ffmpegReady ? "" : "bad"}`} />
          {ffmpegReady ? `FFmpeg ${tools?.ffmpegVersion ?? "已就绪"}` : "未找到 FFmpeg"}
        </span>
        {bootDone && !needsSetup ? (
          <>
            <span
              // GPL / LGPL 是变体名，不是告警：常态一律中性胶囊，只有「缺 x264/x265」或 nonfree
              // 这种真限制才在结论那一段上警告色（U-82）。
              className="flavor-tag"
              // 完整构建串只放 title 里（悬停可查），常驻只留「有没有 x264/x265」——
              // 原样印出来是「Transmutio GPL · GPL · FFmpeg 构建：GPL（含 libx264/libx265）」，GPL 说三遍（U-08）。
              title={
                flavor
                  ? `${flavor.productName} · ${flavor.licenseLabel} · FFmpeg 构建 ${
                      tools?.build.nonfree ? "nonfree" : tools?.build.gpl ? "GPL（含 libx264/libx265）" : "LGPL（无 libx264/libx265）"
                    } · 更新通道 ${flavor.updateChannel}`
                  : "变体信息不可用"
              }
            >
              {flavor ? flavor.productName : "变体未知"}
              <span
                className="flavor-build"
                // 「缺 x264/x265」（LGPL 构建）与 nonfree 都是真限制，warning 只落在这段结论上，
                // 不染整颗胶囊（U-82）。
                style={
                  tools && (tools.build.nonfree || !tools.build.gpl)
                    ? { color: "var(--ds-color-warn)" }
                    : undefined
                }
              >
                {tools
                  ? ` · ${tools.build.nonfree ? "nonfree" : tools.build.gpl ? "x264/x265 可用" : "x264/x265 缺失"}`
                  : " · 构建未知"}
              </span>
            </span>
            {/* U-136：这里原来写 `softEncoderIds.length || "—"`，0 个软编会印破折号，
                而同一行的硬编 0 印的是 `0` —— 同一行两个 0 两种画法。0 就是 0。 */}
            <span
              className="stat-enc"
              title={
                caps
                  ? `软编 ${softEncoderIds.length} 项：${softEncoderIds.join(" / ") || "无"} · 硬编 ${hardEncoders} 项可用`
                  : "编码能力探测中"
              }
            >
              软编 {softEncoderIds.length} · 硬编 {hardEncoders}
            </span>
          </>
        ) : null}
        <span className="spacer" />
        {/* 引导页（或首屏未就绪）时右侧只留版本与平台：没 ffmpeg 就没有编码能力，
            也没有队列可言，印一串「软编 — · 硬编 0 · 运行 0 · 排队 0」是空话（U-95）。 */}
        {bootDone && !needsSetup ? (
          <span>
            并发 {settings.concurrency} · 运行 {taskState.stats.running} · 排队 {taskState.stats.queued}
          </span>
        ) : null}
        {/* U-138：工具还没读到时原来印「v1.8.8 · —/—」，破折号被斜杠拼成一句最像读数。
            没读到就不写这一节，读到了再出。 */}
        <span>
          {[appVersion ? `v${appVersion}` : "", tools ? `${tools.platform}/${tools.arch}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      <SettingsSheet
        open={settingsOpen}
        settings={settings}
        flavor={flavor}
        tools={tools}
        caps={caps}
        appVersion={appVersion}
        probing={probing}
        onClose={() => setSettingsOpen(false)}
        onPatch={(patch) => {
          patchSettings(patch);
          if (patch.allowGplEncoders !== undefined) {
            void bootTools(settingsStore.get().ffmpegPath, true);
          }
        }}
        onApplyPath={(path) => {
          patchSettings({ ffmpegPath: path });
          // U-94：以前填了一条用不了的路径，解析会静默回退到自动查找，用户以为指定的就是它。
          // 只有真出问题才弹一句：说清「这条用不了」和「现在实际用的是哪条」。
          void bootTools(path, true).then((info) => {
            if (!info || !path.trim() || info.ffmpeg?.source === "custom") return;
            toast(
              info.ffmpeg
                ? `这条路径用不了：已回退到 ${info.ffmpeg.path}`
                : "这条路径用不了：机上也没找到别的 ffmpeg",
              "error",
            );
          });
        }}
        onReprobe={() => reprobe(true)}
        onExportDiagnostics={async () => {
          const { exportDiagnostics } = await import("./lib/telemetry");
          return exportDiagnostics();
        }}
        toast={toast}
      />

      {toasts.length ? (
        <div className="toasts" style={toastBottom === null ? undefined : { bottom: toastBottom }}>
          {toasts.map((item) => (
            <div key={item.id} className={`toast ${item.kind === "info" ? "" : item.kind}`}>
              <span>{item.text}</span>
              {item.action ? (
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    item.action?.run();
                    setToasts((prev) => prev.filter((toastItem) => toastItem.id !== item.id));
                  }}
                >
                  {item.action.label}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* 关闭确认：后端拦住关闭后发 `app:close-blocked`，这里问一句再决定退不退。 */}
      {closePending !== null ? (
        <CloseGuard
          pending={closePending}
          onCancel={() => setClosePending(null)}
          onConfirm={() => {
            setClosePending(null);
            void api.confirmExit();
          }}
        />
      ) : null}
    </div>
  );
}
