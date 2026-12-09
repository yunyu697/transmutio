import { useEffect, useMemo, useState } from "react";
import { formatDuration } from "@transmutio/design-tokens";
import { api, type GifParams, type Job, type MediaInfo, type MergeParams, type MuxParams } from "../lib/api";
import {
  AudioBitrateField,
  CommandFold,
  DropZone,
  Field,
  Group,
  OutputDirBar,
  OutputNaming,
  QualityTierField,
  Segmented,
  SwitchRow,
  useMediaFiles,
} from "./shared";
import { applyFirstScene, initialSceneId, loadPanelPrefs, savePanelPrefs } from "../lib/panelPrefs";
import { Icon } from "../components/Icon";
import { EditStage, fmtTC, type StageSpec, type StageTrack } from "../components/EditStage";
import { findMethod } from "../catalog";
import { loadCustomScenes, saveCustomScenes, scenesFor, type Scene } from "../lib/scenes";

export interface CompositePanelProps {
  methodId: string;
  outputDir: string;
  ffmpegReady: boolean;
  onChangeOutputDir: (dir: string) => void;
  onEnqueued: (jobs: Job[]) => void;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
  onBack: () => void;
  /** 编辑态才画编辑台；队列态中栏只有 312 宽。缺省按编辑态处理。 */
  editing?: boolean;
}

interface Naming {
  template: string;
  conflict: "suffix" | "skip" | "overwrite";
}

const DEFAULT_NAMING: Naming = { template: "", conflict: "suffix" };

function useNaming(methodId: string) {
  const [naming, setNaming] = useState<Naming>(() => loadPanelPrefs(`naming:${methodId}`, DEFAULT_NAMING));
  useEffect(() => savePanelPrefs(`naming:${methodId}`, naming), [methodId, naming]);
  return [naming, setNaming] as const;
}

function namingSpec(naming: Naming) {
  return {
    nameTemplate: naming.template.trim() || undefined,
    conflict: naming.conflict,
  };
}

// ---------------------------------------------------------------------------

export function MergePanel({ methodId, outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack, editing = true }: CompositePanelProps) {
  const list = useMediaFiles("video");
  const { files, busy, notice, pick, remove, clear, move } = list;
  const defaults: MergeParams = {
    mode: "auto",
    resolution: "source",
    fps: "source",
    audioMode: "aac",
    codec: "h264",
    quality: 23,
    bitrateKbps: 0,
  };
  const [params, setParams] = useState<MergeParams>(() =>
    // 首次进入（本地没有参数）就套第一条场景：稿进入方法即选中一条目标场景。
    applyFirstScene(`video-${methodId}`, loadPanelPrefs(`video-${methodId}`, defaults), scenesFor(methodId)[0]),
  );
  const [naming, setNaming] = useNaming(methodId);
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs(`video-${methodId}`, params), [methodId, params]);

  // 场景（稿的「原画直拼 / 统一转码」）：一行 chips，点一下换整套参数。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`video-${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<MergeParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的场景",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));

  const set = <K extends keyof MergeParams>(key: K, value: MergeParams[K]) => {
    // 手改参数就脱场景，否则 chip 的选中态和实际参数会不一致。
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const usable = files.filter((file) => !file.error);
  // 两个以上才谈得上拼接；不足时底栏继续叫「加入文件」
  const ready = usable.length >= 2;
  const duration = usable.reduce((sum, file) => sum + (file.durationSec ?? 0), 0);
  const needTranscode = params.mode !== "copy";

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : usable).filter((file) => !file.error);
    if (picks.length < 2) {
      toast("合并至少需要 2 个视频文件（顺序决定拼接顺序）", "error");
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法开始合并", "error");
      return;
    }
    setStarting(true);
    try {
      const [first, ...rest] = picks;
      const jobs = await api.enqueue([
        {
          kind: "video-merge",
          input: first.path,
          inputs: rest.map((file) => file.path),
          outputDir,
          params: { ...params, __cfg: { letter: activeScene ? letterOf(activeScene.id) : "A", name: activeScene?.short ?? "手动" } },
          ...namingSpec(naming),
        },
      ]);
      onEnqueued(jobs);
      toast(`已加入合并任务（${picks.length} 个输入）`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /** 先加进清单，确认顺序后再点「开始合并」；否则清单刚出现就被清掉，编辑台等于白画。 */
  const addFiles = async () => {
    await pick();
  };

  /**
   * 合并的预览目的：不是看某一帧，而是「顺序对不对、合起来多长」。
   * 一条视频轨按各文件真实时长排成首尾相接的块，块宽就是它的占比；
   * 拼错顺序、混进一个超长文件，在轨道上一眼能看出来。
   */
  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!editing) return null;
    const usable = files.filter((file) => !file.error && (file.durationSec ?? 0) > 0);
    const total = usable.reduce((sum, file) => sum + (file.durationSec ?? 0), 0);
    if (!usable.length || total <= 0) return null;
    let at = 0;
    const clips = usable.map((file, index) => {
      const from = at / total;
      at += file.durationSec ?? 0;
      return { from, to: Math.min(1, at / total), label: `${index + 1}. ${file.name}` };
    });
    const head = usable[0];
    return {
      durationSec: total,
      caption: "按加入顺序拼接",
      media: { path: head.path, aspect: head.width && head.height ? head.width / head.height : 16 / 9 },
      tracks: [{ name: "视频", icon: "film", clips, reorder: true }],
      // 轨道上拖块换序：合并的顺序问题就在轨道上解决，不必再去别处找列表
      onReorder: (from, to) => {
        const moving = usable[from];
        const anchor = usable[to];
        if (!moving || !anchor || from === to) return;
        const anchorIndex = files.findIndex((file) => file.path === anchor.path);
        if (anchorIndex < 0) return;
        move([moving.path], to > from ? anchorIndex + 1 : anchorIndex);
      },
      note: `${usable.length} 个文件 · 合计 ${fmtTC(total)} · 拖动块可改拼接顺序`,
    };
  }, [editing, files, move]);

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>视频合并</h1>
            <p>{findMethod(methodId)?.desc}</p>
          </div>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {stageSpec ? (
          // 卡号写死在容器上：注册表只认字面 data-pv（见 DT-559）
          <div className="wb-stage" data-pv="vmrg">
            <EditStage spec={stageSpec} />
          </div>
        ) : null}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="film">
            {/* 稿（v12 1034–1043 行）：.sl「场景 + 数量 + ＋」→ chips → .ph 说明 */}
            <div className="sec">
              <div className="sl">
                场景<span className="sn">{scenes.length}</span>
                <button type="button" className="addps" onClick={addScene} title="把当前参数存为场景" aria-label="新增场景">
                  ＋
                </button>
              </div>
              {scenes.length ? (
                <div className="ps-list">
                  {scenes.map((scene) => (
                    <button
                      key={scene.id}
                      type="button"
                      className={`ps ${sceneId === scene.id ? "on" : ""}`}
                      title={scene.why}
                      onClick={() => applyScene(scene)}
                    >
                      <span className="pn">{scene.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="ph">{activeScene?.why ?? (scenes.length ? "选一个场景，参数会一次改好，之后仍可手改" : "无预设 · 直接调参数")}</div>
            </div>

            <div className="sl">参数</div>
            <Field label="拼接方式" tag={params.mode === "auto" ? "参数一致时直接复制流" : undefined}>
              <Segmented
                value={params.mode}
                onChange={(value) => set("mode", value)}
                options={[
                  { value: "auto", label: "自动" },
                  { value: "copy", label: "直接拼接" },
                  { value: "transcode", label: "统一转码" },
                ]}
              />
            </Field>

            <Group
              title="其余参数"
              icon="settings"
              collapsed
              count={needTranscode ? 6 : 1}
              hint="自动：编码/分辨率/帧率/音轨完全一致时直接复制流（最快、无损）；任一项不同则先统一转码再拼接"
            >
              {needTranscode ? (
                <>
                  <Field label="目标分辨率">
                    <select className="select" value={params.resolution} onChange={(e) => set("resolution", e.target.value as MergeParams["resolution"])}>
                      <option value="source">按第一个文件</option>
                      <option value="2160">2160p</option>
                      <option value="1440">1440p</option>
                      <option value="1080">1080p</option>
                      <option value="720">720p</option>
                      <option value="480">480p</option>
                    </select>
                  </Field>
                  <Field label="帧率">
                    <select className="select" value={params.fps} onChange={(e) => set("fps", e.target.value as MergeParams["fps"])}>
                      <option value="source">按第一个文件</option>
                      <option value="30">30 fps</option>
                      <option value="60">60 fps</option>
                    </select>
                  </Field>
                  <QualityTierField crf={params.quality} onChange={(crf) => set("quality", crf)} />
                  <Field label="音轨">
                    <Segmented
                      value={params.audioMode}
                      onChange={(value) => set("audioMode", value)}
                      options={[
                        { value: "aac", label: "转 AAC" },
                        { value: "none", label: "移除" },
                      ]}
                    />
                  </Field>
                </>
              ) : null}
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>

            <CommandFold
              kind="video-merge"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />

            <div className="ds-drop">
              <DropZone kind="video" busy={busy} onPick={pick} />
            </div>
          </Group>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button
            className="main"
            onClick={ready ? () => void start() : addFiles}
            disabled={busy || starting}
            title={ready ? `把 ${usable.length} 个文件按顺序拼接` : "按顺序选择要拼接的视频"}
          >
            <Icon name={ready ? "play" : "plus"} size={13} />
            {starting ? "正在入队…" : busy ? "读取中…" : ready ? "开始合并" : "加入文件"}
          </button>
          <label className="sw" title="这批文件用哪个配置">
            <i className="cd">{activeScene ? letterOf(activeScene.id) : "A"}</i>
            {activeScene?.short ?? "手动"}
            <select
              value={sceneId}
              onChange={(event) => {
                const scene = scenes.find((item) => item.id === event.target.value);
                if (scene) applyScene(scene);
                else setSceneId("custom");
              }}
            >
              <option value="custom">不使用场景</option>
              {scenes.map((scene) => (
                <option key={scene.id} value={scene.id}>
                  {scene.short} · {scene.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="fh">
          {usable.length >= 2 && duration ? (
            <>
              已选 {usable.length} 个文件 · 合计时长 {formatDuration(duration)} · 顺序即拼接顺序
            </>
          ) : (
            "至少选择 2 个文件；文件顺序决定拼接顺序"
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function MuxPanel({ methodId, outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack, editing = true }: CompositePanelProps) {
  const video = useMediaFiles("video");
  const audio = useMediaFiles("audio");
  const defaults: MuxParams = { mode: "replace", audioMode: "aac", audioBitrateKbps: 192, audioRateMode: "bitrate" };
  const [params, setParams] = useState<MuxParams>(() => {
    const loaded = loadPanelPrefs(`video-${methodId}`, defaults);
    // 兼容已删除的「默认」：换轨侧按 128 kbps 固定档位映射，不静默丢设置。
    const rawMode = (loaded as { audioRateMode?: string }).audioRateMode;
    return rawMode === "default" || rawMode === ""
      ? { ...loaded, audioRateMode: "bitrate", audioBitrateKbps: rawMode === "default" ? 128 : loaded.audioBitrateKbps }
      : loaded;
  });
  const [naming, setNaming] = useNaming(methodId);
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs(`video-${methodId}`, params), [methodId, params]);

  // 场景（稿的「换轨 / 追加」）：一行 chips，点一下换整套参数。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`video-${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<MuxParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的场景",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));

  const set = <K extends keyof MuxParams>(key: K, value: MuxParams[K]) => {
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const videoFile = video.files.find((file) => !file.error);
  const audioFile = audio.files.find((file) => !file.error);

  const start = async (pickVideo?: MediaInfo, pickAudio?: MediaInfo) => {
    const v = pickVideo ?? videoFile;
    const a = pickAudio ?? audioFile;
    if (!v) {
      toast("请选择视频文件", "error");
      return;
    }
    if (!a) {
      toast("请选择要使用的音频文件", "error");
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法开始混流", "error");
      return;
    }
    setStarting(true);
    try {
      const jobs = await api.enqueue([
        {
          kind: "video-mux",
          input: v.path,
          inputs: [a.path],
          outputDir,
          params: { ...params, __cfg: { letter: activeScene ? letterOf(activeScene.id) : "A", name: activeScene?.short ?? "手动" } },
          ...namingSpec(naming),
        },
      ]);
      onEnqueued(jobs);
      toast("已加入混流任务", "ok");
      video.clear();
      audio.clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /** 「加入文件」两步走：先选视频、再选音频；凑齐后由「开始混流」入队，中间留出看预览的时间。 */
  const addFiles = async () => {
    if (!videoFile) {
      const picked = await video.pick();
      const ok = picked.find((file) => !file.error);
      if (!ok) return;
      if (!audioFile) {
        toast("视频已加入，再选一个音频", "info");
        await audio.pick();
      }
      return;
    }
    await audio.pick();
  };
  const ready = Boolean(videoFile && audioFile);

  /**
   * 混流的预览目的：谁盖谁、两路各多长、输出按谁算。
   * 后端是 -t 视频时长（args.rs build_mux），所以音频短了要静音补齐、长了会被截掉，
   * 这两句结论直接写在注脚上，比让人自己推 -t 更省事。
   */
  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!editing) return null;
    const v = videoFile;
    const a = audioFile;
    if (!v) return null;
    const vd = v.durationSec ?? 0;
    if (vd <= 0) return null;
    const ad = a?.durationSec ?? 0;
    const tracks: StageTrack[] = [
      { name: "视频", icon: "film", clips: [{ from: 0, to: 1, label: v.name }] },
      a
        ? {
            name: "音频",
            icon: "wave",
            audio: true,
            clips: [{ from: 0, to: Math.max(0.02, Math.min(1, ad / vd)), label: `${a.name}${ad ? " · " + fmtTC(ad) : ""}` }],
          }
        : { name: "音频", icon: "wave", audio: true, clips: [], empty: "还没选音频" },
    ];
    const note = !a
      ? `视频 ${fmtTC(vd)} · 选好音频后这里按真实时长画出来`
      : ad <= vd
        ? `视频 ${fmtTC(vd)} · 音频 ${fmtTC(ad)} → 输出 ${fmtTC(vd)}，音频不够的 ${fmtTC(vd - ad)} 静音补齐`
        : `视频 ${fmtTC(vd)} · 音频 ${fmtTC(ad)} → 输出 ${fmtTC(vd)}，音频多出的 ${fmtTC(ad - vd)} 被截掉`;
    return {
      durationSec: vd,
      caption: params.mode === "add" ? "追加音轨" : "换掉音轨",
      media: { path: v.path, aspect: v.width && v.height ? v.width / v.height : 16 / 9 },
      tracks,
      note,
    };
  }, [editing, videoFile, audioFile, params.mode]);

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>替换 / 添加音轨</h1>
            <p>{findMethod(methodId)?.desc}</p>
          </div>
        </div>
        {video.notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{video.notice}</div> : null}
        {audio.notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{audio.notice}</div> : null}
        {stageSpec ? (
          // 卡号写死在容器上：注册表只认字面 data-pv（见 DT-559）
          <div className="wb-stage" data-pv="vmux">
            <EditStage spec={stageSpec} />
          </div>
        ) : null}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="wave">
            {/* 稿（v12 1034–1043 行）：.sl「场景 + 数量 + ＋」→ chips → .ph 说明 */}
            <div className="sec">
              <div className="sl">
                场景<span className="sn">{scenes.length}</span>
                <button type="button" className="addps" onClick={addScene} title="把当前参数存为场景" aria-label="新增场景">
                  ＋
                </button>
              </div>
              {scenes.length ? (
                <div className="ps-list">
                  {scenes.map((scene) => (
                    <button
                      key={scene.id}
                      type="button"
                      className={`ps ${sceneId === scene.id ? "on" : ""}`}
                      title={scene.why}
                      onClick={() => applyScene(scene)}
                    >
                      <span className="pn">{scene.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="ph">{activeScene?.why ?? (scenes.length ? "选一个场景，参数会一次改好，之后仍可手改" : "无预设 · 直接调参数")}</div>
            </div>

            <div className="sl">参数</div>
            <Field label="方式">
              <Segmented
                value={params.mode}
                onChange={(value) => set("mode", value)}
                options={[
                  { value: "replace", label: "替换原音轨" },
                  { value: "add", label: "追加音轨" },
                ]}
              />
            </Field>
            <Field label="音频编码">
              <Segmented
                value={params.audioMode}
                onChange={(value) => set("audioMode", value)}
                options={[
                  { value: "aac", label: "转 AAC" },
                  { value: "copy", label: "原样复制" },
                ]}
              />
            </Field>
            {params.audioMode === "aac" ? (
              <AudioBitrateField
                mode={params.audioRateMode ?? "bitrate"}
                kbps={params.audioBitrateKbps}
                allowSource={false}
                onChange={(mode, kbps) =>
                  setParams((prev) => ({
                    ...prev,
                    audioRateMode: mode === "source" || mode === "" ? "bitrate" : mode,
                    audioBitrateKbps: kbps,
                  }))
                }
              />
            ) : null}

            <Group title="其余参数" icon="settings" collapsed count={1}>
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>

            <CommandFold
              kind="video-mux"
              input={video.files[0]?.path}
              inputs={[video.files[0]?.path ?? "", audio.files[0]?.path ?? ""].filter(Boolean)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />

            {/* 混流要两路输入，稿单个 .dz 装不下，拆成上下两块窄的 */}
            <div className="ds-drop mux">
              <DropZone kind="video" busy={video.busy} onPick={video.pick} />
              <DropZone kind="audio" busy={audio.busy} onPick={audio.pick} />
            </div>
          </Group>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button
            className="main"
            onClick={ready ? () => void start(videoFile!, audioFile!) : addFiles}
            disabled={video.busy || audio.busy || starting}
            title={ready ? "按当前参数把这两路合到一起" : "先选视频，再选音频"}
          >
            <Icon name={ready ? "play" : "plus"} size={13} />
            {starting ? "正在入队…" : video.busy || audio.busy ? "读取中…" : ready ? "开始混流" : "加入文件"}
          </button>
          <label className="sw" title="这批文件用哪个配置">
            <i className="cd">{activeScene ? letterOf(activeScene.id) : "A"}</i>
            {activeScene?.short ?? "手动"}
            <select
              value={sceneId}
              onChange={(event) => {
                const scene = scenes.find((item) => item.id === event.target.value);
                if (scene) applyScene(scene);
                else setSceneId("custom");
              }}
            >
              <option value="custom">不使用场景</option>
              {scenes.map((scene) => (
                <option key={scene.id} value={scene.id}>
                  {scene.short} · {scene.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="fh">
          {videoFile ? `视频 ${videoFile.name}` : "未选视频"} · {audioFile ? `音频 ${audioFile.name}` : "未选音频"}
          {videoFile?.durationSec ? ` · 时长 ${formatDuration(videoFile.durationSec)}` : ""}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function GifPanel({ methodId, outputDir, ffmpegReady, onChangeOutputDir, onEnqueued, toast, onBack, editing = true }: CompositePanelProps) {
  const list = useMediaFiles("video");
  const { files, busy, notice, pick, remove, clear } = list;
  const defaults: GifParams = { fps: 10, width: 480, startSec: 0, durationSec: 0, optimize: true };
  const [params, setParams] = useState<GifParams>(() =>
    applyFirstScene(`video-${methodId}`, loadPanelPrefs(`video-${methodId}`, defaults), scenesFor(methodId)[0]),
  );
  const [naming, setNaming] = useNaming(methodId);
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs(`video-${methodId}`, params), [methodId, params]);

  // 场景（稿的「梗图 GIF」）：一行 chips，点一下换整套参数。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`video-${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<GifParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [methodId],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的场景",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(methodId, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));

  const set = <K extends keyof GifParams>(key: K, value: GifParams[K]) => {
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const usable = files.filter((file) => !file.error);
  const totalDuration = useMemo(
    () => usable.reduce((sum, file) => sum + (file.durationSec ?? 0), 0),
    [usable],
  );
  const perFileDuration = params.durationSec > 0 ? params.durationSec : null;

  /**
   * 转 GIF 的预览目的：不是看某一帧，而是「我要那一段」。
   * 所以给的是一条轨道 + 一条可拖的区间带，拖完直接写回开始/时长两个参数，
   * 右下角把「这段换算成多少帧」写清楚 —— 帧数才是 GIF 体积的真正决定项。
   */
  const firstFile = usable[0] ?? files[0] ?? null;
  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !firstFile) return null;
    const durationSec = firstFile.durationSec ?? 0;
    if (durationSec <= 0) return null;
    const start = Math.max(0, Math.min(params.startSec, durationSec));
    const span = params.durationSec > 0 ? params.durationSec : durationSec - start;
    const end = Math.min(durationSec, start + Math.max(0.1, span));
    const fps = Math.max(1, params.fps);
    return {
      durationSec,
      caption: "选段 → GIF",
      media: {
        path: firstFile.path,
        aspect: firstFile.width && firstFile.height ? firstFile.width / firstFile.height : 16 / 9,
      },
      tracks: [{ name: "视频", icon: "film", clips: [{ from: 0, to: 1, label: firstFile.name }] }],
      selection: { from: start / durationSec, to: end / durationSec },
      onSelection: (from, to) => {
        const a = Math.round(from * durationSec * 10) / 10;
        const b = Math.round(to * durationSec * 10) / 10;
        setParams((prev) => ({
          ...prev,
          startSec: a,
          durationSec: Math.max(0.1, Math.round((b - a) * 10) / 10),
        }));
      },
      note: `选区 ${fmtTC(start)}–${fmtTC(end)} · 约 ${Math.round((end - start) * fps)} 帧 @ ${fps} fps · 宽 ${params.width}px`,
    };
  }, [editing, firstFile, params.startSec, params.durationSec, params.fps, params.width]);

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : usable).filter((file) => !file.error);
    if (!picks.length) {
      toast("请先添加至少一个视频文件", "error");
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法生成 GIF", "error");
      return;
    }
    setStarting(true);
    try {
      const specs = picks.map((file) => ({
        kind: "video-gif" as const,
        input: file.path,
        outputDir,
        params: { ...params, __cfg: { letter: activeScene ? letterOf(activeScene.id) : "A", name: activeScene?.short ?? "手动" } },
        ...namingSpec(naming),
      }));
      const jobs = await api.enqueue(specs);
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个 GIF 任务`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /** 先加进清单，选区看完再点「开始生成」。 */
  const addFiles = async () => {
    await pick();
  };

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>视频转 GIF</h1>
            <p>{findMethod(methodId)?.desc}</p>
          </div>
        </div>
        {notice ? <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>{notice}</div> : null}
        {stageSpec ? (
          // 卡号写死在容器上：注册表只认字面 data-pv（见 DT-559）
          <div className="wb-stage" data-pv="vgif">
            <EditStage spec={stageSpec} />
          </div>
        ) : null}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="film">
            {/* 稿（v12 1034–1043 行）：.sl「场景 + 数量 + ＋」→ chips → .ph 说明 */}
            <div className="sec">
              <div className="sl">
                场景<span className="sn">{scenes.length}</span>
                <button type="button" className="addps" onClick={addScene} title="把当前参数存为场景" aria-label="新增场景">
                  ＋
                </button>
              </div>
              {scenes.length ? (
                <div className="ps-list">
                  {scenes.map((scene) => (
                    <button
                      key={scene.id}
                      type="button"
                      className={`ps ${sceneId === scene.id ? "on" : ""}`}
                      title={scene.why}
                      onClick={() => applyScene(scene)}
                    >
                      <span className="pn">{scene.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="ph">{activeScene?.why ?? (scenes.length ? "选一个场景，参数会一次改好，之后仍可手改" : "无预设 · 直接调参数")}</div>
            </div>

            <div className="sl">参数</div>
            <Field label="帧率（fps）">
              <select className="select" value={params.fps} onChange={(e) => set("fps", Number(e.target.value))}>
                {[5, 10, 12, 15, 20, 24, 30].map((fps) => (
                  <option key={fps} value={fps}>{fps} fps</option>
                ))}
              </select>
            </Field>
            <Field label="宽度（高度按比例）">
              <select className="select" value={params.width} onChange={(e) => set("width", Number(e.target.value))}>
                <option value={0}>保持源宽度</option>
                <option value={320}>320 px</option>
                <option value={480}>480 px</option>
                <option value={640}>640 px</option>
                <option value={800}>800 px</option>
                <option value={1080}>1080 px</option>
              </select>
            </Field>

            <Group title="其余参数" icon="settings" collapsed count={4}>
              <div className="row2">
                <Field label="开始时间（秒）">
                  <input className="input" type="number" min={0} step={0.1} value={params.startSec} onChange={(e) => set("startSec", Math.max(0, Number(e.target.value) || 0))} />
                </Field>
                <Field label="时长（秒，0 = 到片尾）">
                  <input className="input" type="number" min={0} step={0.1} value={params.durationSec} onChange={(e) => set("durationSec", Math.max(0, Number(e.target.value) || 0))} />
                </Field>
              </div>
              <SwitchRow
                label="调色板优化"
                hint={params.optimize ? "palettegen + paletteuse：颜色更接近源视频，首帧略慢" : "直接转码：更快，但渐变/肤色容易出现色带"}
                on={params.optimize}
                onChange={(value) => set("optimize", value)}
              />
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>

            <CommandFold
              kind="video-gif"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />

            <div className="ds-drop">
              <DropZone kind="video" busy={busy} onPick={pick} />
            </div>
          </Group>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button
            className="main"
            onClick={usable.length ? () => void start() : addFiles}
            disabled={busy || starting}
            title={usable.length ? `把 ${usable.length} 个视频按当前参数转成 GIF` : "选择要转 GIF 的视频"}
          >
            <Icon name={usable.length ? "play" : "plus"} size={13} />
            {starting ? "正在入队…" : busy ? "读取中…" : usable.length ? "开始生成" : "加入文件"}
          </button>
          <label className="sw" title="这批文件用哪个配置">
            <i className="cd">{activeScene ? letterOf(activeScene.id) : "A"}</i>
            {activeScene?.short ?? "手动"}
            <select
              value={sceneId}
              onChange={(event) => {
                const scene = scenes.find((item) => item.id === event.target.value);
                if (scene) applyScene(scene);
                else setSceneId("custom");
              }}
            >
              <option value="custom">不使用场景</option>
              {scenes.map((scene) => (
                <option key={scene.id} value={scene.id}>
                  {scene.short} · {scene.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="fh">
          {usable.length
            ? `已选 ${usable.length} 个文件 · 源总时长 ${formatDuration(totalDuration)}${perFileDuration ? ` · 每个截取 ${perFileDuration}s` : ""}`
            : "拖入视频，或点「加入文件」按当前参数生成"}
        </div>
      </div>
    </div>
  );
}
