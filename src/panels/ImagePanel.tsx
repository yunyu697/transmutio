import { useEffect, useMemo, useState } from "react";

import { api, type CompressParams, type ImageGifParams, type ImageParams, type Job, type MediaInfo, type WatermarkParams } from "../lib/api";
import { CompressBudget } from "../components/CompressBudget";
import { ResizeFrames } from "../components/ResizeFrames";
import { ImageWatermark } from "../components/ImageWatermark";
import { ImageCrop } from "../components/ImageCrop";
import { FormatPlan } from "../components/FormatPlan";
import { GifFrames } from "../components/GifFrames";
import { cropWindow } from "../lib/imageGeometry";
import {
  CommandFold,
  Field,
  Group,
  OutputDirBar,
  OutputNaming,
  Segmented,
  SwitchRow,
  useMediaFiles,
  type NamingPrefs,
} from "./shared";
import { applyFirstScene, initialSceneId, loadPanelPrefs, savePanelPrefs } from "../lib/panelPrefs";
import { findMethod } from "../catalog";
import { WATERMARK_DEFAULTS, normalizeWatermark, pickWatermarkImage } from "../lib/watermark";
import { Icon } from "../components/Icon";
import { EmptyHint, EMPTY_TEXT, UNUSABLE_TEXT } from "../components/EmptyHint";
import { Help } from "../components/Help";
import { PresetBlock } from "../components/PresetBlock";
import { loadCustomScenes, renameCustomScene, saveCustomScenes, scenesFor, type Scene } from "../lib/scenes";
import { bytes, dur, pctInt } from "../lib/measure";
import { gate } from "../lib/runGate";

const DEFAULT_PARAMS: ImageParams = {
  format: "jpg",
  quality: 82,
  maxEdge: 0,
  rotation: "0",
  autoOrient: true,
  cropMode: "none",
  cropRatio: "1:1",
  cropX: 0,
  cropY: 0,
  cropW: 0,
  cropH: 0,
  watermark: { ...WATERMARK_DEFAULTS },
  compress: {
    mode: "target",
    targetMode: "absolute",
    targetKb: 500,
    targetPercent: 60,
    quality: 80,
    keepMetadata: false,
    pngPalette: true,
  },
};

/** 数字输入兜底：非数字回退到旧值，其余按范围取整（百分比允许小数时单独处理）。 */
function clampNumber(raw: string, min: number, max: number, fallback: number, integer = true): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  const clamped = Math.min(max, Math.max(min, value));
  return integer ? Math.round(clamped) : clamped;
}

/** 水印位置九宫格：每行一组，配合「自定义坐标」一起构成 3×3 + 自定义。 */
const WATERMARK_ROWS: { value: string; label: string }[][] = [
  [
    { value: "nw", label: "左上" },
    { value: "n", label: "上" },
    { value: "ne", label: "右上" },
  ],
  [
    { value: "w", label: "左" },
    { value: "c", label: "居中" },
    { value: "e", label: "右" },
  ],
  [
    { value: "sw", label: "左下" },
    { value: "s", label: "下" },
    { value: "se", label: "右下" },
  ],
];

const EDGE_PRESETS = [
  { value: 0, label: "保持原尺寸" },
  { value: 3840, label: "3840" },
  { value: 1920, label: "1920" },
  { value: 1280, label: "1280" },
  { value: 800, label: "800" },
];

export function ImagePanel({
  methodId,
  outputDir,
  ffmpegReady,
  editing,
  onChangeOutputDir,
  onEnqueued,
  toast,
  onBack,
}: {
  methodId: string;
  outputDir: string;
  ffmpegReady: boolean;
  /** 编辑态才画预览；队列态中栏窄回 312，预览在这里没有位置 */
  editing: boolean;
  onChangeOutputDir: (dir: string) => void;
  onEnqueued: (jobs: Job[]) => void;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
  onBack: () => void;
}) {
  const list = useMediaFiles("image");
  const { files, busy, notice, pick, remove, clear, move } = list;
  const defaults: ImageParams = {
    ...DEFAULT_PARAMS,
    format: methodId === "image-resize" ? "png" : "jpg",
    cropMode: methodId === "image-crop" ? "ratio" : "none",
  };
  // 参数持久化：EXIF 自动校正、手动旋转、质量、尺寸等重启后恢复。
  const [params, setParams] = useState<ImageParams>(() => {
    // 首次进入（本地没有参数）就套第一条场景：稿进入方法即选中一条目标场景。
    const loaded = applyFirstScene(
      `image:${methodId}`,
      loadPanelPrefs(`image:${methodId}`, defaults),
      scenesFor(methodId)[0],
    );
    return {
      ...loaded,
      watermark: normalizeWatermark(loaded.watermark),
      compress: { ...DEFAULT_PARAMS.compress, ...loaded.compress },
    };
  });
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs(`naming:${methodId}`, { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs(`image:${methodId}`, params), [methodId, params]);
  useEffect(() => savePanelPrefs(`naming:${methodId}`, naming), [methodId, naming]);
  const [customEdge, setCustomEdge] = useState("");
  const [gif, setGif] = useState<ImageGifParams>(() =>
    loadPanelPrefs(`image:${methodId}:gif`, { fps: 10, loopCount: 0, maxWidth: 0, dither: true }),
  );
  useEffect(() => savePanelPrefs(`image:${methodId}:gif`, gif), [methodId, gif]);
  const setGifField = <K extends keyof ImageGifParams>(key: K, value: ImageGifParams[K]) => {
    setSceneId("custom");
    setGif((prev) => ({ ...prev, [key]: value }));
  };

  const isGif = methodId === "image-gif";

  // 场景（稿的「网页图 / 1920 / 头像 / 竖图 / 动图」）：一行 chips，点一下换整套参数。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`image:${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    if (isGif) {
      // image-gif 的参数在独立的 gif state 里，不进 ImageParams。
      setGif((prev) => ({ ...prev, ...(scene.params as Partial<ImageGifParams>) }));
    } else {
      setParams((prev) => ({ ...prev, ...(scene.params as Partial<ImageParams>) }));
    }
    toast(`已套用「${scene.name}」`, "info");
  };
  /** 稿的「＋」：把当前参数存成一条场景，下次一点就回来。 */
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的预设",
      params: isGif ? { ...gif } : { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  /** 自建预设可以删掉：内置预设不在 customScenes 里，不会误删。 */
  const removeScene = (scene: Scene) => {
    const next = customScenes.filter((item) => item.id !== scene.id);
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    if (sceneId === scene.id) setSceneId("custom");
    toast(`已删除预设「${scene.name}」`, "info");
  };

  /** 自建预设改名：只换名字，参数一个字不动，所以改完仍是同一套参数。 */
  const renameScene = (scene: Scene, raw: string) => {
    const res = renameCustomScene(methodId, customScenes, scene.id, raw, scenes);
    if (!res.list) return res.error;
    setCustomScenes(res.list);
    toast(`预设已改名为「${res.name}」`, "ok");
    return null;
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));
  /** chip 的「≈N%」：只有「压到目标体积/目标百分比」这种场景才算得出真实比例，裁剪/缩放不编数字。 */
  const scenePct = (scene: Scene) => {
    const srcBytes = files[0]?.sizeBytes ?? 0;
    if (!srcBytes) return null;
    const merged = { ...params, ...(scene.params as Partial<ImageParams>) };
    const compress = { ...params.compress, ...(merged.compress ?? {}) };
    const srcKb = srcBytes / 1024;
    const targetKb =
      compress.targetMode === "absolute"
        ? compress.targetKb
        : compress.targetPercent
          ? srcKb * (compress.targetPercent / 100)
          : 0;
    if (!targetKb) return null;
    const ratioPct = Math.round((targetKb / srcKb) * 100);
    return ratioPct >= 1 && ratioPct < 100 ? ratioPct : null;
  };

  const set = <K extends keyof ImageParams>(key: K, value: ImageParams[K]) => {
    // 手改过参数就不再挂着场景的选中态，否则 chip 显示的和实际参数不一致。
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };
  const setWatermark = <K extends keyof WatermarkParams>(key: K, value: WatermarkParams[K]) =>
    setParams((prev) => ({ ...prev, watermark: { ...prev.watermark, [key]: value } }));
  const setCompress = <K extends keyof CompressParams>(key: K, value: CompressParams[K]) => {
    setSceneId("custom");
    setParams((prev) => ({ ...prev, compress: { ...prev.compress, [key]: value } }));
  };

  const isWatermark = methodId === "image-watermark";
  const isCompress = methodId === "image-compress";
  // BMP/TIFF 后端直接拒绝；PNG 允许但目标大小模式收益有限（仅提示不阻止）。
  const compressUnsupported = isCompress && (params.format === "bmp" || params.format === "tiff");

  const totals = useMemo(
    () => ({
      count: files.length,
      bytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      duration: files.reduce((sum, file) => sum + (file.durationSec ?? 0), 0),
    }),
    [files],
  );

  const qualityRelevant = params.format === "jpg" || params.format === "webp";

  const start = async (extra?: MediaInfo[]) => {
    // 「加入文件」时新文件刚进 state，闭包里的 files 还是旧的，所以允许把这一批直接传进来。
    const picks = extra && extra.length ? extra : files;
    // 前置条件已写在按钮与底栏那一行（U-93），这里只兜底，不再弹 toast。
    if (!picks.length || blocker) return;
    setStarting(true);
    try {
      // 任务行只显示「配置字母 + 短名」：配置就是入队时套用的场景。
      const cfg = {
        __cfg: {
          letter: activeScene ? letterOf(activeScene.id) : "A",
          name: activeScene?.short ?? "手动",
          // 图片四个方法共用 kind="image"：把方法名带进配置标记，批量换配置才知道该列哪套场景。
          method: methodId,
        },
      };
      if (isGif) {
        // 多张图合成一个任务：帧序就是清单顺序（预览里拖过的顺序），不再按文件名重排——
        // 否则卡上显示的帧序和真正播出来的对不上。
        const sorted = picks.filter((file) => !file.error);
        const spec = {
          kind: "image-gif" as const,
          input: sorted[0].path,
          inputs: sorted.slice(1).map((file) => file.path),
          outputDir,
          params: {
            ...gif,
            ...cfg,
            // 任务行副信息：整组合成一张 GIF，取首图尺寸 + 整组大小。
            __meta: {
              w: sorted[0].width ?? null,
              h: sorted[0].height ?? null,
              size: sorted.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0),
            },
          },
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
        };
        const jobs = await api.enqueue([spec]);
        onEnqueued(jobs);
        toast(`已加入 ${jobs.length} 个任务（${sorted.length} 张图合成 GIF）`, "ok");
        clear();
        return;
      }
      // 水印关闭时不携带 watermark；非压缩方法不携带 compress，保持原逻辑完全一致。
      const { watermark, compress, ...paramsWithoutOptional } = params;
      const specs = picks
        .filter((file) => !file.error)
        .map((file) => ({
          kind: isCompress ? ("image-compress" as const) : ("image" as const),
          input: file.path,
          outputDir,
          params: {
            ...paramsWithoutOptional,
            ...cfg,
            __meta: { w: file.width ?? null, h: file.height ?? null, size: file.sizeBytes ?? 0 },
            ...(watermark.enabled ? { watermark } : {}),
            ...(isCompress ? { compress } : {}),
          },
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
        }));
      if (!specs.length) {
        toast("列表中的文件都不可用（可能为空或损坏）", "error");
        return;
      }
      const jobs = await api.enqueue(specs);
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个任务`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  const title =
    methodId === "image-watermark" ? "图片加水印"
      : methodId === "image-resize" ? "图片批量缩放"
        : methodId === "image-crop" ? "图片批量裁剪"
          : methodId === "image-compress" ? "图片压缩"
            : methodId === "image-gif" ? "图片转 GIF"
              : "图片批量转换";
  const addAndGo = async () => {
    const added = await pick();
    if (!added.length) return;
    await start(added);
  };
  /** 压缩先停在预算表：加文件只进清单，目标与缩放看完再点「开始压缩」。 */
  const compressUsable = isCompress ? files.filter((file) => !file.error && (file.sizeBytes ?? 0) > 0) : [];
  const compressPreview = isCompress && editing && compressUsable.length > 0;
  /** 缩放看画幅：加入只进清单，确认缩到多大再点「开始缩放」。 */
  const isResize = methodId === "image-resize";
  const resizeUsable = isResize ? files.filter((file) => !file.error) : [];
  const resizePreview = isResize && editing && resizeUsable.length > 0;
  /** 水印看落点：加入只进清单，锚点 / 大小 / 留白确认后再点「开始加水印」。 */
  const watermarkUsable = isWatermark ? files.filter((file) => !file.error) : [];
  const watermarkPreview = isWatermark && editing && watermarkUsable.length > 0;
  /** 水印没开或没选到素材时，「开始加水印」只是一次空转的转码，不给这个按钮。 */
  const watermarkReady = params.watermark.enabled && params.watermark.path !== "";
  /** 裁剪看窗口：加入只进清单，裁到哪、留多大、会不会被拒绝，看完再点「开始裁剪」。 */
  const isCrop = methodId === "image-crop";
  const cropUsable = isCrop ? files.filter((file) => !file.error) : [];
  const cropPreview = isCrop && editing && cropUsable.length > 0;
  /** 裁剪窗无效（宽高 0 或越界）时后端会直接拒绝，先不给「开始裁剪」。 */
  const cropReady =
    isCrop &&
    cropUsable.every((file) => {
      const win = cropWindow(params, file.width ?? 0, file.height ?? 0);
      return !win || !win.invalid;
    });
  // 先选「自定义矩形」再加图时，矩形还是 0×0：按第一张图整幅补齐，别让用户对着一个必被拒的窗调
  useEffect(() => {
    if (!isCrop || params.cropMode !== "custom" || params.cropW > 0) return;
    const first = cropUsable.find((file) => (file.width ?? 0) > 0 && (file.height ?? 0) > 0);
    if (!first) return;
    set("cropW", first.width ?? 0);
    set("cropH", first.height ?? 0);
  }, [isCrop, params.cropMode, params.cropW, cropUsable, set]);
  /** 转换看格式去向：换过去体积往哪走、透明会不会丢、质量档有没有用。 */
  const isConvert = methodId === "image-convert";
  const convertUsable = isConvert ? files.filter((file) => !file.error) : [];
  const convertPreview = isConvert && editing && convertUsable.length > 0;
  /** 图片转 GIF 看帧序：顺序、每帧停多久、画幅会不会被拉伸。 */
  const gifUsable = isGif ? files.filter((file) => !file.error) : [];
  const gifPreview = isGif && editing && gifUsable.length > 0;
  /** 两步走的方法：都不在加文件时立刻入队。 */
  const twoStep = isCompress || isResize || isWatermark || isCrop || isConvert || isGif;
  /** 当前方法下能排预览的可用图数：全 error 的清单在这里归零（P-102 主区空白的判据）。 */
  const imageUsable = isCompress
    ? compressUsable
    : isResize
      ? resizeUsable
      : isWatermark
        ? watermarkUsable
        : isCrop
          ? cropUsable
          : isConvert
            ? convertUsable
            : isGif
              ? gifUsable
              : files.filter((file) => !file.error);
  /** 清单里有图、但当前方法下一张都读不出来（0 字节 / 头坏）：预览卡排不出，主区要给回退提示。 */
  const allUnusable = files.length > 0 && imageUsable.length === 0;
  const stagedPreview =
    compressPreview || resizePreview || watermarkPreview || cropPreview || convertPreview || gifPreview;
  /** 清单里有几张可以进队（压缩要求有体积，其余只要文件读得到）。 */
  const stagedCount = isCompress
    ? compressUsable.length
    : isResize
      ? resizeUsable.length
      : isCrop
        ? cropReady
          ? cropUsable.length
          : 0
        : isConvert
          ? convertUsable.length
          : isGif
            ? gifUsable.length >= 2
              ? gifUsable.length
              : 0
            : isWatermark
              ? watermarkReady
                ? watermarkUsable.length
                : 0
              : 0;
  // U-93：清单里已有可入队的图时，点击前就成立的条件压住按钮并写进底栏那一行；还没进清单时按钮是「加入文件」，
  // 不能因为参数不成立就不让人选图（水印没选素材、裁剪越界、GIF 不足 2 张这些也让 stagedCount 归零，按钮自然回到「加入文件」）。
  const blocker = stagedCount
    ? gate(
    // U-94：没有 ffmpeg 时整个主区都进不去（靠 needsSetup 引导页），这里不再重复压按钮。
        isGif && (gif.fps < 1 || gif.fps > 30) && `GIF 帧率必须在 1–30 之间：现在是 ${gif.fps}`,
        compressUnsupported && "BMP / TIFF 不支持压缩：改选 JPG / PNG / WebP",
      )
    : null;
  const stagedVerb = isCompress
    ? "开始压缩"
    : isResize
      ? "开始缩放"
      : isCrop
        ? "开始裁剪"
        : isConvert
          ? "开始转换"
          : isGif
            ? "开始生成 GIF"
            : "开始加水印";
  // U-94：还没进清单时「为什么按钮还叫加入文件」也要按同一句式说——缺什么 + 一句出口，
  // 不再各写一整句（原先是「水印未启用或没选素材：先在右栏开启并选图，按钮会变成…」这类长句）。
  const need = !twoStep
    ? null
    : isWatermark && !watermarkReady
      ? "水印素材没选：右栏开启开关并选一张图"
      : isCrop && !cropReady
        ? "裁剪窗越界：右栏把矩形改到源图内"
        : isGif && gifUsable.length < 2
          ? `GIF 至少 2 张：现在 ${gifUsable.length} 张`
          : null;
  /* U-110：点击前就成立的条件只算一次——`blocker`（参数互相打架）与 `need`（还缺一样东西）
     收进同一句 `attention`，按钮 title 与底栏那一行读的都是它。以前 `need` 只进 title，
     水印没选素材 / 裁剪窗越界 / GIF 只有 1 张时，底栏还在报「共 1 张 · 源文件 12 KB」，
     用户看得见的那一行不提为什么不给「开始」。 */
  const attention = blocker ?? need;
  /** 按钮 title：只有一种形状——能开始就说按什么处理，缺东西就说「状态：出口」，不写第二句解释。 */
  const note =
    attention ??
    (stagedCount
      ? `${stagedVerb}：按当前参数处理 ${stagedCount} 张`
      : twoStep
        ? "选择图片后先放进清单"
        : "选择图片后按当前参数立刻入队");
  const addFiles = async () => {
    await pick();
  };

  return (
    <div className={`workbench${stagedPreview ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <h1>{title}</h1>
          <Help>{findMethod(methodId)?.desc}</Help>
        </div>
        {notice ? (
          <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>
            {notice}
          </div>
        ) : null}
        {compressPreview ? (
          <div className="wb-stage budget">
            <CompressBudget files={compressUsable} params={params} onRemove={remove} />
          </div>
        ) : null}
        {resizePreview ? (
          <div className="wb-stage budget">
            <ResizeFrames files={resizeUsable} params={params} onRemove={remove} />
          </div>
        ) : null}
        {watermarkPreview ? (
          <div className="wb-stage budget">
            <ImageWatermark
              files={watermarkUsable}
              params={params}
              onRemove={remove}
              onAnchor={(position) => setWatermark("position", position)}
            />
          </div>
        ) : null}
        {cropPreview ? (
          <div className="wb-stage budget">
            <ImageCrop files={cropUsable} params={params} onRemove={remove} />
          </div>
        ) : null}
        {convertPreview ? (
          <div className="wb-stage fp-stage">
            <FormatPlan files={convertUsable} params={params} onRemove={remove} />
          </div>
        ) : null}
        {gifPreview ? (
          <div className="wb-stage budget">
            <GifFrames
              files={gifUsable}
              gif={gif}
              onRemove={remove}
              onMove={(from, to) => {
                const moving = gifUsable[from];
                const anchor = gifUsable[to];
                if (!moving) return;
                if (!anchor) {
                  move([moving.path], files.length);
                  return;
                }
                const anchorIndex = files.findIndex((file) => file.path === anchor.path);
                if (anchorIndex < 0) return;
                move([moving.path], to > from ? anchorIndex + 1 : anchorIndex);
              }}
            />
          </div>
        ) : null}
        {stagedPreview ? null : allUnusable ? (
          // P-102：清单非空但全部读不出来时，预览卡与空态条件都不成立，主区只剩空白；
          // 用同一只 EmptyHint 兜底，文案指向真正的出口（右键「清空清单」），不是叫用户再拖文件。
          <EmptyHint
            icon="image"
            text={UNUSABLE_TEXT}
            help="这些文件是 0 字节或读不出画幅（已损坏），排不了预览、也不画在清单里；从主区右键菜单「清空清单」清掉后再加入能读的图。"
          />
        ) : files.length ? null : (
          // 图片方法空态此前主区一片空白：预览卡只在有文件时才有，说明又已退到问号（U-81）。
          <EmptyHint
            icon="image"
            text={EMPTY_TEXT}
            help="加进图片后这里按当前参数排预览：转换看目标格式与体积去向，压缩看省下多少，缩放与裁剪看画幅，加水印看落点，GIF 看帧序与体积。预览是空跑，看过确认无误再点底栏的开始按钮才真出活。"
          />
        )}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="image">
            <PresetBlock
              scenes={scenes}
              activeScene={activeScene}
              builtinCount={scenesFor(methodId).length}
              scenePct={scenePct}
              onApply={applyScene}
              onAdd={addScene}
              onRemove={removeScene}
                 onRename={renameScene}
            />

            <div className="sl">参数</div>
          </Group>
          {isGif ? (
            <Group title="GIF" icon="gif">
              <Field label="帧率（fps）" tag="1–30">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  value={gif.fps}
                  onChange={(event) => setGifField("fps", clampNumber(event.target.value, 1, 30, gif.fps))}
                />
              </Field>
              <Field label="循环次数" tag="0 = 无限循环">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  value={gif.loopCount}
                  onChange={(event) =>
                    setGifField("loopCount", clampNumber(event.target.value, 0, 999, gif.loopCount))
                  }
                />
              </Field>
              <Field label="最大宽度（px）" tag="0 = 保持首图宽度">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  value={gif.maxWidth}
                  onChange={(event) => {
                    const raw = Number(event.target.value);
                    if (!Number.isFinite(raw) || raw < 0) return;
                    if (raw > 2000) {
                      setGifField("maxWidth", 1280);
                      toast("最大宽度超过 2000px，已自动降到 1280px（GIF 过大会显著增大体积）", "info");
                    } else {
                      setGifField("maxWidth", Math.round(raw));
                    }
                  }}
                />
              </Field>
              <SwitchRow
                label="抖动（dither）"
                hint="paletteuse 用 sierra2_4a 抖动，色彩过渡更平滑；关闭后颜色更锐利但可能断层"
                on={gif.dither}
                onChange={(value) => setGifField("dither", value)}
              />

            </Group>
          ) : null}

          {!isGif ? <Group title="" icon="image">
            <Field label="格式">
              <Segmented
                value={params.format}
                onChange={(value) => set("format", value)}
                options={[
                  { value: "jpg", label: "JPG" },
                  { value: "png", label: "PNG" },
                  { value: "webp", label: "WebP" },
                  { value: "bmp", label: "BMP" },
                  { value: "tiff", label: "TIFF" },
                ]}
              />
            </Field>
            {qualityRelevant ? (
              <Field label={`质量 ${params.quality}（仅 JPG / WebP 生效）`}>
                <input
                  className="slider"
                  type="range"
                  min={1}
                  max={100}
                  value={params.quality}
                  onChange={(event) => set("quality", Number(event.target.value))}
                />
              </Field>
            ) : null
            }
          </Group> : null}

          {isCompress ? (
            <Group title="压缩" icon="compress" hint="压缩不改变尺寸；若同时裁剪 / 缩放 / 水印，先做那些再编码">
              <Field label="模式" tag={params.compress.mode === "target" ? "二分逼近目标" : "固定质量重编码"}>
                <Segmented
                  value={params.compress.mode}
                  onChange={(value) => setCompress("mode", value)}
                  options={[
                    { value: "target", label: "目标大小" },
                    { value: "quality", label: "固定质量" },
                  ]}
                />
              </Field>
              {params.compress.mode === "target" ? (
                <>
                  <Field label="目标口径">
                    <Segmented
                      value={params.compress.targetMode}
                      onChange={(value) => setCompress("targetMode", value)}
                      options={[
                        { value: "absolute", label: "KB" },
                        { value: "percent", label: "原图百分比" },
                      ]}
                    />
                  </Field>
                  {params.compress.targetMode === "absolute" ? (
                    <Field
                      label="目标大小（KB）"
                      tag="1–5000"
                      hint={
                        params.format === "png"
                          ? "PNG 重编码几乎不减小体积，目标大小模式只做最大压缩/调色板量化，可能仍达不到目标"
                          : "target 模式用二分逼近目标大小（最多 8 次）；JPEG 质量下限 40、WebP 35，压到下限仍超目标时任务仍为完成但会标记「未达标」"
                      }
                    >
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={5000}
                        step={1}
                        value={params.compress.targetKb}
                        onChange={(event) =>
                          setCompress("targetKb", clampNumber(event.target.value, 1, 5000, params.compress.targetKb))
                        }
                      />
                    </Field>
                  ) : (
                    <Field label={`目标为原图的 ${pctInt(params.compress.targetPercent)}`} tag="1–99">
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input
                          className="slider"
                          type="range"
                          min={1}
                          max={99}
                          step={1}
                          style={{ flex: 1 }}
                          value={params.compress.targetPercent}
                          onChange={(event) =>
                            setCompress(
                              "targetPercent",
                              clampNumber(event.target.value, 1, 99, params.compress.targetPercent),
                            )
                          }
                        />
                        <input
                          className="input"
                          type="number"
                          min={1}
                          max={99}
                          step={1}
                          style={{ width: 64 }}
                          value={params.compress.targetPercent}
                          onChange={(event) =>
                            setCompress(
                              "targetPercent",
                              clampNumber(event.target.value, 1, 99, params.compress.targetPercent),
                            )
                          }
                        />
                      </div>
                    </Field>
                  )}

                </>
              ) : (
                <Field label={`质量 ${params.compress.quality}`} tag="1–100">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      className="slider"
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      style={{ flex: 1 }}
                      value={params.compress.quality}
                      onChange={(event) =>
                        setCompress("quality", clampNumber(event.target.value, 1, 100, params.compress.quality))
                      }
                    />
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      style={{ width: 64 }}
                      value={params.compress.quality}
                      onChange={(event) =>
                        setCompress("quality", clampNumber(event.target.value, 1, 100, params.compress.quality))
                      }
                    />
                  </div>
                </Field>
              )}
              <SwitchRow
                label="保留元数据（EXIF/ICC）"
                hint="默认关闭：剥离 EXIF/ICC，进一步减小体积"
                on={params.compress.keepMetadata}
                onChange={(value) => setCompress("keepMetadata", value)}
              />

            </Group>
          ) : null}

          <Group
            title="其余参数"
            icon="sliders"
            count={4}
            collapsed
            open={methodId === "image-crop" || methodId === "image-watermark" || methodId === "image-resize" || methodId === "image-compress"}
          >
          <Group
            title="裁剪"
            icon="crop"
            hint="宽 / 高必须大于 0，且矩形必须完整落在源图内；越界会在入队阶段被拒绝并指出「矩形 @ 源图尺寸」，不会输出黑边。"
          >
            <Field label="模式" tag="裁剪在旋转与缩放之前">
              <Segmented
                value={params.cropMode}
                onChange={(value) => {
                  set("cropMode", value);
                  // 自定义矩形默认 0×0 会被后端拒绝：切过去时按第一张图的整幅起手，再让用户收窄
                  if (value === "custom" && (params.cropW <= 0 || params.cropH <= 0)) {
                    const first = cropUsable[0];
                    if (first?.width && first.height) {
                      set("cropW", first.width);
                      set("cropH", first.height);
                      set("cropX", 0);
                      set("cropY", 0);
                    }
                  }
                }}
                options={[
                  { value: "none", label: "不裁剪" },
                  { value: "ratio", label: "按比例" },
                  { value: "custom", label: "自定义矩形" },
                ]}
              />
            </Field>
            {params.cropMode === "ratio" ? (
              <Field label="比例（居中裁剪最大区域）">
                <Segmented
                  value={params.cropRatio}
                  onChange={(value) => set("cropRatio", value)}
                  options={[
                    { value: "1:1", label: "1:1" },
                    { value: "16:9", label: "16:9" },
                    { value: "9:16", label: "9:16" },
                    { value: "4:3", label: "4:3" },
                  ]}
                />
              </Field>
            ) : null}
            {params.cropMode === "custom" ? (
              <>
                <div className="row2">
                  <Field label="起点 X（px）">
                    <input
                      className="input"
                      type="number"
                      min={0}
                      step={1}
                      value={params.cropX}
                      onChange={(event) => set("cropX", Math.max(0, Math.round(Number(event.target.value))))}
                    />
                  </Field>
                  <Field label="起点 Y（px）">
                    <input
                      className="input"
                      type="number"
                      min={0}
                      step={1}
                      value={params.cropY}
                      onChange={(event) => set("cropY", Math.max(0, Math.round(Number(event.target.value))))}
                    />
                  </Field>
                </div>
                <div className="row2">
                  <Field label="宽（px）">
                    <input
                      className="input"
                      type="number"
                      min={1}
                      step={1}
                      value={params.cropW}
                      onChange={(event) => set("cropW", Math.max(0, Math.round(Number(event.target.value))))}
                    />
                  </Field>
                  <Field label="高（px）">
                    <input
                      className="input"
                      type="number"
                      min={1}
                      step={1}
                      value={params.cropH}
                      onChange={(event) => set("cropH", Math.max(0, Math.round(Number(event.target.value))))}
                    />
                  </Field>
                </div>
              </>
            ) : null}
          </Group>

          <Group title="尺寸" icon="resize">
            <Field label="最长边上限">
              <select
                className="select"
                value={EDGE_PRESETS.some((preset) => preset.value === params.maxEdge) ? params.maxEdge : -1}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (value >= 0) set("maxEdge", value);
                }}
              >
                {EDGE_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
                {!EDGE_PRESETS.some((preset) => preset.value === params.maxEdge) ? (
                  <option value={-1}>{params.maxEdge} px（自定义）</option>
                ) : null}
              </select>
            </Field>
            <div className="row2">
              <Field label="自定义（px，0 = 原尺寸）">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  placeholder={String(params.maxEdge)}
                  value={customEdge}
                  onChange={(event) => setCustomEdge(event.target.value)}
                  onBlur={() => {
                    const value = Number(customEdge);
                    if (Number.isFinite(value) && value >= 0) set("maxEdge", Math.round(value));
                    setCustomEdge("");
                  }}
                />
              </Field>
            </div>

          </Group>

          {isWatermark ? (
            <Group
              title="水印"
              icon="watermark"
              hint="水印按输出画面短边百分比缩放，九宫格会自动留出边距；自定义坐标为水印左上角像素位置。水印图仅支持 png / jpg / jpeg / webp。"
            >
              <SwitchRow
                label="启用水印"
                hint="为每张图片叠加同一张水印图；关闭时不向 ffmpeg 传任何水印参数"
                on={params.watermark.enabled}
                onChange={(value) => setWatermark("enabled", value)}
              />
              {params.watermark.enabled ? (
                <>
                  <Field label="水印图片" tag="png / jpg / jpeg / webp">
                    <button
                      className="btn small"
                      type="button"
                      onClick={async () => {
                        const picked = await pickWatermarkImage();
                        if (picked) setWatermark("path", picked);
                      }}
                    >
                      选择水印图片
                    </button>
                    <div className="note" title={params.watermark.path} style={{ wordBreak: "break-all" }}>
                      {params.watermark.path || "尚未选择水印图片"}
                    </div>
                  </Field>
                  <Field label="位置" tag={params.watermark.position === "custom" ? "自定义坐标" : "九宫格"}>
                    {WATERMARK_ROWS.map((row) => (
                      <Segmented
                        key={row.map((option) => option.value).join("-")}
                        value={params.watermark.position}
                        onChange={(value) => setWatermark("position", value)}
                        options={row}
                      />
                    ))}
                    <Segmented
                      value={params.watermark.position}
                      onChange={(value) => setWatermark("position", value)}
                      options={[{ value: "custom", label: "自定义坐标" }]}
                    />
                  </Field>
                  {params.watermark.position === "custom" ? (
                    <div className="row2">
                      <Field label="X（px）">
                        <input
                          className="input"
                          type="number"
                          step={1}
                          value={params.watermark.x}
                          onChange={(event) => setWatermark("x", Math.round(Number(event.target.value) || 0))}
                        />
                      </Field>
                      <Field label="Y（px）">
                        <input
                          className="input"
                          type="number"
                          step={1}
                          value={params.watermark.y}
                          onChange={(event) => setWatermark("y", Math.round(Number(event.target.value) || 0))}
                        />
                      </Field>
                    </div>
                  ) : null}
                  <Field label={`不透明度 ${params.watermark.opacity.toFixed(2)}`} tag="0–1">
                    <input
                      className="slider"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={params.watermark.opacity}
                      onChange={(event) => setWatermark("opacity", Number(event.target.value))}
                    />
                  </Field>
                  <Field label={`缩放 ${pctInt(params.watermark.scalePercent)}`} tag="相对短边 %">
                    <input
                      className="slider"
                      type="range"
                      min={5}
                      max={50}
                      step={1}
                      value={params.watermark.scalePercent}
                      onChange={(event) => setWatermark("scalePercent", Number(event.target.value))}
                    />
                  </Field>
                  <div className="row2">
                    <Field label="边距（px）">
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step={1}
                        value={params.watermark.margin}
                        onChange={(event) => setWatermark("margin", Math.max(0, Math.round(Number(event.target.value) || 0)))}
                      />
                    </Field>
                    <Field label={`旋转 ${params.watermark.rotation}°`} tag="-180–180">
                      <input
                        className="input"
                        type="number"
                        min={-180}
                        max={180}
                        step={1}
                        value={params.watermark.rotation}
                        onChange={(event) => {
                          const next = Number(event.target.value);
                          if (Number.isFinite(next) && next >= -180 && next <= 180) setWatermark("rotation", Math.round(next));
                        }}
                      />
                    </Field>
                  </div>
                </>
              ) : null}
            </Group>
          ) : null}

          <Group title="方向" icon="crop">
            <SwitchRow
              label="按 EXIF 自动校正"
              hint="读取照片的 EXIF Orientation；开启后会关闭 FFmpeg 的隐式 autorotate，保证只校正一次"
              on={params.autoOrient}
              onChange={(value) => set("autoOrient", value)}
            />
            <Field label="额外旋转" tag={params.autoOrient ? "叠加在自动校正之后" : "绝对旋转"}>
              <Segmented
                value={params.rotation}
                onChange={(value) => set("rotation", value)}
                options={[
                  { value: "0", label: "不旋转" },
                  { value: "90", label: "90°" },
                  { value: "180", label: "180°" },
                  { value: "270", label: "270°" },
                ]}
              />
            </Field>

          </Group>

          <OutputNaming naming={naming} onChange={setNaming} bare />
          </Group>

          <CommandFold
            kind={isGif ? "image-gif" : isCompress ? "image-compress" : "image"}
            input={list.files[0]?.path}
            inputs={list.files.map((f) => f.path)}
            outputDir={outputDir}
            params={params as unknown as Record<string, unknown>}
          />

        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button
            className="main"
            onClick={
              twoStep
                ? stagedCount
                  ? () => void start()
                  : addFiles
                : addAndGo
            }
            disabled={starting || busy || Boolean(blocker)}
            title={note}
          >
            {stagedCount ? <Icon name="play" size={13} /> : null}
            {starting
              ? "正在入队…"
              : twoStep
                ? stagedCount
                  ? stagedVerb
                  : "加入文件"
                : "加入文件"}
          </button>
          <div className="sw" title={activeScene ? `当前用预设「${activeScene.name}」，换预设去右栏` : "当前没套预设，参数就是右栏的值"}>
            <i className="cd">{activeScene ? letterOf(activeScene.id) : "A"}</i>
            {activeScene?.short ?? "手动"}
            {activeScene ? (
              <button
                type="button"
                className="swx"
                onClick={() => setSceneId("custom")}
                title="不使用预设，参数回到右栏手改的值"
                aria-label="不使用预设"
              >
                <Icon name="close" size={10} />
              </button>
            ) : null}
          </div>
        </div>
        <div className="fh">
          {attention && totals.count ? (
            <span className="fh-stop">{attention}</span>
          ) : totals.count ? (
            <>
              {/* 底栏只报读数，不推着人去点按钮：底栏右侧那颗按钮本来就写着「开始…」，
                  以前这里还跟一句「确认预算后点「开始压缩」」，同一件事说两遍（U-158）。
                  「预览看过了再点开始」这层意思归方法问号（见下方的 help）。 */}
              共 <b>{totals.count}</b> 张 · 源文件 {bytes(totals.bytes)}
              {totals.duration ? ` · 时长 ${dur(totals.duration)}` : ""}
            </>
          ) : (
            /* 空态不重复主区那句「拖图片进来」：底栏在无文件时留空，`.fh:empty` 不占位。 */
            ""
          )}
        </div>
      </div>
    </div>
  );
}
