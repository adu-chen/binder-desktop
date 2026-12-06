//! 地图规格（spec v2）解析与校验。
//!
//! 规格同时兼容旧 `geoMap` 字段（`scope`/`highlight`/`markers`/`themeColor` 等），
//! 新增数据驱动字段（`values`/`colorScale`/`breaks`/`routes`/`scaleBar` 等）。
//! 本模块只做纯数据校验，不访问文件系统与网络。

use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;

use crate::ipc::IpcError;

/// 底图分辨率档位。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resolution {
    R110,
    R50,
    R10,
}

impl Resolution {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::R110 => "110m",
            Self::R50 => "50m",
            Self::R10 => "10m",
        }
    }
}

/// 预置视口（经度、纬度边界）。中国专题图不在此列：无自服务合规路径，见 REQ-AG-025。
pub fn scope_bounds(scope: &str) -> Option<[f64; 4]> {
    let bounds = match scope.trim().to_ascii_lowercase().as_str() {
        "world" | "全球" => [-180.0, 180.0, -58.0, 82.0],
        "asia" | "亚洲" => [42.0, 152.0, -12.0, 62.0],
        "europe" | "欧洲" => [-14.0, 48.0, 34.0, 72.0],
        "north_america" | "北美" => [-168.0, -50.0, 10.0, 74.0],
        "south_america" | "南美" => [-86.0, -32.0, -56.0, 14.0],
        "africa" | "非洲" => [-22.0, 56.0, -38.0, 38.0],
        "oceania" | "大洋洲" => [108.0, 180.0, -48.0, 5.0],
        _ => return None,
    };
    Some(bounds)
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MarkerSpec {
    pub name: String,
    pub lon: f64,
    pub lat: f64,
    pub value: Option<f64>,
    pub color: Option<String>,
    pub size: Option<f64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RouteSpec {
    /// 起点与终点均为 `[lon, lat]`。
    pub from: Option<[f64; 2]>,
    pub to: Option<[f64; 2]>,
    pub color: Option<String>,
    pub width: Option<f64>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MapSpec {
    pub scope: Option<String>,
    pub bbox: Option<[f64; 4]>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub resolution: Option<String>,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub values: BTreeMap<String, f64>,
    pub color_scale: Option<Vec<String>>,
    pub breaks: Option<Vec<f64>>,
    pub no_data_color: Option<String>,
    pub highlight: Option<Value>,
    pub highlight_color: Option<String>,
    pub markers: Vec<MarkerSpec>,
    pub routes: Vec<RouteSpec>,
    pub labels: Option<bool>,
    pub graticule: Option<bool>,
    pub legend: Option<bool>,
    pub scale_bar: Option<bool>,
    pub north_arrow: Option<bool>,
    /// 交互模式：额外产出可内联到 HTML 的自包含片段（tooltip/缩放/图例筛选）。
    pub interactive: Option<bool>,
    pub theme_color: Option<String>,
    pub land_color: Option<String>,
    pub ocean_color: Option<String>,
    pub border_color: Option<String>,
}

impl MapSpec {
    /// 从动作参数解析规格：允许直接传字段，也允许 `{ "spec": { ... } }` 包装。
    pub fn parse(params: &Value) -> Result<Self, IpcError> {
        let raw = params
            .get("spec")
            .filter(|value| value.is_object())
            .unwrap_or(params);
        let spec: Self = serde_json::from_value(raw.clone()).map_err(|error| {
            IpcError::new(
                "AG_MAP_SPEC_INVALID",
                &format!("地图规格无法解析：{error}"),
                false,
                false,
            )
        })?;
        spec.validate()?;
        Ok(spec)
    }

    fn validate(&self) -> Result<(), IpcError> {
        let scope = self
            .scope
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("world");
        if scope.eq_ignore_ascii_case("china") || scope.contains("中国") {
            return Err(IpcError::new(
                "AG_MAP_COMPLIANCE_REQUIRED",
                "中国专题地图未内置：编辑标准地图或使用未审图边界对外发布不合规。请改用世界/区域图，或在取得授权底图与审图号后由产品适配器启用。",
                false,
                false,
            ));
        }
        if self.bbox.is_some() && scope_bounds(scope).is_none() {
            // bbox 可自定视口；scope 缺失时按 world 处理，不阻断。
        } else if scope_bounds(scope).is_none() {
            return Err(IpcError::new(
                "AG_MAP_SCOPE_UNKNOWN",
                &format!(
                    "未知地图视口「{scope}」，可用：world / asia / europe / north_america / south_america / africa / oceania"
                ),
                false,
                false,
            ));
        }
        if let Some([min_lon, max_lon, min_lat, max_lat]) = self.bbox {
            let valid = min_lon < max_lon
                && min_lat < max_lat
                && (-180.0..=180.0).contains(&min_lon)
                && (-180.0..=180.0).contains(&max_lon)
                && (-90.0..=90.0).contains(&min_lat)
                && (-90.0..=90.0).contains(&max_lat);
            if !valid {
                return Err(IpcError::new(
                    "AG_MAP_BBOX_INVALID",
                    "bbox 必须为 [minLon, maxLon, minLat, maxLat]，且经度在 ±180、纬度在 ±90 内",
                    false,
                    false,
                ));
            }
        }
        if let Some(breaks) = &self.breaks {
            if breaks.windows(2).any(|pair| pair[0] >= pair[1]) {
                return Err(IpcError::new(
                    "AG_MAP_BREAKS_INVALID",
                    "breaks 必须严格递增",
                    false,
                    false,
                ));
            }
        }
        for (key, value) in &self.values {
            if !value.is_finite() {
                return Err(IpcError::new(
                    "AG_MAP_VALUE_INVALID",
                    &format!("values.{key} 必须是有限数值"),
                    false,
                    false,
                ));
            }
        }
        for marker in &self.markers {
            if !(-180.0..=180.0).contains(&marker.lon) || !(-90.0..=90.0).contains(&marker.lat) {
                return Err(IpcError::new(
                    "AG_MAP_MARKER_INVALID",
                    &format!("marker「{}」经纬度越界", marker.name),
                    false,
                    false,
                ));
            }
        }
        for route in &self.routes {
            if route.from.is_none() || route.to.is_none() {
                return Err(IpcError::new(
                    "AG_MAP_ROUTE_INVALID",
                    "routes 每项必须同时提供 from 与 to（[lon, lat]）",
                    false,
                    false,
                ));
            }
        }
        Ok(())
    }

    pub fn width(&self) -> u32 {
        self.width.unwrap_or(960).clamp(320, 2_048)
    }

    pub fn height(&self) -> u32 {
        self.height.unwrap_or(540).clamp(200, 1_400)
    }

    pub fn scope_name(&self) -> &str {
        self.scope
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("world")
    }

    pub fn bounds(&self) -> [f64; 4] {
        if let Some(bbox) = self.bbox {
            return bbox;
        }
        scope_bounds(self.scope_name()).unwrap_or([-180.0, 180.0, -58.0, 82.0])
    }

    /// 解析分辨率：显式指定优先；否则按视口宽度自动选择。
    pub fn resolution(&self) -> Resolution {
        match self
            .resolution
            .as_deref()
            .map(str::trim)
            .map(|value| value.to_ascii_lowercase())
            .as_deref()
        {
            Some("110m") => Resolution::R110,
            Some("50m") => Resolution::R50,
            Some("10m") => Resolution::R10,
            _ => {
                let [min_lon, max_lon, _, _] = self.bounds();
                let span = (max_lon - min_lon).abs();
                if span > 120.0 {
                    Resolution::R110
                } else if span > 30.0 {
                    Resolution::R50
                } else {
                    Resolution::R10
                }
            }
        }
    }

    pub fn title_text(&self) -> Option<&str> {
        self.title.as_deref().map(str::trim).filter(|value| !value.is_empty())
    }

    pub fn subtitle_text(&self) -> Option<&str> {
        self.subtitle.as_deref().map(str::trim).filter(|value| !value.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // covers: BR-AG-DATA-021
    #[test]
    fn parses_legacy_and_data_driven_fields() {
        let spec = MapSpec::parse(&json!({
            "scope": "world",
            "title": "全球分布",
            "highlight": ["CN", "US"],
            "markers": [{"name": "上海", "lon": 121.47, "lat": 31.23}],
            "values": {"China": 12.5, "United States of America": 8.2}
        }))
        .unwrap();
        assert_eq!(spec.width(), 960);
        assert_eq!(spec.scope_name(), "world");
        assert_eq!(spec.values.len(), 2);
        assert_eq!(spec.markers.len(), 1);
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn rejects_china_scope_with_compliance_reason() {
        let error = MapSpec::parse(&json!({ "scope": "china" })).unwrap_err();
        assert_eq!(error.code, "AG_MAP_COMPLIANCE_REQUIRED");
        assert!(error.message.contains("审图"));
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn auto_resolution_follows_viewport_span() {
        let world = MapSpec::parse(&json!({ "scope": "world" })).unwrap();
        assert_eq!(world.resolution(), Resolution::R110);
        let europe = MapSpec::parse(&json!({ "scope": "europe" })).unwrap();
        assert_eq!(europe.resolution(), Resolution::R50);
        let local = MapSpec::parse(&json!({ "bbox": [116.0, 122.0, 30.0, 36.0] })).unwrap();
        assert_eq!(local.resolution(), Resolution::R10);
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn rejects_invalid_bbox_and_unsorted_breaks() {
        assert_eq!(
            MapSpec::parse(&json!({ "bbox": [180.0, -180.0, 10.0, 20.0] }))
                .unwrap_err()
                .code,
            "AG_MAP_BBOX_INVALID"
        );
        assert_eq!(
            MapSpec::parse(&json!({ "values": {"A": 1.0}, "breaks": [2.0, 1.0] }))
                .unwrap_err()
                .code,
            "AG_MAP_BREAKS_INVALID"
        );
    }
}
