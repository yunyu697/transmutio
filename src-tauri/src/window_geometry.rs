//! 窗口尺寸与位置的记忆。
//!
//! 与 `window_chrome`（标题栏与底色）分开：这里只管矩形，文件是 `window-geometry.txt`。
//!
//! - 启动前：`preset_window_config` 把上次的矩形写进窗口配置，第一次出现就是上次的大小，
//!   不会先闪一下 1400×880 再跳（与底色走的是同一条「创建前改配置」的路）。
//! - 运行中：`Resized` / `Moved` 只更新内存里的矩形（拖拽时高频触发，不能每次写盘），
//!   距上次落盘超过 1.5s 顺手补一次；关闭窗口时再写一次——这样强杀进程也最多丢 1.5s 内的调整。
//! - 启动后：`ensure_on_screen` 校验矩形是否还与某台显示器相交；拔掉副屏后不再回到看不见的地方。
//!
//! 尺寸按**逻辑像素**存（与 `tauri.conf.json` 的 `width` / `height` 同单位），物理像素只在
//! 跨显示器可见性判断里用。若存物理像素，1.5 倍缩放的机器每启动一次窗口就长大 50%。

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, WebviewWindow, WindowEvent};

/// 与 `tauri.conf.json` 的 `minWidth` / `minHeight` 对齐：比这更小的记录一律不认。
const MIN_WIDTH: u32 = 900;
const MIN_HEIGHT: u32 = 600;
/// 上限挡脏数据（远大于任何真实屏幕，只用来拒绝垃圾值）。
const MAX_SIDE: u32 = 20_000;
/// 两次自动落盘之间的最小间隔。
const AUTOSAVE_GAP: Duration = Duration::from_millis(1500);
/// 判定「还看得见」所需的最少相交面积（物理像素）：露出窄边不算，得能拖回来。
const VISIBLE_MIN_W: u32 = 160;
const VISIBLE_MIN_H: u32 = 80;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Geometry {
    /// 逻辑像素
    pub width: u32,
    pub height: u32,
    /// 逻辑像素坐标（左上角）
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
}

impl Geometry {
    fn is_sane(&self) -> bool {
        (MIN_WIDTH..=MAX_SIDE).contains(&self.width)
            && (MIN_HEIGHT..=MAX_SIDE).contains(&self.height)
            && self.x.abs() <= MAX_SIDE as i32
            && self.y.abs() <= MAX_SIDE as i32
    }
}

/// 文本格式（一行一个数，便于人工查看与手改）：宽 / 高 / x / y / 最大化(0|1)。
pub fn encode(geometry: &Geometry) -> String {
    format!(
        "{}\n{}\n{}\n{}\n{}\n",
        geometry.width,
        geometry.height,
        geometry.x,
        geometry.y,
        if geometry.maximized { 1 } else { 0 }
    )
}

/// 解析失败（缺行、非数字、越界）一律返回 `None`，调用方退回默认窗口。
pub fn decode(text: &str) -> Option<Geometry> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let width = lines.next()?.parse::<u32>().ok()?;
    let height = lines.next()?.parse::<u32>().ok()?;
    let x = lines.next()?.parse::<i32>().ok()?;
    let y = lines.next()?.parse::<i32>().ok()?;
    let maximized = match lines.next()? {
        "1" => true,
        "0" => false,
        _ => return None,
    };
    let geometry = Geometry {
        width,
        height,
        x,
        y,
        maximized,
    };
    geometry.is_sane().then_some(geometry)
}

/// 启动前套用上次矩形：直接改窗口配置，窗口第一次出现就是上次的尺寸与位置。
pub fn preset_window_config<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    let Some(geometry) = read(geometry_path_early()) else {
        return;
    };
    let Some(window) = context.config_mut().app.windows.first_mut() else {
        return;
    };
    apply_to_config(window, &geometry);
}

/// 把一份记录写进窗口配置。独立成纯函数是为了能在单测里直接断言字段——
/// 这段逻辑发生在窗口创建之前，机侧看不到（看见时窗口已经按它建好了）。
pub fn apply_to_config(
    window: &mut tauri::utils::config::WindowConfig,
    geometry: &Geometry,
) -> bool {
    window.width = f64::from(geometry.width);
    window.height = f64::from(geometry.height);
    window.x = Some(f64::from(geometry.x));
    window.y = Some(f64::from(geometry.y));
    // 给了坐标就不能再让系统居中，否则两套口径打架（center 会盖掉 x/y）。
    window.center = false;
    window.maximized = geometry.maximized;
    true
}

/// 显示器矩形（物理像素），与窗口矩形同一坐标系。
#[derive(Debug, Clone, Copy)]
pub struct ScreenRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// 窗口矩形 (x, y, w, h) 是否还落在某块屏幕上一块能抓住的区域里。
/// 只露出窄边不算：那种位置用户既看不全也用鼠标拖不回来。
pub fn intersects_any(rect: (i32, i32, u32, u32), screens: &[ScreenRect]) -> bool {
    let (left, top, width, height) = rect;
    let right = left.saturating_add(width as i32);
    let bottom = top.saturating_add(height as i32);
    screens.iter().any(|screen| {
        let sx = screen.x;
        let sy = screen.y;
        let ex = sx.saturating_add(screen.width as i32);
        let ey = sy.saturating_add(screen.height as i32);
        let overlap_w = (right.min(ex) - left.max(sx)).max(0) as u32;
        let overlap_h = (bottom.min(ey) - top.max(sy)).max(0) as u32;
        overlap_w >= VISIBLE_MIN_W && overlap_h >= VISIBLE_MIN_H
    })
}

/// 窗口创建后接管：校验可见性 + 注册事件，返回本次启动套用的矩形（供探针断言）。
pub fn install(app: &tauri::AppHandle) -> Option<Geometry> {
    let window = app.get_webview_window("main")?;
    ensure_on_screen(&window);
    fit_into_monitor(&window);
    let applied = current_rect(&window);

    let slot = std::sync::Arc::new(Mutex::new(Tracker {
        last: applied,
        saved_at: Instant::now(),
    }));
    let path = geometry_path(app);
    // 关闭那一刻要用的东西（slot + 路径）交给 app state：
    // 关闭协调在 `shutdown` 模块里统一做，几何模块不再单独挂 CloseRequested。
    app.manage(GeometrySlot {
        slot: slot.clone(),
        path: path.clone(),
    });
    let slot_for_event = slot.clone();
    let window_for_event = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
            remember(&window_for_event, &slot_for_event, &path);
        }
        _ => {}
    });
    applied
}

/// 关闭时几何落盘要用的槽位；由 `install` 注册进 app state，`flush_now` 取用。
pub struct GeometrySlot {
    slot: std::sync::Arc<Mutex<Tracker>>,
    path: Option<PathBuf>,
}

/// 关闭链路调用：把当前矩形落盘一次。返回是否拿到窗口与槽位（写盘失败仍是 `true`，
/// 因为写盘本身不阻塞关闭，只是这一次没记住）。
pub fn flush_now(app: &tauri::AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let Some(state) = app.try_state::<GeometrySlot>() else {
        return false;
    };
    flush(&window, &state.slot, &state.path);
    true
}

#[derive(Debug)]
struct Tracker {
    /// 最后一次**非最大化、非最小化**时的矩形
    last: Option<Geometry>,
    saved_at: Instant,
}

fn remember(window: &WebviewWindow, slot: &Mutex<Tracker>, path: &Option<PathBuf>) {
    let Some(rect) = current_rect(window) else {
        return;
    };
    let should_flush = {
        let Ok(mut tracker) = slot.lock() else {
            return;
        };
        tracker.last = Some(rect);
        if tracker.saved_at.elapsed() >= AUTOSAVE_GAP {
            tracker.saved_at = Instant::now();
            true
        } else {
            false
        }
    };
    if should_flush {
        write(path, &rect);
    }
}

fn flush(window: &WebviewWindow, slot: &Mutex<Tracker>, path: &Option<PathBuf>) {
    let rect = {
        let Ok(mut tracker) = slot.lock() else {
            return;
        };
        // 关闭时仍在最大化：`current_rect` 给的是最大化后的尺寸，用户下次想回到的却是还原尺寸，
        // 所以最大化状态下只更新「是否最大化」，矩形沿用拖动过程中记下的那一份。
        match current_rect(window) {
            Some(rect) => {
                tracker.last = Some(rect);
                rect
            }
            None => match tracker.last {
                Some(mut last) => {
                    last.maximized = window.is_maximized().unwrap_or(false);
                    last
                }
                None => return,
            },
        }
    };
    write(path, &rect);
}

/// 取当前矩形（逻辑像素）；最大化 / 最小化时返回 `None`——那两种状态下拿到的尺寸不是用户要的尺寸。
fn current_rect(window: &WebviewWindow) -> Option<Geometry> {
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return None;
    }
    let scale = window_scale(window);
    let size = window.outer_size().ok()?.to_logical::<f64>(scale);
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    let geometry = Geometry {
        // 小屏高缩放下 1600 物理只有 800 逻辑，比 `minWidth` 还窄；夹到下限，
        // 否则这种机器永远记不住尺寸（每次都被 is_sane 拒掉）。
        width: (size.width.round() as u32).max(MIN_WIDTH),
        height: (size.height.round() as u32).max(MIN_HEIGHT),
        x: position.x.round() as i32,
        y: position.y.round() as i32,
        maximized: false,
    };
    geometry.is_sane().then_some(geometry)
}

/// 窗口所在显示器的缩放比。
///
/// 先问显示器（`current_monitor().scale_factor()`）：tao 这里走 `MonitorFromWindow(MONITOR_DEFAULTTONEAREST)`，
/// 窗口被摆到屏幕之外也能拿到最近那块屏的真实 DPI。再退到 Win32 `GetDpiForWindow`，最后才用
/// `scale_factor()`——本机 200% 缩放下，后两者对「还没显示 / 已在屏幕外」的窗口都会回落成 1.0，
/// 拿它换算等于把物理像素当逻辑像素写进配置，下次启动窗口直接大一倍（`probe64` 实测到过）。
fn window_scale(window: &WebviewWindow) -> f64 {
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        if scale > 0.5 {
            return scale;
        }
    }
    #[cfg(windows)]
    {
        use std::os::raw::c_void;

        use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;

        if let Ok(hwnd) = window.hwnd() {
            let dpi = unsafe { GetDpiForWindow(hwnd.0 as *mut c_void) };
            if dpi > 0 {
                return f64::from(dpi) / 96.0;
            }
        }
    }
    window.scale_factor().unwrap_or(1.0)
}

/// 记录下的尺寸比当前这块屏还大时夹回屏内（换了更小的屏、或早期记录口径不对）。
/// 不夹的话窗口一启动就铺到屏外，用户只能靠窗口几何兜底重新居中。
fn fit_into_monitor(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let scale = monitor.scale_factor();
    let area = monitor.size().to_logical::<f64>(scale);
    let Ok(current) = window.outer_size() else {
        return;
    };
    let current = current.to_logical::<f64>(scale);
    if current.width <= area.width && current.height <= area.height {
        return;
    }
    let _ = window.set_size(tauri::LogicalSize::new(
        current.width.min(area.width),
        current.height.min(area.height),
    ));
}

/// 矩形是否还落在某台显示器上（至少露出一块能抓住的标题栏区域）。
fn ensure_on_screen(window: &WebviewWindow) {
    let (Ok(monitors), Ok(position), Ok(size)) = (
        window.available_monitors(),
        window.outer_position(),
        window.outer_size(),
    ) else {
        return;
    };
    if monitors.is_empty() {
        return;
    }
    let screens: Vec<ScreenRect> = monitors
        .iter()
        .map(|monitor| {
            let origin = monitor.position();
            let extent = monitor.size();
            ScreenRect {
                x: origin.x,
                y: origin.y,
                width: extent.width,
                height: extent.height,
            }
        })
        .collect();
    if !intersects_any((position.x, position.y, size.width, size.height), &screens) {
        let _ = window.center();
    }
}

fn geometry_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("window-geometry.txt"))
}

/// 早于 `AppHandle` 的路径：Windows 的配置目录就是 `%APPDATA%\<identifier>`（与底色同一条路）。
fn geometry_path_early() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|dir| {
        PathBuf::from(dir)
            .join(crate::flavor::Flavor::current().app_identifier())
            .join("window-geometry.txt")
    })
}

fn read(path: Option<PathBuf>) -> Option<Geometry> {
    let text = std::fs::read_to_string(path?).ok()?;
    decode(&text)
}

/// 落盘失败不影响运行：下次关闭还会再写一遍。
fn write(path: &Option<PathBuf>, geometry: &Geometry) {
    let Some(path) = path else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("txt.tmp");
    if std::fs::write(&tmp, encode(geometry)).is_ok() {
        // rename 覆盖同盘已存在文件：Windows 上 Rust 走 MOVEFILE_REPLACE_EXISTING，
        // 这样读到的永远是完整内容，不会撞上写了一半的文件。
        let _ = std::fs::rename(&tmp, path);
    }
}

#[cfg(test)]
mod geometry_tests {
    use super::{apply_to_config, decode, encode, intersects_any, Geometry, ScreenRect};

    fn base() -> Geometry {
        Geometry {
            width: 1400,
            height: 880,
            x: -1200,
            y: 240,
            maximized: false,
        }
    }

    #[test]
    fn roundtrip_keeps_every_field() {
        let mut geometry = base();
        geometry.maximized = true;
        assert_eq!(decode(&encode(&geometry)), Some(geometry));
    }

    #[test]
    fn negative_coordinates_survive() {
        // 副屏在主屏左边时 x 是负数，这是最常见的一份记录，不能被当成脏数据丢掉。
        let geometry = base();
        let decoded = decode(&encode(&geometry)).expect("应当解析成功");
        assert_eq!((decoded.x, decoded.y), (-1200, 240));
    }

    #[test]
    fn below_min_size_is_rejected() {
        let mut geometry = base();
        geometry.width = 899;
        assert_eq!(decode(&encode(&geometry)), None);
        geometry.width = 1400;
        geometry.height = 599;
        assert_eq!(decode(&encode(&geometry)), None);
    }

    #[test]
    fn garbage_lines_are_rejected() {
        assert_eq!(decode(""), None);
        assert_eq!(decode("1400\n880\n0\n0"), None, "缺最大化行");
        assert_eq!(decode("1400\n宽\n0\n0\n0"), None, "非数字");
        assert_eq!(decode("1400\n880\n0\n0\n2"), None, "最大化只认 0/1");
        assert_eq!(decode("999999\n880\n0\n0\n0"), None, "超上限");
    }

    #[test]
    fn blank_lines_are_tolerated() {
        assert_eq!(decode("\n1400\n880\n-1200\n240\n0\n\n"), Some(base()));
    }

    #[test]
    fn config_gets_every_field_overwritten() {
        // 这条链路发生在窗口创建之前，机侧观察不到；字段是否真的写进去只能在这一层钉住。
        let mut config = tauri::utils::config::WindowConfig {
            width: 1400.0,
            height: 880.0,
            center: true,
            maximized: false,
            ..Default::default()
        };
        let mut geometry = base();
        geometry.maximized = true;
        assert!(apply_to_config(&mut config, &geometry));
        assert_eq!((config.width, config.height), (1400.0, 880.0));
        assert_eq!((config.x, config.y), (Some(-1200.0), Some(240.0)));
        assert!(!config.center, "有坐标就不能再让系统居中");
        assert!(config.maximized);

        let mut small = base();
        small.width = 1000;
        small.height = 640;
        apply_to_config(&mut config, &small);
        assert_eq!((config.width, config.height), (1000.0, 640.0));
    }

    #[test]
    fn visible_needs_a_grabbable_patch() {
        let primary = ScreenRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let left_screen = ScreenRect {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };
        // 完全在主屏内
        assert!(intersects_any((100, 100, 1400, 880), &[primary]));
        // 副屏在左边时，负坐标是正常位置
        assert!(intersects_any(
            (-1800, 100, 1400, 880),
            &[primary, left_screen]
        ));
        // 摆到屏幕外（探针把窗口挪到 -8000）
        assert!(!intersects_any((-8000, -8000, 1400, 880), &[primary]));
        // 只露出 100px 宽的窄条：抓不住，当成不可见
        assert!(!intersects_any((-1300, 100, 1400, 880), &[primary]));
        // 拔掉副屏之后，原来落在副屏上的窗口就没地方待了
        assert!(!intersects_any((-1800, 100, 1400, 880), &[primary]));
    }
}
