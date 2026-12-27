//! 队列级暂停的唯一真身：数据根下 `queue-paused.txt`（一行 `1` / `0`），默认 `0`。
//!
//! 为什么不在前端的 localStorage：那份属于 WebView 档，同一个 identifier 下便携档与
//! 安装档**共用同一份**，暂停值会跟着跨档、跨版本漂过去，干净 `data\` 首跑也会被旧值卡住
//! （DT-2521 就是这么来的）。暂停是「我让它停下来」的意图，只能存在这个实例自己的数据根里。
//!
//! 与 `close-action.txt` 同模式：一行文本、只认一个值、读不到就按默认。

use std::path::Path;

use tauri::AppHandle;

use crate::paths;

const PREF_FILE: &str = "queue-paused.txt";

/// 只认 `1`：拼错的文本（`true` / `yes`）不能把队列读成暂停。
fn parse(text: &str) -> bool {
    text.trim() == "1"
}

fn read_at(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join(PREF_FILE))
        .map(|text| parse(&text))
        .unwrap_or(false)
}

/// 当前值：读不到就按「继续跑」。
pub fn read(app: &AppHandle) -> bool {
    paths::data_root(app)
        .map(|dir| read_at(&dir))
        .unwrap_or(false)
}

pub fn write(app: &AppHandle, paused: bool) -> Result<(), String> {
    let dir = paths::data_root(app).ok_or_else(|| "无法定位应用数据目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    std::fs::write(
        dir.join(PREF_FILE),
        format!("{}\n", if paused { 1 } else { 0 }),
    )
    .map_err(|e| format!("写入队列暂停失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "transmutio-queue-{tag}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn defaults_to_running_and_reads_only_one() {
        let dir = temp_root("pref");
        assert!(!read_at(&dir), "没有偏好文件时必须按「继续跑」");
        std::fs::write(dir.join(PREF_FILE), "1\n").unwrap();
        assert!(read_at(&dir));
        std::fs::write(dir.join(PREF_FILE), "0\n").unwrap();
        assert!(!read_at(&dir));
        // 只认 1：别把任意非空文本读成暂停
        std::fs::write(dir.join(PREF_FILE), "true\n").unwrap();
        assert!(!read_at(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
