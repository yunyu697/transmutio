//! 系统剪贴板读写（纯 Rust 一侧，绕开 WebView2 的权限弹窗）。
//!
//! 为什么不在页面里用 `navigator.clipboard`：WebView2 的 `clipboard-read` 默认要权限，
//! 页面发起的读取会被拒或弹授权；授权那一下还会把页面重载，剪贴板内容跟着没了。
//! 结果就是「粘贴路径」这个入口看着有、点了只提示「剪贴板里没有可用的文件路径」。
//! 放到主进程读，既不弹窗也不重载，还顺便让无头探针能断言它真的通了。
//!
//! 只做两件事：读纯文本、写纯文本。列表项本身走前端模块级剪贴板（fileClipboard.ts），
//! 这里只负责跟系统剪贴板对齐，不做格式解析。

use arboard::Clipboard;

/// 读系统剪贴板的纯文本。剪贴板里没有文本（空、图片、只有文件）时返回空串，
/// 不算错误——上层拿空串就能给出「没有可用的文件路径」这句人话。
#[tauri::command]
pub fn clipboard_read_text() -> Result<String, String> {
    let mut board = Clipboard::new().map_err(|e| format!("打不开系统剪贴板：{e}"))?;
    match board.get_text() {
        Ok(text) => Ok(text),
        // 非文本内容：Linux 下会报 ContentNotAvailable，按「没有文本」处理。
        Err(_) => Ok(String::new()),
    }
}

/// 写纯文本到系统剪贴板。失败如实报错，不假装写成功。
#[tauri::command]
pub fn clipboard_write_text(text: String) -> Result<bool, String> {
    let mut board = Clipboard::new().map_err(|e| format!("打不开系统剪贴板：{e}"))?;
    board
        .set_text(text)
        .map_err(|e| format!("写系统剪贴板失败：{e}"))?;
    Ok(true)
}
