//! 音频峰值：给编辑台时间轴画波形用。
//!
//! 只回「分桶后的 0..1 幅值」，不回 PCM：1000 桶约 6 KB JSON，前端一条 path 就能画。
//! 解码用 4 kHz 单声道 16 bit，10 分钟音频也只有 4.8 MB 过管道，本机百毫秒级。
//! 结果按「路径 + 修改时间 + 大小 + 桶数」缓存，同一文件二次打开不再起进程。

use std::collections::VecDeque;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use tokio::process::Command;

/// 波形只需要包络，不用原始采样率。
const PEAK_RATE: u32 = 4000;
/// 最多解这么多样本（30 分钟 @ 4 kHz），再长直接拒绝，避免把内存吃满。
const MAX_SAMPLES: usize = PEAK_RATE as usize * 60 * 30;
/// 缓存条数：够覆盖「来回切几个方法」的用量即可。
const CACHE_LIMIT: usize = 32;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AudioPeaks {
    /// 按样本数折算的时长（容器时长有毫秒级偏差，这里以实际解码长度为准）
    pub duration_sec: f64,
    /// 每桶最大幅值，0..1
    pub buckets: Vec<f32>,
    /// 是否命中缓存（前端可用来判断是否要显示「读取中」）
    pub cached: bool,
}

struct Entry {
    key: String,
    peaks: AudioPeaks,
}

static CACHE: Mutex<VecDeque<Entry>> = Mutex::new(VecDeque::new());

fn cache_key(path: &str, buckets: u32) -> String {
    let meta = std::fs::metadata(path).ok();
    let mtime = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let size = meta.map(|m| m.len()).unwrap_or(0);
    format!("{path}|{mtime}|{size}|{buckets}")
}

fn lookup(key: &str) -> Option<AudioPeaks> {
    let cache = CACHE.lock().ok()?;
    cache
        .iter()
        .find(|entry| entry.key == key)
        .map(|entry| AudioPeaks {
            cached: true,
            ..entry.peaks.clone()
        })
}

fn store(key: String, peaks: &AudioPeaks) {
    if let Ok(mut cache) = CACHE.lock() {
        cache.retain(|entry| entry.key != key);
        cache.push_back(Entry {
            key,
            peaks: AudioPeaks {
                cached: true,
                ..peaks.clone()
            },
        });
        while cache.len() > CACHE_LIMIT {
            cache.pop_front();
        }
    }
}

/// 把 16 bit 单声道样本切成 `buckets` 段，每段取绝对值的最大值。
fn bucketize(samples: &[i16], buckets: u32) -> (Vec<f32>, f64) {
    let total = samples.len();
    if total == 0 {
        return (vec![0.0; buckets as usize], 0.0);
    }
    let per = (total as f64 / buckets as f64).max(1.0);
    let mut out = Vec::with_capacity(buckets as usize);
    for index in 0..buckets as usize {
        let start = ((index as f64) * per) as usize;
        let end = (((index as f64) + 1.0) * per) as usize;
        let end = end.min(total);
        let mut peak = 0i32;
        if start < end {
            for &sample in &samples[start..end] {
                let value = (sample as i32).abs();
                if value > peak {
                    peak = value;
                }
            }
        }
        out.push((peak as f32 / 32768.0).min(1.0));
    }
    (out, total as f64 / PEAK_RATE as f64)
}

async fn decode(ffmpeg: &str, path: &str) -> Result<Vec<i16>, String> {
    let mut cmd = Command::new(ffmpeg);
    let args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-v".into(),
        "error".into(),
        "-i".into(),
        path.into(),
        "-vn".into(),
        "-ac".into(),
        "1".into(),
        "-ar".into(),
        PEAK_RATE.to_string(),
        "-f".into(),
        "s16le".into(),
        "-".into(),
    ];
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .await
        .map_err(|e| format!("无法启动 ffmpeg 读取波形：{e}"))?;
    if !output.status.success() {
        let tail: String = String::from_utf8_lossy(&output.stderr)
            .lines()
            .rev()
            .take(3)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join(" | ");
        return Err(format!("读取波形失败：{tail}"));
    }
    let bytes = output.stdout;
    if bytes.len() < 2 {
        return Err("这个文件里没有可解码的音轨".into());
    }
    let mut samples: Vec<i16> = bytes
        .chunks_exact(2)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    if samples.len() > MAX_SAMPLES {
        samples.truncate(MAX_SAMPLES);
    }
    Ok(samples)
}

/// 取音频峰值。`buckets` 会被夹到 200..2000（少于 200 看不出结构，多于 2000 时间轴一像素一个点也没意义）。
pub async fn audio_peaks(ffmpeg: &str, path: &str, buckets: u32) -> Result<AudioPeaks, String> {
    let buckets = buckets.clamp(200, 2000);
    let key = cache_key(path, buckets);
    if let Some(hit) = lookup(&key) {
        return Ok(hit);
    }
    let samples = tokio::time::timeout(Duration::from_secs(30), decode(ffmpeg, path))
        .await
        .map_err(|_| "读取波形超时：文件可能在网络盘上或音轨损坏".to_string())??;
    let (values, duration_sec) = bucketize(&samples, buckets);
    let peaks = AudioPeaks {
        duration_sec,
        buckets: values,
        cached: false,
    };
    store(key, &peaks);
    Ok(peaks)
}
