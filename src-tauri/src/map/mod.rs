//! 内置离线地图引擎（REQ-AG-025 / BR-AG-DATA-021）。
//!
//! - 纯 Rust 渲染：Natural Earth TopoJSON → Natural Earth 投影 → SVG → PNG@2x（resvg）。
//! - 运行期零网络、不读取文档正文；资产由调用方写入工作区受控目录。
//! - 中国省级行政边界**不内置**（无自服务合规路径），`scope=china` 直接 fail-closed。

pub mod color;
pub mod data;
pub mod interactive;
pub mod projection;
pub mod raster;
pub mod render;
pub mod spec;

use sha2::{Digest, Sha256};

use crate::ipc::IpcError;

/// 一次渲染的完整产物。
#[derive(Debug)]
pub struct RenderedMap {
    pub svg: String,
    pub png: Vec<u8>,
    /// 交互模式下的自包含 HTML 片段（M3）。
    pub html: Option<String>,
    pub width: u32,
    pub height: u32,
    pub legend: Vec<color::LegendEntry>,
    pub warnings: Vec<String>,
}

/**
 * @GOV
 * codes:    BR-AG-DATA-021-RB-AG-AG-MAP-001
 * type:     RB
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-DATA-021
 * boundary: in=MapSpecJsonAndOfflineNaturalEarthAssets | out=RenderedSvgAndPngBytesWithLegendWarnings | effect=memory | does_not=fetch_network_mutate_workspace_or_render_china_boundaries
 */
/// 渲染入口：校验规格 → 选择离线底图 → 合成 SVG → 光栅化为 PNG@2x。
pub fn render(params: &serde_json::Value) -> Result<RenderedMap, IpcError> {
    let started_at = std::time::Instant::now();
    let scope_raw = params
        .get("scope")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    let spec = match spec::MapSpec::parse(params) {
        Ok(s) => s,
        Err(err) => {
            if crate::ag::dev_log::track_a_enabled() {
                let compliance_status = if scope_raw.eq_ignore_ascii_case("china")
                    || err.code.contains("CHINA")
                {
                    "blocked_unapproved_china"
                } else {
                    "spec_invalid"
                };
                crate::ag::dev_log::emit(
                    "AG_VISUAL",
                    "WARN",
                    None,
                    None,
                    None,
                    "map.render_lifecycle",
                    &format!("scope={scope_raw} compliance={compliance_status} err={}", err.code),
                    None,
                    Some(serde_json::json!({
                        "mapScope": scope_raw,
                        "mapComplianceStatus": compliance_status,
                        "errorCode": err.code,
                        "ok": false,
                    })),
                );
            }
            return Err(err);
        }
    };
    let width = spec.width();
    let height = spec.height();
    let countries = data::countries(spec.resolution());
    let output = render::build(&spec, countries)?;
    let png = raster::to_png(&output.svg, width, height, 2.0)?;
    let caption = spec
        .title_text()
        .map(|title| format!("{title} · 底图：Natural Earth（公共领域）"));
    let interactive = spec.interactive.unwrap_or(false);
    let html = if interactive {
        Some(interactive::wrap(&output.svg, caption.as_deref()))
    } else {
        None
    };
    if crate::ag::dev_log::track_a_enabled() {
        let render_ms = started_at.elapsed().as_millis() as u64;
        crate::ag::dev_log::emit_v2(
            "AG_VISUAL",
            "INFO",
            None,
            None,
            None,
            "map.render_lifecycle",
            &format!(
                "scope={scope_raw} interactive={interactive} png_bytes={} ms={render_ms}",
                png.len()
            ),
            None,
            Some(serde_json::json!({
                "mapScope": scope_raw,
                "interactive": interactive,
                "mapComplianceStatus": "public_domain",
                "renderMs": render_ms,
                "assetBytes": png.len(),
                "ok": true,
            })),
            crate::ag::dev_log::EmitExtras {
                duration_ms: Some(render_ms),
                ..Default::default()
            },
        );
    }
    Ok(RenderedMap {
        html,
        svg: output.svg,
        png,
        width,
        height,
        legend: output.legend,
        warnings: output.warnings,
    })
}

/// 以 PNG 内容哈希命名资产（同图复用，不覆盖既有文件）。
pub fn asset_rel_path(png: &[u8]) -> (String, String) {
    let digest = format!("{:x}", Sha256::digest(png));
    let stem = &digest[..16];
    (
        format!(".binder/assets/maps/map-{stem}.png"),
        format!(".binder/assets/maps/map-{stem}.svg"),
    )
}

/// 把渲染结果写入工作区受控目录；同哈希已存在时直接复用（不覆写既有文件）。
/// 返回 `(png_rel, svg_rel)`。
pub fn persist_assets(
    ws_root: &std::path::Path,
    rendered: &RenderedMap,
) -> Result<(String, String, Option<String>), IpcError> {
    let (png_rel, svg_rel) = asset_rel_path(&rendered.png);
    let html_rel = rendered.html.as_ref().map(|html| html_asset_rel_path(html));
    let png_abs = crate::workspace::resolve_in_workspace(ws_root, &png_rel)?;
    if png_abs.exists() {
        if let (Some(html), Some(html_rel)) = (rendered.html.as_ref(), html_rel.as_ref()) {
            let html_abs = crate::workspace::resolve_in_workspace(ws_root, html_rel)?;
            if !html_abs.exists() {
                std::fs::write(&html_abs, html.as_bytes()).map_err(|error| {
                    IpcError::new(
                        "WS_WRITE_FAILED",
                        &format!("写入交互地图失败：{error}"),
                        true,
                        false,
                    )
                })?;
            }
        }
        return Ok((png_rel, svg_rel, html_rel));
    }
    if let Some(parent) = png_abs.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            IpcError::new(
                "WS_WRITE_FAILED",
                &format!("创建地图资产目录失败：{error}"),
                true,
                false,
            )
        })?;
    }
    std::fs::write(&png_abs, &rendered.png).map_err(|error| {
        IpcError::new(
            "WS_WRITE_FAILED",
            &format!("写入地图资产失败：{error}"),
            true,
            false,
        )
    })?;
    let svg_abs = crate::workspace::resolve_in_workspace(ws_root, &svg_rel)?;
    std::fs::write(&svg_abs, rendered.svg.as_bytes()).map_err(|error| {
        IpcError::new(
            "WS_WRITE_FAILED",
            &format!("写入地图 SVG 失败：{error}"),
            true,
            false,
        )
    })?;
    if let (Some(html), Some(html_rel)) = (rendered.html.as_ref(), html_rel.as_ref()) {
        let html_abs = crate::workspace::resolve_in_workspace(ws_root, html_rel)?;
        std::fs::write(&html_abs, html.as_bytes()).map_err(|error| {
            IpcError::new(
                "WS_WRITE_FAILED",
                &format!("写入交互地图失败：{error}"),
                true,
                false,
            )
        })?;
    }
    Ok((png_rel, svg_rel, html_rel))
}

/// 交互片段以内容哈希命名（`.html`）。
pub fn html_asset_rel_path(html: &str) -> String {
    let digest = format!("{:x}", Sha256::digest(html.as_bytes()));
    format!(".binder/assets/maps/map-{}.html", &digest[..16])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // covers: BR-AG-DATA-021
    #[test]
    fn renders_end_to_end_and_names_asset_by_content_hash() {
        let rendered = render(&json!({
            "scope": "europe",
            "title": "欧洲示例",
            "values": {"Germany": 4.0, "France": 3.0, "Italy": 2.0}
        }))
        .unwrap();
        assert_eq!((rendered.width, rendered.height), (960, 540));
        assert_eq!(rendered.png[1..4], [b'P', b'N', b'G']);
        assert!(rendered.legend.len() >= 2);
        let (png_path, svg_path) = asset_rel_path(&rendered.png);
        assert!(png_path.starts_with(".binder/assets/maps/map-"));
        assert!(png_path.ends_with(".png"));
        assert!(svg_path.ends_with(".svg"));
        // 同内容同哈希，不同内容不同哈希。
        let (again, _) = asset_rel_path(&rendered.png);
        assert_eq!(png_path, again);
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn interactive_mode_emits_html_fragment_and_persists_it() {
        let rendered = render(&json!({
            "scope": "europe",
            "title": "交互欧洲",
            "interactive": true,
            "values": {"Germany": 3.0, "France": 2.0}
        }))
        .unwrap();
        let html = rendered.html.as_ref().expect("interactive 应产出 HTML 片段");
        assert!(html.contains("<script>"));
        assert!(html.contains("data-map-act"));
        let root = std::env::temp_dir().join(format!(
            "binder-map-interactive-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let (_, _, html_rel) = persist_assets(&root, &rendered).unwrap();
        let html_rel = html_rel.expect("应写入 html 资产");
        assert!(html_rel.starts_with(".binder/assets/maps/"));
        assert!(root.join(&html_rel).exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn persists_png_and_svg_under_workspace_assets_and_reuses_cache() {
        let root = std::env::temp_dir().join(format!(
            "binder-map-asset-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let rendered = render(&json!({
            "scope": "world",
            "title": "缓存测试",
            "values": {"China": 1.0, "Japan": 2.0}
        }))
        .unwrap();
        let (png_rel, svg_rel, html_rel) = persist_assets(&root, &rendered).unwrap();
        assert!(html_rel.is_none());
        let png_abs = root.join(&png_rel);
        let svg_abs = root.join(&svg_rel);
        assert!(png_abs.exists());
        assert!(svg_abs.exists());
        let first_len = std::fs::metadata(&png_abs).unwrap().len();
        // 第二次同内容命中缓存，不覆写、不重复写入。
        let (again_png, _, _) = persist_assets(&root, &rendered).unwrap();
        assert_eq!(again_png, png_rel);
        assert_eq!(std::fs::metadata(&png_abs).unwrap().len(), first_len);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn china_scope_fails_closed_with_compliance_reason() {
        let error = render(&json!({ "scope": "china" })).unwrap_err();
        assert_eq!(error.code, "AG_MAP_COMPLIANCE_REQUIRED");
    }
}
