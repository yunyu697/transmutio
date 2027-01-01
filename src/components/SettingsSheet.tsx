import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { higColors, paletteIds, palettes, resolveMode } from "@transmutio/design-tokens";
import { api, type Capabilities, type FlavorInfo, type NotifyTrace, type ToolsInfo } from "../lib/api";
import { systemPrefersDark, type Settings } from "../lib/settings";
import { trayOption } from "../lib/trayOption";
import { Icon } from "./Icon";
import { Help } from "./Help";
import { Field, Segmented, SwitchRow } from "../panels/shared";
import { UpdatePanel } from "./UpdatePanel";
import { applyPreset, collectPreset } from "../lib/presetPrefs";

/**
 * 设置弹窗：左侧分组导航 + 右侧单组内容。
 * 原来八组在一条长列表里竖排，改一个选项要滚过 FFmpeg 与能力明细；
 * 这里按「用户要改什么」拆组，右侧一次只渲染一组，导航列常驻但只占 208px。
 */
const SECTIONS = [
  { id: "appearance", label: "外观与语言", icon: "sun" },
  { id: "task", label: "任务与输出", icon: "folder" },
  { id: "ffmpeg", label: "FFmpeg", icon: "chip" },
  { id: "caps", label: "硬件能力", icon: "gpu" },
  { id: "license", label: "许可策略", icon: "alert" },
  { id: "preset", label: "预设", icon: "document" },
  { id: "diag", label: "诊断与更新", icon: "retry" },
  { id: "about", label: "关于", icon: "info" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

/**
 * 每组标题旁的问号文字（U-72）。
 * 以前「明暗 / 配色」的关系与「界面语言只有简中」是面板下方两段常驻说明，占版面又没人读第二遍；
 * 现在只在需要时展开，默认界面上只有一个 ?。
 */
/** 探测时间只给人看「哪天几点」：原始缓存指纹是排查用的机器串，收进本组问号（U-102）。 */
function probeStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 把后端那份通知留痕翻成一行话（P-94）。
 * 这里只翻译已经发生的事实：不判断「该不该发」、不预演下一次——那个判断只在后端 compose 一处。
 * 关闭态要说明「关着所以没发」，不能留空：空行读起来像「发过了但内容没了」。
 */
function notifyLine(trace: NotifyTrace | null, enabled: boolean): string {
  const when = (ms?: number) => {
    if (!ms) return "";
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  if (!enabled) return trace?.at ? `通知已关闭（上次 ${when(trace.at)} 未发送）` : "通知已关闭";
  if (!trace?.at) return "还没有跑完过整批任务";
  if (trace.ok) return `${when(trace.at)} 已发送：${trace.title || "（无标题）"}`;
  if (trace.error) return `${when(trace.at)} 发送失败：${trace.error}`;
  return `${when(trace.at)} 未发送`;
}

/* U-107：明细按家族分组。35 项平铺能扫，但看不出「这台机器是 NVIDIA 还是 Intel」；
   组头只认 id 后缀这一处真值，不在前端另立一张家族表。 */
type CapFamily = "nvenc" | "amf" | "qsv" | "videotoolbox" | "d3d12va" | "vaapi" | "sw" | "audio" | "decode";
type CapRow = { key: string; title: string; sub?: string; family: CapFamily };
const FAMILY_ORDER: CapFamily[] = ["nvenc", "amf", "qsv", "videotoolbox", "d3d12va", "vaapi", "sw", "audio", "decode"];
const FAMILY_LABEL: Record<CapFamily, string> = {
  nvenc: "NVENC · NVIDIA",
  amf: "AMF · AMD",
  qsv: "QSV · Intel",
  videotoolbox: "VideoToolbox · Apple",
  d3d12va: "D3D12VA · Windows",
  vaapi: "VAAPI · Linux",
  sw: "软件编码",
  audio: "音频编码",
  decode: "硬件解码",
};
function encoderFamily(id: string): CapFamily {
  const tail = id.slice(id.lastIndexOf("_") + 1);
  return (["nvenc", "amf", "qsv", "videotoolbox", "d3d12va", "vaapi"] as CapFamily[]).includes(tail as CapFamily)
    ? (tail as CapFamily)
    : "sw";
}

const SECTION_HELP: Partial<Record<SectionId, string>> = {
  appearance:
    "明暗只决定亮度基调，配色方案是一整套色板（背景、卡片、边框、文字、强调与状态色一起换）；两者可任意组合并分别记住。默认配色下四套配色暂不参与，明暗照常生效；点回任一套配色即切回。界面间距只有标准与紧凑两档，与配色、明暗无关。语言：本版仅简体中文，en-US 词典尚未完成，暂不提供切换。",
  task:
    "每个面板默认「加序号」：同名时生成「文件名 (1).ext」，绝不覆盖已有文件。跳过 / 覆盖需在面板的「输出命名」里显式选择。批次完成后可以自动打开输出目录。",
  ffmpeg:
    "路径留空时按内置搜索顺序自动查找。构建许可必须与发行变体匹配：GPL 版只接受 GPL 构建（含 libx264 / libx265），LGPL 版只接受 LGPL 构建；含 nonfree 组件的构建任何变体都不接受。下载源只影响引导页的取包地址。",
  caps: "探测器取一小段样本，让每个编码器真编一次、每个解码加速真解一次；结果缓存，本机硬件或 FFmpeg 构建变了才重探。",
  license:
    "GPL 版：allowGpl 编译期固定为 true，设置项与环境变量都不能关闭，只接受 GPL 构建的 FFmpeg。LGPL 发布版：编译期固定拒绝 GPL / nonfree，没有开关；如需 x264 / x265 软件编码请改用 GPL 版。开发版可临时放行，仅用于本机验证，不得随包分发。",
  preset:
    "预设包含面板参数、输出命名策略与「批次完成后」动作，不含本机路径、输出目录或凭据。导入时会校验版本、字段白名单与字段类型，非法字段逐条报错，不会被静默忽略。",
  diag: "安装前会校验包的大小、SHA-256 与 minisign 签名；公钥随包内置（src-tauri/updater.pub），缺失时只允许检查与下载，安装会被拒绝。",
};

export function SettingsSheet({
  open,
  settings,
  flavor,
  tools,
  caps,
  appVersion,
  probing,
  onClose,
  onPatch,
  onApplyPath,
  onReprobe,
  onExportDiagnostics,
  toast,
}: {
  open: boolean;
  settings: Settings;
  flavor: FlavorInfo | null;
  tools: ToolsInfo | null;
  caps: Capabilities | null;
  /** 运行时版本（Tauri getVersion），关于页不再写死版本号。 */
  appVersion: string;
  probing: boolean;
  onClose: () => void;
  onPatch: (patch: Partial<Settings>) => void;
  onApplyPath: (path: string) => void;
  onReprobe: () => void;
  onExportDiagnostics: () => Promise<string>;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
}) {
  const [active, setActive] = useState<SectionId>("appearance");
  const [ffmpegPath, setFfmpegPath] = useState(settings.ffmpegPath);
  /** 硬件能力明细默认收起：35 项编码器明细会把下面的设置推到很远，只留摘要。 */
  const [capDetailOpen, setCapDetailOpen] = useState(false);
  /** 明细里的「用不了」那一组：默认折起，展开才给每项原因（U-102）。 */
  const [capBlockedOpen, setCapBlockedOpen] = useState(false);
  /** 明细里的搜索与状态筛选（U-105）：35 项平铺要滚到底才知道要的那个在不在。只给控件，不加说明句。 */
  const [capQuery, setCapQuery] = useState("");
  const [capFilter, setCapFilter] = useState<"all" | "ready" | "blocked">("all");
  /**
   * 展开明细时钉住弹窗顶边（px），让它往下长到视口底留 16px 为止（U-103）。
   * 弹窗高度由内容撑、又垂直居中：不钉顶边，展开会把顶边往上顶 179px、刚点的按钮跟着跑（U-53）；
   * 但上一版把高度连同顶边一起冻在展开前，16 项可用一屏只看得到 3 行多（U-103）。
   * 现在只钉顶边 + 给到视口的高度上限，按钮不动、一屏能看满。
   */
  const [anchor, setAnchor] = useState<{ top: number; cap: number } | null>(null);
  /* 关窗行为存在后端数据根（便携模式下跟着 exe 走），所以这里读一次、改一次都走后端命令；
     读失败按旧语义「退出」显示，不让设置页因为一条偏好空转。 */
  const [closeAction, setCloseAction] = useState<"exit" | "tray">("exit");
  /** 系统偏好是否深色：只用于「跟随系统」那行的解析结果，系统切换时跟着变。 */
  const [sysDark, setSysDark] = useState(systemPrefersDark);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  /** 打开前焦点在谁身上：关闭后要还回去，不能把键盘用户丢到主区某个方法按钮上。 */
  const openerRef = useRef<HTMLElement | null>(null);

  /* 关窗行为与托盘可用性都只读一次不够：弹窗是常驻挂载的（`open` 只控制显隐），
     挂载时读到的是启动那一刻的值，外面改过就过期（P-96 与 P-94 同一条口径）。
     托盘可用性决定「驻留托盘」能不能选——托盘没建起来时选它，关窗后窗口消失、
     托盘没有图标，只能再双击 exe 找回。available 读失败按「可用」处理，不锁功能。 */
  const [trayAvailable, setTrayAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!open) return;
    void api
      .getCloseAction()
      .then((value) => setCloseAction(value === "tray" ? "tray" : "exit"))
      .catch(() => setCloseAction("exit"));
    void api
      .trayState()
      .then((state) => setTrayAvailable(state.available === true))
      .catch(() => setTrayAvailable(null));
  }, [open]);

  /* 完成通知与关窗行为同一条口径：存后端数据根（便携模式下跟着 exe 走）。
     读失败按关显示——默认关，不替用户打开系统通知。
     弹窗是常驻挂载的（`open` 只控制显隐），所以不能只在挂载时读一次：那样设置页永远显示
     启动那一刻的值，外面改过（另一个实例、探针、托盘）就过期。每次打开都重读。 */
  const [notifyOnDone, setNotifyOnDone] = useState(false);
  useEffect(() => {
    if (!open) return;
    void api
      .getNotifyOnDone()
      .then((value) => setNotifyOnDone(value === true))
      .catch(() => setNotifyOnDone(false));
  }, [open]);

  /* 最近一次通知留痕（P-94）：与开关同一次读，改完开关要重读——关掉后这行必须立刻改口，
     否则用户会以为「上次那条是这一版发的」。读失败按「没有记录」显示，不编一句话填上。 */
  const [notifyTrace, setNotifyTrace] = useState<NotifyTrace | null>(null);
  const readNotifyTrace = () => {
    void api
      .notifyState()
      .then((state) => setNotifyTrace(state.trace ?? null))
      .catch(() => setNotifyTrace(null));
  };
  useEffect(() => {
    if (!open) return;
    readNotifyTrace();
  }, [open]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSysDark(query.matches);
    setSysDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  /* 钉住顶边的量法：顶边取面板当前位置，太靠下就上抬到还留得下 360 的高度；
     高度上限一路到视口底留 16px。
     U-108（计划里的 P-03）量过之后撤回了「按视口 60% / 按内容抬顶边」两个改法：
     1400×880 实测收起时 top=223、展开上限 606、内容 692 —— 要让 16 行全显就得把顶边抬到 16，
     那正是 U-53 否掉的「刚点的按钮跟着跑」（抬 207px）。高度这条到此为止，不再动几何。 */
  const pinTop = (): { top: number; cap: number } => {
    const vh = window.innerHeight || 800;
    const rect = modalRef.current?.getBoundingClientRect();
    const top = Math.max(16, Math.min(rect ? rect.top : (vh - 400) / 2, vh - 376));
    return { top, cap: Math.max(240, vh - top - 16) };
  };

  /* 窗口一变高矮，钉住的位置与上限都要重算，别把弹窗留在视口外。 */
  useEffect(() => {
    if (!anchor) return;
    const onResize = () => setAnchor(pinTop());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  const resolvedMode = resolveMode(settings.brightness, sysDark);
  const modeLabel = resolvedMode === "dark" ? "深色" : "浅色";

  /* 弹窗开着时接管 Esc / Tab / 上下键：Esc 关，Tab 在弹窗内循环（焦点陷阱），
     方向键在导航项之间移动，和左侧列表的视觉方向一致。 */
  useEffect(() => {
    if (!open) return;
    const FOCUSABLE =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        const root = modalRef.current;
        if (!root) return;
        const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (el) => el.offsetWidth > 0 && el.offsetHeight > 0 && !el.hasAttribute("inert"),
        );
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const now = document.activeElement as HTMLElement | null;
        if (!now || !root.contains(now)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }
        if (!event.shiftKey && now === last) {
          event.preventDefault();
          first.focus();
          return;
        }
        if (event.shiftKey && (now === first || now === root)) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const index = SECTIONS.findIndex((item) => item.id === active);
      const step = event.key === "ArrowDown" ? 1 : SECTIONS.length - 1;
      const next = SECTIONS[(index + step) % SECTIONS.length];
      event.preventDefault();
      setActive(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, active, onClose]);

  /* 开：记住是谁打开的；关：把焦点还给那个按钮。 */
  useEffect(() => {
    if (open) {
      const el = document.activeElement;
      openerRef.current = el instanceof HTMLElement ? el : null;
      return;
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && document.contains(opener)) opener.focus();
  }, [open]);

  /* 换组就解除钉住：别的组有自己的自然高度，留着旧顶边会让短内容贴在下方。 */
  useEffect(() => {
    setAnchor(null);
  }, [active]);

  /* 打开后把焦点移到内容区，键盘与读屏都从当前组开始，而不是停在触发的按钮上。 */
  useEffect(() => {
    if (open) paneRef.current?.focus();
  }, [open, active]);

  if (!open) return null;

  const capOk = caps ? caps.videoEncoders.filter((item) => item.available && item.allowed).length : 0;
  const capTotal = caps ? caps.videoEncoders.length : 0;
  const capAudioOk = caps ? caps.audioEncoders.filter((item) => item.available && item.allowed).length : 0;
  const capAudioTotal = caps ? caps.audioEncoders.length : 0;
  const capDecodeOk = caps ? caps.decodeAccels.filter((item) => item.available).length : 0;
  const capDecodeTotal = caps ? caps.decodeAccels.length : 0;
  /* P-16：这一页不能只有一个总数——按厂商拆开，谁能用谁不能用一眼可见。
     没探测到该厂商的编码器就不出这一行（不写「0/0」占位）。 */
  const capHwFamilies = caps
    ? FAMILY_ORDER.filter((family) => family !== "audio" && family !== "decode")
        .map((family) => {
          const rows = caps.videoEncoders.filter(
            (encoder) => encoder.hardware && encoderFamily(encoder.id) === family,
          );
          return {
            family,
            label: FAMILY_LABEL[family],
            ready: rows.filter((encoder) => encoder.available && encoder.allowed).length,
            total: rows.length,
          };
        })
        .filter((item) => item.total > 0)
    : [];
  const capDecodeReady = caps ? caps.decodeAccels.filter((item) => item.available) : [];
  /* 明细默认只给能用的：35 项同权重平铺，把真正能选的埋在几十行红点里（U-102）。
     用不了的折成一行入口，原因仍在，点开才出现。 */
  const capReady: CapRow[] = [];
  const capBlocked: CapRow[] = [];
  if (caps) {
    caps.videoEncoders.forEach((encoder) => {
      const row: CapRow = {
        key: `v-${encoder.id}`,
        title: encoder.label,
        family: encoderFamily(encoder.id),
      };
      if (encoder.available && encoder.allowed) {
        capReady.push({ ...row, sub: `${encoder.id} · ${encoder.hardware ? "硬件" : "软件"}` });
      } else {
        capBlocked.push({ ...row, sub: `${encoder.id} · ${encoder.reason ?? "不可用"}` });
      }
    });
    caps.audioEncoders.forEach((encoder) => {
      const row: CapRow = { key: `a-${encoder.id}`, title: encoder.label, family: "audio" };
      if (encoder.available && encoder.allowed) {
        capReady.push(row);
      } else {
        capBlocked.push({ ...row, sub: `${encoder.id} · ${encoder.reason ?? "不可用"}` });
      }
    });
    caps.decodeAccels.forEach((accel) => {
      const row: CapRow = { key: `d-${accel.id}`, title: `解码 ${accel.label}`, family: "decode" };
      if (accel.available) {
        capReady.push(row);
      } else {
        capBlocked.push({ ...row, sub: `${accel.id} · ${accel.reason ?? "不可用"}` });
      }
    });
  }
  /* U-105：搜索认名字、id 与原因三处，筛选只管状态；两者叠加。
     命中为空时给一行话，不留空白、也不补一段解释。 */
  const capNeedle = capQuery.trim().toLowerCase();
  /* U-116（P-09）：搜索也认家族名。键入「amd」「nvidia」「linux」时，整族条目一并命中；
     组头只在搜索词真的落在某族名上时才补出来（否则单组照旧不出头）。 */
  const familyHit = (family: CapFamily) =>
    capNeedle !== "" && FAMILY_LABEL[family].toLowerCase().includes(capNeedle);
  const capHit = (item: { title: string; sub?: string; family: CapFamily }) =>
    capNeedle === "" || familyHit(item.family) || `${item.title} ${item.sub ?? ""}`.toLowerCase().includes(capNeedle);
  const capReadyView = capReady.filter(capHit);
  const capBlockedView = capBlocked.filter(capHit);
  /* U-107：能用的项按家族分组；只剩一组时不出组头（一行小标题换不来任何信息）。 */
  const capGroups = FAMILY_ORDER.map((family) => ({
    family,
    rows: capReadyView.filter((item) => item.family === family),
  })).filter((group) => group.rows.length > 0);
  /* 这一屏实际列出来的行数：用不了那组折着时不算它，避免「全都匹配不上」被判成有内容。
     一旦有搜索词，命中的不可用项直接摊开（折起来会让搜索看着像没命中）。 */
  const capBlockedShown = capBlockedOpen || capNeedle !== "";
  const capShown =
    (capFilter === "blocked" ? 0 : capReadyView.length) +
    (capFilter === "ready"
      ? 0
      : capFilter === "all"
        ? (capBlockedShown ? capBlockedView.length : 0)
        : capBlockedView.length);

  /* 设置里存的路径与实际生效的不是同一条：U-94 只在点了「应用并探测」时弹一次 toast，
     刷新之后界面上没有任何痕迹，输入框里的坏路径看着像正在用。这里给它一枚常驻状态标。 */
  const effectiveFfmpegPath = (tools?.ffmpeg?.path ?? "").trim();
  const pathIgnored = settings.ffmpegPath.trim() !== "" && settings.ffmpegPath.trim() !== effectiveFfmpegPath;

  /* 预设页原来只有两个按钮，右半边整块空着；这里把「这一份预设到底包含什么」摊成事实行（U-123）。 */
  const presetDraft = collectPreset(settings.afterAction);
  const presetPanelNames = Object.keys(presetDraft.panels);
  const presetPanelLabel: Record<string, string> = {
    video: "视频",
    audio: "音频",
    image: "图片",
    merge: "合并",
    mux: "混流",
    gif: "GIF",
    seq: "序列",
    frames: "抽帧",
    collage: "拼图",
  };
  const presetSummary = presetPanelNames.length
    ? `${presetPanelNames.length} 类（${presetPanelNames.map((name) => presetPanelLabel[name] ?? name).join(" / ")}）`
    : "暂无已保存的面板参数";
  const presetConflict =
    presetDraft.output.conflict === "overwrite" ? "覆盖" : presetDraft.output.conflict === "skip" ? "跳过" : "加序号";
  const presetTemplate =
    typeof presetDraft.output.nameTemplate === "string" && presetDraft.output.nameTemplate
      ? presetDraft.output.nameTemplate
      : "{name}";
  const afterActionLabel =
    settings.afterAction === "open-folder"
      ? "自动打开输出目录"
      : settings.afterAction === "shutdown"
        ? "关机（需环境变量授权）"
        : "什么都不做";
  /* 托盘能不能选「驻留托盘」只由后端 tray_state().available 决定，判定收在纯函数里（有单测）。 */
  const tray = trayOption(trayAvailable);

  const panes: Record<SectionId, ReactNode> = {
    appearance: (
      <>
        <div className="settings-sec">
          <Field label="明暗">
            <Segmented
              value={settings.brightness}
              onChange={(value) => onPatch({ brightness: value })}
              options={[
                { value: "light", label: "浅色", icon: <Icon name="sun" size={14} /> },
                { value: "dark", label: "深色", icon: <Icon name="moon" size={14} /> },
                { value: "system", label: "跟随系统", icon: <Icon name="display" size={14} /> },
              ]}
            />
            {/* 跟随系统时把解析结果显示出来，否则用户点完看不出到底是浅还是深。 */}
            {settings.brightness === "system" ? (
              <div className="mode-resolve">当前解析：{modeLabel}（系统偏好）</div>
            ) : null}
          </Field>
          <Field label="紧凑模式" hint="开启后界面间距收窄一档；与配色、明暗无关">
            <Segmented
              value={settings.compactMode ? "compact" : "normal"}
              onChange={(value) => onPatch({ compactMode: value === "compact" })}
              options={[
                { value: "normal", label: "关闭" },
                { value: "compact", label: "开启" },
              ]}
            />
          </Field>
          <Field label="配色方案" hint="五套任选一套，点一下整套换掉；默认使用系统配色，四套色板随时可切，间距不随配色变化">
            <div className="palette-grid">
              {/* 默认配色排在最前：系统色系，明暗仍然可选，「跟随系统」照常生效。 */}
              <button
                type="button"
                className={`palette hig ${settings.skin === "hig" ? "on" : ""}`}
                onClick={() => onPatch({ skin: "hig" })}
                aria-pressed={settings.skin === "hig"}
                title="默认配色：系统色系；明暗仍然可选，「跟随系统」照常生效"
              >
                <span className="swatches" aria-hidden>
                  {[higColors.dark.bg, higColors.dark.surf, higColors.dark.accent].map((color, index) => (
                    <i key={`hd${index}`} style={{ background: color }} />
                  ))}
                  {[higColors.light.bg, higColors.light.surf, higColors.light.accent].map((color, index) => (
                    <i key={`hl${index}`} style={{ background: color }} />
                  ))}
                </span>
                <span className="meta">
                  <b>默认</b>
                  <small>系统配色 · 随明暗切换</small>
                </span>
                {settings.skin === "hig" ? <span className="flag">当前</span> : null}
              </button>
              {paletteIds.map((id) => {
                const def = palettes[id];
                const isCurrent = settings.skin === "brand" && settings.palette === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`palette ${isCurrent ? "on" : ""}`}
                    onClick={() => onPatch({ palette: id, skin: "brand" })}
                    aria-pressed={isCurrent}
                    title={`${def.hint}；点一下整套换掉${settings.skin === "hig" ? "，同时退出默认配色" : ""}`}
                  >
                    <span className="swatches" aria-hidden>
                      {[def.dark.bg, def.dark.surf, def.dark.accent].map((color, index) => (
                        <i key={`d${index}`} style={{ background: color }} />
                      ))}
                      {[def.light.bg, def.light.surf, def.light.accent].map((color, index) => (
                        <i key={`l${index}`} style={{ background: color }} />
                      ))}
                    </span>
                    <span className="meta">
                      <b>{def.name}</b>
                      <small>{def.hint}</small>
                    </span>
                    {isCurrent ? <span className="flag">当前</span> : null}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="状态色" hint="随配色方案成套变化，这里只做四类样例，不可点">
            <div className="state-chips">
              {(
                [
                  ["成功", "--ds-color-success"],
                  ["警告", "--ds-color-warn"],
                  ["危险", "--ds-color-danger"],
                  ["强调", "--ds-color-accent"],
                ] as const
              ).map(([label, token]) => (
                <span key={label} className="state-chip" style={{ "--chip": `var(${token})` } as CSSProperties}>
                  <i aria-hidden />
                  <span>{label}</span>
                </span>
              ))}
            </div>
          </Field>
        </div>
        {/* U-133：外观页原来只有可点的控件，没有一行说「现在实际生效的是什么」——
            点完五张配色卡要靠眼睛判断有没有生效。这一行只写当前值。 */}
        <div className="settings-sec">
          <div className="kv-list">
            <div className="kv">
              <span>当前生效</span>
              <b>
                {settings.skin === "hig"
                  ? `默认 · ${modeLabel}`
                  : `${modeLabel} · ${palettes[settings.palette]?.name ?? settings.palette}`}
              </b>
            </div>
          </div>
        </div>
      </>
    ),

    task: (
      <>
        <div className="settings-sec">
          <Field label="同时运行的任务数">
            <select
              className="select"
              value={settings.concurrency}
              onChange={(event) => onPatch({ concurrency: Number(event.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => (
                <option key={value} value={value}>
                  {/* 默认值只在 4 上标一次：八档各挂「（默认 4）」是八行同样的噪音（U-122）。 */}
                  {value === 4 ? "4（默认）" : String(value)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="输出位置">
            <div className="radio-group">
              <label className="radio">
                <input
                  type="radio"
                  name="output-mode"
                  checked={settings.outputDirMode === "source"}
                  onChange={() => onPatch({ outputDirMode: "source" })}
                />
                与源文件相同目录
              </label>
              <label className="radio">
                <input
                  type="radio"
                  name="output-mode"
                  checked={settings.outputDirMode === "custom"}
                  onChange={() => onPatch({ outputDirMode: "custom" })}
                />
                自定义目录
              </label>
            </div>
            <div className="row-inline">
              <input
                className="input"
                value={settings.outputDir}
                disabled={settings.outputDirMode !== "custom"}
                onChange={(event) => onPatch({ outputDir: event.target.value })}
                placeholder={
                  settings.outputDirMode === "custom" ? "选择或填写输出目录" : "当前写回每个源文件所在目录"
                }
              />
              <button
                className="btn"
                disabled={settings.outputDirMode !== "custom"}
                onClick={async () => {
                  const picked = await import("@tauri-apps/plugin-dialog").then((m) =>
                    m.open({ directory: true, multiple: false }),
                  );
                  if (typeof picked === "string") onPatch({ outputDir: picked });
                }}
              >
                选择
              </button>
            </div>
          </Field>
          <Field
            label="批次完成后"
            help="关机是系统级动作：需进程环境里存在 TRANSMUTIO_ALLOW_SHUTDOWN=1 才会真正下发 shutdown /s /t 60，否则只记录不执行。"
          >
            <select
              className="select"
              value={settings.afterAction}
              onChange={(event) => {
                const value = event.target.value as Settings["afterAction"];
                if (
                  value === "shutdown" &&
                  !window.confirm(
                    "关机是系统级操作：确定允许？运行时还需设置环境变量 TRANSMUTIO_ALLOW_SHUTDOWN=1 才会真正执行。",
                  )
                ) {
                  return;
                }
                onPatch({ afterAction: value });
              }}
            >
              <option value="none">什么都不做</option>
              <option value="open-folder">自动打开输出目录</option>
              <option value="shutdown">关机（需环境变量授权）</option>
            </select>
          </Field>
          <Field
            label="关闭窗口时"
            help="驻留托盘时关窗只隐藏窗口：任务照常跑，托盘图标菜单里可以还原窗口或退出。无论选哪一项，「退出并中断」都是真退出。"
          >
            <select
              className="select"
              value={closeAction}
              onChange={async (event) => {
                const next = event.target.value === "tray" ? "tray" : "exit";
                const prev = closeAction;
                setCloseAction(next);
                try {
                  await api.setCloseAction(next);
                } catch {
                  setCloseAction(prev);
                }
              }}
            >
              <option value="exit">退出应用</option>
              <option value="tray" disabled={tray.trayDisabled}>驻留托盘</option>
            </select>
            {/* 托盘没建起来才出现：可用时不写一个字（说明非必须就删）。 */}
            {tray.note ? (
              <div className="kv" data-tray-note="1">
                <span>托盘图标</span>
                <b>{tray.note}</b>
              </div>
            ) : null}
          </Field>
          <Field
            label="跑完发系统通知"
            help="整批任务结束时发一条系统通知（不是每个文件一条）。关闭时不发，也不改动系统通知设置。"
          >
            <label className="row-inline">
              <input
                type="checkbox"
                checked={notifyOnDone}
                onChange={async (event) => {
                  const next = event.target.checked;
                  setNotifyOnDone(next);
                  try {
                    await api.setNotifyOnDone(next);
                  } catch {
                    setNotifyOnDone(!next);
                  }
                  readNotifyTrace();
                }}
              />
              批次结束时提醒我
            </label>
            {/* 最近一次下发结果：只读一行，取自后端 last-notify.txt（与探针同一份）。
                用事实行形态（键 + 值）而不是 note——note 会被算作「常驻说明段」，
                而本组的说明一律收在问号里（setup-ui 有判据守着这一条）。 */}
            <div className="kv" data-notify-trace="1">
              <span>最近一次通知</span>
              <b>{notifyLine(notifyTrace, notifyOnDone)}</b>
            </div>
          </Field>
        </div>
      </>
    ),

    ffmpeg: (
      <>
        <div className="settings-sec">
          <Field
            label="可执行文件路径"
            tag={pathIgnored ? "未生效" : undefined}
            tone="danger"
            help={
              pathIgnored
                ? `设置里填的没有被采用：当前实际用的是 ${effectiveFfmpegPath || "自动查找结果"}。`
                : "留空时按「设置 → FFMPEG_PATH → 应用目录 → 资源目录 → PATH」顺序自动查找。"
            }
          >
            <div className="row-inline">
              <input
                className="input"
                value={ffmpegPath}
                onChange={(event) => setFfmpegPath(event.target.value)}
                aria-invalid={pathIgnored || undefined}
                placeholder="例如 C:\ffmpeg\bin\ffmpeg.exe"
              />
              <button className="btn" onClick={() => onApplyPath(ffmpegPath)}>
                应用并探测
              </button>
            </div>
          </Field>
          <Field
            label="构建下载源"
            help="引导页下载 FFmpeg 时用的地址；留空用内置默认源。"
          >
            <input
              className="input"
              value={settings.ffmpegSourceUrl}
              onChange={(event) => onPatch({ ffmpegSourceUrl: event.target.value })}
              placeholder={flavor?.defaultSourceUrl ?? "https://ffmpeg.org/download.html"}
            />
          </Field>
        </div>
        <div className="settings-sec">
          {tools ? (
            <>
              <div className="kv-list">
              <div className="kv">
                <span>来源</span>
                <b>{tools.ffmpeg?.source ?? "未找到"}</b>
              </div>
              <div className="kv">
                <span>路径</span>
                <b>{tools ? (tools.ffmpeg?.path ?? "未找到") : "读取中…"}</b>
              </div>
              <div className="kv">
                <span>版本</span>
                <b>{tools ? (tools.ffmpegVersion || "版本未知") : "读取中…"}</b>
              </div>
              <div className="kv">
                <span>平台</span>
                <b>
                  {tools.platform} / {tools.arch}（{tools.targetTriple}）
                </b>
              </div>
              {/* 查找顺序是排查用的，收进本组问号（U-121）：这一屏只留当前生效的事实。 */}
              </div>
              {tools.build.nonfree ? (
                <div className="note danger">
                  当前 FFmpeg 含 nonfree 组件，任何变体都不接受，也无法用于分发。
                </div>
              ) : tools.build.gpl ? (
                flavor?.id === "gpl" ? (
                  <div className="kv">
                    <span>构建许可</span>
                    <b>GPL · 可用 libx264 / libx265</b>
                  </div>
                ) : (
                  <div className="note danger">
                    GPL 构建：LGPL 版不接受；如需 x264/x265 软件编码，请改用 GPL 版（Transmutio GPL）。
                  </div>
                )
              ) : flavor?.id === "gpl" ? (
                <div className="note danger">
                  当前是 GPL 版：需要 GPL 构建的 FFmpeg（含 libx264 / libx265），LGPL 构建不可用。
                </div>
              ) : (
                <div className="kv">
                  <span>构建许可</span>
                  <b>LGPL · 无 libx264 / libx265</b>
                </div>
              )}
              {/* 「路径不存在」这条后端提示由上面的「未生效」标与问号表达，同一件事不在这屏说第二遍（U-97）。
                  后端两处文案：「设置的 ffmpeg 路径不存在: X」（resolve）、「指定的 ffmpeg 路径不存在。」（显式路径），
                  这里按「ffmpeg 路径不存在」一段判，别只认其中一种写法。 */}
              {tools.warnings
                .filter((warning) => !(pathIgnored && /ffmpeg 路径不存在/.test(warning)))
                .map((warning) => (
                  <div key={warning} className="note warn">
                    {warning}
                  </div>
                ))}
            </>
          ) : (
            <div className="note warn">尚未解析 FFmpeg 位置。</div>
          )}
        </div>
      </>
    ),

    caps: (
      <>
        <div className="settings-sec">
          <div className="cap-sum">
            <div className="cap-sum-text">
              <div className="cap-sum-line">
                <span className={`enc-dot ${caps ? "ok" : "bad"}`} />
                <b>{caps ? `视频编码可用 ${capOk} / ${capTotal}` : "尚未探测"}</b>
                <span className="cap-sum-sub">
                  {caps
                    ? `音频 ${capAudioOk} / ${capAudioTotal} · 解码 ${capDecodeOk} / ${capDecodeTotal}`
                    : "启动后会自动探测，也可手动触发"}
                </span>
              </div>
              {/* 未探测时摘要行已经写着「尚未探测」，这里再印一个「—」只是多一个破折号（U-135）。 */}
              {caps ? (
                <div className="cap-sum-meta">
                  {`${probeStamp(caps.probedAt)} 探测${caps.cacheHit ? " · 沿用上次结果" : ""}`}
                </div>
              ) : null}
            </div>
            <div className="cap-sum-actions">
              <button className="btn small" onClick={onReprobe} disabled={probing}>
                <Icon name="retry" size={12} />
                {probing ? "探测中…" : "重新探测"}
              </button>
              {caps ? (
                <button
                  className="btn small ghost"
                  aria-expanded={capDetailOpen}
                  onClick={() => {
                    const next = !capDetailOpen;
                    // 开：先钉住此刻的顶边，明细往下长；关：解除钉住，弹窗回到居中。
                    setAnchor(next ? pinTop() : null);
                    setCapDetailOpen(next);
                    if (!next) {
                      setCapBlockedOpen(false);
                      setCapQuery("");
                      setCapFilter("all");
                    }
                  }}
                >
                  <Icon name="chevron-right" size={12} className={capDetailOpen ? "rot90" : undefined} />
                  {capDetailOpen ? "收起明细" : "展开明细"}
                </button>
              ) : null}
            </div>
          </div>
        </div>
        <div className="settings-sec">
          <div className="kv-list">
            <div className="kv">
              <span>硬件编码</span>
              <b>
                {caps
                  ? capHwFamilies.length
                    ? capHwFamilies.map((item) => `${item.label} ${item.ready}/${item.total}`).join(" · ")
                    : "本机没有硬件编码器"
                  : "尚未探测"}
              </b>
            </div>
            <div className="kv">
              <span>解码加速</span>
              <b>
                {caps
                  ? capDecodeReady.length
                    ? capDecodeReady.map((item) => item.id).join(" · ")
                    : "没有可用的解码加速"
                  : "尚未探测"}
              </b>
            </div>
            <div className="kv">
              <span>当前 FFmpeg</span>
              <b>{tools?.ffmpeg?.exists ? tools.ffmpegVersion || "版本未知" : "未找到"}</b>
            </div>
          </div>
        </div>
        {caps && capDetailOpen ? (
          <div className="cap-detail settings-sec">
            {/* U-105：一行搜索 + 三档状态，不加说明句。查到 0 项只给一行话。 */}
            <div className="cap-filter">
              <label className="searchbox cap-search">
                <Icon name="search" size={12} />
                <input
                  value={capQuery}
                  onChange={(event) => setCapQuery(event.target.value)}
                  placeholder="搜索编码器 / 解码器 / 厂商"
                  aria-label="搜索编码器与解码器"
                />
              </label>
              <Segmented
                value={capFilter}
                onChange={(value) => {
                  setCapFilter(value);
                  if (value !== "all") setCapBlockedOpen(false);
                }}
                options={[
                  { value: "all", label: "全部" },
                  { value: "ready", label: "可用" },
                  { value: "blocked", label: "用不了" },
                ]}
              />
            </div>
            {capFilter !== "blocked"
              ? capGroups.flatMap((group) => [
                  capGroups.length > 1 || familyHit(group.family) ? (
                    <div key={`g-${group.family}`} className="cap-group">
                      {FAMILY_LABEL[group.family]}
                    </div>
                  ) : null,
                  ...group.rows.map((item) => (
                    <div key={item.key} className="cap-row">
                      <span className="enc-dot ok" />
                      <span className="nm">
                        {item.title}
                        {/* U-109：窄窗把 id · 类型 截断时，悬停要读得到全文。 */}
                        {item.sub ? <small title={item.sub}>{item.sub}</small> : null}
                      </span>
                    </div>
                  )),
                ])
              : null}
            {capFilter === "all" && capNeedle === "" && capBlockedView.length ? (
              <button
                type="button"
                className="cap-more"
                aria-expanded={capBlockedOpen}
                onClick={() => setCapBlockedOpen(!capBlockedOpen)}
              >
                <Icon name="chevron-right" size={12} className={capBlockedOpen ? "rot90" : undefined} />
                {capBlockedOpen ? "收起用不了的项" : `另有 ${capBlockedView.length} 项目前用不了`}
              </button>
            ) : null}
            {capFilter === "blocked" || (capFilter === "all" && (capBlockedOpen || capNeedle !== ""))
              ? capBlockedView.map((item) => (
                  <div key={item.key} className="cap-row cap-row-blocked">
                    <span className="enc-dot bad" />
                    <span className="nm">
                      {item.title}
                      <small>{item.sub}</small>
                    </span>
                  </div>
                ))
              : null}
            {capShown === 0 && !(capFilter === "all" && capBlockedView.length) ? (
              <div className="cap-empty">没有匹配的项</div>
            ) : null}
            {capFilter === "all" && capNeedle === ""
              ? caps.notes.map((note) => (
                  <div key={note} className="note">
                    {note}
                  </div>
                ))
              : null}
            {/* 指纹已经收进本组问号（U-102）：同一事实不在同一屏出现两次。 */}
          </div>
        ) : null}
      </>
    ),

    license: (
      <div className="settings-sec">
        <div className="kv-list">
          <div className="kv">
            <span>软件编码</span>
            <b>{flavor?.requireGplBuild ? "libx264 / libx265 可用" : "libx264 / libx265 不可用（需 GPL 版）"}</b>
          </div>
          <div className="kv">
            <span>硬件编码</span>
            <b>随驱动探测（NVENC / QSV / AMF / VideoToolbox / VAAPI）</b>
          </div>
          <div className="kv">
            <span>一律拒绝</span>
            <b>含 nonfree 组件的构建{flavor?.requireGplBuild ? " · LGPL 构建的 FFmpeg" : " · GPL 构建的 FFmpeg"}</b>
          </div>
          <div className="kv">
            <span>当前 FFmpeg</span>
            <b>
              {tools?.ffmpeg?.exists
                ? `${tools.ffmpegVersion || "版本未知"} · ${tools.build.nonfree ? "nonfree（不可用）" : tools.build.gpl === Boolean(flavor?.requireGplBuild) ? "与变体匹配" : "与变体不匹配，需替换"}`
                : "未找到"}
            </b>
          </div>
          <div className="kv">
            <span>随包许可文件</span>
            <b>
              {flavor?.requireGplBuild
                ? "GPL-2.0.txt / GPL-3.0.txt / THIRD-PARTY-NOTICES-GPL.txt"
                : "LGPL-2.1.txt / LGPL-3.0.txt / THIRD-PARTY-NOTICES-LGPL.txt"}
              （安装目录 licenses/）
            </b>
          </div>
          <div className="kv">
            <span>FFmpeg 分发</span>
            <b>不随包分发，由使用者自行下载并落位</b>
          </div>
          <div className="kv">
            <span>更新通道</span>
            <b>{flavor ? flavor.updateChannel : "读取中…"}</b>
          </div>
        </div>
        {flavor?.devOverrideAvailable ? (
          <SwitchRow
            label="允许 GPL / nonfree 编码器"
            hint="默认关闭。开启后仅在开发验证时可用 GPL 编码器（libx264/libx265）与 nonfree 组件，不得随安装包分发。"
            on={settings.allowGplEncoders}
            onChange={(value) => onPatch({ allowGplEncoders: value })}
          />
        ) : null}
        {flavor?.devOverrideAvailable && settings.allowGplEncoders ? (
          <div className="note danger">
            已开启 GPL / nonfree：当前能力表会放行 GPL 编码器。发布构建请保持关闭，并替换为 LGPL FFmpeg。
          </div>
        ) : null}
      </div>
    ),

    preset: (
      <>
        <div className="settings-sec">
          <div className="kv-list">
            <div className="kv">
              <span>面板参数</span>
              <b>{presetSummary}</b>
            </div>
            <div className="kv">
              <span>输出命名</span>
              <b>
                {presetTemplate} · 同名{presetConflict}
              </b>
            </div>
            <div className="kv">
              <span>批次完成后</span>
              <b>{afterActionLabel}</b>
            </div>
          </div>
          <div className="row-inline">
            <button
              className="btn"
              onClick={async () => {
                const path = await import("@tauri-apps/plugin-dialog").then((m) =>
                  m.save({
                    defaultPath: "transmutio-preset.json",
                    filters: [{ name: "Transmutio 预设", extensions: ["json"] }],
                  }),
                );
                if (!path) return;
                try {
                  const { panels, output } = collectPreset(settings.afterAction);
                  const preset = await api.exportPreset(path, panels, output);
                  toast(
                    `预设已导出：${path}（${Object.keys(preset.panels).length} 个面板，不含路径与凭据）`,
                    "ok",
                  );
                } catch (error) {
                  toast(`导出预设失败：${error instanceof Error ? error.message : String(error)}`, "error");
                }
              }}
            >
              导出预设
            </button>
            <button
              className="btn"
              onClick={async () => {
                const path = await import("@tauri-apps/plugin-dialog").then((m) =>
                  m.open({
                    multiple: false,
                    directory: false,
                    filters: [{ name: "Transmutio 预设", extensions: ["json"] }],
                  }),
                );
                if (typeof path !== "string") return;
                try {
                  const preset = await api.importPreset(path);
                  const { applied, afterAction } = applyPreset(preset);
                  if (afterAction) onPatch({ afterAction });
                  const parts: string[] = [];
                  if (applied.length) {
                    parts.push(`已导入 ${applied.length} 个面板参数（${applied.join(" / ")}），重新打开对应面板后生效`);
                  }
                  if (afterAction) parts.push("批次完成后的动作已同步");
                  toast(
                    parts.length ? `预设导入完成：${parts.join("；")}` : "预设校验通过，但没有可应用的参数",
                    "ok",
                  );
                } catch (error) {
                  toast(`导入失败：${error instanceof Error ? error.message : String(error)}`, "error");
                }
              }}
            >
              导入预设
            </button>
          </div>
        </div>
      </>
    ),

    diag: (
      <div className="settings-sec">
        <UpdatePanel toast={toast} onExportDiagnostics={onExportDiagnostics} />
      </div>
    ),

    about: (
      <div className="settings-sec">
        <div className="kv-list">
        <div className="kv">
          <span>版本</span>
          <b>{appVersion ? `Transmutio v${appVersion}` : "Transmutio（版本未知）"}</b>
        </div>
        <div className="kv">
          <span>发行变体</span>
          <b>
            {flavor ? `${flavor.productName}（${flavor.id.toUpperCase()}）` : "读取中…"}
          </b>
        </div>
        <div className="kv">
          <span>许可</span>
          <b>{flavor?.licenseLabel ?? "读取中…"}</b>
        </div>
        <div className="kv">
          <span>更新通道</span>
          <b>{flavor?.updateChannel ?? "读取中…"}</b>
        </div>
        <div className="kv">
          <span>应用标识</span>
          <b>{flavor?.appIdentifier ?? "读取中…"}</b>
        </div>
        {/* U-132：这里原来读 `build.version`，那个字段后端从没填过值，屏幕上永远是一行
            「FFmpeg 构建配置 — · gpl」——占位符当读数。现在只写两个真值：探测到的版本 + 许可。 */}
        <div className="kv">
          <span>FFmpeg</span>
          <b>
            {tools?.ffmpeg?.exists
              ? `${tools.ffmpegVersion || "版本未知"} · ${tools.build.nonfree ? "nonfree" : tools.build.gpl ? "GPL" : "LGPL"}`
              : tools
                ? "未找到"
                : "读取中…"}
          </b>
        </div>
        <div className="kv">
          <span>技术栈</span>
          <b>Tauri 2 · React 19 · TypeScript</b>
        </div>
        <div className="kv">
          <span>架构</span>
          <b>{tools ? `${tools.platform}/${tools.arch}` : "读取中…"}</b>
        </div>
        </div>
      </div>
    ),
  };

  const current = SECTIONS.find((item) => item.id === active) ?? SECTIONS[0];

  return (
    <div
      className="settings-backdrop"
      data-pinned={anchor ? "1" : "0"}
      style={anchor ? { alignItems: "flex-start", paddingTop: anchor.top } : undefined}
      onMouseDown={onClose}
    >
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        ref={modalRef}
        data-detail-open={capDetailOpen ? "1" : "0"}
        style={anchor ? { maxHeight: `${anchor.cap}px`, minHeight: `${Math.min(400, anchor.cap)}px` } : undefined}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-head">
          <Icon name="settings" size={16} />
          <b id="settings-title">设置与能力</b>
          <button className="iconbtn" style={{ marginLeft: "auto" }} onClick={onClose} title="关闭" aria-label="关闭设置">
            <Icon name="close" size={14} />
          </button>
        </header>

        <div className="settings-main">
          <nav className="settings-nav" role="tablist" aria-label="设置分组" aria-orientation="vertical">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                id={`settings-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={item.id === active}
                aria-controls="settings-panel"
                tabIndex={item.id === active ? 0 : -1}
                className={item.id === active ? "on" : undefined}
                onClick={() => setActive(item.id)}
              >
                <Icon name={item.icon} size={14} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div
            className="settings-pane"
            id="settings-panel"
            role="tabpanel"
            aria-labelledby={`settings-tab-${current.id}`}
            tabIndex={-1}
            ref={paneRef}
          >
            <div className="settings-pane-head">
              <div className="settings-pane-title">
                <h2>{current.label}</h2>
                {SECTION_HELP[current.id] ? (
                  <Help>
                    {current.id === "caps" && caps
                      ? `${SECTION_HELP[current.id]}本机缓存指纹：${caps.fingerprint}`
                      : current.id === "ffmpeg" && tools
                        ? `${SECTION_HELP[current.id]}${tools.searchNote}`
                        : SECTION_HELP[current.id]}
                  </Help>
                ) : null}
              </div>
            </div>
            <div className="settings-pane-body">{panes[active]}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
