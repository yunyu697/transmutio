import { useEffect, useMemo, useState } from "react";

import { bytes, dims, dur, framerate } from "../lib/measure";
import { gate } from "../lib/runGate";
import { api, type AvifParams, type AvifResult, type HeicParams, type HeicResult, type CollageParams, type ExifFields, type ExifSnapshotResult, type ExifWriteResult, type FramesParams, type Job, type MediaInfo, type SeqParams } from "../lib/api";
import { applyFirstScene, initialSceneId, loadPanelPrefs, savePanelPrefs } from "../lib/panelPrefs";
import { CommandFold, Field, FileTable, Group, OutputDirBar, OutputNaming, Segmented, SwitchRow, useMediaFiles, type NamingPrefs } from "./shared";
import { Help } from "../components/Help";
import { Icon } from "../components/Icon";
import { EmptyHint, EMPTY_TEXT } from "../components/EmptyHint";
import { PresetBlock } from "../components/PresetBlock";
import { CollageLayout } from "../components/CollageLayout";
import { AvifPlan } from "../components/AvifPlan";
import { HeicPlan } from "../components/HeicPlan";
import { FramesPlanCard } from "../components/FramesPlan";
import { SeqPlanCard } from "../components/SeqPlan";
import { planFramesBatch } from "../lib/framesPlan";
import { seqPlan } from "../lib/seqPlan";
import { ExifPlan, exifWritable, EXIF_EXTENSIONS } from "../components/ExifPlan";
import { loadCustomScenes, renameCustomScene, saveCustomScenes, scenesFor, type Scene } from "../lib/scenes";

type CommonProps = {
  methodId: string;
  outputDir: string;
  ffmpegReady: boolean;
  onChangeOutputDir: (dir: string) => void;
  onEnqueued: (jobs: Job[]) => void;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
  onBack: () => void;
};

function OutDirBar({
  outputDir,
  onChangeOutputDir,
}: {
  outputDir: string;
  onChangeOutputDir: (dir: string) => void;
}) {
  return <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />;
}

type Toast = (text: string, kind?: "ok" | "error" | "info") => void;

/** 场景状态：稿的「场景 + 数量 + ＋」一行，点 chip 换整套参数，手改即脱场景。 */
function useScenes<T extends object>(methodId: string, params: T, setParams: (next: (prev: T) => T) => void, toast: Toast, prefKey: string = methodId) {
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(prefKey, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<T>) }) as T);
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的预设",
      params: { ...params } as Record<string, unknown>,
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));
  /** 自建预设可以删掉：内置预设不在 customScenes 里，不会误删。 */
  const removeScene = (scene: Scene) => {
    const next = customScenes.filter((item) => item.id !== scene.id);
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId((prev) => (prev === scene.id ? "custom" : prev));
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
  const builtinCount = scenesFor(methodId).length;
  const cfg = { letter: activeScene ? letterOf(activeScene.id) : "A", name: activeScene?.short ?? "手动" };
  return { scenes, sceneId, setSceneId, activeScene, applyScene, addScene, removeScene, renameScene, builtinCount, letterOf, cfg };
}

/* 预设块已抽到 components/PresetBlock.tsx，与其它面板共用一份。 */

/** 稿的底栏三段：输出位置 / 加入文件＋配置 / 提示行。默认「加入文件即入队」；给了 staged 才是两步走。 */
function PanelFoot({
  outputDir,
  onChangeOutputDir,
  scenes,
  sceneId,
  setSceneId,
  activeScene,
  letterOf,
  onApply,
  onPick,
  busy,
  hint,
  staged,
  busyLabel = "读取中…",
}: {
  outputDir: string;
  onChangeOutputDir: (dir: string) => void;
  scenes: Scene[];
  sceneId: string;
  setSceneId: (id: string) => void;
  activeScene: Scene | null;
  letterOf: (id: string) => string;
  onApply: (scene: Scene) => void;
  onPick: () => void;
  busy: boolean;
  hint: React.ReactNode;
  busyLabel?: string;
  /** 两步走：清单里已有文件时按钮变「开始 X」，点了才入队。 */
  staged?: { count: number; label: string; title: string; disabled?: boolean; onStart: () => void };
}) {
  const started = staged && staged.count > 0;
  // 只有按钮已经是「开始 X」时才拦：没有文件时按钮是「加入文件」，挑文件不该被拦住。
  return (
    <div className="bottombar">
      <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
      <div className="add">
        <button
          className="main"
          onClick={started ? staged.onStart : onPick}
          disabled={busy || Boolean(started && staged.disabled)}
          title={started ? staged.title : "按当前参数挑文件"}
        >
          {started ? <Icon name="play" size={13} /> : null}
          {busy ? busyLabel : started ? staged.label : "加入文件"}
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
      <div className="fh">{hint}</div>
    </div>
  );
}

const DEFAULT_SEQ: SeqParams = {
  fps: 24,
  sizeMode: "source",
  fit: "pad",
  width: 1920,
  height: 1080,
  encoder: "auto",
  quality: 23,
  bitrateKbps: 0,
};

const DEFAULT_FRAMES: FramesParams = { fps: 5, width: 0, format: "png", quality: 90 };

const DEFAULT_COLLAGE: CollageParams = {
  cols: 2,
  rows: 0,
  cellWidth: 800,
  cellHeight: 600,
  gap: 12,
  background: "#FFFFFF",
  fit: "contain",
  format: "png",
  quality: 90,
};

/** 图片序列 → 视频：帧率、尺寸统一策略、编码器（起始编号按文件名自动推导）。 */
export function SequencePanel({ outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack }: CommonProps) {
  const list = useMediaFiles("image");
  const { files, busy, notice, pick, remove, clear } = list;
  const [params, setParams] = useState<SeqParams>(() => applyFirstScene("seq:params", loadPanelPrefs("seq:params", DEFAULT_SEQ), scenesFor("image-seq-video")[0]));
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs("seq:naming", { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs("seq:params", params), [params]);
  useEffect(() => savePanelPrefs("seq:naming", naming), [naming]);
  const sc = useScenes<SeqParams>("image-seq-video", params, setParams, toast, "seq:params");
  const set = <K extends keyof SeqParams>(key: K, value: SeqParams[K]) => {
    sc.setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const start = async () => {
    const picks = files.filter((file) => !file.error);
    if (!picks.length || !ffmpegReady) return;
    setStarting(true);
    try {
      const paths = picks.map((file) => file.path);
      const jobs = await api.enqueue([
        {
          kind: "image-seq-video",
          input: paths[0],
          inputs: paths,
          outputDir,
          outputStem: picks[0]?.name.replace(/\.\w+$/, "") + "-video",
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
          params: { ...params, __cfg: sc.cfg },
        },
      ]);
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个任务`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  const addAndGo = async () => {
    // 两步走：加入只进清单，看过「序列卡」里的校验再点「开始成片」——命名不成立时后端必拒，先在这里拦住。
    await pick();
  };

  const plan = useMemo(() => seqPlan(files, params), [files, params]);
  const blocked = Boolean(plan?.problems.length);
  const lenText = plan && plan.seconds !== null ? dur(plan.seconds) : "";

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>图片序列转视频</h1>
          <Help>按文件名编号成片 · 每张 1 帧 · 帧率与尺寸在此统一</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {plan ? (
          <div className="wb-stage budget">
            <div className="fm-wrap">
              <SeqPlanCard files={files} plan={plan} />
            </div>
          </div>
        ) : (
          <div className="wb-tip">
            <Icon name="film" size={15} />
            <span>把图片拖进窗口，或点右下「加入文件」</span>
            <Help>
              按文件名核对编号与前缀、算出张数与成片时长，并把画幅统一的结果先摊开；命名不成立的会先被拦住，不等到入队。
            </Help>
          </div>
        )}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="film">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
                 onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <Field label="帧率（fps）">
              <input className="input" type="number" min={1} max={60} value={params.fps}
                onChange={(event) => set("fps", Number(event.target.value))} />
            </Field>
            <Field label="尺寸统一">
              <Segmented
                value={params.sizeMode}
                onChange={(value) => set("sizeMode", value)}
                options={[
                  { value: "source", label: "要求同尺寸" },
                  { value: "first", label: "按首帧" },
                  { value: "max", label: "取最大" },
                  { value: "fixed", label: "自定义" },
                ]}
              />
            </Field>
            {params.sizeMode === "fixed" ? (
              <div className="row2">
                <Field label="宽">
                  <input className="input" type="number" min={1} value={params.width}
                    onChange={(event) => set("width", Number(event.target.value))} />
                </Field>
                <Field label="高">
                  <input className="input" type="number" min={1} value={params.height}
                    onChange={(event) => set("height", Number(event.target.value))} />
                </Field>
              </div>
            ) : null}
            {params.sizeMode !== "source" ? (
              <Field label="多余部分">
                <Segmented
                  value={params.fit}
                  onChange={(value) => set("fit", value)}
                  options={[
                    { value: "pad", label: "补黑边" },
                    { value: "crop", label: "裁切填满" },
                  ]}
                />
              </Field>
            ) : null}
            <Group title="其余参数" icon="settings" collapsed count={3}>
              <Field label="编码器">
                <Segmented
                  value={params.encoder}
                  onChange={(value) => set("encoder", value)}
                  options={[
                    { value: "auto", label: "自动" },
                    { value: "libopenh264", label: "openH264" },
                    { value: "libx264", label: "x264" },
                  ]}
                />
              </Field>
              <Field label={`画质（CRF/Q 值） ${params.quality}`}>
                <input className="slider" type="range" min={14} max={40} value={params.quality}
                  onChange={(event) => set("quality", Number(event.target.value))} />
              </Field>
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>
            <CommandFold
              kind="image-seq-video"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
          busy={busy || starting}
        busyLabel={starting ? "入队中…" : "读取中…"}
        hint={
          !plan
            ? /* 空态底栏留空（U-159）：「按文件名编号成片」标题问号里已经说过，
                 加文件后核对前缀编号张数是操作步，不该常驻底栏。 */
              ""
            : blocked
              ? "序列读不通：按上面红条改文件名或尺寸策略，否则后端会直接拒单"
              : `${plan.count} 张 · ${lenText} · ${plan.target ? dims(plan.target.w, plan.target.h) : "画幅待定"}`
        }
        staged={{
          count: files.length,
          label: "开始成片",
          title: blocked
            ? "序列校验没通过：后端会拒单，先按提示改"
            : `开始成片：${plan?.count ?? 0} 张 · ${lenText} · ${framerate(plan?.fps ?? 24)} · 写进输出目录`,
          disabled: blocked,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}

/** 视频 → 图片序列。 */
export function FramesPanel({ outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack }: CommonProps) {
  const list = useMediaFiles("video");
  const { files, busy, notice, pick, remove } = list;
  const [params, setParams] = useState<FramesParams>(() => applyFirstScene("frames:params", loadPanelPrefs("frames:params", DEFAULT_FRAMES), scenesFor("video-frames")[0]));
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs("frames:naming", { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs("frames:params", params), [params]);
  useEffect(() => savePanelPrefs("frames:naming", naming), [naming]);
  const sc = useScenes<FramesParams>("video-frames", params, setParams, toast, "frames:params");
  const set = <K extends keyof FramesParams>(key: K, value: FramesParams[K]) => {
    sc.setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };
  const video = files[0];
  // {date} 与后端同一个口径（UTC 8 位），否则跨零点预览和真出图会差一天
  const date = useMemo(() => new Date().toISOString().slice(0, 10).replace(/-/g, ""), []);
  const batch = useMemo(() => planFramesBatch(files, params, { template: naming.template, date }), [files, params, naming.template, date]);
  const plan = batch.rows[0]?.plan ?? null;
  const rest = batch.rows.slice(1);
  const fpsBroken = Boolean(plan?.fpsRejected);

  const start = async () => {
    const runnable = batch.rows.filter((row) => row.runnable);
    if (!runnable.length || !ffmpegReady) return;
    setStarting(true);
    try {
      // 一个任务跑完整批：逐个抽帧、各按自己的名字编号，队列里只占一行
      const jobs = await api.enqueue([
        {
          kind: "video-frames" as const,
          input: runnable[0].file.path,
          inputs: runnable.map(({ file }) => file.path),
          outputDir,
          outputStem: runnable[0].file.name.replace(/\.\w+$/, ""),
          conflict: naming.conflict,
          nameTemplate: naming.template.trim() || undefined,
          params: { ...params, __cfg: sc.cfg },
        },
      ]);
      onEnqueued(jobs);
      toast(
        runnable.length > 1 ? `已加入 1 个任务（${runnable.length} 个视频）` : `已加入 ${jobs.length} 个任务`,
        "ok",
      );
      // 只清掉真正入队的那几个；读不出信息的留在清单里，让人自己处理
      runnable.forEach(({ file }) => remove(file.path));
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  const addAndGo = async () => {
    // 两步走：加入只进清单，看过「抽帧样张」再点「开始抽帧」。
    await pick();
  };

  const totalText = batch.total === null ? "张数待定" : `合计约 ${batch.total} 张`;
  // 单个文件时不必自报「1 个视频 / 1 个任务」，那样只是把常识念一遍
  const scopeText = files.length > 1 ? `${files.length} 个视频 · ${totalText}` : plan?.count === null || !plan ? "张数待定" : `约 ${plan.count} 张`;

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>视频转图片序列</h1>
          <Help>按秒抽帧 · 逐帧导出为图片 · 整批一个任务 · 命名模板决定连续编号 · 加进视频后这里先给分辨率、时长与将出的张数</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {video && plan ? (
          <div className="wb-stage budget">
            <div className="fm-wrap">
              <FramesPlanCard file={video} plan={plan} batch={batch} />
              {rest.length ? (
                <div className="fm-extra">
                  <span>{`另外 ${rest.length} 个也一起跑：`}</span>
                  {rest.map((row) => (
                    <button key={row.file.path} type="button" onClick={() => remove(row.file.path)} title="从清单移出">
                      {row.file.name}
                      <em>{row.plan.count === null ? "张数待定" : `约 ${row.plan.count} 张`}</em>
                      <Icon name="close" size={11} />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="wb-tip">
            <Icon name="camera" size={15} />
            <span>
              {files.length ? "这个文件读不出时长或画幅" : "把视频拖进窗口，或点右下「加入文件」"}
            </span>
            <Help>
              {files.length
                ? "探不到时长或画幅时仍能入队，但张数与时间刻度无法预估，样张也画不出来；想先看画面，先用「转码」过一遍或换一个封装。"
                : "按当前 fps 等间隔取 6 帧真画面做样张，同时算出总张数、命名范围与输出画幅。"}
            </Help>
          </div>
        )}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="camera">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
                 onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <div className="row2">
              <Field label="每秒帧数">
                <input className="input" type="number" min={1} max={60} value={params.fps}
                  onChange={(event) => set("fps", Number(event.target.value))} />
              </Field>
              <Field label="宽度（0 = 原宽）">
                <input className="input" type="number" min={0} value={params.width}
                  onChange={(event) => set("width", Number(event.target.value))} />
              </Field>
            </div>
            <Field label="格式">
              <Segmented value={params.format} onChange={(value) => set("format", value)}
                options={[{ value: "png", label: "PNG" }, { value: "jpg", label: "JPG" }]} />
            </Field>
            {params.format === "jpg" ? (
              <Group title="其余参数" icon="settings" collapsed count={1}>
                <Field label={`JPEG 质量 ${params.quality}`}>
                  <input className="slider" type="range" min={1} max={100} value={params.quality}
                    onChange={(event) => set("quality", Number(event.target.value))} />
                </Field>
              </Group>
            ) : null}
            <OutputNaming naming={naming} onChange={setNaming} />
            <CommandFold
              kind="video-frames"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
          busy={busy || starting}
        busyLabel={starting ? "入队中…" : "读取中…"}
        hint={
          !plan
            ? /* 空态底栏留空（U-159）：这里会说「预览将给什么」，属说明，已并进标题问号。 */
              ""
            : fpsBroken
              ? `每秒帧数 ${params.fps} 不在 1–60：改成整数再开始，否则后端会拒单`
              : `${scopeText} · ${params.format.toUpperCase()}`
        }
        staged={{
          count: files.length,
          label: "开始抽帧",
          title: fpsBroken
            ? `每秒帧数 ${params.fps} 不在 1–60：后端只接受 1 到 60 的整数`
            : `开始抽帧：${files.length > 1 ? `1 个任务 · ${files.length} 个视频 · ${totalText}` : scopeText} · ${params.format.toUpperCase()} · 写进输出目录`,
          disabled: fpsBroken,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}

/** 图片拼图。 */
export function CollagePanel({ outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack }: CommonProps) {
  const list = useMediaFiles("image");
  const { files, busy, notice, pick, remove, clear } = list;
  const [params, setParams] = useState<CollageParams>(() => applyFirstScene("collage:params", loadPanelPrefs("collage:params", DEFAULT_COLLAGE), scenesFor("image-collage")[0]));
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs("collage:naming", { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs("collage:params", params), [params]);
  useEffect(() => savePanelPrefs("collage:naming", naming), [naming]);
  const sc = useScenes<CollageParams>("image-collage", params, setParams, toast, "collage:params");
  const set = <K extends keyof CollageParams>(key: K, value: CollageParams[K]) => {
    sc.setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };
  const rows = params.rows || Math.max(1, Math.ceil(files.length / Math.max(1, params.cols)));
  const canvas = useMemo(
    () => ({
      w: params.cols * params.cellWidth + Math.max(0, params.cols - 1) * params.gap,
      h: rows * params.cellHeight + Math.max(0, rows - 1) * params.gap,
    }),
    [params.cols, params.cellWidth, params.gap, params.cellHeight, rows],
  );
  const capacity = params.cols * rows;
  const over = files.length - capacity;
  const colorOk = /^#?[0-9a-fA-F]{6}$/.test(params.background.trim());
  const cellOk = params.cellWidth > 0 && params.cellHeight > 0;
  const blocked = over > 0 || !colorOk || !cellOk;

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : files).filter((file) => !file.error);
    if (!picks.length || !ffmpegReady) return;
    // 版式放不下 / 底色非法 / 单元格为 0：这三条已经写在主区那行 `.fp-warn` 与按钮 title 上，
    // 按钮本身也是 disabled，同一句话不再从 Toast 里说第二遍（U-83）。
    if (blocked) return;
    setStarting(true);
    try {
      const paths = picks.map((file) => file.path);
      const jobs = await api.enqueue([
        {
          kind: "image-collage",
          input: paths[0],
          inputs: paths,
          outputDir,
          outputStem: "collage",
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
          params: { ...params, rows: params.rows, __cfg: sc.cfg },
        },
      ]);
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个任务`, "ok");
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  const addAndGo = async () => {
    // 两步走：加入只进清单，确认版式后点「开始拼图」才入队。
    const added = await pick();
    if (!added.length) return;
  };

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>图片拼图</h1>
          {/* 画布尺寸原本在这里和底栏各印一次，这里只留说明，读数归底栏。 */}
          <Help>按行列铺成一张图 · 行数留 0 自动排 · 加入图片后按张数排版</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {files.length ? (
          <div className="wb-stage budget">
            <CollageLayout files={files} params={params} onRemove={remove} />
          </div>
        ) : (
          <EmptyHint
            icon="grid"
            text={EMPTY_TEXT}
            help="加进图片后按当前行列排版，画布尺寸与每张缩略都在版上；拖动可换位置，行尾能逐张撤掉。"
          />
        )}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="grid">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
                 onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <div className="row2">
              <Field label="列数（1..8）">
                <input className="input" type="number" min={1} max={8} value={params.cols}
                  onChange={(event) => set("cols", Number(event.target.value))} />
              </Field>
              <Field label="行数（0 = 自动）">
                <input className="input" type="number" min={0} max={8} value={params.rows}
                  onChange={(event) => set("rows", Number(event.target.value))} />
              </Field>
            </div>
            <Field label="适配方式">
              <Segmented value={params.fit} onChange={(value) => set("fit", value)}
                options={[{ value: "contain", label: "完整显示" }, { value: "cover", label: "裁剪填满" }]} />
            </Field>
            <Group title="其余参数" icon="settings" collapsed count={5}>
              <div className="row2">
                <Field label="单元格宽">
                  <input className="input" type="number" min={1} value={params.cellWidth}
                    onChange={(event) => set("cellWidth", Number(event.target.value))} />
                </Field>
                <Field label="单元格高">
                  <input className="input" type="number" min={1} value={params.cellHeight}
                    onChange={(event) => set("cellHeight", Number(event.target.value))} />
                </Field>
              </div>
              <div className="row2">
                <Field label="间距（px）">
                  <input className="input" type="number" min={0} max={200} value={params.gap}
                    onChange={(event) => set("gap", Number(event.target.value))} />
                </Field>
                <Field label="底色">
                  <input className="input" type="text" value={params.background}
                    onChange={(event) => set("background", event.target.value)} placeholder="#FFFFFF" />
                </Field>
              </div>
              <Field label="格式">
                <Segmented value={params.format} onChange={(value) => set("format", value)}
                  options={[{ value: "png", label: "PNG" }, { value: "jpg", label: "JPG" }, { value: "webp", label: "WebP" }]} />
              </Field>
              {params.format !== "png" ? (
                <Field label={`质量 ${params.quality}`}>
                  <input className="slider" type="range" min={1} max={100} value={params.quality}
                    onChange={(event) => set("quality", Number(event.target.value))} />
                </Field>
              ) : null}
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>
            <CommandFold
              kind="image-collage"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
          busy={busy || starting}
        busyLabel={starting ? "正在入队…" : "读取中…"}
        hint={
          files.length
            ? `${files.length} 张 · 画布 ${dims(canvas.w, canvas.h)} · ${params.cols}×${rows} 格`
            /* 空态不写「拖图片进来」：主区空态已经说过一次，底栏再说一遍是同一句话占两处。 */
            : ""
        }
        staged={{
          count: files.length,
          label: "开始拼图",
          title: over > 0
            ? `网格 ${params.cols}×${rows} 最多放 ${capacity} 张，现在 ${files.length} 张：先把行数改大或移出 ${over} 张`
            : !colorOk
              ? `底色「${params.background}」不是合法的 #RRGGBB：改好才会变成「开始拼图」`
              : !cellOk
                ? "单元格宽高必须大于 0：改好才会变成「开始拼图」"
                : `开始拼图：按当前版式把 ${files.length} 张拼成一张`,
          disabled: blocked,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}

/** EXIF 元数据写入（只写副本，源文件不动）。 */
const DEFAULT_EXIF: ExifForm = {
  description: "",
  artist: "",
  copyright: "",
  software: "",
  dateLocal: "",
  make: "",
  model: "",
  lensModel: "",
  orientation: "0",
};

type ExifForm = {
  description: string;
  artist: string;
  copyright: string;
  software: string;
  dateLocal: string;
  make: string;
  model: string;
  lensModel: string;
  orientation: string;
};

/** datetime-local（2026-11-06T12:00）→ EXIF 固定格式（2026:11:06 12:00:00）。 */
const toExifDate = (local: string): string | undefined => {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return undefined;
  return `${m[1]}:${m[2]}:${m[3]} ${m[4]}:${m[5]}:00`;
};

export function ExifPanel({ outputDir, onChangeOutputDir, toast, onBack }: CommonProps) {
  // 对话框只列 little_exif 真能写的格式：gif / bmp 拖进来由下面的守卫挡。
  const list = useMediaFiles("image", { only: EXIF_EXTENSIONS });
  const { files, busy, notice, pick, remove, clear } = list;
  const [form, setForm] = useState<ExifForm>(() => loadPanelPrefs("exif:form", DEFAULT_EXIF));
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<ExifWriteResult[] | null>(null);
  /** 预览用：每张图现有的 9 个标签快照（读不到不算错误，单独记在 error）。 */
  const [snaps, setSnaps] = useState<Record<string, ExifSnapshotResult>>({});
  useEffect(() => savePanelPrefs("exif:form", form), [form]);
  const sc = useScenes<ExifForm>("image-exif", form, setForm, toast);
  const set = <K extends keyof ExifForm>(key: K, value: ExifForm[K]) => {
    sc.setSceneId("custom");
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  /** 写入字段：预览与真正入队共用同一份，避免「卡上说写的」和「实际写的」不一致。 */
  const fields: ExifFields = {
    description: form.description.trim() || undefined,
    artist: form.artist.trim() || undefined,
    copyright: form.copyright.trim() || undefined,
    software: form.software.trim() || undefined,
    dateTimeOriginal: toExifDate(form.dateLocal),
    make: form.make.trim() || undefined,
    model: form.model.trim() || undefined,
    lensModel: form.lensModel.trim() || undefined,
    orientation: form.orientation === "0" ? undefined : Number(form.orientation),
  };
  const fieldCount =
    Object.keys(fields).filter((key) => fields[key as keyof ExifFields] !== undefined).length;
  /** 三种挡路情况：格式不在白名单 / 一个字段都没填 / 拍摄时间填了但没转过。 */
  const blockedFiles = files.filter((file) => !exifWritable(file.path));
  const dateBroken = form.dateLocal.trim().length > 0 && !fields.dateTimeOriginal;
  const blocked = blockedFiles.length > 0 || fieldCount === 0 || dateBroken;

  /** 清单一动，现值就变了：重读一遍快照（读失败只记 error，不挡流程）。 */
  const pathsKey = files.map((file) => file.path).join("\n");
  // 上一轮的写入结果只对「那一批文件」成立：清单加减一张，摘要立刻退场，回到「将写什么」。
  useEffect(() => {
    setResults(null);
  }, [pathsKey]);
  useEffect(() => {
    let alive = true;
    const paths = pathsKey ? pathsKey.split("\n") : [];
    if (!paths.length) {
      setSnaps({});
      return;
    }
    api
      .readExif(paths)
      .then((list) => {
        if (!alive) return;
        setSnaps(Object.fromEntries(list.map((item) => [item.src, item])));
      })
      .catch(() => {
        if (alive) setSnaps({});
      });
    return () => {
      alive = false;
    };
  }, [pathsKey]);

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : files).filter((file) => !file.error);
    if (!picks.length) return;
    const rejects = picks.filter((file) => !exifWritable(file.path));
    if (rejects.length) {
      return toast(`${rejects[0].name} 写不了 EXIF：这一版只认 jpg / png / tiff / webp / heic / avif / jxl`, "error");
    }
    const paths = picks.map((file) => file.path);
    setRunning(true);
    setResults(null);
    try {
      const written = await api.writeExif(paths, fields, outputDir.trim() || undefined);
      setResults(written);
      const ok = written.filter((item) => item.ok).length;
      toast(`写入完成：${ok}/${written.length} 成功`, ok === written.length ? "ok" : "error");
    } catch (error) {
      toast(`写入失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const orientationOptions = [
    { value: "0", label: "不写入" },
    { value: "1", label: "1 正常" },
    { value: "3", label: "3 180°" },
    { value: "6", label: "6 顺时针 90°" },
    { value: "8", label: "8 逆时针 90°" },
  ];

  const addAndGo = async () => {
    // 两步走：加入只进清单，看过「EXIF 写入单」再点「开始写 EXIF」。
    setResults(null);
    await pick();
  };

  /** 移出一张：上一轮结果不再对应当前清单，先撤掉。 */
  const dropOne = (path: string) => {
    setResults(null);
    remove(path);
  };

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>EXIF 元数据写入</h1>
          <Help>只写副本 · 源文件不动 · 空白字段不写入</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {files.length ? (
          <div className="wb-stage budget">
            <ExifPlan
              files={files}
              fields={fields}
              dateRaw={form.dateLocal}
              snaps={snaps}
              onRemove={dropOne}
              done={Boolean(results)}
              doneCount={results ? results.filter((item) => item.ok).length : 0}
              onReopen={() => setResults(null)}
            />
          </div>
        ) : (
          <EmptyHint
            icon="info"
            text={EMPTY_TEXT}
            help="加进图片后每张一行，可看原值 → 新值对照、逐张撤掉；只写副本，源文件的元数据不动。"
          />
        )}
        {results ? (
          <div style={{ padding: "var(--ds-space-4) var(--ds-space-6)" }}>
            {results.map((item) => (
              <div key={item.src} className={`note ${item.ok ? "" : "warn"}`} style={{ marginTop: 8 }}>
                <b>{item.ok ? "OK" : "FAIL"}</b> · {item.src}
                {item.output ? <div className="sub">→ {item.output}</div> : null}
                {item.message ? <div className="sub">{item.message}</div> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="info">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
                 onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <Field label="描述">
              <input className="input" value={form.description} onChange={(event) => set("description", event.target.value)} placeholder="例如：现场照片" />
            </Field>
            <Field label="作者">
              <input className="input" value={form.artist} onChange={(event) => set("artist", event.target.value)} placeholder="例如：Tyler" />
            </Field>
            <Field label="版权">
              <input className="input" value={form.copyright} onChange={(event) => set("copyright", event.target.value)} placeholder="例如：© 2026 Transmutio" />
            </Field>
            <Group title="其余参数" icon="settings" collapsed count={6}>
              <Field label="软件">
                <input className="input" value={form.software} onChange={(event) => set("software", event.target.value)} placeholder="例如：Transmutio 1.0.0" />
              </Field>
              <Field label="拍摄时间">
                <input className="input" type="datetime-local" value={form.dateLocal} onChange={(event) => set("dateLocal", event.target.value)} />
              </Field>
              <div className="row2">
                <Field label="厂商">
                  <input className="input" value={form.make} onChange={(event) => set("make", event.target.value)} />
                </Field>
                <Field label="型号">
                  <input className="input" value={form.model} onChange={(event) => set("model", event.target.value)} />
                </Field>
              </div>
              <Field label="镜头">
                <input className="input" value={form.lensModel} onChange={(event) => set("lensModel", event.target.value)} />
              </Field>
              <Field label="方向（EXIF Orientation）">
                <Segmented value={form.orientation} onChange={(value) => set("orientation", value)} options={orientationOptions} />
              </Field>
            </Group>
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
        busy={busy || running}
        busyLabel={running ? "写入中…" : "读取中…"}
        hint={
          results
            ? `${results.filter((item) => item.ok).length}/${results.length} 成功 · 只写副本`
            : !files.length
              ? ""
              : blockedFiles.length
                ? `${blockedFiles.length} 张写不了：把标红的移出清单，剩下的才能写`
                : dateBroken
                  ? "拍摄时间没填全：补齐年月日与时分才会写"
                  : fieldCount === 0
                    ? "还没填字段：上栏填一项，卡上会列出将要写的标签"
                    : `${files.length} 张 · 只写副本`
        }
        staged={{
          count: files.length,
          label: "开始写 EXIF",
          title: blocked
            ? blockedFiles.length
              ? `${blockedFiles[0].name} 写不了 EXIF：先转成 JPG / PNG 或移出它`
              : dateBroken
                ? "拍摄时间没填全：要年月日 + 时分，落盘格式 YYYY:MM:DD HH:MM:SS"
                : "先在上栏填至少一项要写的字段"
            : `开始写 EXIF：${files.length} 张 · ${fieldCount} 个字段（只写副本）`,
          disabled: blocked,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}

const DEFAULT_AVIF: AvifParams = { quality: 70, speed: 6 };

/** AVIF 编码（纯 Rust ravif，不依赖 FFmpeg 的 avif muxer）。 */
export function AvifPanel({ outputDir, onChangeOutputDir, toast, onBack }: CommonProps) {
  // 对话框只列后端真能解的格式：gif 没编解码器、avif 不能当输入，拖进来仍由下面的守卫兜底。
  const list = useMediaFiles("image", { only: ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"] });
  const { files, busy, notice, pick, remove, clear } = list;
  const [prefs, setPrefs] = useState<AvifParams>(() => loadPanelPrefs("avif:prefs", DEFAULT_AVIF));
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<AvifResult[] | null>(null);
  useEffect(() => savePanelPrefs("avif:prefs", prefs), [prefs]);
  const sc = useScenes<AvifParams>("image-avif", prefs, setPrefs, toast);

  /** 与 avif.rs 的 SUPPORTED 对齐：gif 没编解码器、avif 不能当输入，都算白名单外。 */
  const extOf = (path: string) => {
    const raw = path.split(/[\\/]/).pop() ?? "";
    const dot = raw.lastIndexOf(".");
    return dot < 0 ? "" : raw.slice(dot + 1).toLowerCase();
  };
  const AVIF_INPUTS = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"];
  const blockedFiles = files.filter((file) => !AVIF_INPUTS.includes(extOf(file.path)));
  const blocked = blockedFiles.length > 0;

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : files).filter((file) => !file.error);
    if (!picks.length) return;
    const rejects = picks.filter((file) => !AVIF_INPUTS.includes(extOf(file.path)));
    if (rejects.length) {
      return toast(`${rejects[0].name} 转不了 AVIF：这一版只认 jpg / png / webp / bmp / tiff`, "error");
    }
    const paths = picks.map((file) => file.path);
    setRunning(true);
    setResults(null);
    try {
      const encoded = await api.encodeAvif(paths, prefs, outputDir.trim() || undefined);
      setResults(encoded);
      const ok = encoded.filter((item) => item.ok).length;
      toast(`编码完成：${ok}/${encoded.length} 成功`, ok === encoded.length ? "ok" : "error");
    } catch (error) {
      toast(`编码失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const addAndGo = async () => {
    // 两步走：加入只进清单，看过「AVIF 去向」再点「开始转 AVIF」。
    setResults(null);
    await pick();
  };

  /** 清单或参数一动，上一轮的结果就不再对应当前这批，先撤掉免得被当成「已经转好了」。 */
  const dropOne = (path: string) => {
    setResults(null);
    remove(path);
  };
  useEffect(() => {
    setResults(null);
  }, [prefs]);

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>图片转 AVIF</h1>
          <Help>纯 Rust ravif 编码 · 不依赖 FFmpeg 的 avif muxer · 只写副本</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {files.length ? (
          <div className="wb-stage budget">
            <AvifPlan files={files} params={prefs} onRemove={dropOne} />
          </div>
        ) : (
          <EmptyHint
            icon="image"
            text={EMPTY_TEXT}
            help="加进图片后逐张给出目标体积与画质档位下的预估；只写副本，源文件不动。"
          />
        )}
        {results ? (
          <div style={{ padding: "var(--ds-space-4) var(--ds-space-6)" }}>
            {results.map((item) => (
              <div key={item.src} className={`note ${item.ok ? "" : "warn"}`} style={{ marginTop: 8 }}>
                <b>{item.ok ? "OK" : "FAIL"}</b> · {item.src}
                {item.ok ? <div className="sub">{dims(item.width, item.height)} · {bytes(item.bytes)}</div> : null}
                {item.output ? <div className="sub">→ {item.output}</div> : null}
                {item.message ? <div className="sub">{item.message}</div> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="image">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
                 onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <Field label={`质量 ${prefs.quality}`}>
              <input
                className="input"
                type="range"
                min={1}
                max={100}
                value={prefs.quality}
                onChange={(event) => {
                  sc.setSceneId("custom");
                  setPrefs((prev) => ({ ...prev, quality: Number(event.target.value) }));
                }}
              />
            </Field>
            <Group title="其余参数" icon="settings" collapsed count={1}>
              <Field label={`速度 ${prefs.speed}`}>
                <input
                  className="input"
                  type="range"
                  min={1}
                  max={10}
                  value={prefs.speed}
                  onChange={(event) => {
                    sc.setSceneId("custom");
                    setPrefs((prev) => ({ ...prev, speed: Number(event.target.value) }));
                  }}
                />
              </Field>
            </Group>
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
        busy={busy || running}
        busyLabel={running ? "编码中…" : "读取中…"}
        hint={
          results
            ? `${results.filter((item) => item.ok).length}/${results.length} 成功 · 只写副本`
            : blocked
              ? "按钮先按住不动：把上面标红的移出清单，剩下的才能转"
              : files.length
                ? `${files.length} 张 · 只写副本`
                : ""
        }
        staged={{
          count: files.length,
          label: "开始转 AVIF",
          title: blocked
            ? `${blockedFiles[0].name} 不在输入白名单：这一版只认 jpg / png / webp / bmp / tiff，先移出它`
            : `开始转 AVIF：${files.length} 张 → .avif（只写副本）`,
          disabled: blocked,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}

const DEFAULT_HEIC: HeicParams = { quality: 70, speed: 6 };

/** HEIC 编码（纯 Rust heifer，不依赖 FFmpeg 的 HEIF 封装）。 */
export function HeicPanel({ outputDir, onChangeOutputDir, toast, onBack }: CommonProps) {
  const list = useMediaFiles("image", { only: ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"] });
  const { files, busy, notice, pick, remove, clear } = list;
  const [prefs, setPrefs] = useState<HeicParams>(() => loadPanelPrefs("heic:prefs", DEFAULT_HEIC));
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<HeicResult[] | null>(null);
  useEffect(() => savePanelPrefs("heic:prefs", prefs), [prefs]);
  const sc = useScenes<HeicParams>("image-heic", prefs, setPrefs, toast);

  /** 与 heic.rs 的 SUPPORTED 对齐：gif 没编解码器、heic 不能当输入，都算白名单外。 */
  const extOf = (path: string) => {
    const raw = path.split(/[\\/]/).pop() ?? "";
    const dot = raw.lastIndexOf(".");
    return dot < 0 ? "" : raw.slice(dot + 1).toLowerCase();
  };
  const HEIC_INPUTS = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"];
  const blockedFiles = files.filter((file) => !HEIC_INPUTS.includes(extOf(file.path)));
  const blocked = blockedFiles.length > 0;

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : files).filter((file) => !file.error);
    if (!picks.length) return;
    const rejects = picks.filter((file) => !HEIC_INPUTS.includes(extOf(file.path)));
    if (rejects.length) {
      return toast(`${rejects[0].name} 转不了 HEIC：这一版只认 jpg / png / webp / bmp / tiff`, "error");
    }
    const paths = picks.map((file) => file.path);
    setRunning(true);
    setResults(null);
    try {
      const encoded = await api.encodeHeic(paths, prefs, outputDir.trim() || undefined);
      setResults(encoded);
      const ok = encoded.filter((item) => item.ok).length;
      toast(`编码完成：${ok}/${encoded.length} 成功`, ok === encoded.length ? "ok" : "error");
    } catch (error) {
      toast(`编码失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setRunning(false);
    }
  };

  const addAndGo = async () => {
    setResults(null);
    await pick();
  };

  const dropOne = (path: string) => {
    setResults(null);
    remove(path);
  };
  useEffect(() => {
    setResults(null);
  }, [prefs]);

  return (
    <div className="workbench">
      <div className="wb-main">
        <div className="wb-head">
          <h1>图片转 HEIC</h1>
          <Help>纯 Rust heifer 编码 · 不依赖 FFmpeg · 只写副本</Help>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {files.length ? (
          <div className="wb-stage budget">
            <HeicPlan files={files} params={prefs} onRemove={dropOne} />
          </div>
        ) : (
          <EmptyHint
            icon="image"
            text={EMPTY_TEXT}
            help="加进图片后逐张给出 HEIC 去向与拦截原因；只写副本，源文件不动。"
          />
        )}
        {results ? (
          <div style={{ padding: "var(--ds-space-4) var(--ds-space-6)" }}>
            {results.map((item) => (
              <div key={item.src} className={`note ${item.ok ? "" : "warn"}`} style={{ marginTop: 8 }}>
                <b>{item.ok ? "OK" : "FAIL"}</b> · {item.src}
                {item.ok ? <div className="sub">{dims(item.width, item.height)} · {bytes(item.bytes)}</div> : null}
                {item.output ? <div className="sub">→ {item.output}</div> : null}
                {item.message ? <div className="sub">{item.message}</div> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="image">
            <PresetBlock
              scenes={sc.scenes}
              activeScene={sc.activeScene}
              builtinCount={sc.builtinCount}
              onApply={sc.applyScene}
              onAdd={sc.addScene}
              onRemove={sc.removeScene}
              onRename={sc.renameScene}
            />
            <div className="sl">参数</div>
            <Field label={`质量 ${prefs.quality}`}>
              <input
                className="input"
                type="range"
                min={1}
                max={100}
                value={prefs.quality}
                onChange={(event) => {
                  sc.setSceneId("custom");
                  setPrefs((prev) => ({ ...prev, quality: Number(event.target.value) }));
                }}
              />
            </Field>
            <Group title="其余参数" icon="settings" collapsed count={1}>
              <Field label={`速度 ${prefs.speed}`}>
                <input
                  className="input"
                  type="range"
                  min={1}
                  max={10}
                  value={prefs.speed}
                  onChange={(event) => {
                    sc.setSceneId("custom");
                    setPrefs((prev) => ({ ...prev, speed: Number(event.target.value) }));
                  }}
                />
              </Field>
            </Group>
          </Group>
        </div>
      </aside>
      <PanelFoot
        outputDir={outputDir}
        onChangeOutputDir={onChangeOutputDir}
        scenes={sc.scenes}
        sceneId={sc.sceneId}
        setSceneId={sc.setSceneId}
        activeScene={sc.activeScene}
        letterOf={sc.letterOf}
        onApply={sc.applyScene}
        onPick={addAndGo}
        busy={busy || running}
        busyLabel={running ? "编码中…" : "读取中…"}
        hint={
          results
            ? `${results.filter((item) => item.ok).length}/${results.length} 成功 · 只写副本`
            : blocked
              ? "按钮先按住不动：把上面标红的移出清单，剩下的才能转"
              : files.length
                ? `${files.length} 张 · 只写副本`
                : ""
        }
        staged={{
          count: files.length,
          label: "开始转 HEIC",
          title: blocked
            ? `${blockedFiles[0].name} 不在输入白名单：这一版只认 jpg / png / webp / bmp / tiff，先移出它`
            : `开始转 HEIC：${files.length} 张 → .heic（只写副本）`,
          disabled: blocked,
          onStart: () => void start(),
        }}
      />
    </div>
  );
}
