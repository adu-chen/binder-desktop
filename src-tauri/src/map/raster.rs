//! SVG → PNG 光栅化（resvg + tiny-skia）。
//!
//! 使用系统字体（macOS PingFang / Windows 微软雅黑 / Linux Noto 等）渲染中文标签；
//! 全程离线，不访问网络。

use crate::ipc::IpcError;

/// 把 SVG 渲染为 PNG 字节；`scale` 建议 2.0（2x 高清）。
pub fn to_png(svg: &str, width: u32, height: u32, scale: f32) -> Result<Vec<u8>, IpcError> {
    if width == 0 || height == 0 {
        return Err(IpcError::new(
            "AG_MAP_SIZE_INVALID",
            "地图尺寸必须大于 0",
            false,
            false,
        ));
    }
    let mut options = resvg::usvg::Options::default();
    options.font_family = "PingFang SC".to_string();
    options.fontdb_mut().load_system_fonts();
    let tree = resvg::usvg::Tree::from_str(svg, &options).map_err(|error| {
        IpcError::new(
            "AG_MAP_SVG_INVALID",
            &format!("地图 SVG 解析失败：{error}"),
            false,
            false,
        )
    })?;
    let pixel_width = (width as f32 * scale).round().max(1.0) as u32;
    let pixel_height = (height as f32 * scale).round().max(1.0) as u32;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(pixel_width, pixel_height).ok_or_else(|| {
        IpcError::new(
            "AG_MAP_RASTER_FAILED",
            &format!("无法创建 {pixel_width}x{pixel_height} 画布"),
            false,
            false,
        )
    })?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    pixmap.encode_png().map_err(|error| {
        IpcError::new(
            "AG_MAP_RENDER_FAILED",
            &format!("地图 PNG 编码失败：{error}"),
            false,
            false,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-021
    #[test]
    fn rasterizes_svg_to_png_magic_bytes() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#0F4761"/><text x="8" y="20" font-size="12" fill="#FFFFFF">地图</text></svg>"##;
        let png = to_png(svg, 120, 80, 2.0).unwrap();
        assert_eq!(&png[..8], &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        assert!(png.len() > 200);
    }
}
