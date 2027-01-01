//! 「等效命令」预览：把面板当前参数交给与执行期**同一组** `args::build_*` 生成 argv，
//! 只把真实输入/输出换成占位符，供界面只读展示。
//!
//! 这里绝不手拼 ffmpeg 参数：能预览的方法一定是执行期真的会跑的那条命令；
//! 预览不出来的方法（多图 GIF 两遍调色板、EXIF/AVIF 非 ffmpeg 链路）直接返回 `None`，
//! 由界面隐藏入口——宁可没有，也不给一条对不上的命令。

use serde::Deserialize;
use serde_json::Value;

use crate::args;
use crate::containers;
use crate::jobs::{self, Ctx};
use crate::probe;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSpec {
    pub kind: String,
    #[serde(default)]
    pub input: String,
    #[serde(default)]
    pub inputs: Vec<String>,
    #[serde(default)]
    pub output_dir: String,
    pub params: Value,
}

/// 预览里没有真实文件时的占位符（与界面文案一致）。
const IN_PH: &str = "<输入>";
const OUT_DIR_PH: &str = "<输出目录>";

fn show_input(spec: &PreviewSpec) -> String {
    let raw = if spec.input.trim().is_empty() {
        spec.inputs.first().cloned().unwrap_or_default()
    } else {
        spec.input.clone()
    };
    if raw.trim().is_empty() {
        IN_PH.to_string()
    } else {
        raw
    }
}

/// 输出占位：`<输出目录>/<文件名>.<ext>`；源文件名未知时只用 `<输出>`。
fn show_output(spec: &PreviewSpec, ext: &str) -> String {
    let dir = if spec.output_dir.trim().is_empty() {
        OUT_DIR_PH.to_string()
    } else {
        spec.output_dir.clone()
    };
    let stem = std::path::Path::new(&show_input(spec))
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty() && s != "<输入>")
        .unwrap_or_else(|| "<文件名>".into());
    let sep = if dir.ends_with('\\') || dir.ends_with('/') {
        ""
    } else if cfg!(windows) {
        "\\"
    } else {
        "/"
    };
    format!("{dir}{sep}{stem}.{ext}")
}

/// 一个 argv → 一行可读命令；含空格/引号的参数加双引号。
fn render(argv: &[String]) -> String {
    let mut out = String::from("ffmpeg");
    for arg in argv {
        out.push(' ');
        if arg.is_empty() || arg.contains(' ') || arg.contains('"') || arg.contains('\'') {
            out.push('"');
            out.push_str(&arg.replace('"', "\\\""));
            out.push('"');
        } else {
            out.push_str(arg);
        }
    }
    out
}

fn chain_head(chain: &[String], fallback: &str) -> String {
    chain
        .iter()
        .find(|id| !id.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| fallback.to_string())
}

/// 探测能力未知（预览时可能还没探过）且参数里没指定编码器时，按 codec 给软件默认值。
fn default_video_encoder(codec: &str) -> &'static str {
    match codec {
        "hevc" => "libx265",
        "av1" => "libsvtav1",
        "vp9" => "libvpx-vp9",
        "vp8" => "libvpx",
        "mpeg4" => "mpeg4",
        _ => "libx264",
    }
}

/// 生成预览命令。`Ok(None)` = 该方法没有可直接预览的 ffmpeg 命令。
pub async fn preview(ctx: &Ctx, spec: &PreviewSpec) -> Result<Option<String>, String> {
    let (probe_bin, caps, allow_gpl) = {
        let state = &ctx.state;
        let tools = state.tools.lock().await.clone();
        let inner = state.inner.lock().await;
        (
            tools
                .as_ref()
                .and_then(|t| t.ffprobe.as_ref())
                .map(|p| p.path.clone()),
            inner.caps.clone(),
            inner.allow_gpl,
        )
    };
    let ext = jobs::kind_ext(&spec.kind, &spec.params);
    let input = show_input(spec);
    let output = show_output(spec, &ext);

    let text = match spec.kind.as_str() {
        "video-mp4" => {
            let mut p: args::VideoParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            // 「保持原始」码率、水印与烧录字幕都依赖真实源文件；取得到就照执行期填进去。
            if let Some(bin) = probe_bin.as_deref() {
                let need_probe = args::wants_source_rate(&p.rate_mode)
                    || args::wants_source_rate(&p.audio_rate_mode)
                    || p.watermark.enabled
                    || (p.subtitle.enabled && args::subtitle_mode(&p.subtitle) == "hard");
                if need_probe && input != IN_PH {
                    let info = probe::probe_media(bin, &input).await;
                    if args::wants_source_rate(&p.rate_mode) {
                        p.source_video_kbps =
                            info.video_bitrate.map(|b| (b / 1000) as u32).unwrap_or(0);
                    }
                    if args::wants_source_rate(&p.audio_rate_mode) {
                        p.source_audio_kbps =
                            info.audio_bitrate.map(|b| (b / 1000) as u32).unwrap_or(0);
                    }
                    if let (Some(w), Some(h)) = (info.width, info.height) {
                        if w > 0 && h > 0 {
                            if p.watermark.enabled {
                                let (bw, bh) = args::video_base_dims(&p, w, h);
                                p.watermark.base_width = bw;
                                p.watermark.base_height = bh;
                                if args::watermark_mode_of(&p.watermark) != "text" {
                                    let wm = probe::probe_media(bin, &p.watermark.path).await;
                                    p.watermark.wm_width = wm.width.unwrap_or(0);
                                    p.watermark.wm_height = wm.height.unwrap_or(0);
                                }
                            }
                            if p.subtitle.enabled && args::subtitle_mode(&p.subtitle) == "hard" {
                                p.subtitle.base_height = args::video_base_dims(&p, w, h).1;
                            }
                        }
                    }
                }
            }
            let codec = if p.codec.is_empty() { "h264" } else { &p.codec };
            let chain = jobs::encoder_chain(caps.as_ref(), codec, &p.encoder, allow_gpl);
            let encoder = chain_head(&chain, default_video_encoder(codec));
            let usable_audio: Vec<String> = caps
                .as_ref()
                .map(|c| {
                    c.audio_encoders
                        .iter()
                        .filter(|e| e.compiled && e.allowed && e.available)
                        .map(|e| e.id.clone())
                        .collect()
                })
                .unwrap_or_default();
            let container_audio =
                containers::pick_container_audio_encoder(&p.container, "", &usable_audio);
            let accel = if p.hw_decode {
                jobs::best_decode_accel(caps.as_ref())
            } else {
                None
            };
            args::validate_subtitle_burn(&p.subtitle, true)?;
            let argv = args::build_video(
                &encoder,
                &input,
                &output,
                &p,
                container_audio,
                accel.as_deref(),
            )?;
            render(&argv)
        }
        "audio-mp3" | "audio-aac" => {
            let mut p: args::AudioParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            if args::wants_source_rate(&p.rate_mode) && input != IN_PH {
                if let Some(bin) = probe_bin.as_deref() {
                    let info = probe::probe_media(bin, &input).await;
                    p.source_kbps = info.audio_bitrate.map(|b| (b / 1000) as u32).unwrap_or(0);
                }
            }
            let wanted = args::audio_encoder_for(&p.format);
            render(&args::build_audio(wanted, &input, &output, &p))
        }
        "audio-merge" | "audio-mix" | "audio-trim" => {
            let inputs: Vec<String> = if spec.inputs.is_empty() {
                vec![input.clone()]
            } else {
                spec.inputs.clone()
            };
            let mut base_sample_rate = 0u32;
            let mut base_channels = 0u32;
            let mut source_kbps = 0u32;
            if let Some(bin) = probe_bin.as_deref() {
                if inputs.first().map(|p| p != IN_PH).unwrap_or(false) {
                    let info = probe::probe_media(bin, &inputs[0]).await;
                    base_sample_rate = info.sample_rate.unwrap_or(0);
                    base_channels = info.channels.unwrap_or(0);
                    source_kbps = info.audio_bitrate.map(|b| (b / 1000) as u32).unwrap_or(0);
                }
            }
            let format = spec
                .params
                .get("format")
                .and_then(Value::as_str)
                .unwrap_or("mp3");
            let encoder = args::audio_encoder_for(format);
            let built = if spec.kind == "audio-trim" {
                let mut p: args::AudioTrimParams =
                    serde_json::from_value(spec.params.clone()).unwrap_or_default();
                p.source_kbps = source_kbps;
                args::build_audio_trim(&input, &output, &p, encoder)?
            } else {
                let mut p: args::AudioMergeParams =
                    serde_json::from_value(spec.params.clone()).unwrap_or_default();
                p.base_sample_rate = base_sample_rate;
                p.base_channels = base_channels;
                p.source_kbps = source_kbps;
                if spec.kind == "audio-mix" {
                    args::build_audio_mix(&inputs, &output, &p, encoder)?
                } else {
                    args::build_audio_merge(&inputs, &output, &p, encoder)?
                }
            };
            render(&built)
        }
        "video-merge" => {
            let p: args::MergeParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            let inputs: Vec<String> = if spec.inputs.is_empty() {
                vec![input.clone()]
            } else {
                spec.inputs.clone()
            };
            let copy_mode = p.mode == "copy";
            if copy_mode {
                // 直接拼接：concat 清单是执行期临时写的，预览里用占位名。
                let list = if spec.output_dir.trim().is_empty() {
                    "<临时清单.txt>".to_string()
                } else {
                    format!(
                        "{}{}.txt",
                        spec.output_dir,
                        if cfg!(windows) { "\\" } else { "/" }
                    )
                };
                render(&args::build_concat_copy(&list, &output))
            } else {
                // 统一转码：先逐段转码再拼接，真实执行就是这两条（按输入个数展开）。
                let mut heights: Option<(u32, u32)> = None;
                if let Some(bin) = probe_bin.as_deref() {
                    if inputs.first().map(|p| p != IN_PH).unwrap_or(false) {
                        let info = probe::probe_media(bin, &inputs[0]).await;
                        if let (Some(_), Some(h)) = (info.width, info.height) {
                            let fps = info.fps.map(|f| f.round() as u32);
                            heights = Some((h, fps.unwrap_or(30)));
                        }
                    }
                }
                let target_h = match p.resolution.as_str() {
                    "" | "source" => heights.map(|(h, _)| h),
                    other => other.parse::<u32>().ok().or(heights.map(|(h, _)| h)),
                };
                let target_fps = match p.fps.as_str() {
                    "" | "source" => heights.map(|(_, f)| f),
                    other => other.parse::<u32>().ok(),
                };
                let codec = if p.codec.is_empty() { "h264" } else { &p.codec };
                let chain = jobs::encoder_chain(caps.as_ref(), codec, "auto", allow_gpl);
                let encoder = chain_head(&chain, default_video_encoder(codec));
                let total = inputs.len().max(2);
                let first = &inputs[0];
                let seg_dir = if spec.output_dir.trim().is_empty() {
                    "<临时目录>".to_string()
                } else {
                    spec.output_dir.clone()
                };
                let seg = format!(
                    "{}{}.ff-seg-1.mp4",
                    seg_dir,
                    if cfg!(windows) { "\\" } else { "/" }
                );
                let line1 = render(&args::build_merge_segment(
                    &encoder, first, &seg, &p, target_h, target_fps,
                ));
                format!(
                    "# 第 1/{total} 段（每段一条，参数相同）\n{line1}\n\n# 全部段转好后拼接\n{}",
                    render(&args::build_concat_copy("<临时清单.txt>", &output))
                )
            }
        }
        "video-mux" => {
            let p: args::MuxParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            let audio = spec
                .inputs
                .get(1)
                .cloned()
                .or_else(|| spec.inputs.first().cloned())
                .unwrap_or_else(|| "<音频输入>".into());
            render(&args::build_mux(&input, &audio, &output, &p, None))
        }
        "video-gif" => {
            let p: args::GifParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            render(&args::build_gif(&input, &output, &p))
        }
        "video-split" => {
            let p = jobs::split_params(&spec.params);
            let encoder = jobs::pick_sequence_encoder(caps.as_ref());
            render(&args::build_split(&input, &output, &p, &encoder))
        }
        "video-frames" => {
            let p: args::FramesParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            let dir = if spec.output_dir.trim().is_empty() {
                OUT_DIR_PH.to_string()
            } else {
                spec.output_dir.clone()
            };
            let sep = if cfg!(windows) { "\\" } else { "/" };
            let pattern = format!("{dir}{sep}<文件名>-%04d.{}", p.format);
            render(&args::build_video_frames(&input, &pattern, &p))
        }
        "image" | "image-compress" => {
            let mut p: args::ImageParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            if p.watermark.enabled && input != IN_PH {
                if let Some(bin) = probe_bin.as_deref() {
                    let info = probe::probe_media(bin, &input).await;
                    if let (Some(w), Some(h)) = (info.width, info.height) {
                        if w > 0 && h > 0 {
                            let (bw, bh) = args::image_base_dims(&p, &input, w, h);
                            p.watermark.base_width = bw;
                            p.watermark.base_height = bh;
                            if args::watermark_mode_of(&p.watermark) != "text" {
                                let wm = probe::probe_media(bin, &p.watermark.path).await;
                                p.watermark.wm_width = wm.width.unwrap_or(0);
                                p.watermark.wm_height = wm.height.unwrap_or(0);
                            }
                        }
                    }
                }
            }
            let argv = args::build_image(&input, &output, &p)?;
            render(&argv)
        }
        "image-collage" => {
            let p: args::CollageParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            let inputs: Vec<String> = if spec.inputs.is_empty() {
                vec![input.clone()]
            } else {
                spec.inputs.clone()
            };
            match args::build_collage(&inputs, &output, &p) {
                Ok(argv) => render(&argv),
                // 拼图还没选够图时，给出可读原因而不是空白。
                Err(message) => return Ok(Some(format!("# {message}"))),
            }
        }
        "image-seq-video" => {
            let mut p: args::SeqParams =
                serde_json::from_value(spec.params.clone()).unwrap_or_default();
            if p.encoder.trim().is_empty() || p.encoder == "auto" {
                p.encoder = jobs::pick_sequence_encoder(caps.as_ref());
            }
            let inputs: Vec<String> = if spec.inputs.is_empty() {
                vec![input.clone()]
            } else {
                spec.inputs.clone()
            };
            let (pattern, start, count) = args::validate_sequence(&inputs)?;
            let mut dims: Vec<(u32, u32)> = Vec::new();
            if let Some(bin) = probe_bin.as_deref() {
                for item in &inputs {
                    let info = probe::probe_media(bin, item).await;
                    if let (Some(w), Some(h)) = (info.width, info.height) {
                        if w > 0 && h > 0 {
                            dims.push((w, h));
                        }
                    }
                }
            }
            let target = if dims.len() == inputs.len() {
                args::seq_target_size(&p, &dims)?
            } else {
                None
            };
            let argv = args::build_seq_video(&pattern, &output, &p, target, count, start);
            render(&argv)
        }
        // 多图 GIF（两遍调色板）、EXIF 写入、AVIF 编码不走这条路，界面不显示入口。
        _ => return Ok(None),
    };
    Ok(Some(text))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jobs::AppState;
    use std::sync::Arc;

    fn ctx() -> Ctx {
        Ctx::silent(Arc::new(AppState::default()))
    }

    /// 夹具路径从本机临时目录派生：写死 `C:\…` 在 Linux 上会被当成「一个带反斜杠的
    /// 文件名」，`file_stem` 与分隔符都对不上，测试就只在本机能过。
    fn spec(kind: &str, params: Value) -> PreviewSpec {
        let root = std::env::temp_dir().join("tm-preview-fixture");
        PreviewSpec {
            kind: kind.into(),
            input: root.join("a.wav").to_string_lossy().into_owned(),
            inputs: vec![],
            output_dir: root.join("out").to_string_lossy().into_owned(),
            params,
        }
    }

    #[tokio::test]
    async fn audio_preview_uses_the_same_builder_as_execution() {
        let s = spec(
            "audio-mp3",
            serde_json::json!({ "format": "mp3", "bitrateKbps": 192 }),
        );
        let cmd = preview(&ctx(), &s).await.unwrap().unwrap();
        assert!(cmd.starts_with("ffmpeg "), "{cmd}");
        assert!(cmd.contains("libmp3lame"), "{cmd}");
        assert!(cmd.contains(&s.input), "{cmd}");
        // 输出按 kind 的扩展名落位，不是硬编码字符串；分隔符由 std::path 决定
        let expect = std::path::Path::new(&s.output_dir).join("a.mp3");
        assert!(cmd.contains(&*expect.to_string_lossy()), "{cmd}");
    }

    #[tokio::test]
    async fn video_preview_falls_back_to_placeholder_without_input() {
        let mut s = spec(
            "video-mp4",
            serde_json::json!({ "codec": "h264", "container": "mp4" }),
        );
        s.input = String::new();
        s.output_dir = String::new();
        let cmd = preview(&ctx(), &s).await.unwrap().unwrap();
        assert!(cmd.contains("<输入>"), "{cmd}");
        assert!(cmd.contains("libx264"), "{cmd}");
        assert!(cmd.contains("<输出目录>"), "{cmd}");
    }

    #[tokio::test]
    async fn kinds_without_ffmpeg_pipeline_have_no_preview() {
        for kind in ["image-gif", "image-exif", "image-avif", "image-heic"] {
            assert!(
                preview(&ctx(), &spec(kind, serde_json::json!({})))
                    .await
                    .unwrap()
                    .is_none(),
                "{kind} 不该有等价命令"
            );
        }
    }

    #[tokio::test]
    async fn collage_with_too_few_images_returns_readable_reason() {
        let cmd = preview(&ctx(), &spec("image-collage", serde_json::json!({})))
            .await
            .unwrap()
            .unwrap();
        assert!(cmd.starts_with("# "), "{cmd}");
    }
}
