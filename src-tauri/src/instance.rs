//! 便携档的单实例：通道按**数据根**抢，不按 app identifier。
//!
//! 为什么不用 `tauri-plugin-single-instance`：它拿 identifier 当命名通道名，而便携 exe 与
//! 安装版是同一个 identifier（同一个二进制，靠 exe 旁的 `Transmutio.portable` 标记切数据根）。
//! 于是两包同机时先起的那个把通道占住，后起的那个**不建窗口、直接消失**——双击没反应。
//! 批 Z 的实机读数：安装版在跑时起便携包，`hwnd=0 / visibleMs=0`，进程表里只剩安装版。
//!
//! 便携档的语义应该是「同一份数据只能有一个实例」，所以这里按 `<数据根>` 派生两样东西：
//! - 命名互斥体 `Local\Transmutio-<hash16(数据根)>`：判定谁先起（进程结束由系统释放）；
//! - 回环端口 + `data\instance.json`：把后起的实例带进来的文件转交给第一个实例并把它叫到前面。
//!
//! 安装档仍走插件（那条路已经验过，且它靠 identifier 天然与便携档分开）。

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 第一实例写在数据根里的握手文件（端口 + pid）。
pub const HELLO_FILE: &str = "instance.json";

/// 数据根 → 互斥体名。大小写不敏感（Windows 路径口径），只取 hash 前 16 位十六进制。
pub fn mutex_name(data_root: &Path) -> String {
    use sha2::{Digest, Sha256};
    let key = data_root.to_string_lossy().to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    let digest = hasher.finalize();
    let short: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    format!("Local\\Transmutio-{short}")
}

/// 抢通道：`true` = 本进程是第一个；`false` = 已有实例在用同一份数据。
///
/// 互斥体句柄故意不关：进程活着就得一直持有，进程退出时系统会释放它。
#[cfg(windows)]
pub fn claim(data_root: &Path) -> bool {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;

    let name = mutex_name(data_root);
    let mut wide: Vec<u16> = name.encode_utf16().collect();
    wide.push(0);
    // SAFETY: 传的是以 0 结尾的 UTF-16 缓冲；第二个参数 null 表示默认安全属性。
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) };
    if handle.is_null() {
        // 建不出来（极罕见）：宁可放行，也不要让便携档起不来。
        return true;
    }
    // SAFETY: 只读最近的错误码，不涉及内存。
    let failed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    !failed
}

#[cfg(not(windows))]
pub fn claim(_data_root: &Path) -> bool {
    true
}

fn hello_path(data_root: &Path) -> PathBuf {
    data_root.join(HELLO_FILE)
}

/// 第一实例：绑回环端口、写握手文件、起线程收「后起实例」转交过来的 argv。
///
/// `on_args` 收到的是**去掉 argv[0] 的参数**；空的也要调一次——那就是「用户又双击了一下，
/// 把窗口叫出来」。
pub fn serve<F>(data_root: PathBuf, on_args: F)
where
    F: Fn(Vec<String>) + Send + 'static,
{
    let listener = match TcpListener::bind(("127.0.0.1", 0)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[instance] 绑定回环端口失败，单实例转交不可用：{e}");
            return;
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            eprintln!("[instance] 读不到监听端口：{e}");
            return;
        }
    };
    // 全新解压首启时数据根目录还没被任何模块建出来：写握手文件前必须先建目录，
    // 否则 std::fs::write 报 NotFound 后留下「端口在听但 instance.json 不存在」的半截实例。
    if let Err(e) = std::fs::create_dir_all(&data_root) {
        eprintln!("[instance] 创建数据根目录失败，单实例转交不可用：{e}");
        return;
    }
    let pid = std::process::id();
    let hello = serde_json::json!({ "pid": pid, "port": port });
    if let Err(e) = std::fs::write(hello_path(&data_root), hello.to_string()) {
        // 写不进握手文件的实例不会被后起的实例找到；宁可本进程不起回环服务，
        // 也不要让后续实例对着无握手的锁空转（它们会走转交失败兜底建窗，不丢文件）。
        eprintln!("[instance] 写握手文件失败，单实例转交不可用：{e}");
        return;
    }
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut body = String::new();
            if stream.read_to_string(&mut body).is_err() {
                continue;
            }
            let args = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| v.get("args").and_then(|a| a.as_array().cloned()))
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item.as_str().map(|s| s.to_string()))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            on_args(args);
            let _ = stream.write_all(b"ok");
        }
    });
}

/// 后起实例：把 argv 递给第一实例。递到了返回 `true`（调用方应当直接退出）。
pub fn forward(data_root: &Path, argv: &[String]) -> bool {
    let raw = match std::fs::read_to_string(hello_path(data_root)) {
        Ok(text) => text,
        Err(_) => return false,
    };
    let port = match serde_json::from_str::<serde_json::Value>(&raw)
        .ok()
        .and_then(|v| v.get("port").and_then(|p| p.as_u64()))
    {
        Some(p) => p as u16,
        None => return false,
    };
    let mut stream = match TcpStream::connect(("127.0.0.1", port)) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let payload = serde_json::json!({ "args": argv });
    if stream.write_all(payload.to_string().as_bytes()).is_err() {
        return false;
    }
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let mut ack = String::new();
    let _ = stream.read_to_string(&mut ack);
    ack.trim() == "ok"
}

/// 次实例等待首实例握手就绪的总预算：正常写盘毫秒级完成，给慢盘/并发启动留余量。
pub const FORWARD_RETRY_BUDGET: Duration = Duration::from_secs(5);

/// 带重试的转交：覆盖「首实例刚抢到互斥锁、instance.json 还没落盘」的毫秒级窗口，
/// 以及读到的陈旧握手文件尚未被首实例覆写的短暂间隙。
pub fn forward_with_retry(data_root: &Path, argv: &[String], budget: Duration) -> bool {
    let start = std::time::Instant::now();
    loop {
        if forward(data_root, argv) {
            return true;
        }
        if start.elapsed() >= budget {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Instant;

    fn unique_temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "transmutio-inst-{tag}-{}-{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn mutex_name_is_stable_and_case_insensitive() {
        let a = mutex_name(Path::new("C:\\Temp\\Portable\\data"));
        let b = mutex_name(Path::new("c:\\temp\\portable\\DATA"));
        assert_eq!(a, b);
        assert!(a.starts_with("Local\\Transmutio-"));
        assert_eq!(a.len(), "Local\\Transmutio-".len() + 16);
    }

    #[test]
    fn mutex_name_differs_per_data_root() {
        let a = mutex_name(Path::new("C:\\A\\data"));
        let b = mutex_name(Path::new("C:\\B\\data"));
        assert_ne!(a, b);
    }

    #[test]
    fn forward_without_hello_fails_quietly() {
        let dir = std::env::temp_dir().join(format!("transmutio-instance-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        assert!(!forward(&dir, &["x".into()]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn serve_writes_hello_in_brand_new_nested_root() {
        let base = unique_temp_dir("fresh");
        // 多层父目录全都不预建：模拟便携包全新解压首启。
        let root = base.join("parent-not-made").join("data");
        assert!(!root.exists());
        let (tx, rx) = mpsc::channel::<Vec<String>>();
        serve(root.clone(), move |args| {
            let _ = tx.send(args);
        });
        let raw = std::fs::read_to_string(hello_path(&root)).expect("首启后握手文件必须已写出");
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            v.get("pid").and_then(|p| p.as_u64()),
            Some(u64::from(std::process::id()))
        );
        let port = v.get("port").and_then(|p| p.as_u64()).unwrap_or(0);
        assert!(port > 0);
        assert!(forward(&root, &["pic-a.png".into()]));
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(3)).ok(),
            Some(vec!["pic-a.png".to_string()])
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn forward_with_retry_waits_for_slow_start() {
        let root = unique_temp_dir("retry");
        let delayed = root.clone();
        let (done_tx, done_rx) = mpsc::channel::<Vec<String>>();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            serve(delayed, move |args| {
                let _ = done_tx.send(args);
            });
        });
        let t0 = Instant::now();
        assert!(forward_with_retry(
            &root,
            &["pic-b.png".into()],
            Duration::from_secs(5)
        ));
        assert!(t0.elapsed() < Duration::from_secs(5));
        assert_eq!(
            done_rx.recv_timeout(Duration::from_secs(3)).ok(),
            Some(vec!["pic-b.png".to_string()])
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn unwritable_root_fails_cleanly_for_fallback() {
        let base = unique_temp_dir("blocked");
        std::fs::create_dir_all(&base).unwrap();
        // 用一个普通文件占住数据根路径：create_dir_all 必失败，模拟权限/磁盘写不进。
        let fake_root = base.join("data-as-file");
        std::fs::write(&fake_root, b"not a directory").unwrap();
        serve(fake_root.clone(), |_| {
            panic!("unwritable root must not serve loopback")
        });
        assert!(!hello_path(&fake_root).exists());
        let t0 = Instant::now();
        assert!(!forward_with_retry(
            &fake_root,
            &["pic-c.png".into()],
            Duration::from_millis(300)
        ));
        assert!(t0.elapsed() < Duration::from_secs(3));
        let _ = std::fs::remove_dir_all(&base);
    }
}
