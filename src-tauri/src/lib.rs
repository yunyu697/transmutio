pub mod after;
pub mod args;
pub mod avif;
pub mod clipboard;
pub mod compress;
pub mod containers;
pub mod device_presets;
pub mod download;
pub mod exif_write;
pub mod file_ops;
pub mod flavor;
pub mod flavor_check;
pub mod headless;
pub mod heic;
pub mod instance;
mod jobs;
pub mod notify;
pub mod paths;
pub mod peaks;
pub mod preset;
pub mod preview;
pub mod probe;
pub mod queue;
mod setup;
pub mod setup_check;
pub mod shutdown;
pub mod tools;
pub mod tray;
pub mod updater;
pub mod window_chrome;
pub mod window_geometry;

use std::path::PathBuf;
use std::sync::Arc;

use jobs::{AppState, Job, JobSpec};
use tauri::{AppHandle, Emitter, Manager, State};

/// 命令行带进来的文件：先落在这里，等前端挂载好再来取（冷启动时 WebView 还没加载完，
/// 直接 emit 会丢；只发「有新路径」的信号、由前端来 take，才不会重复投递）。
pub struct OpenPaths(pub std::sync::Mutex<Vec<String>>);

/// 有新路径可取时推给前端的信号（不带内容）。
const OPEN_PATHS_SIGNAL: &str = "open:paths";

/// 从命令行参数里挑出真实存在的文件路径。
///
/// 只认文件不认目录：目录展开属于「拖文件夹」那条线，命令行传目录时宁可什么都不做，
/// 也不要静默塞一个目录进探测流程。`-` 开头一律当开关跳过，相对路径按启动目录补全。
pub fn parse_open_paths(args: &[String]) -> Vec<String> {
    let cwd = std::env::current_dir().ok();
    let mut out: Vec<String> = Vec::new();
    for arg in args {
        let Some(text) = resolve_arg(arg, cwd.as_deref()) else {
            continue;
        };
        if !out.contains(&text) {
            out.push(text);
        }
    }
    out
}

/// 单个参数 → 绝对路径（存在且是文件才算）。cwd 显式传入，方便直接测补全规则。
fn resolve_arg(arg: &str, cwd: Option<&std::path::Path>) -> Option<String> {
    if arg.is_empty() || arg.starts_with('-') {
        return None;
    }
    let raw = std::path::Path::new(arg);
    let abs = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        cwd?.join(raw)
    };
    abs.is_file().then(|| abs.to_string_lossy().to_string())
}

/// 收下路径并发信号；第二实例转交时窗口可能被最小化，顺手拉回前台。
fn deliver_open_paths(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<OpenPaths>() {
        if let Ok(mut guard) = state.0.lock() {
            for path in paths {
                if !guard.contains(&path) {
                    guard.push(path);
                }
            }
        }
    }
    let _ = app.emit(OPEN_PATHS_SIGNAL, ());
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        // 屏幕外验收要求整个过程中不占前台（键盘焦点也算）：置 1 时只恢复窗口、不抢焦点。
        // 正常双击 / 带文件启动没有这个变量，照常聚焦。
        if std::env::var("TRANSMUTIO_NO_FOREGROUND").ok().as_deref() == Some("1") {
            return;
        }
        let _ = window.set_focus();
    }
}

#[tauri::command]
async fn take_open_paths(state: State<'_, OpenPaths>) -> Result<Vec<String>, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    Ok(std::mem::take(&mut *guard))
}

/// 拖进来的可能是文件夹：展开成文件列表。只做「列文件」这一件事——
/// 类型判定、按方法过滤、去重都在前端（那边才知道当前方法收什么）。
/// 隐藏项（`.` 开头）跳过；深度与总量都有上限，超了置 `truncated`，让前端如实说出来而不是静默截断。
#[derive(Clone, serde::Serialize)]
pub struct ExpandedPaths {
    pub files: Vec<String>,
    pub directories: usize,
    pub truncated: bool,
}

pub const EXPAND_MAX_DEPTH: usize = 8;
pub const EXPAND_MAX_FILES: usize = 4000;

fn collect_dir_files(
    dir: &std::path::Path,
    depth: usize,
    out: &mut Vec<String>,
    truncated: &mut bool,
) {
    if *truncated || depth > EXPAND_MAX_DEPTH {
        return;
    }
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = read.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    // 两趟：先把本层文件按名字收完，再下钻子目录。
    // 单趟混着走的话，顺序会取决于子目录名排在哪个文件之后（a.txt / c.txt / sub/b.txt 还是
    // a.txt / sub/b.txt / c.txt），用户看到的是「加了文件夹，清单顺序说不清」。
    // 定成「本层按名，再逐个子目录同样的规则」：拖进来的图序稳定，也跟「按文件名编号」对得上。
    let mut folders: Vec<std::path::PathBuf> = Vec::new();
    for entry in entries {
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        // file_type 不跟随符号链接：链接出来的目录不再往里钻，避免自环。
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            folders.push(entry.path());
        } else if kind.is_file() {
            if *truncated {
                return;
            }
            if out.len() >= EXPAND_MAX_FILES {
                *truncated = true;
                return;
            }
            out.push(entry.path().to_string_lossy().to_string());
        }
    }
    for folder in folders {
        if *truncated {
            return;
        }
        collect_dir_files(&folder, depth + 1, out, truncated);
    }
}

#[tauri::command]
fn expand_dirs(paths: Vec<String>) -> ExpandedPaths {
    let mut files: Vec<String> = Vec::new();
    // 查重用哈希集合：一次拖进几百个文件时 Vec::contains 是 O(n²)。
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut directories = 0usize;
    let mut truncated = false;
    for path in paths {
        if truncated {
            break;
        }
        let p = PathBuf::from(&path);
        if p.is_dir() {
            directories += 1;
            collect_dir_files(&p, 0, &mut files, &mut truncated);
        } else if p.is_file() && seen.insert(path.clone()) {
            files.push(path);
        }
    }
    ExpandedPaths {
        files,
        directories,
        truncated,
    }
}

/// 批次结束动作的真实执行器：打开目录用 opener 插件；关机默认禁用，
/// 只有 `TRANSMUTIO_ALLOW_SHUTDOWN=1` 时才下发（构造命令的测试不受影响）。
///
/// 这个回调在**批次 drained 那一刻**一定会走一次，`action` 可能是 `none`（用户什么都没选）。
/// 所以「记输出目录」与「发完成通知」不挂在某个动作上：选不选动作，跑完都该知道。
fn after_hook(app: AppHandle) -> impl Fn(&str, &str, jobs::BatchStats) + Send + Sync + 'static {
    move |action, dir, stats| {
        if !dir.is_empty() {
            tray::remember_output(&app, dir);
        }
        match action {
            "open-folder" => {
                use tauri_plugin_opener::OpenerExt;
                let _ = app.opener().open_path(dir.to_string(), None::<&str>);
            }
            "shutdown" => {
                if after::shutdown_enabled() {
                    let spec = after::shutdown_command(60);
                    let _ = after::execute(&spec);
                }
            }
            _ => {}
        }
        let _ = notify::batch_finished(&app, if dir.is_empty() { None } else { Some(dir) }, stats);
    }
}

/// 队列快照 → 托盘提示。轮询与「用户动作」共用这一条口径：
/// 只轮询的话，几百毫秒就跑完的短任务在 1.5 s 一拍的采样里根本采不到，
/// 驻留托盘的人会以为队列一直空闲（实测 3 条图片任务 0.68 s 跑完，5 拍全落空）。
pub(crate) fn refresh_tooltip(app: &AppHandle) -> Option<String> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let inner = state.inner.try_lock().ok()?;
    let from = inner.batch_mark.min(inner.jobs.len());
    let failed = inner.jobs[from..]
        .iter()
        .filter(|j| j.status == "failed")
        .count();
    let text = tray::progress_tooltip(inner.running, inner.queue.len(), failed);
    drop(inner);
    tray::set_tooltip(app, &text);
    Some(text)
}

/// 把 Tauri 事件桥接到任务核心：核心代码不直接依赖 Tauri，便于无窗口驱动。
pub(crate) fn job_ctx(app: &AppHandle) -> jobs::Ctx {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let handle_update = app.clone();
    let handle_remove = app.clone();
    jobs::Ctx::new(
        state,
        move |job| {
            let _ = handle_update.emit(jobs::JOB_EVENT, job);
        },
        move |id| {
            let _ = handle_remove.emit(jobs::JOB_REMOVED_EVENT, id);
        },
    )
    .with_after_action(after_hook(app.clone()))
}

#[tauri::command]
async fn resolve_tools(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    custom_ffmpeg: Option<String>,
) -> Result<tools::ToolsInfo, String> {
    let info = tools::resolve(&app, custom_ffmpeg);
    *state.tools.lock().await = Some(info.clone());
    Ok(info)
}

#[tauri::command]
async fn probe_capabilities(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    custom_ffmpeg: Option<String>,
    allow_gpl: bool,
    force: bool,
) -> Result<probe::Capabilities, String> {
    let info = tools::resolve(&app, custom_ffmpeg);
    *state.tools.lock().await = Some(info.clone());
    // GPL 变体恒为 true；LGPL 版只有 debug 构建能被设置项/环境变量追加打开。
    let allow_gpl = flavor::allow_gpl_effective(allow_gpl);
    let caps = probe::detect(&app, &info, allow_gpl, force).await?;
    {
        let mut inner = state.inner.lock().await;
        inner.caps = Some(caps.clone());
        inner.allow_gpl = allow_gpl;
    }
    Ok(caps)
}

#[tauri::command]
async fn probe_files(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<Vec<probe::MediaInfo>, String> {
    let ffprobe = {
        let tools = state.tools.lock().await;
        tools
            .as_ref()
            .and_then(|t| t.ffprobe.as_ref().map(|p| p.path.clone()))
    };
    let ffprobe = ffprobe.ok_or_else(|| "未找到 ffprobe，无法读取媒体信息".to_string())?;
    // 逐张串行 ffprobe 实测 137 ms/张（166 张 ≈ 23 s）：改限并发整批探，结果顺序与入参一致，
    // 无错的结果进缓存（入队时后端还要再问一遍同一批文件）。
    Ok(probe::probe_media_many(&ffprobe, &paths).await)
}

#[tauri::command]
fn list_device_presets() -> Vec<device_presets::DevicePreset> {
    device_presets::list().to_vec()
}

#[tauri::command]
async fn preview_frame(
    state: State<'_, Arc<AppState>>,
    path: String,
    time_sec: Option<f64>,
    max_edge: Option<u32>,
) -> Result<String, String> {
    let ffmpeg = {
        let tools = state.tools.lock().await;
        tools
            .as_ref()
            .and_then(|t| t.ffmpeg.as_ref().map(|p| p.path.clone()))
    };
    let ffmpeg = ffmpeg.ok_or_else(|| "未找到 ffmpeg，无法生成裁剪预览帧".to_string())?;
    jobs::preview_frame_data_url(
        &ffmpeg,
        &path,
        time_sec.unwrap_or(0.0),
        max_edge.unwrap_or(960),
    )
    .await
}

/// 编辑台波形：只给分桶幅值，前端自己画。不返回 PCM。
#[tauri::command]
async fn audio_peaks(
    state: State<'_, Arc<AppState>>,
    path: String,
    buckets: Option<u32>,
) -> Result<peaks::AudioPeaks, String> {
    let ffmpeg = {
        let tools = state.tools.lock().await;
        tools
            .as_ref()
            .and_then(|t| t.ffmpeg.as_ref().map(|p| p.path.clone()))
    };
    let ffmpeg = ffmpeg.ok_or_else(|| "未找到 ffmpeg，无法读取波形".to_string())?;
    peaks::audio_peaks(&ffmpeg, &path, buckets.unwrap_or(1000)).await
}

/// 中栏「等效命令」：把面板当前参数交给执行期同一组 build_* 生成 argv（只读预览）。
#[tauri::command]
async fn preview_command(
    app: AppHandle,
    spec: preview::PreviewSpec,
) -> Result<Option<String>, String> {
    preview::preview(&job_ctx(&app), &spec).await
}

#[tauri::command]
async fn enqueue_jobs(app: AppHandle, specs: Vec<JobSpec>) -> Result<Vec<Job>, String> {
    let queued = jobs::enqueue(&job_ctx(&app), specs).await;
    // 入队是「用户按了开始」的那一刻：先给一拍，托盘上立刻能看到排队数，
    // 不用等轮询（短任务可能在下一次采样前就跑完了）。
    refresh_tooltip(&app);
    queued
}

#[tauri::command]
async fn list_jobs(app: AppHandle) -> Vec<Job> {
    jobs::list(&job_ctx(&app)).await
}

#[tauri::command]
async fn cancel_job(app: AppHandle, id: String) -> Result<(), String> {
    let r = jobs::cancel(&job_ctx(&app), &id).await;
    refresh_tooltip(&app);
    r
}

#[tauri::command]
async fn retry_job(app: AppHandle, id: String) -> Result<(), String> {
    let r = jobs::retry(&job_ctx(&app), &id).await;
    refresh_tooltip(&app);
    r
}

#[tauri::command]
async fn remove_finished_jobs(app: AppHandle) -> Vec<String> {
    let removed = jobs::remove_finished(&job_ctx(&app)).await;
    refresh_tooltip(&app);
    removed
}

/// 批量换配置：只改参数与配置标记，不动源文件、不自动重跑（v12 稿的多选动作）。
#[tauri::command]
async fn recfg_jobs(
    app: AppHandle,
    ids: Vec<String>,
    kind: String,
    letter: String,
    name: String,
    params: serde_json::Map<String, serde_json::Value>,
) -> jobs::RecfgReport {
    jobs::recfg(&job_ctx(&app), &ids, &kind, &letter, &name, &params).await
}

/// 批量移除：正在跑的行不删（v12 稿的多选「移除」）。
#[tauri::command]
async fn remove_jobs(app: AppHandle, ids: Vec<String>) -> Vec<String> {
    jobs::remove(&job_ctx(&app), &ids).await
}

#[tauri::command]
async fn set_job_concurrency(app: AppHandle, value: usize) -> usize {
    let now = jobs::set_concurrency(&job_ctx(&app), value).await;
    refresh_tooltip(&app);
    now
}

#[tauri::command]
async fn set_job_paused(app: AppHandle, paused: bool) -> Result<bool, String> {
    // 先落盘再改内存：两边不一致时以文件为准（重启后按文件恢复），
    // 反过来会出现「界面说暂停了、重启后却在跑」。
    queue::write(&app, paused)?;
    let now = jobs::set_paused(&job_ctx(&app), paused).await;
    // 广播给界面：暂停的真身在数据根，界面只是镜像。不广播的话，从托盘或任何
    // 非界面路径改过来的暂停，界面会一直显示旧状态（比没有状态更糟）。
    let _ = app.emit("queue:paused", now);
    // 托盘的「继续队列」跟着暂停态走：否则暂停之后托盘菜单里那一项还是灰的，
    // 驻留用户唯一的路径又回到「先找到窗口」。
    tray::sync_resume(&app, now);
    Ok(now)
}

#[tauri::command]
fn export_preset(
    path: String,
    panels: serde_json::Value,
    output: serde_json::Value,
) -> Result<preset::PresetFile, String> {
    let file = preset::build(panels, output)?;
    preset::write(std::path::Path::new(&path), &file)?;
    Ok(file)
}

#[tauri::command]
fn import_preset(path: String) -> Result<preset::PresetFile, String> {
    preset::read(std::path::Path::new(&path))
}

#[tauri::command]
async fn get_job_paused(app: AppHandle) -> bool {
    jobs::is_paused(&job_ctx(&app)).await
}

#[tauri::command]
async fn set_after_action(app: AppHandle, action: String) -> String {
    jobs::set_after_action(&job_ctx(&app), &action).await
}

#[tauri::command]
fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| format!("打开目录失败：{e}"))
}

#[tauri::command]
fn open_source_file(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| format!("打开文件失败：{e}"))
}

#[tauri::command]
fn reveal_source_file(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| format!("定位文件失败：{e}"))
}

#[tauri::command]
fn rename_source_file(path: String, name: String) -> Result<file_ops::RenameResult, String> {
    file_ops::rename_file(&path, &name)
}

#[tauri::command]
fn batch_rename_source_files(
    paths: Vec<String>,
    template: String,
    start: usize,
    pad: usize,
    dry_run: bool,
) -> Result<file_ops::BatchRenameResult, String> {
    file_ops::batch_rename_files(&paths, &template, start, pad, dry_run)
}

#[tauri::command]
async fn open_job_folder(app: AppHandle, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let job = jobs::list(&job_ctx(&app))
        .await
        .into_iter()
        .find(|j| j.id == id)
        .ok_or_else(|| "任务不存在".to_string())?;
    let dir = std::path::Path::new(&job.output)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "无法定位输出目录".to_string())?;
    app.opener()
        .open_path(dir, None::<&str>)
        .map_err(|e| format!("打开目录失败：{e}"))
}

#[tauri::command]
async fn open_job_log(app: AppHandle, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let job = jobs::list(&job_ctx(&app))
        .await
        .into_iter()
        .find(|j| j.id == id)
        .ok_or_else(|| "任务不存在".to_string())?;
    let path = job
        .log_path
        .ok_or_else(|| "该任务还没有生成日志（日志在任务结束时写入）".to_string())?;
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| format!("打开日志失败：{e}"))
}

/// 直接编码类命令的输出目录：`@source` 与空串都是「写回源目录」（None），
/// 与任务调度里的哨兵一致；其它非空值按自定义目录交给后端校验。
fn direct_output_dir(output_dir: Option<String>) -> Option<String> {
    output_dir.filter(|d| {
        let t = d.trim();
        !t.is_empty() && t != "@source"
    })
}

#[tauri::command]
async fn encode_avif(
    files: Vec<String>,
    params: avif::AvifParams,
    output_dir: Option<String>,
) -> Result<Vec<avif::AvifResult>, String> {
    tokio::task::spawn_blocking(move || {
        let resolved = direct_output_dir(output_dir);
        let dir = resolved.as_deref().map(std::path::Path::new);
        avif::encode_batch(&files, &params, dir)
    })
    .await
    .map_err(|e| format!("AVIF 编码任务失败：{e}"))
}

#[tauri::command]
async fn encode_heic(
    files: Vec<String>,
    params: heic::HeicParams,
    output_dir: Option<String>,
) -> Result<Vec<heic::HeicResult>, String> {
    tokio::task::spawn_blocking(move || {
        let resolved = direct_output_dir(output_dir);
        let dir = resolved.as_deref().map(std::path::Path::new);
        heic::encode_batch(&files, &params, dir)
    })
    .await
    .map_err(|e| format!("HEIC 编码任务失败：{e}"))
}

#[tauri::command]
async fn write_exif(
    files: Vec<String>,
    fields: exif_write::ExifFields,
    output_dir: Option<String>,
) -> Result<Vec<exif_write::ExifWriteResult>, String> {
    tokio::task::spawn_blocking(move || {
        let resolved = direct_output_dir(output_dir);
        let dir = resolved.as_deref().map(std::path::Path::new);
        exif_write::write_batch(&files, &fields, dir)
    })
    .await
    .map_err(|e| format!("EXIF 写入任务失败：{e}"))
}

/// 预览用：读每张图现有的 EXIF 快照（只读本模块会写的 9 个字段）。
/// 读不到不是错误——文件本来就没元数据时回空快照；解析失败才带 error。
#[tauri::command]
async fn read_exif(files: Vec<String>) -> Result<Vec<exif_write::ExifSnapshotResult>, String> {
    tokio::task::spawn_blocking(move || exif_write::read_batch(&files))
        .await
        .map_err(|e| format!("EXIF 读取任务失败：{e}"))
}

#[tauri::command]
fn default_output_dir(app: AppHandle) -> String {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| std::env::temp_dir().to_string_lossy().to_string())
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "debug": cfg!(debug_assertions),
        "flavor": flavor::Flavor::current().id(),
    })
}

/// 当前发行变体：编译期确定，前端据此切换文案、默认下载源与许可提示。
#[tauri::command]
fn flavor_info() -> serde_json::Value {
    flavor::Flavor::current().info()
}

#[tauri::command]
fn save_diagnostics(app: AppHandle, text: String) -> Result<String, String> {
    let dir = crate::paths::data_root(&app)
        .ok_or_else(|| "无法定位应用数据目录".to_string())?
        .join("logs");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建日志目录失败：{e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = dir.join(format!("diagnostics-{stamp}.log"));
    std::fs::write(&path, text).map_err(|e| format!("写入日志失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// 崩溃可观测性：release 用 `panic = "abort"`，但 abort 之前 panic hook 仍会执行。
/// 这里把 panic 文本 + 尽力取到的 backtrace 追加到 `<appData>/crash.log` 并 fsync 落盘，
/// 再交给默认 hook 打印到 stderr。路径不依赖 `AppHandle`（启动早期就要生效）。
fn install_panic_hook() {
    use std::io::Write;

    let dir = crate::paths::early_data_root().unwrap_or_else(std::env::temp_dir);
    let log_path = dir.join("crash.log");
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default_hook(info);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let body = format!(
            "[{stamp}] flavor={} pid={} {}\n{}\n\n",
            flavor::Flavor::current().id(),
            std::process::id(),
            info,
            std::backtrace::Backtrace::force_capture()
        );
        if std::fs::create_dir_all(&dir).is_ok() {
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&log_path)
            {
                let _ = f.write_all(body.as_bytes());
                let _ = f.sync_all();
            }
        }
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(open_paths: Vec<String>) {
    install_panic_hook();
    let mut context = tauri::generate_context!();
    window_chrome::preset_window_config(&mut context);
    window_geometry::preset_window_config(&mut context);
    let mut builder = tauri::Builder::default();
    // 单实例必须第一个注册：插件要在其它插件建立 IPC 之前抢占命名通道，
    // 否则第二个实例会先建出自己的窗口再被判为「已运行」，白闪一下。
    // 探针两段（default / skins）本来就是各起一个实例并行跑，单实例会把后起的那段
    // 直接踢掉（采集缺场景、页面里读出 null）——给一条显式逃生阀，只有探针会用它；
    // 正常运行不设这个变量，就永远是单实例。
    //
    // 便携档不走插件：插件拿 app identifier 当通道名，而便携 exe 与安装版是同一个
    // identifier（同一个二进制，靠 exe 旁的标记切数据根），两包同机时先起的那个把通道
    // 占住，后起的那个不建窗口、直接消失（批 Z 实机读数：hwnd=0、进程表里只剩对方）。
    // 便携档按「数据根」抢互斥体并走回环转交（见 instance.rs），安装档继续用插件。
    let mut portable_instance: Option<PathBuf> = None;
    if std::env::var("TRANSMUTIO_ALLOW_MULTI").as_deref() != Ok("1") {
        if paths::is_portable() {
            if let Some(root) = paths::early_data_root() {
                if instance::claim(&root) {
                    portable_instance = Some(root);
                } else if instance::forward_with_retry(
                    &root,
                    &open_paths,
                    instance::FORWARD_RETRY_BUDGET,
                ) {
                    // 同一份数据已经有实例且转交成功：文件已递过去，自己不开窗口。
                    return;
                } else {
                    // 转交失败（握手未落盘超时、旧残留端口已死或首实例写握手失败）：
                    // 绝不静默退出把 open_paths 丢掉——本进程不启动回环 serve，
                    // 继续走建窗流程，open_paths 由前端首帧 take_open_paths 拉走入列。
                    // 宁可多开一窗，也不能把用户双击/拖来的文件吞掉。
                    eprintln!("[instance] 转交到已有实例失败，改为在本实例窗口打开传入文件");
                }
            }
        } else {
            builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
                // argv[0] 是 exe 自身路径，剩下的才是文件。
                let forwarded = if argv.len() > 1 {
                    parse_open_paths(&argv[1..])
                } else {
                    Vec::new()
                };
                deliver_open_paths(app, forwarded);
                focus_main_window(app);
            }));
        }
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // 批次完成通知：只在 after_hook 里从 Rust 侧下发，前端不需要 notification 权限。
        .plugin(tauri_plugin_notification::init())
        .manage(Arc::new(AppState::default()))
        // 关闭链路的状态：用户是否已确认「退出并中断」。
        .manage(shutdown::ShutdownState::default())
        .manage(OpenPaths(std::sync::Mutex::new(open_paths)))
        // 关闭的统一入口：拦一次（有任务在跑）或放行并落盘（先历史后几何）。
        .on_window_event(|window, event| shutdown::handle(window, event))
        .setup(move |app| {
            let handle = app.handle().clone();
            // 便携档：收「后起实例」递过来的文件，并把窗口叫到前面（聚焦仍受 NO_FOREGROUND 约束）。
            // 安装档没有这条路——它的转交由 single-instance 插件负责。
            if let Some(root) = portable_instance.take() {
                let relay = handle.clone();
                instance::serve(root, move |args| {
                    deliver_open_paths(&relay, parse_open_paths(&args));
                    focus_main_window(&relay);
                });
            }
            // 窗口创建后补齐标题栏颜色；底色与明暗已在创建前按上次设置写进窗口配置。
            window_chrome::apply_saved_chrome(&handle);
            // 尺寸与位置同理在创建前已写进配置，这里只做可见性兜底 + 接管拖动事件。
            window_geometry::install(&handle);
            // 托盘：建不起来不拦启动（tray_state().available 会把这条接线判红）。
            if let Err(e) = tray::install(&handle) {
                shutdown::trace(&handle, &format!("tray-install-failed {e}"));
            }
            let shared = app.state::<Arc<AppState>>().inner().clone();
            let boot_handle = handle.clone();
            let boot_state = shared.clone();
            // 任务列表跨重启：先把历史读回来（排队/运行中的标成中断），再接写盘通道。
            // 放在调度器之前：这样第一帧 list_jobs 就已经带历史，不会先闪一下空列表。
            if let Some(dir) = crate::paths::data_root(&handle) {
                let history_path = jobs::history_path(&dir);
                let (_restored, rx) = jobs::install_history(&shared, history_path.clone());
                tauri::async_runtime::spawn(jobs::history_writer(shared.clone(), history_path, rx));
            }
            tauri::async_runtime::spawn(async move {
                if let Some(dir) = crate::paths::data_root(&boot_handle) {
                    *boot_state.log_dir.lock().await = Some(dir.join("logs"));
                }
                // 队列暂停的真身在数据根（`queue-paused.txt`）：启动时按文件恢复。
                // 不再读 WebView 的 localStorage——那份是便携档与安装档共用的（DT-2521）。
                if queue::read(&boot_handle) {
                    jobs::set_paused(&jobs::Ctx::silent(boot_state.clone()), true).await;
                }
                let info = tools::resolve(&boot_handle, None);
                *boot_state.tools.lock().await = Some(info);
                let _ = boot_handle.emit("tools:ready", ());
                // 清理中断的更新下载临时文件与过期 pending。
                updater::startup_cleanup(&boot_handle);
            });
            // 托盘提示：队列快照 400 ms 一拍写进系统托盘。驻留托盘时这是唯一能一眼
            // 看到「在跑 / 排队 / 有失败」的地方。`try_lock` 拿不到就跳过这一拍——
            // 宁可晚一拍也不跟调度器抢锁；短任务靠入队时那一拍兜住。
            {
                let tick_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        refresh_tooltip(&tick_handle);
                        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                    }
                });
            }
            tauri::async_runtime::spawn(jobs::start_scheduler(
                jobs::Ctx::new(
                    shared,
                    {
                        let h = handle.clone();
                        move |job| {
                            let _ = h.emit(jobs::JOB_EVENT, job);
                        }
                    },
                    {
                        let h = handle.clone();
                        move |id| {
                            let _ = h.emit(jobs::JOB_REMOVED_EVENT, id);
                        }
                    },
                )
                .with_after_action(after_hook(handle.clone())),
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clipboard::clipboard_read_text,
            clipboard::clipboard_write_text,
            take_open_paths,
            expand_dirs,
            resolve_tools,
            probe_capabilities,
            probe_files,
            list_device_presets,
            preview_frame,
            audio_peaks,
            preview_command,
            enqueue_jobs,
            list_jobs,
            cancel_job,
            retry_job,
            remove_finished_jobs,
            recfg_jobs,
            remove_jobs,
            set_job_concurrency,
            set_job_paused,
            get_job_paused,
            export_preset,
            import_preset,
            set_after_action,
            open_folder,
            open_source_file,
            reveal_source_file,
            rename_source_file,
            batch_rename_source_files,
            open_job_folder,
            open_job_log,
            write_exif,
            read_exif,
            encode_avif,
            encode_heic,
            default_output_dir,
            app_info,
            flavor_info,
            save_diagnostics,
            setup::inspect_ffmpeg_file,
            setup::install_ffmpeg_files,
            download::tools_download_plan,
            download::download_tool,
            download::cancel_tool_download,
            updater::update_info,
            updater::update_check,
            updater::update_pending,
            updater::update_download,
            updater::update_install,
            updater::open_homepage,
            window_chrome::set_window_chrome,
            shutdown::confirm_exit,
            tray::get_close_action,
            tray::set_close_action,
            tray::tray_state,
            tray::tray_invoke,
            tray::ack_tray_event,
            notify::get_notify_on_done,
            notify::set_notify_on_done,
            notify::notify_state
        ])
        .build(context)
        .expect("error while running tauri application")
        // 退出相关的 `RunEvent` 只留痕（P-46）：单实例隐藏窗被关时会不会走 ExitRequested，
        // 这条路径桌面点不到，只能靠 shutdown-trace.txt 事后判读。拿到读数再决定修不修。
        .run(|app, event| shutdown::trace_run_event(app, &event));
}

#[cfg(test)]
mod open_paths_tests {
    use super::{parse_open_paths, resolve_arg};

    fn temp_file(tag: &str) -> std::path::PathBuf {
        let path =
            std::env::temp_dir().join(format!("transmutio-open-{}-{tag}.txt", std::process::id()));
        std::fs::write(&path, b"x").expect("写临时文件");
        path
    }

    #[test]
    fn keeps_existing_files_only() {
        let file = temp_file("keep");
        let args = vec![
            "--flag".to_string(),
            file.to_string_lossy().to_string(),
            "D:\\definitely\\not\\here.mp4".to_string(),
        ];
        let got = parse_open_paths(&args);
        assert_eq!(got.len(), 1, "只应留下真实存在的那个文件：{got:?}");
        assert!(got[0].ends_with(".txt"));
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn relative_path_resolves_against_cwd() {
        let file = temp_file("rel");
        let dir = file.parent().expect("临时目录").to_path_buf();
        let name = file.file_name().unwrap().to_string_lossy().to_string();
        // 直接测补全规则：cwd 显式传入，不去改进程的当前目录（并行测试会互相干扰）。
        let got = resolve_arg(&name, Some(&dir));
        assert_eq!(
            got.as_deref().map(|s| s.ends_with(&name)),
            Some(true),
            "相对路径应按 cwd 补全：{got:?}"
        );
        assert_eq!(
            resolve_arg(&name, None),
            None,
            "没有 cwd 时相对路径无从解析"
        );
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn dirs_and_flags_are_skipped() {
        let dir = std::env::temp_dir();
        assert!(parse_open_paths(&[dir.to_string_lossy().to_string()]).is_empty());
        assert_eq!(resolve_arg("--watch", Some(&dir)), None);
        assert_eq!(resolve_arg("", Some(&dir)), None);
    }

    #[test]
    fn duplicates_collapse() {
        let file = temp_file("dup");
        let path = file.to_string_lossy().to_string();
        assert_eq!(parse_open_paths(&[path.clone(), path]).len(), 1);
        let _ = std::fs::remove_file(&file);
    }
}

#[cfg(test)]
mod expand_dirs_tests {
    use super::{expand_dirs, ExpandedPaths};

    fn unique_dir(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("transmutio-expand-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).expect("建临时目录");
        std::fs::write(dir.join("a.txt"), b"1").expect("写 a");
        std::fs::write(dir.join("c.txt"), b"1").expect("写 c");
        std::fs::write(dir.join("sub").join("b.txt"), b"1").expect("写 b");
        std::fs::write(dir.join(".hidden.txt"), b"1").expect("写隐藏文件");
        dir
    }

    fn names(expanded: &ExpandedPaths) -> Vec<String> {
        expanded
            .files
            .iter()
            .map(|f| {
                std::path::Path::new(f)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default()
            })
            .collect()
    }

    #[test]
    fn directory_expands_recursively_and_skips_hidden() {
        let dir = unique_dir("rec");
        let got = expand_dirs(vec![dir.to_string_lossy().to_string()]);
        assert_eq!(got.directories, 1, "应记下一个目录");
        assert!(!got.truncated, "小目录不该判定截断");
        // 本层文件先按名（a.txt → c.txt），再下钻 sub 收到 b.txt；隐藏文件不进列表。
        assert_eq!(names(&got), vec!["a.txt", "c.txt", "b.txt"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plain_file_passes_through() {
        let dir = unique_dir("file");
        let file = dir.join("a.txt").to_string_lossy().to_string();
        let got = expand_dirs(vec![file.clone()]);
        assert_eq!(got.files, vec![file]);
        assert_eq!(got.directories, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_path_is_dropped() {
        let got = expand_dirs(vec!["D:/definitely/not/here-xyz.txt".into()]);
        assert!(got.files.is_empty(), "不存在的路径不该出现在结果里");
        assert_eq!(got.directories, 0);
    }

    #[test]
    fn same_file_twice_collapses() {
        let dir = unique_dir("dup2");
        let file = dir.join("a.txt").to_string_lossy().to_string();
        let got = expand_dirs(vec![file.clone(), file.clone()]);
        assert_eq!(got.files.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
