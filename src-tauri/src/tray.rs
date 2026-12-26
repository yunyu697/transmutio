//! 托盘常驻：托盘图标 + 菜单，以及「关窗是退出还是驻留」这条偏好。
//!
//! 偏好存在数据根下的 `close-action.txt`（一行：`exit` / `tray`），默认 `exit`——
//! 与 1.10.x 一致：升级上来的用户不会突然发现程序没关掉。
//!
//! 托盘只在 Windows / macOS / Linux 桌面构建里创建；创建失败不拦启动，
//! 只是 `tray_state().available` 会是 false，由探针把这条接线判红。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;

use crate::paths;

const PREF_FILE: &str = "close-action.txt";

/// 托盘真建起来了没有：探针据此判「接线通」，不靠看通知区域。
static TRAY_READY: AtomicBool = AtomicBool::new(false);

/// 关窗行为：沿用旧语义退出，或驻留托盘。
#[derive(Clone, Copy, PartialEq, Eq)]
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

/// 一条命令回答「托盘有没有、偏好是什么、数据落在哪」——机侧探针只问这一处。
#[tauri::command]
pub fn tray_state(app: AppHandle) -> serde_json::Value {
    serde_json::json!({
        "available": TRAY_READY.load(Ordering::SeqCst),
        "closeAction": get_close_action(app.clone()),
        "portable": paths::is_portable(),
        "dataRoot": paths::data_root(&app).map(|p| p.to_string_lossy().to_string()),
    })
}

/// 建托盘：菜单两项（显示主窗口 / 退出），左键点图标还原窗口。
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Transmutio")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => crate::focus_main_window(app),
            "quit" => crate::shutdown::quit(app.clone()),
            _ => {}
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
