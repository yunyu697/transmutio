//! 数据根：一处判定，全仓共用。
//!
//! 三种落法，优先级从高到低：
//! 1. `TRANSMUTIO_DATA_DIR` 环境变量（探针要在临时目录起一份干净数据，不碰真实设置）；
//! 2. exe 同目录有 `Transmutio.portable` 标记 → `<exe 目录>\data`（便携模式：设置、任务历史、
//!    工具缓存都跟着程序目录走，换个目录就是另一套数据，与 appData 里的那份互不干扰）；
//! 3. 系统 appData：`%APPDATA%\<identifier>`。
//!
//! 判定用标记文件而不是文件名：`Transmutio GPL_1.11.0_x64-portable.exe` 改个名就失效，
//! 而标记文件跟着解压目录走。标记丢了就安全回落到 appData——宁可多一份数据，
//! 不能把用户的设置弄丢。

use std::path::PathBuf;

use tauri::Manager;

/// 便携标记文件名：与 exe 同目录、内容随意（不读内容，只看存在与否）。
pub const PORTABLE_FLAG: &str = "Transmutio.portable";

/// 数据目录覆盖：探针在临时目录里起一份干净数据时用它。
const DATA_DIR_ENV: &str = "TRANSMUTIO_DATA_DIR";

/// exe 目录下有没有便携标记：有就返回 `<exe 目录>\data`。
fn portable_data_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let hit =
        dir.join(PORTABLE_FLAG).is_file() || dir.join(PORTABLE_FLAG.to_ascii_lowercase()).is_file();
    hit.then(|| dir.join("data"))
}

/// 早于 `AppHandle` 的版本：panic hook 与窗口创建前就要知道数据落哪。
pub fn early_data_root() -> Option<PathBuf> {
    if let Some(v) = std::env::var_os(DATA_DIR_ENV) {
        if !v.is_empty() {
            return Some(PathBuf::from(v));
        }
    }
    if let Some(dir) = portable_data_dir() {
        return Some(dir);
    }
    std::env::var_os("APPDATA")
        .map(|dir| PathBuf::from(dir).join(crate::flavor::Flavor::current().app_identifier()))
}

/// 运行期的数据根：与 `early_data_root` 同一判定，只是 appData 那一步交给 Tauri 解析。
pub fn data_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Some(v) = std::env::var_os(DATA_DIR_ENV) {
        if !v.is_empty() {
            return Some(PathBuf::from(v));
        }
    }
    if let Some(dir) = portable_data_dir() {
        return Some(dir);
    }
    app.path().app_data_dir().ok()
}

/// 当前进程是不是便携模式（数据落在程序目录旁）。
pub fn is_portable() -> bool {
    portable_data_dir().is_some()
}
