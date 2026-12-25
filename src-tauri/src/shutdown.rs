//! 关闭链路：退出前先把该落的盘落完，再决定让不让关。
//!
//! 1.9.5 的两个缺口在这里一起补上：
//!   - **P-45 顺序**：关闭时只有几何被显式落盘，任务历史靠 400 ms 合并窗口「等着下一次状态变化」——
//!     进程一退就没有下一次了，窗口内最后那几条状态直接丢。现在固定成「先历史、再几何」，
//!     两步互不影响（前一步失败，后一步照做）。
//!   - **P-44 在跑任务**：以前点关闭直接退，`queued|running` 的任务下次启动被标成「中断」。
//!     现在先拦一次，让用户自己决定「退出并中断」还是「继续跑」。
//!
//! 为什么协调放在这里、而不是留在 `window_geometry`：关闭是一个整体动作，
//! 几何只是其中一步。挂在各自模块里就没有任何地方能保证先后顺序。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

/// 前端确认退出的事件名：带还在跑/排队的任务数。
pub const CLOSE_BLOCKED_EVENT: &str = "app:close-blocked";

/// 用户已在确认弹层里点了「退出并中断」。
#[derive(Default)]
pub struct ShutdownState {
    confirmed: AtomicBool,
}

impl ShutdownState {
    pub fn confirm(&self) {
        self.confirmed.store(true, Ordering::SeqCst);
    }

    pub fn is_confirmed(&self) -> bool {
        self.confirmed.load(Ordering::SeqCst)
    }
}

/// 关闭前的落盘顺序：先任务历史，再窗口几何。
///
/// 抽成纯函数是为了能用单测钉住这两件事——真实关闭只发生一次，机侧没法复现顺序，
/// 而「先后顺序」正是这一条的全部内容。
pub fn close_sequence<H, G>(history: H, geometry: G) -> (bool, bool)
where
    H: FnOnce() -> bool,
    G: FnOnce() -> bool,
{
    let history_ok = history();
    // 历史写失败也必须接着写几何：两件事互不依赖，谁失败都不该连累另一个。
    let geometry_ok = geometry();
    (history_ok, geometry_ok)
}

/// 还在跑 + 还在排队的任务数。
///
/// 拿不到锁时返回 0（= 不拦）：宁可少拦一次，也不能因为一次读锁失败让窗口关不掉。
pub fn pending_jobs(app: &AppHandle) -> usize {
    let Some(state) = app.try_state::<std::sync::Arc<crate::jobs::AppState>>() else {
        return 0;
    };
    let pending = match state.inner.try_lock() {
        Ok(inner) => inner.running + inner.queue.len(),
        Err(_) => 0,
    };
    pending
}

/// 关闭链路的观测记录：写 `%APPDATA%\<id>\shutdown-trace.txt`。
///
/// 为什么不 `eprintln!`：便携包是 GUI 子系统，stderr 没人接。P-46 要判断的正是
/// 「单实例隐藏窗被关时 `RunEvent::ExitRequested` 到底有没有发出来」——这条路径
/// 桌面点不到（隐藏窗没有可见表面），只能靠文件留痕事后判读。
pub fn trace(app: &AppHandle, line: &str) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("shutdown-trace.txt");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(file, "{stamp} {line}");
    }
}

/// `RunEvent` 留痕（P-46 取证用）。
pub fn trace_run_event(app: &AppHandle, event: &tauri::RunEvent) {
    match event {
        tauri::RunEvent::ExitRequested { .. } => trace(app, "run-event ExitRequested"),
        tauri::RunEvent::Exit => trace(app, "run-event Exit"),
        _ => {}
    }
}

/// 挂在 `Builder::on_window_event` 上：拦一次关闭，或放行并落盘。
pub fn handle(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    // 只有主窗代表「退出应用」；其它窗口（单实例插件的隐藏窗等）不在 Tauri 的窗口表里，
    // 也走不到这里，但显式判一次免得以后加窗口时误拦。
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle().clone();
    let pending = pending_jobs(&app);
    let confirmed = app
        .try_state::<ShutdownState>()
        .map(|s| s.is_confirmed())
        .unwrap_or(false);

    if pending > 0 && !confirmed {
        api.prevent_close();
        trace(&app, &format!("close-blocked pending={pending}"));
        // 前端据此弹确认；数不出来时也发（0 表示刚跑完），让弹层自己决定显不显示。
        let _ = app.emit(CLOSE_BLOCKED_EVENT, pending);
        return;
    }

    let (history_ok, geometry_ok) = close_sequence(
        || {
            let state = app.state::<std::sync::Arc<crate::jobs::AppState>>();
            crate::jobs::flush_history_now(state.inner())
        },
        || crate::window_geometry::flush_now(&app),
    );
    // 关闭路径上不弹窗、不打扰：只留一行痕迹，供事后查「为什么这次没记住」。
    trace(
        &app,
        &format!("close-pass pending={pending} history={history_ok} geometry={geometry_ok}"),
    );
}

/// 前端确认「退出并中断」后调用：置位并真的关窗（这次会放行）。
#[tauri::command]
pub fn confirm_exit(app: AppHandle) -> Result<(), String> {
    let state = app
        .try_state::<ShutdownState>()
        .ok_or_else(|| "关闭状态未初始化".to_string())?;
    state.confirm();
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    window.close().map_err(|e| e.to_string())
}

#[cfg(test)]
mod shutdown_tests {
    use super::close_sequence;

    #[test]
    fn history_lands_before_geometry() {
        // 用 Cell 记录而不是两个 &mut Vec：两个闭包要同时借同一份记录，借不到两个可变引用。
        let order = std::cell::RefCell::new(Vec::<&str>::new());
        let (h, g) = close_sequence(
            || {
                order.borrow_mut().push("history");
                true
            },
            || {
                order.borrow_mut().push("geometry");
                true
            },
        );
        assert!(h && g);
        assert_eq!(
            order.borrow().as_slice(),
            ["history", "geometry"],
            "顺序必须是先历史后几何：历史靠合并窗口写，退进程就再没机会补"
        );
    }

    #[test]
    fn geometry_still_runs_when_history_fails() {
        let mut geometry_ran = false;
        let (h, g) = close_sequence(
            || false,
            || {
                geometry_ran = true;
                true
            },
        );
        assert!(!h, "历史失败要如实返回 false");
        assert!(g, "几何不该被历史的失败连累");
        assert!(geometry_ran, "几何那一步必须真的被执行");
    }

    #[test]
    fn history_still_runs_when_geometry_fails() {
        let mut history_ran = false;
        let (h, g) = close_sequence(
            || {
                history_ran = true;
                true
            },
            || false,
        );
        assert!(history_ran, "几何失败也不能让历史没跑");
        assert!(h);
        assert!(!g);
    }
}
