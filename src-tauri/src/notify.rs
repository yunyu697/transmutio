//! 批次完成通知：一条系统通知 + 一份可核对的留痕。
//!
//! 为什么留痕而不是「看气泡有没有弹」：系统通知在机侧不可截图、也不可断言
//! （通知区域、免打扰、专注助手都会让它不出现）。所以把判据落在**下发动作**上——
//! 每次尝试都在数据根写一行 JSON（开关状态、结果、输出目录、错误），探针只读这一行。
//! 气泡真的没弹时，同一行里会带 `error`，不会被读成「发过了」。
//!
//! 开关存在数据根下的 `notify-on-done.txt`（一行：`1` / `0`），默认 `0`：
//! 升级上来的用户不该忽然被弹窗。

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

use crate::jobs::BatchStats;
use crate::paths;

const PREF_FILE: &str = "notify-on-done.txt";
const TRACE_FILE: &str = "last-notify.txt";
/// 通知标题固定：托盘与通知里都用产品名，不跟语言切换走。
const TITLE: &str = "Transmutio";

fn read_pref(dir: &std::path::Path) -> bool {
    std::fs::read_to_string(dir.join(PREF_FILE))
        .map(|text| text.trim() == "1")
        .unwrap_or(false)
}

/// 当前开关：读不到按关。
pub fn enabled(app: &AppHandle) -> bool {
    paths::data_root(app)
        .map(|dir| read_pref(&dir))
        .unwrap_or(false)
}

#[tauri::command]
pub fn get_notify_on_done(app: AppHandle) -> bool {
    enabled(&app)
}

#[tauri::command]
pub fn set_notify_on_done(app: AppHandle, enabled: bool) -> Result<(), String> {
    let dir = paths::data_root(&app).ok_or_else(|| "无法定位应用数据目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败：{e}"))?;
    std::fs::write(
        dir.join(PREF_FILE),
        format!("{}\n", if enabled { 1 } else { 0 }),
    )
    .map_err(|e| format!("写入通知开关失败：{e}"))
}

fn stamp_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn write_trace(dir: &std::path::Path, value: &serde_json::Value) {
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(
        dir.join(TRACE_FILE),
        format!("{}\n", serde_json::to_string(value).unwrap_or_default()),
    );
}

/// 通知文案：标题分三档，正文给去向。
///
/// 分档的理由是托盘场景只看得到标题那一行：
///
/// 1. **有失败**——得回来处理，先报失败条数；
/// 2. **有跳过或重试后成功**——都干完了，但不是一次干成的：跳过意味着有文件没生成，
///    重试成功意味着刚才抖过一次。这两种如果和「一次跑通」长得一样，用户会以为一切正常；
/// 3. **全清**——可以走了。
///
/// 逐任务文案留在窗口里，不塞进气泡。返回 `(标题, 正文)`，单测直接断言这两个字符串，
/// 不依赖系统气泡。
fn compose(stats: BatchStats, dir: Option<&str>) -> (String, String) {
    let title = if stats.failed > 0 {
        format!("{TITLE} · {} 个任务失败", stats.failed)
    } else if stats.skipped > 0 || stats.retried > 0 {
        let mut tail = String::new();
        if stats.skipped > 0 {
            tail.push_str(&format!(" · {} 跳过", stats.skipped));
        }
        if stats.retried > 0 {
            tail.push_str(&format!(" · {} 重试后成功", stats.retried));
        }
        format!("{TITLE} · {} 个完成{}", stats.done, tail)
    } else {
        format!("{TITLE} · {} 个任务完成", stats.done)
    };
    let mut body = if stats.failed > 0 {
        format!("{} 完成 / {} 失败", stats.done, stats.failed)
    } else {
        "任务已全部结束".to_string()
    };
    if stats.skipped > 0 {
        body.push_str(&format!("，{} 已跳过", stats.skipped));
    }
    if stats.retried > 0 {
        body.push_str(&format!("，{} 个重试后成功", stats.retried));
    }
    if let Some(d) = dir.filter(|d| !d.is_empty()) {
        body.push_str(&format!("。输出在 {d}"));
    }
    (title, body)
}

/// 批次跑完那一刻调用（与「完成后打开目录 / 关机」同一个点）。
///
/// `dir` 是本批最后一条任务的输出目录；拿不到就写 `null`——不因为「不知道输出在哪」
/// 就把这条通知吞掉。`stats` 是本批统计，决定标题档位。
pub fn batch_finished(app: &AppHandle, dir: Option<&str>, stats: BatchStats) -> serde_json::Value {
    let Some(root) = paths::data_root(app) else {
        return serde_json::json!({ "skipped": "no-data-root" });
    };
    let on = read_pref(&root);
    let (title, body) = compose(stats, dir);
    let mut record = serde_json::json!({
        "at": stamp_ms(),
        "enabled": on,
        "ok": false,
        "dir": dir,
        "title": title,
        "body": body,
        "total": stats.total,
        "done": stats.done,
        "failed": stats.failed,
        "skippedCount": stats.skipped,
        "retriedCount": stats.retried,
        "error": serde_json::Value::Null,
    });
    if !on {
        // 关着也要留一行：探针靠「这一行是不是 enabled=false」判「关时零通知」，
        // 而不是靠「文件不存在」——文件不存在也可能是没跑到这一步。
        record["skipped"] = serde_json::json!("disabled");
        write_trace(&root, &record);
        return record;
    }
    match app
        .notification()
        .builder()
        .title(title.as_str())
        .body(body.as_str())
        .show()
    {
        Ok(()) => record["ok"] = serde_json::json!(true),
        Err(e) => record["error"] = serde_json::json!(e.to_string()),
    }
    write_trace(&root, &record);
    record
}

/// 探针用：一次问清「开关是什么、最近一次下发是什么」。
#[tauri::command]
pub fn notify_state(app: AppHandle) -> serde_json::Value {
    let root = paths::data_root(&app);
    let trace = root
        .as_ref()
        .and_then(|dir| std::fs::read_to_string(dir.join(TRACE_FILE)).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text.trim()).ok());
    serde_json::json!({
        "enabled": enabled(&app),
        "dataRoot": root.map(|p| p.to_string_lossy().to_string()),
        "trace": trace,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("transmutio-notify-{tag}-{}", stamp_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn pref_defaults_to_off_and_reads_one() {
        let dir = temp_root("pref");
        assert!(!read_pref(&dir), "没有偏好文件时必须按关");
        std::fs::write(dir.join(PREF_FILE), "1\n").unwrap();
        assert!(read_pref(&dir));
        std::fs::write(dir.join(PREF_FILE), "0\n").unwrap();
        assert!(!read_pref(&dir));
        // 只认 1：别把任意非空文本读成开
        std::fs::write(dir.join(PREF_FILE), "true\n").unwrap();
        assert!(!read_pref(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn trace_line_is_single_json() {
        let dir = temp_root("trace");
        write_trace(
            &dir,
            &serde_json::json!({"at": 1, "enabled": false, "ok": false}),
        );
        let text = std::fs::read_to_string(dir.join(TRACE_FILE)).unwrap();
        assert_eq!(text.lines().count(), 1, "留痕只写一行，探针按行解析");
        let parsed: serde_json::Value = serde_json::from_str(text.trim()).unwrap();
        assert_eq!(parsed["at"], 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn title_splits_by_failure() {
        let all_ok = BatchStats {
            total: 3,
            done: 3,
            failed: 0,
            skipped: 0,
            retried: 0,
        };
        let (title, body) = compose(all_ok, Some("D:\\out"));
        assert_eq!(title, "Transmutio · 3 个任务完成");
        assert!(
            body.starts_with("任务已全部结束"),
            "全成功不报失败数：{body}"
        );
        assert!(body.contains("D:\\out"));

        let with_fail = BatchStats {
            total: 3,
            done: 2,
            failed: 1,
            skipped: 1,
            retried: 1,
        };
        let (title, body) = compose(with_fail, None);
        assert_eq!(title, "Transmutio · 1 个任务失败");
        assert!(body.contains("2 完成 / 1 失败"), "失败数要写在正文：{body}");
        assert!(body.contains("1 已跳过"), "跳过数不能吞掉：{body}");
        // 失败档里也要交代重试：有失败时用户回来处理，同样需要知道「有一次是重试成的」
        assert!(body.contains("1 个重试后成功"), "重试数不能吞掉：{body}");
        // 没有输出目录时不能说「输出在」——半句话比不说更糟
        assert!(!body.contains("输出在"));
    }

    #[test]
    fn title_splits_skips_and_retries() {
        // 跳过：都结束了，但有文件没生成——与「一次跑通」不是同一件事
        let with_skip = BatchStats {
            total: 3,
            done: 2,
            failed: 0,
            skipped: 1,
            retried: 0,
        };
        let (title, body) = compose(with_skip, None);
        assert_eq!(title, "Transmutio · 2 个完成 · 1 跳过");
        assert!(body.contains("1 已跳过"), "正文要复述跳过数：{body}");
        assert!(!body.contains("重试后成功"), "没重试就别提：{body}");

        // 重试后成功：状态是 done，但它是抖过一次才成的
        let with_retry = BatchStats {
            total: 3,
            done: 2,
            failed: 0,
            skipped: 0,
            retried: 1,
        };
        let (title, body) = compose(with_retry, None);
        assert_eq!(title, "Transmutio · 2 个完成 · 1 重试后成功");
        assert!(body.contains("1 个重试后成功"), "正文要复述重试数：{body}");
        assert!(!body.contains("已跳过"), "没跳过就别提：{body}");

        // 两样都有：一条标题里都写出来，别只报一个
        let both = BatchStats {
            total: 4,
            done: 2,
            failed: 0,
            skipped: 1,
            retried: 1,
        };
        let (title, _) = compose(both, None);
        assert_eq!(title, "Transmutio · 2 个完成 · 1 跳过 · 1 重试后成功");
    }
}
