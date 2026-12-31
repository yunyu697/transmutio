use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::process::Command;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

use crate::tools::ToolsInfo;

/// 许可分级：默认安装包只允许 lgpl。
const LICENSE_LGPL: &str = "lgpl";
const LICENSE_GPL: &str = "gpl";
const LICENSE_NONFREE: &str = "nonfree";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncoderCap {
    pub id: String,
    pub codec: String,
    pub label: String,
    pub vendor: String,
    pub hardware: bool,
    pub license: String,
    pub allowed: bool,
    pub compiled: bool,
    pub available: bool,
    /// 界面读这一条：人话分类短语，不出现 FFmpeg 原始报错（U-98）。
    pub reason: Option<String>,
    /// 原始试编日志，随能力缓存一起落盘当诊断证据；界面不渲染。
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeCap {
    pub id: String,
    pub label: String,
    pub available: bool,
    pub reason: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub probed_at: i64,
    pub cache_hit: bool,
    pub fingerprint: String,
    pub platform: String,
    pub arch: String,
    pub ffmpeg_version: String,
    pub build_gpl: bool,
    pub build_nonfree: bool,
    pub video_encoders: Vec<EncoderCap>,
    pub audio_encoders: Vec<EncoderCap>,
    pub decode_accels: Vec<DecodeCap>,
    pub software_h264_available: bool,
    /// 是否可烧录字幕（FFmpeg 构建包含 libass / subtitles 滤镜）
    pub subtitle_burn: bool,
    pub notes: Vec<String>,
}

struct Candidate {
    id: &'static str,
    codec: &'static str,
    label: &'static str,
    vendor: &'static str,
    hardware: bool,
    license: &'static str,
}

const VIDEO_CANDIDATES: &[Candidate] = &[
    Candidate {
        id: "h264_videotoolbox",
        codec: "h264",
        label: "Apple VideoToolbox · H.264",
        vendor: "videotoolbox",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_videotoolbox",
        codec: "hevc",
        label: "Apple VideoToolbox · HEVC",
        vendor: "videotoolbox",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "h264_nvenc",
        codec: "h264",
        label: "NVIDIA NVENC · H.264",
        vendor: "nvenc",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_nvenc",
        codec: "hevc",
        label: "NVIDIA NVENC · HEVC",
        vendor: "nvenc",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "av1_nvenc",
        codec: "av1",
        label: "NVIDIA NVENC · AV1",
        vendor: "nvenc",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "h264_amf",
        codec: "h264",
        label: "AMD AMF · H.264",
        vendor: "amf",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_amf",
        codec: "hevc",
        label: "AMD AMF · HEVC",
        vendor: "amf",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "av1_amf",
        codec: "av1",
        label: "AMD AMF · AV1",
        vendor: "amf",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "h264_qsv",
        codec: "h264",
        label: "Intel Quick Sync · H.264",
        vendor: "qsv",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_qsv",
        codec: "hevc",
        label: "Intel Quick Sync · HEVC",
        vendor: "qsv",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "av1_qsv",
        codec: "av1",
        label: "Intel Quick Sync · AV1",
        vendor: "qsv",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "h264_vaapi",
        codec: "h264",
        label: "VAAPI · H.264",
        vendor: "vaapi",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_vaapi",
        codec: "hevc",
        label: "VAAPI · HEVC",
        vendor: "vaapi",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "av1_vaapi",
        codec: "av1",
        label: "VAAPI · AV1",
        vendor: "vaapi",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "h264_d3d12va",
        codec: "h264",
        label: "D3D12 Video · H.264",
        vendor: "d3d12",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "hevc_d3d12va",
        codec: "hevc",
        label: "D3D12 Video · HEVC",
        vendor: "d3d12",
        hardware: true,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libopenh264",
        codec: "h264",
        label: "Cisco OpenH264 · 软件",
        vendor: "openh264",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libvpx-vp9",
        codec: "vp9",
        label: "libvpx · VP9",
        vendor: "vpx",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libvpx",
        codec: "vp8",
        label: "libvpx · VP8",
        vendor: "vpx",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libsvtav1",
        codec: "av1",
        label: "SVT-AV1",
        vendor: "svtav1",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libaom-av1",
        codec: "av1",
        label: "AOMedia AV1",
        vendor: "aom",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "mpeg4",
        codec: "mpeg4",
        label: "MPEG-4 Part 2 · 软件",
        vendor: "native",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libx264",
        codec: "h264",
        label: "x264 · 软件（GPL）",
        vendor: "x264",
        hardware: false,
        license: LICENSE_GPL,
    },
    Candidate {
        id: "libx265",
        codec: "hevc",
        label: "x265 · 软件（GPL）",
        vendor: "x265",
        hardware: false,
        license: LICENSE_GPL,
    },
];

const AUDIO_CANDIDATES: &[Candidate] = &[
    Candidate {
        id: "aac",
        codec: "aac",
        label: "FFmpeg 内置 AAC",
        vendor: "native",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libmp3lame",
        codec: "mp3",
        label: "LAME · MP3",
        vendor: "lame",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libshine",
        codec: "mp3",
        label: "Shine · MP3",
        vendor: "shine",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libfdk_aac",
        codec: "aac",
        label: "Fraunhofer FDK AAC（nonfree）",
        vendor: "fdk",
        hardware: false,
        license: LICENSE_NONFREE,
    },
    Candidate {
        id: "flac",
        codec: "flac",
        label: "FLAC · 无损",
        vendor: "native",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "pcm_s16le",
        codec: "pcm_s16le",
        label: "PCM 16-bit · 无损",
        vendor: "native",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libvorbis",
        codec: "vorbis",
        label: "libvorbis · OGG",
        vendor: "vorbis",
        hardware: false,
        license: LICENSE_LGPL,
    },
    Candidate {
        id: "libopus",
        codec: "opus",
        label: "libopus · Opus",
        vendor: "opus",
        hardware: false,
        license: LICENSE_LGPL,
    },
];

fn decode_candidates() -> Vec<(&'static str, &'static str)> {
    if cfg!(target_os = "macos") {
        vec![("videotoolbox", "VideoToolbox 硬解")]
    } else if cfg!(target_os = "windows") {
        vec![
            ("d3d11va", "D3D11VA 硬解"),
            ("dxva2", "DXVA2 硬解"),
            ("cuda", "CUDA / NVDEC 硬解"),
        ]
    } else {
        vec![("vaapi", "VAAPI 硬解"), ("cuda", "CUDA / NVDEC 硬解")]
    }
}

/// 带超时的子进程执行，返回 (成功, 合并的 stderr/stdout 摘要)。
async fn exec_with_timeout(program: &str, args: Vec<String>, timeout: Duration) -> (bool, String) {
    let mut cmd = Command::new(program);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        // tokio::process::Command 自带 Windows 的 creation_flags，避免弹控制台窗口。
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let fut = async {
        match cmd.output().await {
            Ok(out) => {
                let mut text = String::from_utf8_lossy(&out.stderr).to_string();
                if text.trim().is_empty() {
                    text = String::from_utf8_lossy(&out.stdout).to_string();
                }
                (out.status.success(), text)
            }
            Err(err) => (false, format!("无法启动 ffmpeg: {err}")),
        }
    };
    match tokio::time::timeout(timeout, fut).await {
        Ok(result) => result,
        Err(_) => (false, "探测超时".into()),
    }
}

fn compact_error(text: &str) -> String {
    let mut lines: Vec<String> = text
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return "未知原因".into();
    }
    let keep = lines.len().saturating_sub(2);
    let picked = lines.split_off(keep);
    let joined = picked.join(" · ");
    if joined.chars().count() > 220 {
        joined.chars().take(220).collect::<String>() + "…"
    } else {
        joined
    }
}

/// 试编失败的原因档位（U-98）。
///
/// 以前把 `compact_error` 的结果直接当 `reason` 交给界面，于是面板上铺着一串
/// `Terminating thread with error: Invalid argument · [out#0/null @ 0000…] Nothing was written …`。
/// 明细行只该说「为什么不能用」，原始日志留在 `detail` 里随能力缓存落盘。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrialFail {
    /// 本机没有对应硬件（驱动 / 设备节点缺失）
    NoDevice,
    /// 设备被别人占着（同一时刻只能一个进程用）
    Busy,
    /// 有设备但当前用户没有访问权限
    Permission,
    /// 构建里没有这个编码器（理论上前面已经拦过，兜底）
    Missing,
    /// 这条加速路径不属于本平台（VAAPI 只在 Linux 上有）
    Platform,
    /// 驱动在，但这块卡的硬件单元不支持该编码（如 RX 5000 系无 AV1 编码器）
    Unsupported,
    /// 驱动或 FFmpeg 版本不支持这组参数
    Params,
    /// 认不出来，只报「没通过」，原文进 detail
    Other,
}

/// 平台不支持的试编结论：直接写进 stderr 位置，让分类与展示走同一条路。
const PLATFORM_ONLY_LINUX: &str = "vaapi is only available on linux";

fn classify_trial_error(err: &str) -> TrialFail {
    let low = err.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| low.contains(needle));
    // 「有没有设备」先判：Windows 上 NVENC 的首因是 `Cannot load nvcuda.dll`，
    // 旧表只认 Linux 的 `libcuda`，于是落到下面去被 `Operation not permitted` 抢走，
    // 界面把「根本没显卡」说成「设备被占用或没有权限」——按这条提示去关程序永远修不好。
    if has(&[
        "no capable devices",
        "no nvenc capable",
        "cannot load libcuda",
        "cannot load libnvcuvid",
        "cannot load nvcuda.dll",
        "cannot load nvcuvid.dll",
        "cannot load amfrt",
        "cannot load libmfx",
        "cannot load libvpl",
        "nvenc unloaded",
        "error creating a mfx session",
        "no device available",
        "device creation failed",
        "failed to initialise vaapi",
        "failed to initialize vaapi",
        "no vaapi",
        "no such device",
        "/dev/dri",
        "cannot open",
    ]) {
        TrialFail::NoDevice
    } else if has(&[
        "device or resource busy",
        "resource busy",
        "device busy",
        "in use by another",
        "already in use",
        "still in use",
    ]) {
        TrialFail::Busy
    } else if has(&[
        "permission denied",
        "access is denied",
        "operation not permitted",
        "failed to open the drm device",
    ]) {
        TrialFail::Permission
    } else if has(&[
        // AMF 在驱动里找不到对应硬件单元：`CreateComponent(AMFVideoEncoderHW_AV1) failed with error 30`
        "createcomponent(",
        "hardware does not support",
        "not supported by the hardware",
        "does not support this codec",
    ]) {
        TrialFail::Unsupported
    } else if has(&["unknown encoder"]) {
        // 只认 FFmpeg 自己说的「没有这个编码器」；试编失败后下游那句
        // `Encoder not found` 是二次结果，拿它判会把这卡不支持 AV1 说成「构建没包含」。
        TrialFail::Missing
    } else if has(&[
        "only available on linux",
        "impossible to convert between the formats",
    ]) {
        TrialFail::Platform
    } else if has(&[
        "invalid argument",
        "not supported",
        "unsupported",
        "error while opening encoder",
        "nothing was written",
    ]) {
        TrialFail::Params
    } else {
        TrialFail::Other
    }
}

/// 编码器（含音频）不可用的界面文案。
fn encoder_fail_reason(fail: TrialFail) -> &'static str {
    match fail {
        TrialFail::NoDevice => "本机没有可用的硬件编码设备",
        TrialFail::Busy => "硬件设备正被其它程序占用",
        TrialFail::Permission => "没有访问硬件设备的权限",
        TrialFail::Missing => "当前 FFmpeg 构建未包含该编码器",
        TrialFail::Platform => "这条硬件加速路径在本平台用不了",
        TrialFail::Unsupported => "本机显卡不支持这个编码",
        TrialFail::Params => "驱动或 FFmpeg 版本不支持这组参数",
        TrialFail::Other => "试编未通过",
    }
}

/// 硬件解码不可用的界面文案。
fn decoder_fail_reason(fail: TrialFail) -> &'static str {
    match fail {
        TrialFail::NoDevice => "本机没有可用的硬件解码设备",
        TrialFail::Busy => "硬件解码器正被其它程序占用",
        TrialFail::Permission => "没有访问硬件解码器的权限",
        TrialFail::Missing => "当前 FFmpeg 构建未包含该解码方法",
        TrialFail::Platform => "这条硬件解码路径在本平台用不了",
        TrialFail::Unsupported => "本机显卡不支持这个解码",
        TrialFail::Params => "驱动或 FFmpeg 版本不支持这组参数",
        TrialFail::Other => "试解未通过",
    }
}

fn parse_encoder_list(text: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.contains("(codec ") {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 2 && parts[0].len() >= 5 {
            set.insert(parts[1].to_string());
        }
    }
    set
}

fn parse_hwaccels(text: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() || t.contains(' ') || t.starts_with("Hardware") {
            continue;
        }
        set.insert(t.to_string());
    }
    set
}

/// 烧录字幕依赖 libass。以真实构建为准：`-filters` 中存在 `subtitles` 滤镜即可，
/// 拿不到时再退回 `-buildconf` 的 `--enable-libass`；两者都不成立就是不可用。
async fn detect_subtitle_burn(ffmpeg: &str) -> bool {
    let (filters_ok, filters_text) = exec_with_timeout(
        ffmpeg,
        vec!["-hide_banner".into(), "-filters".into()],
        Duration::from_secs(15),
    )
    .await;
    if filters_ok
        && filters_text.lines().any(|line| {
            let mut parts = line.split_whitespace();
            parts.next();
            parts.next() == Some("subtitles")
        })
    {
        return true;
    }
    let (build_ok, build_text) = exec_with_timeout(
        ffmpeg,
        vec!["-hide_banner".into(), "-buildconf".into()],
        Duration::from_secs(15),
    )
    .await;
    build_ok && build_text.contains("--enable-libass")
}

/// 探测口径版本：改了 `reason` / `detail` 的生成方式就要抬一档，
/// 否则旧缓存里存着「原始报错当原因」的条目会继续被读出来（U-98）。
const PROBE_SPEC: &str = "v5";

fn fingerprint_of(info: &ToolsInfo) -> String {
    format!(
        "{}|{}|{}|{}|{}|{}",
        PROBE_SPEC,
        info.ffmpeg_version.clone().unwrap_or_default(),
        info.build.configuration.len(),
        if info.build.gpl { "gpl" } else { "lgpl" },
        info.platform,
        info.arch
    )
}

fn cache_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    crate::paths::data_root(app).map(|dir| dir.join("capabilities.json"))
}

#[derive(Serialize, Deserialize)]
struct CacheFile {
    fingerprint: String,
    probed_at: i64,
    capabilities: Capabilities,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

const CACHE_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;

fn read_cache(app: &tauri::AppHandle, fingerprint: &str) -> Option<Capabilities> {
    let path = cache_path(app)?;
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: CacheFile = serde_json::from_str(&raw).ok()?;
    if parsed.fingerprint != fingerprint {
        return None;
    }
    if now_ms() - parsed.probed_at > CACHE_TTL_MS {
        return None;
    }
    let mut caps = parsed.capabilities;
    caps.cache_hit = true;
    Some(caps)
}

fn write_cache(app: &tauri::AppHandle, caps: &Capabilities) {
    if let Some(path) = cache_path(app) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let payload = CacheFile {
            fingerprint: caps.fingerprint.clone(),
            probed_at: caps.probed_at,
            capabilities: caps.clone(),
        };
        if let Ok(text) = serde_json::to_string_pretty(&payload) {
            let _ = std::fs::write(path, text);
        }
    }
}

/// 试编一小段：这是"实际可用"与"仅编译进来"的分界线。
async fn trial_video(ffmpeg: &str, id: &str) -> (bool, String) {
    // VAAPI 是 Linux 专属接口：Windows / macOS 上的 h264_vaapi 一定跑不通，
    // 以前照样去试编、再把「Impossible to convert」说成参数问题，等于告诉用户去升驱动。
    if id.ends_with("_vaapi") && !cfg!(target_os = "linux") {
        return (false, PLATFORM_ONLY_LINUX.to_string());
    }
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
        "-y".into(),
    ];
    // VAAPI 必须显式建设备并上传帧，否则试编必然失败，会造成「Linux 有 GPU 却探测为不可用」的误判。
    let vaapi_device = "/dev/dri/renderD128";
    let vaapi_ok = id.ends_with("_vaapi") && std::path::Path::new(vaapi_device).exists();
    if vaapi_ok {
        args.push("-vaapi_device".into());
        args.push(vaapi_device.into());
    }
    // D3D12VA 同理：不建 d3d12 设备、不上传帧时，命令必然停在
    // 「A hardware device reference is required」/「Impossible to convert between the formats」，
    // 于是本机明明能用 GPU 编码也会被探测成不可用（假否定）。
    let d3d12_ok = id.ends_with("_d3d12va");
    if d3d12_ok {
        args.push("-init_hw_device".into());
        args.push("d3d12va=hd".into());
        args.push("-filter_hw_device".into());
        args.push("hd".into());
    }
    args.extend([
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "testsrc2=size=320x240:rate=10:duration=0.6".into(),
    ]);
    if vaapi_ok || d3d12_ok {
        args.push("-vf".into());
        args.push("format=nv12,hwupload".into());
    }
    args.extend([
        "-c:v".into(),
        id.to_string(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ]);
    exec_with_timeout(ffmpeg, args, Duration::from_secs(25)).await
}

async fn trial_audio(ffmpeg: &str, id: &str) -> (bool, String) {
    let args = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
        "-y".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "sine=frequency=440:duration=0.6".into(),
        "-c:a".into(),
        id.to_string(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ];
    exec_with_timeout(ffmpeg, args, Duration::from_secs(20)).await
}

async fn make_decode_sample(ffmpeg: &str, encoder: &str, dir: &PathBuf) -> Option<PathBuf> {
    let _ = std::fs::create_dir_all(dir);
    let target = dir.join("__ff_decode_probe.mp4");
    let args = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
        "-y".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "testsrc2=size=1280x720:rate=25:duration=1.5".into(),
        "-c:v".into(),
        encoder.to_string(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-movflags".into(),
        "+faststart".into(),
        target.to_string_lossy().to_string(),
    ];
    let (ok, _) = exec_with_timeout(ffmpeg, args, Duration::from_secs(30)).await;
    if ok && target.is_file() {
        Some(target)
    } else {
        None
    }
}

async fn trial_decode(ffmpeg: &str, accel: &str, sample: &PathBuf) -> (bool, String) {
    let mut args = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
    ];
    args.push("-hwaccel".into());
    args.push(accel.to_string());
    if accel == "vaapi" || accel == "qsv" {
        let dev = "/dev/dri/renderD128";
        if std::path::Path::new(dev).exists() {
            args.push("-hwaccel_device".into());
            args.push(dev.into());
        }
    }
    args.push("-i".into());
    args.push(sample.to_string_lossy().to_string());
    args.push("-f".into());
    args.push("null".into());
    args.push("-".into());
    exec_with_timeout(ffmpeg, args, Duration::from_secs(25)).await
}

pub async fn detect(
    app: &tauri::AppHandle,
    info: &ToolsInfo,
    allow_gpl: bool,
    force: bool,
) -> Result<Capabilities, String> {
    let ffmpeg = info
        .ffmpeg
        .as_ref()
        .map(|t| t.path.clone())
        .ok_or_else(|| "未找到 ffmpeg，无法探测编码能力".to_string())?;
    let fingerprint = fingerprint_of(info);
    if !force {
        if let Some(cached) = read_cache(app, &fingerprint) {
            return Ok(cached);
        }
    }

    // 1) 编译进构建的编码器清单
    let (encoders_ok, encoders_text) = exec_with_timeout(
        &ffmpeg,
        vec!["-hide_banner".into(), "-encoders".into()],
        Duration::from_secs(20),
    )
    .await;
    if !encoders_ok {
        return Err(format!("读取 ffmpeg -encoders 失败：{encoders_text}"));
    }
    let compiled = parse_encoder_list(&encoders_text);

    // 2) 硬件解码方法（仅构建支持，真正的可用性下面用真实样本验证）
    let (hw_ok, hw_text) = exec_with_timeout(
        &ffmpeg,
        vec!["-hide_banner".into(), "-hwaccels".into()],
        Duration::from_secs(15),
    )
    .await;
    let hw_listed = if hw_ok {
        parse_hwaccels(&hw_text)
    } else {
        HashSet::new()
    };

    // 3) 烧录字幕能力（libass）。拿不到一律按不可用处理，前端据此灰显「烧录」。
    let subtitle_burn = detect_subtitle_burn(&ffmpeg).await;

    let mut notes: Vec<String> = Vec::new();
    let mut video_encoders = Vec::new();
    let mut audio_encoders = Vec::new();

    for cand in VIDEO_CANDIDATES {
        let compiled_flag = compiled.contains(cand.id);
        let allowed = match cand.license {
            LICENSE_GPL | LICENSE_NONFREE => allow_gpl,
            _ => true,
        };
        let mut reason: Option<String> = None;
        let mut detail: Option<String> = None;
        let mut available = false;
        if !compiled_flag {
            reason = Some("当前 FFmpeg 构建未包含该编码器".into());
        } else if !allowed {
            reason = Some(format!(
                "许可策略已禁用（{}）：默认安装包不包含该组件",
                if cand.license == LICENSE_GPL {
                    "GPL"
                } else {
                    "nonfree"
                }
            ));
        } else {
            let (ok, err) = trial_video(&ffmpeg, cand.id).await;
            available = ok;
            if !ok {
                // 分类看完整 stderr（首因常在第一行），detail 才压缩。
                reason = Some(encoder_fail_reason(classify_trial_error(&err)).into());
                detail = Some(compact_error(&err));
            }
        }
        video_encoders.push(EncoderCap {
            id: cand.id.into(),
            codec: cand.codec.into(),
            label: cand.label.into(),
            vendor: cand.vendor.into(),
            hardware: cand.hardware,
            license: cand.license.into(),
            allowed,
            compiled: compiled_flag,
            available,
            reason,
            detail,
        });
    }

    for cand in AUDIO_CANDIDATES {
        let compiled_flag = compiled.contains(cand.id);
        let allowed = match cand.license {
            LICENSE_GPL | LICENSE_NONFREE => allow_gpl,
            _ => true,
        };
        let mut reason: Option<String> = None;
        let mut detail: Option<String> = None;
        let mut available = false;
        if !compiled_flag {
            reason = Some("当前 FFmpeg 构建未包含该编码器".into());
        } else if !allowed {
            reason = Some("许可策略已禁用（nonfree）".into());
        } else {
            let (ok, err) = trial_audio(&ffmpeg, cand.id).await;
            available = ok;
            if !ok {
                // 分类看完整 stderr（首因常在第一行），detail 才压缩。
                reason = Some(encoder_fail_reason(classify_trial_error(&err)).into());
                detail = Some(compact_error(&err));
            }
        }
        audio_encoders.push(EncoderCap {
            id: cand.id.into(),
            codec: cand.codec.into(),
            label: cand.label.into(),
            vendor: cand.vendor.into(),
            hardware: cand.hardware,
            license: cand.license.into(),
            allowed,
            compiled: compiled_flag,
            available,
            reason,
            detail,
        });
    }

    // 3) 解码加速：先用当前可用的视频编码器生成一个真实样本，再逐项 -hwaccel 解码验证
    let decode_enc = video_encoders
        .iter()
        .find(|e| e.available && e.hardware && e.codec == "h264")
        .or_else(|| {
            video_encoders
                .iter()
                .find(|e| e.available && e.codec == "h264")
        })
        .or_else(|| video_encoders.iter().find(|e| e.available))
        .map(|e| e.id.clone());
    let mut decode_accels = Vec::new();
    let sample_dir = crate::paths::data_root(app)
        .map(|d| d.join("probe"))
        .unwrap_or_else(std::env::temp_dir);
    match decode_enc {
        Some(enc) => {
            let sample = make_decode_sample(&ffmpeg, &enc, &sample_dir).await;
            for (id, label) in decode_candidates() {
                let compiled_flag = hw_listed.contains(id);
                if !compiled_flag {
                    decode_accels.push(DecodeCap {
                        id: id.to_string(),
                        label: label.to_string(),
                        available: false,
                        reason: Some("当前 FFmpeg 构建未包含该硬件解码方法".into()),
                        detail: None,
                    });
                    continue;
                }
                match &sample {
                    Some(path) => {
                        let (ok, err) = trial_decode(&ffmpeg, id, path).await;
                        let (reason, detail) = if ok {
                            (None, None)
                        } else {
                            (
                                Some(decoder_fail_reason(classify_trial_error(&err)).to_string()),
                                Some(compact_error(&err)),
                            )
                        };
                        decode_accels.push(DecodeCap {
                            id: id.to_string(),
                            label: label.to_string(),
                            available: ok,
                            reason,
                            detail,
                        });
                    }
                    None => decode_accels.push(DecodeCap {
                        id: id.to_string(),
                        label: label.to_string(),
                        available: false,
                        reason: Some("缺少可用于解码验证的样本（未能生成测试视频）".into()),
                        detail: None,
                    }),
                }
            }
            if let Some(path) = sample {
                let _ = std::fs::remove_file(path);
            }
        }
        None => {
            notes.push("没有任何可用的视频编码器，硬件解码未验证".into());
            for (id, label) in decode_candidates() {
                decode_accels.push(DecodeCap {
                    id: id.to_string(),
                    label: label.to_string(),
                    available: false,
                    reason: Some("无可用视频编码器，无法生成解码样本".into()),
                    detail: None,
                });
            }
        }
    }

    let software_h264_available = video_encoders
        .iter()
        .any(|e| e.codec == "h264" && !e.hardware && e.available && e.allowed);

    if info.build.gpl || info.build.nonfree {
        notes.push("当前二进制为 GPL/nonfree 构建：编码能力表仅代表本机开发环境，不代表可分发包的许可状态。".into());
    }
    if !software_h264_available {
        notes.push(
            "默认（LGPL）路线下没有可用的软件 H.264 编码器：需要 LGPL 构建并包含 libopenh264，或使用硬件编码。"
                .into(),
        );
    }
    if !subtitle_burn {
        notes.push(
            "当前 FFmpeg 构建不包含 libass：无法把字幕烧录进画面（内嵌字幕轨仍可用）。".into(),
        );
    }

    let caps = Capabilities {
        probed_at: now_ms(),
        cache_hit: false,
        fingerprint,
        platform: info.platform.clone(),
        arch: info.arch.clone(),
        ffmpeg_version: info.ffmpeg_version.clone().unwrap_or_default(),
        build_gpl: info.build.gpl,
        build_nonfree: info.build.nonfree,
        video_encoders,
        audio_encoders,
        decode_accels,
        software_h264_available,
        subtitle_burn,
        notes,
    };
    write_cache(app, &caps);
    Ok(caps)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size_bytes: u64,
    /// video | audio | image | other
    pub kind: String,
    pub duration_sec: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub pix_fmt: Option<String>,
    pub bitrate: Option<u64>,
    /// 首条视频流码率（bps，ffprobe stream.bit_rate；部分容器缺失）
    pub video_bitrate: Option<u64>,
    /// 首条音频流码率（bps，ffprobe stream.bit_rate；部分容器缺失）
    pub audio_bitrate: Option<u64>,
    pub fps: Option<f64>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
    pub error: Option<String>,
}

fn ext_of(path: &str) -> String {
    std::path::Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn is_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "jpg" | "jpeg" | "png" | "webp" | "bmp" | "tif" | "tiff" | "gif" | "avif" | "heic"
    )
}

/// 图片探测快路：直接读文件头拿画幅，不起 ffprobe 子进程。
/// 实测 ffprobe 每次 spawn 100–250 ms，8 路并发也只快 1.7 倍（166 张图仍要十几秒）；
/// image 库读头是毫秒级。只接它读得动的格式，gif / avif / heic 与读头失败的仍回落 ffprobe。
fn probe_image_local(info: &mut MediaInfo) -> bool {
    let codec = match info.ext.as_str() {
        "jpg" | "jpeg" => "mjpeg",
        "png" => "png",
        "webp" => "webp",
        "bmp" => "bmp",
        "tif" | "tiff" => "tiff",
        _ => return false,
    };
    match image::image_dimensions(&info.path) {
        Ok((w, h)) if w > 0 && h > 0 => {
            info.width = Some(w);
            info.height = Some(h);
            if info.video_codec.is_none() {
                info.video_codec = Some(codec.to_string());
            }
            info.kind = "image".into();
            true
        }
        _ => false,
    }
}

pub async fn probe_media(ffprobe: &str, path: &str) -> MediaInfo {
    let name = std::path::Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());
    let size_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let ext = ext_of(path);
    let mut info = MediaInfo {
        path: path.to_string(),
        name,
        ext: ext.clone(),
        size_bytes,
        kind: if is_image_ext(&ext) {
            "image".into()
        } else {
            "other".into()
        },
        ..Default::default()
    };

    if size_bytes == 0 {
        info.error = Some("文件为 0 字节或不可读".into());
        return info;
    }
    if info.kind == "image" && probe_image_local(&mut info) {
        return info;
    }

    let args = vec![
        "-hide_banner".into(),
        "-v".into(),
        "error".into(),
        "-print_format".into(),
        "json".into(),
        "-show_format".into(),
        "-show_streams".into(),
        path.to_string(),
    ];
    let (ok, text) = exec_with_timeout(ffprobe, args, Duration::from_secs(25)).await;
    if !ok {
        info.error = Some(format!("ffprobe 无法解析：{}", compact_error(&text)));
        return info;
    }
    let json: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            info.error = Some(format!("ffprobe 输出解析失败：{e}"));
            return info;
        }
    };

    let format_name = json
        .get("format")
        .and_then(|f| f.get("format_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    info.bitrate = json
        .get("format")
        .and_then(|f| f.get("bit_rate"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<u64>().ok());

    let streams = json
        .get("streams")
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();
    let mut has_video = false;
    let mut has_audio = false;
    for stream in streams {
        let codec_type = stream
            .get("codec_type")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        match codec_type {
            "video" => {
                if stream
                    .get("disposition")
                    .and_then(|d| d.get("attached_pic"))
                    .and_then(|v| v.as_i64())
                    == Some(1)
                {
                    continue;
                }
                has_video = true;
                if info.video_bitrate.is_none() {
                    info.video_bitrate = stream
                        .get("bit_rate")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<u64>().ok());
                }
                if info.video_codec.is_none() {
                    info.video_codec = stream
                        .get("codec_name")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    info.width = stream
                        .get("width")
                        .and_then(|v| v.as_i64())
                        .map(|v| v as u32);
                    info.height = stream
                        .get("height")
                        .and_then(|v| v.as_i64())
                        .map(|v| v as u32);
                    info.pix_fmt = stream
                        .get("pix_fmt")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    info.fps = stream
                        .get("avg_frame_rate")
                        .and_then(|v| v.as_str())
                        .and_then(parse_rate)
                        .or_else(|| {
                            stream
                                .get("r_frame_rate")
                                .and_then(|v| v.as_str())
                                .and_then(parse_rate)
                        });
                    if info.duration_sec.is_none() {
                        info.duration_sec = stream
                            .get("duration")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.parse::<f64>().ok());
                    }
                }
            }
            "audio" => {
                has_audio = true;
                if info.audio_bitrate.is_none() {
                    info.audio_bitrate = stream
                        .get("bit_rate")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<u64>().ok());
                }
                if info.audio_codec.is_none() {
                    info.audio_codec = stream
                        .get("codec_name")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                    info.sample_rate = stream
                        .get("sample_rate")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<u32>().ok());
                    info.channels = stream
                        .get("channels")
                        .and_then(|v| v.as_i64())
                        .map(|v| v as u32);
                }
            }
            _ => {}
        }
    }

    // 部分容器（如 WebM / TS）不给流级 bit_rate，用「总码率 - 音频码率」估算视频码率，
    // 用于「保持原始」码率；估算不到就保持 None，由编码端退回不传码率参数。
    if info.video_bitrate.is_none() {
        if let (Some(total), Some(audio)) = (info.bitrate, info.audio_bitrate) {
            info.video_bitrate = total.checked_sub(audio);
        }
    }

    info.duration_sec = info.duration_sec.or_else(|| {
        json.get("format")
            .and_then(|f| f.get("duration"))
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<f64>().ok())
    });

    info.kind = if has_video {
        if is_image_ext(&ext) || format_name.contains("_pipe") || format_name.contains("image2") {
            "image".into()
        } else {
            "video".into()
        }
    } else if has_audio {
        "audio".into()
    } else {
        "other".into()
    };
    if info.kind == "image" {
        info.duration_sec = None;
    }
    if !has_video && !has_audio {
        info.error
            .get_or_insert_with(|| "没有可用的音视频流".into());
    }
    info
}

/// 探测缓存：添加文件时整批探过一遍，入队时后端还要拿同一份文件再问一次。
/// 键是「路径 + 大小 + 修改时间」，源文件被改写（大小或 mtime 变了）就自然落空；
/// 带 error 的结果不进缓存，下次照常重探。
const PROBE_CACHE_CAP: usize = 4096;
/// 整批探测的并发上限：ffprobe 是短命子进程，实测串行 137 ms/张（166 张 ≈ 23 s）。
/// 8 路并发把整批压到 1/6 左右，又不会在小机器上开一屏进程。
pub const PROBE_CONCURRENCY: usize = 8;

type ProbeKey = (String, u64, u128);

fn probe_cache() -> &'static Mutex<HashMap<ProbeKey, MediaInfo>> {
    static CACHE: OnceLock<Mutex<HashMap<ProbeKey, MediaInfo>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn probe_key(path: &str) -> Option<ProbeKey> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((path.to_string(), meta.len(), mtime))
}

/// 与 `probe_media` 同结果，先查缓存；只有无错的结果才回填缓存。
pub async fn probe_media_cached(ffprobe: &str, path: &str) -> MediaInfo {
    let key = probe_key(path);
    if let Some(k) = &key {
        let hit = probe_cache().lock().ok().and_then(|m| m.get(k).cloned());
        if let Some(info) = hit {
            return info;
        }
    }
    let info = probe_media(ffprobe, path).await;
    if info.error.is_none() {
        if let Some(k) = key {
            if let Ok(mut map) = probe_cache().lock() {
                if map.len() >= PROBE_CACHE_CAP {
                    map.clear();
                }
                map.insert(k, info.clone());
            }
        }
    }
    info
}

/// 整批探测：限并发跑 ffprobe，返回顺序与入参一一对应。
pub async fn probe_media_many(ffprobe: &str, paths: &[String]) -> Vec<MediaInfo> {
    let mut out: Vec<Option<MediaInfo>> = vec![None; paths.len()];
    let sem = Arc::new(Semaphore::new(PROBE_CONCURRENCY.max(1)));
    let mut set = JoinSet::new();
    for (index, path) in paths.iter().enumerate() {
        let sem = sem.clone();
        let bin = ffprobe.to_string();
        let path = path.clone();
        set.spawn(async move {
            let _permit = sem.acquire_owned().await.ok();
            let info = probe_media_cached(&bin, &path).await;
            (index, info)
        });
    }
    while let Some(joined) = set.join_next().await {
        if let Ok((index, info)) = joined {
            if index < out.len() {
                out[index] = Some(info);
            }
        }
    }
    out.into_iter()
        .enumerate()
        .map(|(index, item)| {
            item.unwrap_or_else(|| MediaInfo {
                path: paths.get(index).cloned().unwrap_or_default(),
                error: Some("探测任务意外中断".into()),
                ..Default::default()
            })
        })
        .collect()
}

fn parse_rate(text: &str) -> Option<f64> {
    if let Some((num, den)) = text.split_once('/') {
        let n: f64 = num.parse().ok()?;
        let d: f64 = den.parse().ok()?;
        if d == 0.0 {
            return None;
        }
        let value = n / d;
        if value.is_finite() && value > 0.0 {
            Some(value)
        } else {
            None
        }
    } else {
        text.parse::<f64>().ok()
    }
}

#[cfg(test)]
mod trial_reason_tests {
    use super::*;

    /// 界面上不能出现 FFmpeg 的英文报错片段（U-98）：只留中文与标点，产品名 FFmpeg 除外。
    fn is_human(text: &str) -> bool {
        !text
            .replace("FFmpeg", "")
            .chars()
            .any(|c| c.is_ascii_alphanumeric())
    }

    #[test]
    fn nvenc_without_device_reads_as_no_device() {
        let raw = "[h264_nvenc @ 000001] Cannot load nvcuda.dll\nNo NVENC capable devices found\n";
        assert_eq!(classify_trial_error(raw), TrialFail::NoDevice);
        let reason = encoder_fail_reason(TrialFail::NoDevice);
        assert_eq!(reason, "本机没有可用的硬件编码设备");
        assert!(is_human(reason));
    }

    #[test]
    fn busy_device_reads_as_busy_and_permission_as_permission() {
        assert_eq!(
            classify_trial_error("[d3d11va @ 000001] Device or resource busy\n"),
            TrialFail::Busy
        );
        assert_eq!(
            classify_trial_error("[hwupload @ 000001] Failed to upload frame\nPermission denied\n"),
            TrialFail::Permission
        );
        assert_ne!(
            encoder_fail_reason(TrialFail::Busy),
            encoder_fail_reason(TrialFail::Permission)
        );
    }

    /// Windows 上「没有 NVIDIA 驱动」的首因是 `Cannot load nvcuda.dll`，
    /// 后面那些 `Operation not permitted` / `Invalid argument` 只是 ffmpeg 内部线程的后果。
    #[test]
    fn windows_missing_dll_beats_downstream_noise() {
        let raw = "[h264_nvenc @ 00000244] Cannot load nvcuda.dll\n\
                   [vf#0:0 @ 00000244] Error sending frames to consumers: Operation not permitted\n\
                   [vost#0:0/h264_nvenc @ 00000244] Terminating thread with error: Invalid argument\n\
                   [out#0/null @ 00000244] Nothing was written into output file\n";
        assert_eq!(classify_trial_error(raw), TrialFail::NoDevice);
        assert_eq!(
            encoder_fail_reason(TrialFail::NoDevice),
            "本机没有可用的硬件编码设备"
        );
    }

    #[test]
    fn intel_mfx_session_failure_reads_as_no_device() {
        let raw = "[h264_qsv @ 000002] Error creating a MFX session: -9.\n\
                   [h264_qsv @ 000002] The current mfx implementation is not supported\n";
        assert_eq!(classify_trial_error(raw), TrialFail::NoDevice);
    }

    /// VAAPI 不是 Windows / macOS 的接口：说「本平台用不了」，而不是让用户去升驱动。
    #[test]
    fn vaapi_outside_linux_reads_as_platform() {
        assert_eq!(
            classify_trial_error(PLATFORM_ONLY_LINUX),
            TrialFail::Platform
        );
        assert_eq!(
            classify_trial_error(
                "Impossible to convert between the formats supported by the filter 'Parsed_null_0' and the filter 'auto_scale_0'\n"
            ),
            TrialFail::Platform
        );
        assert_eq!(
            encoder_fail_reason(TrialFail::Platform),
            "这条硬件加速路径在本平台用不了"
        );
        assert_ne!(
            encoder_fail_reason(TrialFail::Platform),
            encoder_fail_reason(TrialFail::Params)
        );
    }

    /// AMD 驱动找不到 AV1 硬件单元（RX 5000 系）时，首因是 `CreateComponent(...) failed`，
    /// 下游还有一句 `Encoder not found`；以前被那句抢走，说成「构建未包含」，让人去换 FFmpeg。
    #[test]
    fn amf_missing_hw_unit_reads_as_unsupported_not_missing() {
        let raw = "[av1_amf @ 000002] CreateComponent(AMFVideoEncoderHW_AV1) failed with error 30\n\
                   [vost#0:0/av1_amf @ 000003] Error while opening encoder - maybe incorrect parameters\n\
                   [vf#0:0 @ 000004] Error sending frames to consumers: Encoder not found\n";
        assert_eq!(classify_trial_error(raw), TrialFail::Unsupported);
        assert_eq!(
            encoder_fail_reason(TrialFail::Unsupported),
            "本机显卡不支持这个编码"
        );
        // 真正「构建里没有」仍要认得出。
        assert_eq!(
            classify_trial_error("[AVFormat] Unknown encoder 'av1_amf'"),
            TrialFail::Missing
        );
    }

    #[test]
    fn invalid_argument_reads_as_params() {
        let raw = "[vost#0:0/h264_nvenc @ 000001] Terminating thread with error: Invalid argument\n[out#0/null @ 000002] Nothing was written into output file, because at least one of its streams received no packets.\n";
        assert_eq!(classify_trial_error(raw), TrialFail::Params);
        assert_eq!(
            encoder_fail_reason(TrialFail::Params),
            "驱动或 FFmpeg 版本不支持这组参数"
        );
    }

    #[test]
    fn unknown_text_falls_back_without_leaking_it() {
        let raw = "something nobody has seen before";
        assert_eq!(classify_trial_error(raw), TrialFail::Other);
        assert!(is_human(encoder_fail_reason(TrialFail::Other)));
        assert!(is_human(decoder_fail_reason(TrialFail::Other)));
    }

    /// 所有档位、编码与解码两套文案都必须是短中文——长度是「不铺日志」的可执行界线。
    #[test]
    fn every_reason_phrase_is_short_and_ascii_free() {
        let all = [
            TrialFail::NoDevice,
            TrialFail::Busy,
            TrialFail::Permission,
            TrialFail::Missing,
            TrialFail::Platform,
            TrialFail::Unsupported,
            TrialFail::Params,
            TrialFail::Other,
        ];
        for fail in all {
            for text in [encoder_fail_reason(fail), decoder_fail_reason(fail)] {
                assert!(is_human(text), "含英文：{text}");
                assert!(text.chars().count() <= 20, "太长：{text}");
            }
        }
        assert_ne!(
            encoder_fail_reason(TrialFail::NoDevice),
            decoder_fail_reason(TrialFail::NoDevice)
        );
    }

    /// 原始日志仍然留在 detail 里，且只保留尾部两行——诊断靠它，界面不读它。
    #[test]
    fn detail_keeps_the_tail_of_the_raw_log() {
        let raw = "first line\nsecond line\nthird line\n";
        assert_eq!(compact_error(raw), "second line · third line");
    }
}

#[cfg(test)]
mod probe_many_tests {
    use super::*;

    /// 限并发整批探测后，结果顺序必须与入参一一对应（前端按下标认文件）。
    #[tokio::test]
    async fn many_keeps_input_order_when_paths_are_missing() {
        // 路径分隔符由平台给：CI 的 Linux runner 不认反斜杠，写死 `Z:\...` 会把整串当文件名。
        let paths: Vec<String> = (0..24)
            .map(|i| {
                std::path::PathBuf::from("__no_such_dir__")
                    .join(format!("img-{i:02}.jpg"))
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        let got = probe_media_many("definitely-not-a-real-ffprobe", &paths).await;
        assert_eq!(got.len(), paths.len());
        for (i, info) in got.iter().enumerate() {
            assert_eq!(
                info.name,
                format!("img-{i:02}.jpg"),
                "第 {i} 条顺序应与输入一致"
            );
            assert_eq!(info.path, paths[i]);
        }
    }

    /// 带错误的结果不进缓存：同一路径第二次仍会重探（文件可能刚补上内容）。
    #[tokio::test]
    async fn errored_results_are_not_cached() {
        let path =
            std::env::temp_dir().join(format!("transmutio-probe-cache-{}.bin", std::process::id()));
        std::fs::write(&path, b"not-a-media-file").unwrap();
        let text = path.to_string_lossy().to_string();
        let key = probe_key(&text).expect("存在的文件应能拿到缓存键");
        let _ = probe_media_cached("definitely-not-a-real-ffprobe", &text).await;
        let hit = probe_cache()
            .lock()
            .map(|m| m.contains_key(&key))
            .unwrap_or(false);
        let _ = std::fs::remove_file(&path);
        assert!(!hit, "带 error 的探测结果不应写进缓存");
    }

    /// 图片走本地读头快路：不给 ffprobe 也能读出画幅（166 张图不再逐张 spawn）。
    #[tokio::test]
    async fn image_probe_reads_dimensions_without_ffprobe() {
        let path =
            std::env::temp_dir().join(format!("transmutio-probe-img-{}.png", std::process::id()));
        let img = image::RgbImage::from_pixel(7, 5, image::Rgb([10, 20, 30]));
        img.save(&path).unwrap();
        let text = path.to_string_lossy().to_string();
        let info = probe_media("definitely-not-a-real-ffprobe", &text).await;
        let _ = std::fs::remove_file(&path);
        assert_eq!(info.kind, "image");
        assert_eq!(info.width, Some(7));
        assert_eq!(info.height, Some(5));
        assert_eq!(info.video_codec.as_deref(), Some("png"));
        assert!(info.error.is_none(), "不该回落 ffprobe：{:?}", info.error);
    }
}
