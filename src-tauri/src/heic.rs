//! HEIC 编码（纯 Rust，无外部二进制）。
//!
//! 与 AVIF 一样不走 FFmpeg：内置 FFmpeg 没有 HEIF 静图封装（`-f heif` 不存在），
//! 这里用 heifer（MIT/Apache-2.0，纯 Rust HEVC 编码与 HEIF 封装）直接产出 `.heic`。
//! 约束与 AVIF/EXIF 一致：只写副本、目标已存在则拒绝、失败删除半成品、写完校验容器签名。

use heifer::{EncodeOptions, EncodeSpeed};
use image::DynamicImage;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// 输入白名单：image 只编了 jpeg/png/webp/bmp/tiff，与 AVIF 编码保持一致。
const SUPPORTED: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"];

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeicParams {
    /// 1–100，数值越高越接近原图
    pub quality: u8,
    /// 1–10，越大越快、压缩率越低（映射到编码器四档速度）
    pub speed: u8,
}

impl Default for HeicParams {
    fn default() -> Self {
        Self {
            quality: 70,
            speed: 6,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeicResult {
    pub src: String,
    pub output: Option<String>,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    pub ok: bool,
    pub message: Option<String>,
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

pub fn validate(params: &HeicParams) -> Result<(), String> {
    if !(1..=100).contains(&params.quality) {
        return Err(format!("质量必须在 1–100，收到 {}", params.quality));
    }
    if !(1..=10).contains(&params.speed) {
        return Err(format!("速度必须在 1–10，收到 {}", params.speed));
    }
    Ok(())
}

/// 1–10 的速度档映射到编码器四档：数值越大越快。
fn speed_of(speed: u8) -> EncodeSpeed {
    if speed >= 9 {
        EncodeSpeed::Fastest
    } else if speed >= 7 {
        EncodeSpeed::Fast
    } else if speed >= 4 {
        EncodeSpeed::Medium
    } else {
        EncodeSpeed::Slow
    }
}

/// HEIC 文件头必须是以 `ftyp` 开头的 box，且 major/compatible brand 含 heic/heix/mif1。
pub fn looks_like_heic(bytes: &[u8]) -> bool {
    if bytes.len() < 16 || &bytes[4..8] != b"ftyp" {
        return false;
    }
    let head = &bytes[8..bytes.len().min(28)];
    head.windows(4)
        .any(|w| w == b"heic" || w == b"heix" || w == b"mif1" || w == b"hevc")
}

fn unique_output(dir: &Path, stem: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{stem}.heic"));
    let mut n = 1u32;
    while candidate.exists() {
        candidate = dir.join(format!("{stem} ({n}).heic"));
        n += 1;
    }
    candidate
}

fn convert(image: DynamicImage) -> (Vec<u8>, u32, u32) {
    let rgba = image.to_rgba8();
    let (w, h) = (rgba.width(), rgba.height());
    (rgba.into_raw(), w, h)
}

/// 单张：解码 → HEIC 编码 → 写临时文件 → 校验容器头 → 原子改名。
pub fn encode_one(
    src: &Path,
    dir: &Path,
    params: &HeicParams,
) -> Result<(PathBuf, u32, u32, u64), String> {
    if !SUPPORTED.contains(&ext_of(src).as_str()) {
        return Err(format!(
            "不支持的输入格式 .{}：目前支持 {}",
            ext_of(src),
            SUPPORTED.join(" / ")
        ));
    }
    validate(params)?;
    let image = image::open(src).map_err(|e| format!("解码失败：{e}"))?;
    let (pixels, width, height) = convert(image);
    let options = EncodeOptions::new()
        .with_quality(params.quality)
        .with_speed(speed_of(params.speed));
    let encoded = heifer::encode_rgba8(width, height, &pixels, &options)
        .map_err(|e| format!("HEIC 编码失败：{e}"))?;
    if !looks_like_heic(&encoded) {
        return Err("编码产物不是合法 HEIC 容器（缺少 ftyp/heic 签名）".into());
    }
    let stem = src
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".into());
    let out = unique_output(dir, &stem);
    let tmp = dir.join(format!(
        ".heic-tmp-{}.part",
        out.file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    ));
    std::fs::write(&tmp, &encoded).map_err(|e| format!("写临时文件失败：{e}"))?;
    if out.exists() {
        let _ = std::fs::remove_file(&tmp);
        return Err("输出名已存在，拒绝覆盖".into());
    }
    std::fs::rename(&tmp, &out).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("改名失败：{e}")
    })?;
    let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    Ok((out, width, height, bytes))
}

pub fn encode_batch(
    files: &[String],
    params: &HeicParams,
    output_dir: Option<&Path>,
) -> Vec<HeicResult> {
    files
        .iter()
        .map(|src| {
            let source = Path::new(src);
            let dir = match output_dir {
                Some(d) => d.to_path_buf(),
                None => source.parent().map(|p| p.to_path_buf()).unwrap_or_default(),
            };
            if !dir.is_dir() {
                return HeicResult {
                    src: src.clone(),
                    output: None,
                    width: 0,
                    height: 0,
                    bytes: 0,
                    ok: false,
                    message: Some(format!("输出目录不存在：{}", dir.display())),
                };
            }
            match encode_one(source, &dir, params) {
                Ok((out, width, height, bytes)) => HeicResult {
                    src: src.clone(),
                    output: Some(out.to_string_lossy().to_string()),
                    width,
                    height,
                    bytes,
                    ok: true,
                    message: None,
                },
                Err(e) => HeicResult {
                    src: src.clone(),
                    output: None,
                    width: 0,
                    height: 0,
                    bytes: 0,
                    ok: false,
                    message: Some(e),
                },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("heic-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_png(path: &Path) {
        let img = image::RgbaImage::from_pixel(16, 16, image::Rgba([200, 60, 30, 255]));
        img.save(path).unwrap();
    }

    #[test]
    fn encodes_real_png_to_heic() {
        let dir = temp_dir("ok");
        let src = dir.join("src.png");
        write_png(&src);
        let (out, w, h, bytes) = encode_one(
            &src,
            &dir,
            &HeicParams {
                quality: 70,
                speed: 8,
            },
        )
        .unwrap();
        assert_eq!((w, h), (16, 16));
        assert!(bytes > 16, "产物太小：{bytes}");
        let data = std::fs::read(&out).unwrap();
        assert!(looks_like_heic(&data), "缺少 ftyp/heic 签名");
        let decoded = heifer::decode(&data).unwrap();
        assert_eq!((decoded.width, decoded.height), (16, 16));
        assert!(src.exists(), "源文件必须保留");
    }

    #[test]
    fn rejects_unknown_input_before_work() {
        let dir = temp_dir("ext");
        let src = dir.join("a.mp4");
        std::fs::write(&src, b"x").unwrap();
        let err = encode_one(&src, &dir, &HeicParams::default()).unwrap_err();
        assert!(err.contains("不支持的输入格式"), "{err}");
    }

    #[test]
    fn rejects_quality_out_of_range() {
        let err = validate(&HeicParams {
            quality: 0,
            speed: 6,
        })
        .unwrap_err();
        assert!(err.contains("质量"));
    }

    #[test]
    fn rejects_speed_out_of_range() {
        let err = validate(&HeicParams {
            quality: 70,
            speed: 11,
        })
        .unwrap_err();
        assert!(err.contains("速度"));
    }

    #[test]
    fn unique_name_avoids_existing() {
        let dir = temp_dir("uniq");
        std::fs::write(dir.join("a.heic"), b"x").unwrap();
        assert_eq!(
            unique_output(&dir, "a")
                .file_name()
                .unwrap()
                .to_string_lossy(),
            "a (1).heic"
        );
    }

    #[test]
    fn signature_check_rejects_non_heic() {
        assert!(!looks_like_heic(b"not an heic file at all"));
        assert!(!looks_like_heic(&[
            0, 0, 0, 0, b'f', b't', b'y', b'p', 1, 2, 3, 4, 5, 6, 7, 8
        ]));
    }
}
