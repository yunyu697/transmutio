//! 托盘常驻：托盘图标 + 菜单，以及「关窗是退出还是驻留」这条偏好。
//!
//! 偏好存在数据根下的 `close-action.txt`（一行：`exit` / `tray`），默认 `exit`——
//! 与 1.10.x 一致：升级上来的用户不会突然发现程序没关掉。
//!
//! 菜单五项：显示主窗口 / 新建任务 / 打开输出目录 / 继续队列 / 退出。前三项与最后一项
//! 与 `tray_invoke` 命令**共用同一函数**（`run_action`）：菜单点击和探针 invoke 走的是
//! 同一条接线，不存在「菜单能点、探针测的是另一条路」。`继续队列` 常显、`enabled`
//! 跟暂停态（批 AC / P-91）。
//!
//! 托盘只在 Windows / macOS / Linux 桌面构建里创建；创建失败不拦启动，
//! 只是 `tray_state().available` 会是 false，由探针把这条接线判红。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::paths;

const PREF_FILE: &str = "close-action.txt";
/// 最近一次批次跑完时那条任务的输出目录：托盘「打开输出目录」直接用它。
const LAST_OUTPUT_FILE: &str = "last-output.txt";

/// 托盘提示的最近一次取值：与系统托盘同名同源——探针读 `tray_state().tooltip` 读到的
/// 就是真正设进去的那串字，不是另算一遍的近似值。
static TOOLTIP: Mutex<String> = Mutex::new(String::new());

/// 菜单项与顺序：探针按这份清单核对「托盘到底有几项、是哪几项」。
///
/// `resume` 是批 AC（P-91）补的第五项：暂停之后驻留托盘时，原来的唯一路径是
/// 还原窗口 → 打开任务抽屉 → 点状态条，等于「必须先想起窗口在哪」。这一项**常显**，
/// `enabled` 跟暂停态（非暂停时灰掉），否则菜单项会随状态增减，探针与用户都要重新数。
pub const MENU_ITEMS: [&str; 5] = ["show", "new-task", "open-output", "resume", "quit"];

/// 托盘真建起来了没有：探针据此判「接线通」，不靠看通知区域。
static TRAY_READY: AtomicBool = AtomicBool::new(false);

/// 前端收到 `tray:new-task` 后的回执：没这条就等于事件掉地上了。
static LAST_ACK: Mutex<Option<(String, u128)>> = Mutex::new(None);

/// 关窗行为：沿用旧语义退出，或驻留托盘。
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CloseAction {
    Exit,
    Tray,
}

fn parse(text: &str) -> CloseAction {
    match text.trim() {
        "tray" => CloseAction::Tray,
        _ => CloseAction::Exit,
    }
}

/// 当前偏好：读不到就按旧语义退出。
pub fn current(app: &AppHandle) -> CloseAction {
    paths::data_root(app)
        .and_then(|dir| std::fs::read_to_string(dir.join(PREF_FILE)).ok())
        .map(|text| parse(&text))
        .unwrap_or(CloseAction::Exit)
}

#[tauri::command]
pub fn get_close_action(app: AppHandle) -> String {
    match current(&app) {
        CloseAction::Exit => "exit".to_string(),
        CloseAction::Tray => "tray".to_string(),
    }
}

#[tauri::command]
pub fn set_close_action(app: AppHandle, action: String) -> Result<(), String> {
    let value = match action.as_str() {
        "exit" | "tray" => action.as_str(),
        other => return Err(format!("未知的关闭行为：{other}")),
    };
    let dir = paths::data_root(&app).ok_or_else(|| "无法定位应用数据目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    std::fs::write(dir.join(PREF_FILE), format!("{value}\n"))
        .map_err(|e| format!("写入关闭行为失败：{e}"))
}

fn stamp_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// 批次的输出目录：批次 drained 时由 `after` 回调写进来。
pub fn remember_output(app: &AppHandle, dir: &str) {
    let Some(root) = paths::data_root(app) else {
        return;
    };
    let _ = std::fs::create_dir_all(&root);
    let _ = std::fs::write(root.join(LAST_OUTPUT_FILE), format!("{dir}\n"));
}

/// 最近一次输出目录；没跑过任务就是 None。
pub fn last_output(app: &AppHandle) -> Option<String> {
    let dir = paths::data_root(app)?;
    let text = std::fs::read_to_string(dir.join(LAST_OUTPUT_FILE)).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn window_visible(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

/// 托盘提示文案：驻留托盘时这是唯一能一眼看到队列的地方。
///
/// 三档按「用户下一步要不要动手」排：正在跑就报运行/排队；跑完但有失败就报失败
/// （这是唯一需要回来处理的终态）；都没有才说空闲。
pub fn progress_tooltip(running: usize, queued: usize, failed: usize) -> String {
    if running > 0 || queued > 0 {
        let mut text = String::from("Transmutio ·");
        if running > 0 {
            text.push_str(&format!(" {running} 运行"));
        }
        if queued > 0 {
            if running > 0 {
                text.push_str(" ·");
            }
            text.push_str(&format!(" {queued} 排队"));
        }
        return text;
    }
    if failed > 0 {
        return format!("Transmutio · {failed} 失败");
    }
    "Transmutio · 空闲".to_string()
}

/// 把提示写进系统托盘，同时记进 `TOOLTIP`：读回与设置是同一个值。
pub fn set_tooltip(app: &AppHandle, text: &str) {
    if let Ok(mut guard) = TOOLTIP.lock() {
        if guard.as_str() == text {
            return;
        }
        *guard = text.to_string();
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(text));
    }
}

/// 最近一次设进托盘的提示；还没设过返回空串。
pub fn current_tooltip() -> String {
    TOOLTIP
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

/// 「继续队列」那一项的句柄。`TrayIcon` 只有 `set_menu`、没有 `menu()` getter，
/// 所以建菜单时留一份自己的引用：改 enabled 与读 enabled 都走它，不靠遍历菜单。
static RESUME_ITEM: Mutex<Option<MenuItem<tauri::Wry>>> = Mutex::new(None);

/// 「继续队列」这一项当前是不是可点的：直接读菜单项的真实状态，
/// 不另算一遍暂停值——探针断言「用户能不能点」，不是断言「我们以为能不能点」。
pub fn resume_enabled(_app: &AppHandle) -> bool {
    RESUME_ITEM
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().and_then(|item| item.is_enabled().ok()))
        .unwrap_or(false)
}

/// 暂停态变化后同步第五项：菜单点击与 `set_job_paused` 都走这里，只有一处改状态。
pub fn sync_resume(_app: &AppHandle, paused: bool) {
    if let Ok(guard) = RESUME_ITEM.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_enabled(paused);
        }
    }
}

/// 屏幕外验收模式：探针起包时带 `TRANSMUTIO_NO_FOREGROUND=1`。
/// 这个模式下**不许**弹系统文件对话框、也不许真的拉起资源管理器——两者都会抢前台，
/// 破坏「取证全程不占前台」这条硬约束。事件照发、回执照收，只是把「有没有真的弹出去」
/// 如实写进返回值与回执里，让判据能区分「接线通但刻意没弹」和「接线断了」。
fn headless() -> bool {
    std::env::var("TRANSMUTIO_NO_FOREGROUND").ok().as_deref() == Some("1")
}

/// 托盘动作的唯一实现：菜单点击、`tray_invoke` 命令都调它。
///
/// 返回值是「这件事到底做成了什么」，探针直接断言这些字段，不看菜单里有没有文字。
pub fn run_action(app: &AppHandle, action: &str) -> Result<serde_json::Value, String> {
    match action {
        "show" => {
            crate::focus_main_window(app);
            Ok(serde_json::json!({
                "action": "show",
                "windowVisible": window_visible(app),
            }))
        }
        "new-task" => {
            crate::focus_main_window(app);
            // 前端听这条事件去开文件选择；打不开选择器时它不会回执，探针据此判红。
            // `picker` 为 false 表示屏幕外模式：界面只回执、不弹框。
            let offer = !headless();
            app.emit("tray:new-task", serde_json::json!({ "picker": offer }))
                .map_err(|e| format!("派发 tray:new-task 失败：{e}"))?;
            Ok(serde_json::json!({
                "action": "new-task",
                "windowVisible": window_visible(app),
                "pickerRequested": true,
                "pickerOffered": offer,
            }))
        }
        "open-output" => {
            let dir = last_output(app).ok_or_else(|| "还没有跑过任务，没有输出目录".to_string())?;
            let exists = std::path::Path::new(&dir).is_dir();
            let mut opened = false;
            if !headless() {
                let spec = crate::after::open_folder_command(&dir);
                crate::after::execute(&spec)?;
                opened = true;
            }
            Ok(serde_json::json!({
                "action": "open-output",
                "path": dir,
                "exists": exists,
                "opened": opened,
            }))
        }
        "resume" => {
            // 与 `set_job_paused` 同一条顺序：先落盘（文件是真身），再让调度器跟上。
            // 这个函数是同步的，改内存要走异步运行时，所以只在这里发起、不等待结果；
            // 探针随后读 `get_job_paused` 与文件，两处都必须是「继续跑」。
            let was_paused = crate::queue::read(app);
            crate::queue::write(app, false)?;
            sync_resume(app, false);
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let now = crate::jobs::set_paused(&crate::job_ctx(&handle), false).await;
                let _ = handle.emit("queue:paused", now);
                sync_resume(&handle, now);
                crate::refresh_tooltip(&handle);
            });
            Ok(serde_json::json!({
                "action": "resume",
                "wasPaused": was_paused,
                "requested": true,
            }))
        }
        "quit" => {
            crate::shutdown::quit(app.clone());
            Ok(serde_json::json!({ "action": "quit" }))
        }
        other => Err(format!("未知的托盘动作：{other}")),
    }
}

/// 探针入口：与菜单点击同一条接线。
#[tauri::command]
pub fn tray_invoke(app: AppHandle, action: String) -> Result<serde_json::Value, String> {
    run_action(&app, action.as_str())
}

/// 前端收到托盘事件后的回执（证明「事件真的被界面接住了」）。
///
/// `picker` 记录界面到底有没有把选择器弹出去：`offered` / `suppressed`。
/// 屏幕外验收时后端只发 `picker=false`，界面应当回 `suppressed`——回 `offered`
/// 说明它无视了守卫、真把系统对话框弹出来了。
#[tauri::command]
pub fn ack_tray_event(event: String, picker: Option<String>) -> Result<(), String> {
    let mut guard = LAST_ACK.lock().map_err(|e| e.to_string())?;
    *guard = Some((
        format!(
            "{event}|{}",
            picker.unwrap_or_else(|| "unknown".to_string())
        ),
        stamp_ms(),
    ));
    Ok(())
}

/// 一条命令回答「托盘有没有、菜单几项、偏好是什么、最近输出在哪、有没有回执」
/// ——机侧探针只问这一处。
#[tauri::command]
pub fn tray_state(app: AppHandle) -> serde_json::Value {
    let ack = LAST_ACK
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .map(|(text, at)| {
            let mut parts = text.splitn(2, '|');
            serde_json::json!({
                "event": parts.next().unwrap_or(""),
                "picker": parts.next().unwrap_or("unknown"),
                "at": at,
            })
        });
    serde_json::json!({
        "available": TRAY_READY.load(Ordering::SeqCst),
        "closeAction": get_close_action(app.clone()),
        "portable": paths::is_portable(),
        "dataRoot": paths::data_root(&app).map(|p| p.to_string_lossy().to_string()),
        "menuItems": MENU_ITEMS,
        "lastOutput": last_output(&app),
        "tooltip": current_tooltip(),
        "paused": crate::queue::read(&app),
        "resumeEnabled": resume_enabled(&app),
        "headless": headless(),
        "lastAck": ack,
    })
}

/// 建托盘：菜单五项，左键点图标还原窗口。
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let new_task = MenuItem::with_id(app, "new-task", "新建任务", true, None::<&str>)?;
    let open_output = MenuItem::with_id(app, "open-output", "打开输出目录", true, None::<&str>)?;
    // 初值就跟着数据根里的真身：上次退出时停着的队列，开机后托盘里立刻就能继续。
    let paused_now = crate::queue::read(app);
    let resume = MenuItem::with_id(app, "resume", "继续队列", paused_now, None::<&str>)?;
    if let Ok(mut guard) = RESUME_ITEM.lock() {
        *guard = Some(resume.clone());
    }
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &new_task, &open_output, &resume, &quit])?;
    // 初值就是空闲档：与后续轮询写进去的是同一套文案，不会先显示产品名再跳成状态。
    let idle = progress_tooltip(0, 0, 0);
    if let Ok(mut guard) = TOOLTIP.lock() {
        *guard = idle.clone();
    }
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip(idle)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if MENU_ITEMS.contains(&id) {
                // 菜单点击与探针走同一条路；失败只留痕，不弹错误框（驻留托盘时无人看着）。
                if run_action(app, id).is_err() {
                    crate::shutdown::trace(app, &format!("tray-action-failed {id}"));
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            // 左键抬起：还原并聚焦。右键交给菜单，这里不拦。
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::focus_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    TRAY_READY.store(true, Ordering::SeqCst);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_items_cover_the_five_entries_in_order() {
        assert_eq!(
            MENU_ITEMS,
            ["show", "new-task", "open-output", "resume", "quit"]
        );
    }

    #[test]
    fn close_action_defaults_to_exit() {
        assert_eq!(parse(""), CloseAction::Exit);
        assert_eq!(parse("tray\n"), CloseAction::Tray);
        // 只认 tray：拼错的文本不能被读成驻留
        assert_eq!(parse("Tray"), CloseAction::Exit);
    }

    #[test]
    fn tooltip_tells_queue_state_in_three_tiers() {
        // 正在跑最优先：运行 + 排队两个数都要给
        assert_eq!(progress_tooltip(2, 3, 0), "Transmutio · 2 运行 · 3 排队");
        assert_eq!(progress_tooltip(1, 0, 0), "Transmutio · 1 运行");
        assert_eq!(progress_tooltip(0, 4, 0), "Transmutio · 4 排队");
        // 跑完有失败：这是唯一需要回来处理的终态，压过「空闲」
        assert_eq!(progress_tooltip(0, 0, 2), "Transmutio · 2 失败");
        assert_eq!(progress_tooltip(0, 0, 0), "Transmutio · 空闲");
    }
}
