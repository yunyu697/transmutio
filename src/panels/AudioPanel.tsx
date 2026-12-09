import { useEffect, useMemo, useState } from "react";
import { formatBytes, formatDuration } from "@transmutio/design-tokens";
import { api, type AudioMergeParams, type AudioParams, type AudioTrimParams, type Capabilities, type Job, type MediaInfo } from "../lib/api";
import {
  AudioBitrateField,
  CommandFold,
  DropZone,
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
import {
  AUDIO_FORMATS,
  audioFormatAvailable,
  findAudioFormat,
  formatProbeNotice,
} from "../lib/formats";
import { Icon } from "../components/Icon";
import { EditStage, fmtTC, wavePath, type StageSpec } from "../components/EditStage";
import { LoudnessMeter } from "../components/LoudnessMeter";
import { SPEED_MAX, SPEED_MIN, SPEED_PRESETS, SPEED_STEP, speedLabel } from "../lib/speed";
import { loadCustomScenes, saveCustomScenes, scenesFor, type Scene } from "../lib/scenes";

const DEFAULT_PARAMS: AudioParams = {
  format: "mp3",
  bitrateKbps: 192,
  rateMode: "bitrate",
  sampleRate: "source",
  channels: "source",
  normalize: false,
  speed: 1,
  keepPitch: true,
  volume: { enabled: false, gainDb: 0, mute: false },
};

interface AudioPanelProps {
  methodId: string;
  caps: Capabilities | null;
  outputDir: string;
  ffmpegReady: boolean;
  /** 编辑态才画编辑台；队列态中栏只有 312 宽，编辑台在那里没有位置。缺省按编辑态处理。 */
  editing?: boolean;
  onChangeOutputDir: (dir: string) => void;
  onEnqueued: (jobs: Job[]) => void;
  toast: (text: string, kind?: "ok" | "error" | "info") => void;
  onBack: () => void;
}

/** 合并 / 截取是独立工作流，先分流再渲染，避免在同一组件里条件调用 hooks。 */
export function AudioPanel(props: AudioPanelProps) {
  if (props.methodId === "audio-merge") return <AudioMergePanel {...props} />;
  if (props.methodId === "audio-mix") return <AudioMergePanel {...props} mix />;
  if (props.methodId === "audio-trim") return <AudioTrimPanel {...props} />;
  return <AudioTranscode {...props} />;
}

function AudioTranscode({
  methodId,
  caps,
  outputDir,
  ffmpegReady,
  editing = true,
  onChangeOutputDir,
  onEnqueued,
  toast,
  onBack,
}: AudioPanelProps) {
  const list = useMediaFiles(["audio", "video"]);
  const { files, busy, notice, pick, remove, clear } = list;
  const defaults: AudioParams = {
    ...DEFAULT_PARAMS,
    format: methodId === "audio-aac" ? "aac" : "mp3",
    normalize: methodId === "audio-volume",
  };
  // 参数持久化：重启后恢复上次的码率/采样率/声道等设置。
  const [params, setParams] = useState<AudioParams>(() => {
    // 首次进入（本地没有参数）就套第一条场景：稿进入方法即选中一条目标场景。
    const loaded = applyFirstScene(`audio:${methodId}`, loadPanelPrefs(`audio:${methodId}`, defaults), scenesFor(methodId)[0]);
    // 兼容已删除的「默认」：音频侧按 AAC 立体声缺省 128 kbps 映射到固定档位；
    // 空值按旧版语义落到固定档位。不能静默丢弃旧设置。
    const rawMode = (loaded as { rateMode?: string }).rateMode;
    const normalized: AudioParams =
      rawMode === "default"
        ? { ...loaded, rateMode: "bitrate", bitrateKbps: 128 }
        : rawMode === ""
          ? { ...loaded, rateMode: "bitrate" }
          : loaded;
    // 兼容旧版本持久化数据（当时还没有 volume 字段）。
    return { ...normalized, volume: normalized.volume ?? { enabled: false, gainDb: 0, mute: false } };
  });
  const [naming, setNaming] = useState<NamingPrefs>(() => loadPanelPrefs(`naming:${methodId}`, { template: "", conflict: "suffix" }));
  const [starting, setStarting] = useState(false);
  // 场景（稿的「播客 / 无损 / 转写」）：一行 chips，点一下换整套码率与声道。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(methodId));
  useEffect(() => setCustomScenes(loadCustomScenes(methodId)), [methodId]);
  const scenes = [...scenesFor(methodId), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`audio:${methodId}`, scenesFor(methodId), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<AudioParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  /** 稿的「＋」：把当前参数存成一条场景，下次一点就回来。 */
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
  /** chip 的「≈N%」：按这套场景的码率跟源音轨比；无损格式没有可比的有损体积，不编数字。 */
  const scenePct = (scene: Scene) => {
    const srcKbps = Math.round((files[0]?.audioBitrate ?? 0) / 1000);
    const merged = { ...params, ...(scene.params as Partial<AudioParams>) };
    const spec = findAudioFormat(merged.format);
    if (!srcKbps || !spec?.lossy) return null;
    const kbps = merged.rateMode === "source" ? srcKbps : merged.bitrateKbps;
    return Math.round((kbps / srcKbps) * 100);
  };
  useEffect(() => savePanelPrefs(`audio:${methodId}`, params), [methodId, params]);
  useEffect(() => savePanelPrefs(`naming:${methodId}`, naming), [methodId, naming]);

  const set = <K extends keyof AudioParams>(key: K, value: AudioParams[K]) => {
    // 手改过参数就不再挂着场景的选中态，否则 chip 显示的和实际参数不一致。
    setSceneId("custom");
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const formatSpec = findAudioFormat(params.format) ?? AUDIO_FORMATS[0];
  const encoderCap = useMemo(
    () =>
      caps?.audioEncoders.find(
        (encoder) =>
          formatSpec.encoders.includes(encoder.id) && encoder.compiled && encoder.allowed,
      ) ?? null,
    [caps, formatSpec],
  );
  const encoderReady = !caps || audioFormatAvailable(caps, params.format);
  const probeNotice = formatProbeNotice(ffmpegReady, caps);
  const lossy = formatSpec.lossy;

  // —— 编辑台：变速的预览目的不是顺序也不是叠加，而是「变完还有多长」——
  const usable = files.filter((file) => !file.error && (file.durationSec ?? 0) > 0);
  const speedPreview = methodId === "audio-speed" && editing;
  const volumePreview = methodId === "audio-volume" && editing && usable.length > 0;
  const waves = useAudioPeaks(
    speedPreview || volumePreview ? usable.map((file) => file.path) : [],
    speedPreview || volumePreview,
  );
  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!speedPreview) return null;
    const first = usable[0];
    const orig = first?.durationSec ?? 0;
    if (!first || orig <= 0) return null;
    const speed = params.speed || 1;
    const next = orig / speed;
    const total = Math.max(orig, next);
    const wave = waves[first.path] ?? null;
    return {
      durationSec: total,
      caption: "原长与变速后",
      media: {
        path: `speed:${speed}:${Math.round(orig)}`,
        audioOnly: true,
        title: `以第 1 个文件为例 · ${speedLabel(speed)}`,
        meta: `${fmtTC(orig)} → ${fmtTC(next)}`,
        hint: "上条原长，下条变速后；波形按块宽压缩，只示意长度",
      },
      tracks: [
        {
          name: "原长",
          icon: "wave",
          audio: true,
          clips: [{ from: 0, to: orig / total, label: `原长 ${fmtTC(orig)}`, wave }],
        },
        {
          name: "变速后",
          icon: "wave",
          audio: true,
          clips: [
            { from: 0, to: next / total, label: `${speedLabel(speed)} · ${fmtTC(next)}`, wave },
          ],
        },
      ],
      note: `倍速 ${speedLabel(speed)} · ${fmtTC(orig)} → ${fmtTC(next)} · ${
        params.keepPitch ? "atempo 链式变速，音高不变" : "重采样变速，音高随速度变化"
      }${usable.length > 1 ? ` · 其余 ${usable.length - 1} 个文件同样处理` : ""}`,
    };
    // usable 每次渲染都是新数组，但它只影响「第几个文件/还有几个」，随 files 走即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speedPreview, files, params.speed, params.keepPitch, waves]);

  const estimate = useMemo(() => {
    const rawDuration = files.reduce((sum, file) => sum + (file.durationSec ?? 0), 0);
    if (!rawDuration || !lossy) return null;
    const duration = rawDuration / (params.speed || 1);
    // 「保持原始」按第一条文件的源音轨码率估算，读取不到时按固定 128 kbps 估算（与后端一致）。
    const first = files[0];
    const sourceKbps = Math.round((first?.audioBitrate ?? 0) / 1000);
    const kbps =
      params.rateMode === "source"
        ? (sourceKbps > 0 ? sourceKbps : 128)
        : params.bitrateKbps;
    const bytes = (kbps * 1000 * duration) / 8;
    return { bytes, duration };
  }, [files, params.rateMode, params.bitrateKbps, params.speed, lossy]);

  const start = async (extra?: MediaInfo[]) => {
    // 「加入文件」时新文件刚进 state，闭包里的 files 还是旧的，所以允许把这一批直接传进来。
    const list2 = extra && extra.length ? extra : files;
    if (!list2.length) {
      toast("请先添加至少一个音频文件", "error");
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法开始转换", "error");
      return;
    }
    if (!encoderReady) {
      toast(
        `${formatSpec.label} 编码器不可用：${encoderCap?.reason ?? "当前 ffmpeg 构建未包含该编码器"}`,
        "error",
      );
      return;
    }
    setStarting(true);
    try {
      const kind = params.format === "aac" ? ("audio-aac" as const) : ("audio-mp3" as const);
      // 任务行只显示「配置字母 + 短名」：配置就是入队时套用的场景。
      const cfg = {
        __cfg: {
          letter: activeScene ? letterOf(activeScene.id) : "A",
          name: activeScene?.short ?? "转码",
        },
      };
      const specs = list2
        .filter((file) => !file.error)
        .map((file) => ({
          kind,
          input: file.path,
          outputDir,
          params: {
            ...params,
            ...cfg,
            // 任务行副信息：音频没有分辨率，只有大小。
            __meta: { w: null, h: null, size: file.sizeBytes ?? 0 },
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

  /** 同合并面板：加文件只进清单，参数看完再点开始，编辑台才有存在的时间。 */
  const addFiles = async () => {
    await pick();
  };

  const title =
    methodId === "audio-volume"
      ? "音量标准化"
      : methodId === "audio-speed"
        ? "变速与变调"
        : `音频转 ${formatSpec.label}`;
  const action =
    methodId === "audio-volume" ? "标准化" : methodId === "audio-speed" ? "变速" : "转换";

  return (
    <div className={`workbench${stageSpec || volumePreview ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>{title}</h1>
            <p>{findMethod(methodId)?.desc}</p>
          </div>
        </div>
        {notice ? (
          <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>
            {notice}
          </div>
        ) : null}
        {stageSpec ? (
          // data-pv 写在预览容器上（不另包一层）：这张卡就是「原长 vs 变速后」两条轨
          <div className="wb-stage audio" data-pv="aspd">
            <EditStage spec={stageSpec} />
          </div>
        ) : null}
        {volumePreview ? (
          // 这个方法的预览不是时间轴，是一根电平尺：多响、会不会被削
          <div className="wb-stage meter">
            <LoudnessMeter
              files={usable}
              waves={waves}
              normalize={params.normalize}
              gainOn={params.volume.enabled}
              gainDb={params.volume.gainDb}
              mute={params.volume.mute}
            />
          </div>
        ) : null}
        {editing && usable.length && !volumePreview ? (
          // 加进来的文件得看得见：清单是这批任务的入口，也是唯一能撤掉加错文件的地方
          <StageInputs
            files={usable}
            waves={waves}
            hint={speedPreview ? "每个文件各自变速，时长列为 原长 → 变速后" : "按当前参数逐个处理"}
            onRemove={remove}
            speed={speedPreview ? params.speed || 1 : undefined}
            wave={speedPreview}
          />
        ) : null}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="music">
            {probeNotice ? <div className={`note ${probeNotice.level === "warn" ? "warn" : ""}`}>{probeNotice.text}</div> : null}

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
                      {scenePct(scene) != null ? <span className="pv">≈{scenePct(scene)}%</span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="ph">
                {activeScene?.why ?? (scenes.length ? "选一个场景，参数会一次改好，之后仍可手改" : "无预设 · 直接调参数")}
              </div>
            </div>

            <div className="sl">参数</div>
            <Field label="编码格式" tag={`输出 .${formatSpec.ext}`}>
              <Segmented
                value={params.format}
                onChange={(value) => set("format", value)}
                options={AUDIO_FORMATS.map((format) => {
                  const ok = audioFormatAvailable(caps, format.id);
                  return {
                    value: format.id as AudioParams["format"],
                    label: format.label,
                    disabled: !ok,
                    title: ok
                      ? `输出 .${format.ext}`
                      : `本机 ffmpeg 没有可用的 ${format.label} 编码器（需要 ${format.encoders.join(" / ")}）`,
                  };
                })}
              />
            </Field>
            {lossy ? (
              <AudioBitrateField
                mode={params.rateMode ?? "bitrate"}
                kbps={params.bitrateKbps}
                onChange={(mode, kbps) =>
                  setParams((prev) => ({
                    ...prev,
                    rateMode: mode === "" ? "bitrate" : mode,
                    bitrateKbps: kbps,
                  }))
                }
              />
            ) : null
            }

          </Group>

          <Group
            title="其余参数"
            icon="sliders"
            count={5}
            collapsed
            open={params.speed !== 1 || params.normalize || params.volume.enabled || methodId === "audio-speed"}
          >
            <Field label="采样率">
              <Segmented
                value={params.sampleRate}
                onChange={(value) => set("sampleRate", value)}
                options={[
                  { value: "source", label: "保持原始" },
                  { value: "44100", label: "44.1 kHz" },
                  { value: "48000", label: "48 kHz" },
                ]}
              />
            </Field>
            <Field label="声道">
              <Segmented
                value={params.channels}
                onChange={(value) => set("channels", value)}
                options={[
                  { value: "source", label: "保持原始" },
                  { value: "mono", label: "单声道" },
                  { value: "stereo", label: "立体声" },
                ]}
              />
            </Field>
            <Field label="编码器" tag={encoderReady ? "可用" : "不可用"}>
              <div className={`note ${encoderReady ? "" : "warn"}`}>
                {caps
                  ? encoderReady
                    ? `${encoderCap?.label ?? formatSpec.encoders[0]} · 试编通过，可以使用。`
                    : `${formatSpec.label} 编码器不可用：${encoderCap?.reason ?? "当前 FFmpeg 构建未包含该编码器"}。`
                  : "正在探测本机编码能力…"}
              </div>
            </Field>
            <OutputNaming naming={naming} onChange={setNaming} bare />

            {/* v12 稿只有一个「其余参数（n）」，变速 / 音量是小节标题，不是第二层折叠。 */}
            <div className="sl">变速</div>
            <Field label="倍速" tag={speedLabel(params.speed)}>
              <Segmented
                value={String(params.speed)}
                onChange={(value) => set("speed", Number(value))}
                options={SPEED_PRESETS.map((value) => ({
                  value: String(value),
                  label: speedLabel(value),
                }))}
              />
            </Field>
            <Field label="自定义倍速" tag="0.25–4.0">
              <input
                className="input"
                type="number"
                min={SPEED_MIN}
                max={SPEED_MAX}
                step={SPEED_STEP}
                value={params.speed}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  // 越界时不写入，保留上一次合法值。
                  if (next === 0 || (next >= SPEED_MIN && next <= SPEED_MAX)) set("speed", next);
                }}
              />
            </Field>
            <SwitchRow
              label="保持音高"
              hint={
                params.keepPitch
                  ? "用 atempo 链变速，音高不变（单次 0.5–2.0，超出自动链式串接）"
                  : "关闭后音高随速度变化：会先把音频重采样到 48 kHz，输出采样率固定 48 kHz"
              }
              on={params.keepPitch}
              onChange={(value) => set("keepPitch", value)}
            />
            <div className="sl">音量</div>
            <SwitchRow
              label="音量归一化"
              hint={
                params.volume.enabled
                  ? "已启用音量增益：loudnorm 会把整体响度拉回 -16 LUFS，增益会被抵消；两者语义不同，请二选一"
                  : "EBU R128（-16 LUFS），把忽大忽小的音量拉到一致水平"
              }
              on={params.normalize}
              onChange={(value) => set("normalize", value)}
              disabled={params.volume.enabled}
            />
            <SwitchRow
              label="启用音量增益"
              hint="相对增益：整条音轨统一放大/衰减固定 dB，不改变动态范围"
              on={params.volume.enabled}
              onChange={(value) =>
                setParams((prev) => ({
                  ...prev,
                  // 开启增益时自动关闭归一化，避免后端拒绝这个互斥组合。
                  normalize: value ? false : prev.normalize,
                  volume: { ...prev.volume, enabled: value },
                }))
              }
            />
            {params.volume.enabled ? (
              <Field
                label={`增益 ${params.volume.gainDb > 0 ? "+" : ""}${params.volume.gainDb} dB`}
                tag="-20–20"
              >
                <input
                  className="slider"
                  type="range"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={params.volume.gainDb}
                  disabled={params.volume.mute}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (next >= -20 && next <= 20) {
                      setParams((prev) => ({
                        ...prev,
                        volume: { ...prev.volume, gainDb: next },
                      }));
                    }
                  }}
                />
                <input
                  className="input"
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={params.volume.gainDb}
                  disabled={params.volume.mute}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (next >= -20 && next <= 20) {
                      setParams((prev) => ({
                        ...prev,
                        volume: { ...prev.volume, gainDb: next },
                      }));
                    }
                  }}
                />
              </Field>
            ) : null}
            <SwitchRow
              label="静音（移除音轨）"
              hint="静音时忽略增益；音频任务会输出一段等长静音"
              on={params.volume.mute}
              onChange={(value) =>
                setParams((prev) => ({ ...prev, volume: { ...prev.volume, mute: value } }))
              }
            />
          </Group>

          <CommandFold
            kind={methodId === "audio-aac" ? "audio-aac" : "audio-mp3"}
            input={list.files[0]?.path}
            inputs={list.files.map((f) => f.path)}
            outputDir={outputDir}
            params={params as unknown as Record<string, unknown>}
          />

          <div className="ds-drop">{<DropZone kind={["audio", "video"]} busy={busy} onPick={pick} />}</div>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button
            className="main"
            onClick={usable.length ? () => void start() : addFiles}
            disabled={starting || busy}
            title={usable.length ? `按当前参数处理 ${usable.length} 个文件` : "选择文件后先放进清单"}
          >
            <Icon name={usable.length ? "play" : "plus"} size={13} />
            {starting ? "正在入队…" : usable.length ? `开始${action}` : "加入文件"}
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
          {estimate ? (
            <>
              粗估体积 <b>{formatBytes(estimate.bytes)}</b> · 时长 {formatDuration(estimate.duration)}
            </>
          ) : (
            "拖文件进来，或点「加入文件」，按当前参数生效"
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 音频合并 / 音频截取：共用输出格式与采样设置，文件列表语义与转码面板一致。

const DEFAULT_OUTPUT: AudioMergeParams = {
  format: "mp3",
  bitrateKbps: 192,
  rateMode: "bitrate",
  sampleRate: "source",
  channels: "source",
  normalize: false,
};

/**
 * 峰值只问一次、按路径存：舞台里的块和下方清单的缩略波形用的是同一份数据，
 * 免得同一个文件被 ffmpeg 解两遍。600 桶按秒算约 10 点/秒，够看出哪段有声。
 */
function useAudioPeaks(paths: string[], enabled: boolean) {
  const key = paths.join("|");
  const [waves, setWaves] = useState<Record<string, number[] | null>>({});
  useEffect(() => {
    if (!enabled || !key) return;
    let cancelled = false;
    paths.forEach((path) => {
      api
        .audioPeaks(path, 600)
        .then((res) => {
          if (!cancelled) setWaves((prev) => ({ ...prev, [path]: res.buckets }));
        })
        .catch(() => {
          // 无音轨 / 网络盘超时：留空，由调用方画一条基线，不编造波形
          if (!cancelled) setWaves((prev) => ({ ...prev, [path]: null }));
        });
    });
    return () => {
      cancelled = true;
    };
    // key 已覆盖全部路径；数组每次渲染都是新身份，不能进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);
  return waves;
}

/**
 * 舞台下方的输入清单：既回答「加了哪些、各多长」，也是唯一能撤掉加错文件的地方。
 * 铺满剩余高度，行内带缩略波形；没有峰值时画基线而不是画一条假波形。
 */
function StageInputs({
  files,
  waves,
  hint,
  onRemove,
  speed,
  wave = true,
}: {
  files: MediaInfo[];
  waves: Record<string, number[] | null>;
  hint: string;
  onRemove?: (path: string) => void;
  speed?: number;
  /** 没有「长度 / 顺序」可看的方法（纯转码）不需要缩略波形，行就只占一行 */
  wave?: boolean;
}) {
  return (
    <div className="wb-inputs">
      <div className="wb-inputs-h">
        输入
        <span>
          {files.length} 个 · {hint}
        </span>
      </div>
      <ul>
        {files.map((file, index) => {
          const sec = file.durationSec ?? 0;
          return (
            <li key={file.path} className={wave ? "" : "slim"}>
              <i className="ord">{index + 1}</i>
              <b title={file.path}>{file.name}</b>
              <span className="dur">
                {speed && speed !== 1 ? `${fmtTC(sec)} → ${fmtTC(sec / speed)}` : formatDuration(sec)}
              </span>
              {onRemove ? (
                <button
                  type="button"
                  className="rm"
                  onClick={() => onRemove(file.path)}
                  title={`移出 ${file.name}`}
                  aria-label={`移出 ${file.name}`}
                >
                  ×
                </button>
              ) : (
                <i className="gap" aria-hidden="true" />
              )}
              {wave ? (
                <svg className="thumb" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                  {waves[file.path] && waves[file.path]!.length > 1 ? (
                    <path d={wavePath(waves[file.path]!)} />
                  ) : (
                    <line x1="0" y1="50" x2="1000" y2="50" />
                  )}
                </svg>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AudioOutputSettings({
  params,
  patch,
  caps,
  ffmpegReady,
  sourceHint,
}: {
  params: AudioMergeParams;
  patch: (next: Partial<AudioMergeParams>) => void;
  caps: Capabilities | null;
  ffmpegReady: boolean;
  sourceHint: string;
}) {
  const spec = findAudioFormat(params.format) ?? AUDIO_FORMATS[0];
  const probeNotice = formatProbeNotice(ffmpegReady, caps);
  return (
    <>
      <Group title="目标格式" icon="music">
        {probeNotice ? (
          <div className={`note ${probeNotice.level === "warn" ? "warn" : ""}`}>{probeNotice.text}</div>
        ) : null}
        <Field label="编码格式" tag={`输出 .${spec.ext}`}>
          <Segmented
            value={params.format}
            onChange={(value) => patch({ format: value as AudioMergeParams["format"] })}
            options={AUDIO_FORMATS.map((format) => {
              const ok = audioFormatAvailable(caps, format.id);
              return {
                value: format.id as AudioMergeParams["format"],
                label: format.label,
                disabled: !ok,
                title: ok ? `输出 .${format.ext}` : `本机 ffmpeg 没有可用的 ${format.label} 编码器`,
              };
            })}
          />
        </Field>
        {spec.lossy ? (
          <AudioBitrateField
            mode={params.rateMode ?? "bitrate"}
            kbps={params.bitrateKbps}
            onChange={(mode, kbps) =>
              patch({ rateMode: mode === "" ? "bitrate" : mode, bitrateKbps: kbps })
            }
          />
        ) : null}
      </Group>

      <Group title="采样与声道" icon="wave" hint={sourceHint}>
        <Field label="采样率">
          <Segmented
            value={params.sampleRate}
            onChange={(value) => patch({ sampleRate: value as AudioMergeParams["sampleRate"] })}
            options={[
              { value: "source", label: "保持原始" },
              { value: "44100", label: "44.1 kHz" },
              { value: "48000", label: "48 kHz" },
            ]}
          />
        </Field>
        <Field label="声道">
          <Segmented
            value={params.channels}
            onChange={(value) => patch({ channels: value as AudioMergeParams["channels"] })}
            options={[
              { value: "source", label: "保持原始" },
              { value: "mono", label: "单声道" },
              { value: "stereo", label: "立体声" },
            ]}
          />
        </Field>
        <SwitchRow
          label="音量归一化"
          hint="EBU R128（-16 LUFS），输出整体响度统一"
          on={params.normalize}
          onChange={(value) => patch({ normalize: value })}
        />
      </Group>
    </>
  );
}

function AudioMergePanel({
  mix = false,
  caps,
  outputDir,
  ffmpegReady,
  editing = true,
  onChangeOutputDir,
  onEnqueued,
  toast,
  onBack,
  }: AudioPanelProps & { mix?: boolean }) {
  const key = mix ? "audio-mix" : "audio-merge";
  const action = mix ? "混音" : "合并";
  const list = useMediaFiles(["audio", "video"]);
  const { files, busy, notice, pick, remove, clear, move } = list;
  const [params, setParams] = useState<AudioMergeParams>(() =>
    applyFirstScene(`audio:${key}`, loadPanelPrefs(`audio:${key}`, DEFAULT_OUTPUT), scenesFor(key)[0]),
  );
  const [naming, setNaming] = useState<NamingPrefs>(() =>
    loadPanelPrefs(`naming:${key}`, { template: "", conflict: "suffix" }),
  );
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs(`audio:${key}`, params), [key, params]);
  useEffect(() => savePanelPrefs(`naming:${key}`, naming), [key, naming]);
  // 场景（稿的「一键成片」形态）：内置两条（合并：有声书合辑 / 无损母带；混音：播客对谈 / 混音母带）＋ 自建。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes(key));
  useEffect(() => setCustomScenes(loadCustomScenes(key)), [key]);
  const scenes = [...scenesFor(key), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId(`audio:${key}`, scenesFor(key), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<AudioMergeParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: [key],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的场景",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes(key, next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));
  const patch = (next: Partial<AudioMergeParams>) => {
    setSceneId("custom");
    setParams((prev) => ({ ...prev, ...next }));
  };

  const usable = files.filter((file) => !file.error);
  // 至少两个文件才谈得上「拼接 / 混合」，不足时按钮继续叫「加入文件」
  const ready = usable.length >= 2;
  const duration = mix
    ? Math.max(0, ...usable.map((file) => file.durationSec ?? 0))
    : usable.reduce((sum, file) => sum + (file.durationSec ?? 0), 0);
  const lossy = (findAudioFormat(params.format) ?? AUDIO_FORMATS[0]).lossy;
  const sourceKbps = Math.round((usable[0]?.audioBitrate ?? 0) / 1000);
  const kbps =
    params.rateMode === "source" ? (sourceKbps > 0 ? sourceKbps : 128) : params.bitrateKbps;
  const estimate =
    lossy && duration > 0
      ? { duration, bytes: (kbps * 1000 * duration) / 8 }
      : null;

  // —— 编辑台：每路各取一份峰值，按各自时长画在自己的块里 ——
  const waves = useAudioPeaks(
    usable.filter((file) => (file.durationSec ?? 0) > 0).map((file) => file.path),
    editing,
  );

  /**
   * 两个方法的预览目的不一样，所以不是一副骨架：
   * 合并看的是「顺序对不对、合起来多长」——一条轨、按时长占比切块、拖块换序；
   * 混音看的是「谁盖住了谁、谁先结束」——每路一条轨，块长就是它自己有多长。
   */
  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!editing) return null;
    const picks = files.filter((file) => !file.error && (file.durationSec ?? 0) > 0);
    if (!picks.length) return null;
    const longest = Math.max(...picks.map((file) => file.durationSec ?? 0));
    const total = mix ? longest : picks.reduce((sum, file) => sum + (file.durationSec ?? 0), 0);
    if (total <= 0) return null;
    const waveOf = (path: string) => waves[path] ?? null;

    if (mix) {
      return {
        durationSec: total,
        caption: "各路相对长度",
        media: {
          path: `mix:${picks.length}:${Math.round(total)}`,
          audioOnly: true,
          title: `${picks.length} 路同时混合`,
          meta: `最长一路 ${fmtTC(total)}`,
          hint: "每路一条轨 · 看谁先结束、谁盖住谁",
        },
        tracks: picks.map((file) => ({
          // 轨名只放主名（一条轨 68px 宽，带扩展名会被切掉半个字），完整名在 title 里
          name: file.name.replace(/\.[^.]+$/, ""),
          icon: "wave",
          audio: true,
          clips: [
            {
              from: 0,
              to: Math.min(1, (file.durationSec ?? 0) / total),
              label: file.name,
              wave: waveOf(file.path),
            },
          ],
        })),
        note: `${picks.length} 路同时混合 · 按路数等权衰减防削波 · ${
          params.normalize ? "输出再做 -16 LUFS 响度归一" : "不做响度归一"
        } · 成片 ${fmtTC(total)}`,
      };
    }

    let at = 0;
    const clips = picks.map((file) => {
      const from = at / total;
      at += file.durationSec ?? 0;
      return {
        from,
        to: Math.min(1, at / total),
        // 顺序已经由块的左右位置表达，块内再写序号会和波形抢地方
        label: file.name,
        wave: waveOf(file.path),
      };
    });
    return {
      durationSec: total,
      caption: "按列表顺序拼接",
      media: {
        path: `merge:${picks.length}:${Math.round(total)}`,
        audioOnly: true,
        title: `${picks.length} 段首尾相接`,
        meta: `合计 ${fmtTC(total)}`,
        hint: "块宽即时长占比 · 拖动块可改拼接顺序",
      },
      tracks: [{ name: "音频", icon: "wave", audio: true, clips, reorder: true }],
      onReorder: (from, to) => {
        const moving = picks[from];
        const anchor = picks[to];
        if (!moving || !anchor || from === to) return;
        const anchorIndex = files.findIndex((file) => file.path === anchor.path);
        if (anchorIndex < 0) return;
        move([moving.path], to > from ? anchorIndex + 1 : anchorIndex);
      },
      note:
        picks.length <= 4
          ? `${picks.length} 段相加 · ${picks.map((file) => fmtTC(file.durationSec ?? 0)).join(" + ")} = ${fmtTC(total)}`
          : `${picks.length} 段相加 · 合计 ${fmtTC(total)}`,
    };
  }, [editing, mix, files, waves, params.normalize, move]);

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : usable).filter((file) => !file.error);
    if (picks.length < 2) {
      toast(`音频${action}至少需要 2 个音频文件`, "error");
      return;
    }
    if (!ffmpegReady) {
      toast(`未找到 ffmpeg，无法开始${action}`, "error");
      return;
    }
    setStarting(true);
    try {
      const [first, ...rest] = picks;
      const jobs = await api.enqueue([
        {
          kind: mix ? "audio-mix" : "audio-merge",
          input: first.path,
          inputs: rest.map((file) => file.path),
          outputDir,
          params: {
            ...params,
            // 任务行副信息：合并/混流的输入是整组，大小按整组求和。
            __cfg: {
              letter: activeScene ? letterOf(activeScene.id) : "A",
              name: activeScene?.short ?? "手动",
            },
            __meta: {
              w: null,
              h: null,
              size: picks.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0),
            },
          },
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
        },
      ]);
      onEnqueued(jobs);
      toast(`已加入音频${action}任务（${picks.length} 个输入）`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /**
   * 「加入文件」只把文件放进清单，确认顺序与参数后再点「开始」。
   * 原来选完立刻入队并清空清单，编辑台刚画出来就被清掉，等于白画。
   */
  const addFiles = async () => {
    await pick();
  };

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>音频{mix ? "混音" : "合并"}</h1>
            <p>
              {mix
                ? "多路同时混合 · 每路等权衰减防削波 · 时长取最长的一路"
                : "按列表顺序拼接 · 逐路统一采样率与声道后重编码 · 绝不覆盖原文件"}
            </p>
          </div>
        </div>
        {notice ? (
          <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>
            {notice}
          </div>
        ) : null}
        {stageSpec ? (
          // 合并与混音是两条不同的判据（一条轨看顺序 / 每路一条轨看相对长度），
          // 所以卡号按分支写死两个字面，而不是一个动态值——注册表扫的是源码里的字面。
          mix ? (
            <div className={`wb-stage${stageSpec.media?.audioOnly ? " audio" : ""}`} data-pv="amix">
              <EditStage spec={stageSpec} />
            </div>
          ) : (
            <div className={`wb-stage${stageSpec.media?.audioOnly ? " audio" : ""}`} data-pv="amrg">
              <EditStage spec={stageSpec} />
            </div>
          )
        ) : null}
        {editing && usable.length ? (
          // 轨道上能看顺序、能拖块，但「撤掉一个加错的文件」只能在这里做；
          // 列表撑满舞台下方的空白，长清单也不必再挤在 176px 里滚
          <StageInputs
            files={usable}
            waves={waves}
            hint={mix ? "同时混合，顺序不影响结果" : "顺序即拼接顺序"}
            onRemove={remove}
          />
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
            <AudioOutputSettings
              params={params}
              patch={patch}
              caps={caps}
              ffmpegReady={ffmpegReady}
              sourceHint={
                mix
                  ? "选择「保持原始」时，采样率与声道以第一个文件为准，其余文件会被统一到该参数再混合。"
                  : "选择「保持原始」时，采样率与声道以第一个文件为准，其余文件会被统一到该参数再拼接。"
              }
            />

            <Group title="其余参数" icon="settings" collapsed count={1}>
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>

            <CommandFold
              kind={mix ? "audio-mix" : "audio-merge"}
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />

            <div className="ds-drop">
              <DropZone kind={["audio", "video"]} busy={busy} onPick={pick} />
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
            title={ready ? `把 ${usable.length} 个文件加入${action}任务` : `按顺序选择要${action}的音频`}
          >
            <Icon name={ready ? "play" : "plus"} size={13} />
            {starting ? "正在入队…" : busy ? "读取中…" : ready ? `开始${action}` : "加入文件"}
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
          {estimate ? (
            <>
              {mix ? "最长一路" : "总时长"} {formatDuration(estimate.duration)} · 粗估体积{" "}
              <b style={{ color: "var(--ds-color-text-2)" }}>{formatBytes(estimate.bytes)}</b>
              {usable.length ? ` · 已选 ${usable.length} 个文件` : ""}
            </>
          ) : (
            `至少添加 2 个文件后开始${action}`
          )}
        </div>
      </div>
    </div>
  );
}

function AudioTrimPanel({
  caps,
  outputDir,
  ffmpegReady,
  editing = true,
  onChangeOutputDir,
  onEnqueued,
  toast,
  onBack,
}: AudioPanelProps) {
  const list = useMediaFiles(["audio", "video"]);
  const { files, busy, notice, pick, remove, clear } = list;
  const [params, setParams] = useState<AudioTrimParams>(() =>
    applyFirstScene(
      "audio:audio-trim",
      loadPanelPrefs("audio:audio-trim", { ...DEFAULT_OUTPUT, startSec: 0, endSec: 30 }),
      scenesFor("audio-trim")[0],
    ),
  );
  const [naming, setNaming] = useState<NamingPrefs>(() =>
    loadPanelPrefs("naming:audio-trim", { template: "", conflict: "suffix" }),
  );
  const [starting, setStarting] = useState(false);
  useEffect(() => savePanelPrefs("audio:audio-trim", params), [params]);
  useEffect(() => savePanelPrefs("naming:audio-trim", naming), [naming]);
  const patch = (next: Partial<AudioTrimParams>) => {
    setSceneId("custom");
    setParams((prev) => ({ ...prev, ...next }));
  };

  // 场景（稿的「30 秒切片」）：一行 chips，点一下换整套参数。
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => loadCustomScenes("audio-trim"));
  const scenes = [...scenesFor("audio-trim"), ...customScenes];
  const [sceneId, setSceneId] = useState(() => initialSceneId("audio:audio-trim", scenesFor("audio-trim"), params));
  const activeScene = scenes.find((scene) => scene.id === sceneId) ?? null;
  const applyScene = (scene: Scene) => {
    setSceneId(scene.id);
    setParams((prev) => ({ ...prev, ...(scene.params as Partial<AudioTrimParams>) }));
    toast(`已套用「${scene.name}」`, "info");
  };
  const addScene = () => {
    const scene: Scene = {
      id: `c${Date.now()}`,
      methodIds: ["audio-trim"],
      short: "自定",
      name: `自定义 ${customScenes.length + 1}`,
      why: "按当前参数保存的场景",
      params: { ...params },
    };
    const next = [...customScenes, scene];
    setCustomScenes(next);
    saveCustomScenes("audio-trim", next);
    setSceneId(scene.id);
    toast(`已把当前参数存为「${scene.name}」`, "ok");
  };
  const letterOf = (id: string) =>
    String.fromCharCode(65 + (Math.max(0, scenes.findIndex((scene) => scene.id === id)) % 4));

  const usable = files.filter((file) => !file.error);
  const rangeLength = params.endSec - params.startSec;
  const rangeOk = params.startSec >= 0 && rangeLength > 0;
  const tooLong = usable.find((file) => (file.durationSec ?? 0) > 0 && params.endSec > (file.durationSec ?? 0) + 0.05);
  const lossy = (findAudioFormat(params.format) ?? AUDIO_FORMATS[0]).lossy;
  const sourceKbps = Math.round((usable[0]?.audioBitrate ?? 0) / 1000);
  const kbps =
    params.rateMode === "source" ? (sourceKbps > 0 ? sourceKbps : 128) : params.bitrateKbps;
  const estimate =
    lossy && rangeOk && usable.length
      ? { duration: rangeLength * usable.length, bytes: (kbps * 1000 * rangeLength * usable.length) / 8 }
      : null;

  // —— 编辑台：波形来自后端分桶峰值，选区在时间轴上拖，松手写回 startSec / endSec ——
  const previewFile = usable[0] ?? null;
  const previewPath = previewFile?.path ?? "";
  const previewDur = previewFile?.durationSec && previewFile.durationSec > 0 ? previewFile.durationSec : 0;
  const previewName = previewFile?.name ?? "";
  const [wave, setWave] = useState<number[] | null>(null);
  useEffect(() => {
    if (!previewPath) {
      setWave(null);
      return;
    }
    let cancelled = false;
    api
      .audioPeaks(previewPath, 900)
      .then((res) => {
        if (!cancelled) setWave(res.buckets);
      })
      .catch(() => {
        // 没有音轨 / 网络盘超时：退回只有时间轴，不编造波形
        if (!cancelled) setWave(null);
      });
    return () => {
      cancelled = true;
    };
  }, [previewPath]);

  const stageSpec = useMemo<StageSpec | null>(() => {
    if (!editing || !previewFile || !previewPath) return null;
    const dur = previewDur > 0 ? previewDur : Math.max(params.endSec, 30);
    const from = Math.min(1, Math.max(0, params.startSec / dur));
    const to = Math.min(1, Math.max(from + 0.005, params.endSec / dur));
    const clipLength = Math.max(0, params.endSec - params.startSec);
    const outOfRange = previewDur > 0 && params.endSec > previewDur + 0.05;
    return {
      durationSec: dur,
      caption: "截取区间",
      media: { path: previewPath, audioOnly: true, title: previewName, meta: formatDuration(dur) },
      tracks: [
        {
          name: "音频",
          icon: "wave",
          audio: true,
          clips: [{ from: 0, to: 1, label: previewName, wave }],
        },
      ],
      selection: { from, to },
      onSelection: (nextFrom, nextTo) => {
        const startSec = Math.max(0, Math.round(nextFrom * dur * 10) / 10);
        const endSec = Math.min(dur, Math.round(nextTo * dur * 10) / 10);
        if (endSec > startSec) patch({ startSec, endSec });
      },
      note: outOfRange
        ? `区间终点超出源时长 ${formatDuration(previewDur)}，入队会被拒绝`
        : `从 ${fmtTC(params.startSec)} 截到 ${fmtTC(params.endSec)} · 共 ${formatDuration(clipLength)}${previewDur > 0 ? ` · 源 ${formatDuration(previewDur)}` : ""}`,
    };
  }, [editing, previewFile, previewPath, previewDur, previewName, params.startSec, params.endSec, wave]);

  const start = async (extra?: MediaInfo[]) => {
    const picks = (extra && extra.length ? extra : usable).filter((file) => !file.error);
    if (!picks.length) {
      toast("请先添加至少一个音频文件", "error");
      return;
    }
    if (!rangeOk) {
      toast("截取区间无效：起点必须 ≥ 0 且终点大于起点", "error");
      return;
    }
    const tooLongPick = picks.find((file) => (file.durationSec ?? 0) > 0 && params.endSec > (file.durationSec ?? 0) + 0.05);
    if (tooLongPick) {
      toast(
        `${tooLongPick.name} 的时长只有 ${formatDuration(tooLongPick.durationSec ?? 0)}，终点不能超过源时长`,
        "error",
      );
      return;
    }
    if (!ffmpegReady) {
      toast("未找到 ffmpeg，无法开始截取", "error");
      return;
    }
    setStarting(true);
    try {
      const jobs = await api.enqueue(
        picks.map((file) => ({
          kind: "audio-trim" as const,
          input: file.path,
          outputDir,
          params: {
            ...params,
            __cfg: {
              letter: activeScene ? letterOf(activeScene.id) : "A",
              name: activeScene?.short ?? "手动",
            },
            __meta: { w: null, h: null, size: file.sizeBytes ?? 0 },
          },
          nameTemplate: naming.template.trim() || undefined,
          conflict: naming.conflict,
        })),
      );
      onEnqueued(jobs);
      toast(`已加入 ${jobs.length} 个音频截取任务`, "ok");
      clear();
    } catch (error) {
      toast(`入队失败：${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setStarting(false);
    }
  };

  /** v12 稿的入口是「加入文件」：选完立刻按当前区间入队。 */
  const addAndGo = async () => {
    const added = await pick();
    if (!added.length) return;
    await start(added);
  };

  return (
    <div className={`workbench${stageSpec ? " staged" : ""}`}>
      <div className="wb-main">
        <div className="wb-head">
          <div>
            <h1>音频截取</h1>
            <p>按时间点截取 · 边界准确 · 一律重新编码</p>
          </div>
        </div>
        {notice ? (
          <div className="note warn" style={{ margin: "var(--ds-space-4) var(--ds-space-6) 0" }}>
            {notice}
          </div>
        ) : null}
        {stageSpec ? (
          <div className="wb-stage">
            <EditStage spec={stageSpec} />
          </div>
        ) : null}
      </div>

      <aside className="inspector">
        <div className="inspector-body">
          <Group title="" icon="scissors">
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
            <div className="row2">
              <Field label="起点（秒）">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={0.1}
                  value={params.startSec}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next) && next >= 0) patch({ startSec: next });
                  }}
                />
              </Field>
              <Field label="终点（秒）">
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={0.1}
                  value={params.endSec}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next) && next >= 0) patch({ endSec: next });
                  }}
                />
              </Field>
            </div>
            <div className={`note ${!rangeOk || tooLong ? "warn" : ""}`}>
              {!rangeOk
                ? "区间无效：起点必须 ≥ 0 且终点大于起点。"
                : tooLong
                  ? `区间超出 ${tooLong.name} 的源时长（${formatDuration(tooLong.durationSec ?? 0)}），入队会被拒绝。`
                  : `将截取 ${formatDuration(rangeLength)}${usable[0]?.durationSec ? `（${usable[0].name} 源时长 ${formatDuration(usable[0].durationSec)}）` : ""}。`}
            </div>

            <Group title="其余参数" icon="settings" collapsed count={2}>
              <AudioOutputSettings
                params={params}
                patch={patch}
                caps={caps}
                ffmpegReady={ffmpegReady}
                sourceHint="「保持原始」的采样率与声道取源文件；截取一律重新编码，边界按时间点准确。"
              />
              <OutputNaming naming={naming} onChange={setNaming} bare />
            </Group>

            <CommandFold
              kind="audio-trim"
              input={list.files[0]?.path}
              inputs={list.files.map((f) => f.path)}
              outputDir={outputDir}
              params={params as unknown as Record<string, unknown>}
            />

            <div className="ds-drop">
              <DropZone kind={["audio", "video"]} busy={busy} onPick={pick} />
            </div>
          </Group>
        </div>
      </aside>

      <div className="bottombar">
        <OutputDirBar outputDir={outputDir} onChange={onChangeOutputDir} />
        <div className="add">
          <button className="main" onClick={addAndGo} disabled={busy || starting} title="选择要截取的音频">
            <Icon name="plus" size={13} />
            {busy || starting ? "读取中…" : "加入文件"}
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
          {estimate ? (
            <>
              {usable.length} 个任务 · 合计时长 {formatDuration(estimate.duration)} · 粗估体积{" "}
              <b style={{ color: "var(--ds-color-text-2)" }}>{formatBytes(estimate.bytes)}</b>
            </>
          ) : (
            "添加文件并填写有效区间后开始"
          )}
        </div>
      </div>
    </div>
  );
}
