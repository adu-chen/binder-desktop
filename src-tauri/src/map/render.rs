//! SVG 合成：海陆与国界、分级设色、气泡、路线、图例、比例尺、指北针与标签。
//!
//! 只输出纯 SVG 字符串，不访问文件系统与网络；光栅化在 `raster` 模块完成。

use std::collections::BTreeMap;

use crate::ipc::IpcError;

use super::color::{self, LegendEntry};
use super::data::Country;
use super::projection::Projection;
use super::spec::{MapSpec, MarkerSpec};

#[derive(Debug)]
pub struct RenderOutput {
    pub svg: String,
    pub legend: Vec<LegendEntry>,
    pub warnings: Vec<String>,
}

const FONT_STACK: &str = "PingFang SC, Noto Sans SC, Microsoft YaHei, Helvetica, Arial, sans-serif";

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// 常见 ISO-2 / 中文名 → ISO 3166-1 numeric（Natural Earth 的 `id`）。
fn alias_to_numeric(key: &str) -> Option<&'static str> {
    let normalized = key.trim().to_ascii_lowercase();
    let value = match normalized.as_str() {
        "cn" | "china" | "中国" => "156",
        "us" | "usa" | "united states" | "united states of america" | "美国" => "840",
        "gb" | "uk" | "united kingdom" | "英国" => "826",
        "fr" | "france" | "法国" => "250",
        "de" | "germany" | "德国" => "276",
        "jp" | "japan" | "日本" => "392",
        "kr" | "south korea" | "korea" | "韩国" => "410",
        "in" | "india" | "印度" => "356",
        "ru" | "russia" | "俄罗斯" => "643",
        "br" | "brazil" | "巴西" => "076",
        "au" | "australia" | "澳大利亚" => "036",
        "ca" | "canada" | "加拿大" => "124",
        "it" | "italy" | "意大利" => "380",
        "es" | "spain" | "西班牙" => "724",
        "mx" | "mexico" | "墨西哥" => "484",
        "id" | "indonesia" | "印度尼西亚" => "360",
        "sa" | "saudi arabia" | "沙特" => "682",
        "tr" | "turkey" | "土耳其" => "792",
        "za" | "south africa" | "南非" => "710",
        "ng" | "nigeria" | "尼日利亚" => "566",
        "eg" | "egypt" | "埃及" => "818",
        "ar" | "argentina" | "阿根廷" => "032",
        "cl" | "chile" | "智利" => "152",
        "sg" | "singapore" | "新加坡" => "702",
        "my" | "malaysia" | "马来西亚" => "458",
        "th" | "thailand" | "泰国" => "764",
        "vn" | "vietnam" | "越南" => "704",
        "ph" | "philippines" | "菲律宾" => "608",
        "pk" | "pakistan" | "巴基斯坦" => "586",
        "ir" | "iran" | "伊朗" => "364",
        "il" | "israel" | "以色列" => "376",
        "ae" | "uae" | "阿联酋" => "784",
        "pl" | "poland" | "波兰" => "616",
        "nl" | "netherlands" | "荷兰" => "528",
        "se" | "sweden" | "瑞典" => "752",
        "ch" | "switzerland" | "瑞士" => "756",
        "nz" | "new zealand" | "新西兰" => "554",
        "tw" | "taiwan" | "台湾" => "158",
        _ => return None,
    };
    Some(value)
}

fn resolve_country_id(raw: &str, countries: &[Country]) -> Option<String> {
    let key = raw.trim();
    if key.is_empty() {
        return None;
    }
    if let Some(numeric) = alias_to_numeric(key) {
        if countries.iter().any(|country| country.id == numeric) {
            return Some(numeric.to_string());
        }
    }
    if key.chars().all(|ch| ch.is_ascii_digit()) {
        if countries.iter().any(|country| country.id == key) {
            return Some(key.to_string());
        }
    }
    let lower = key.to_ascii_lowercase();
    countries
        .iter()
        .find(|country| country.name.to_ascii_lowercase() == lower)
        .map(|country| country.id.clone())
}

fn polygon_bbox(polygon: &[Vec<[f64; 2]>]) -> [f64; 4] {
    let mut bbox = [f64::MAX, f64::MIN, f64::MAX, f64::MIN];
    for ring in polygon {
        for point in ring {
            bbox[0] = bbox[0].min(point[0]);
            bbox[1] = bbox[1].max(point[0]);
            bbox[2] = bbox[2].min(point[1]);
            bbox[3] = bbox[3].max(point[1]);
        }
    }
    bbox
}

fn bbox_intersects(a: [f64; 4], b: [f64; 4]) -> bool {
    a[0] <= b[1] && a[1] >= b[0] && a[2] <= b[3] && a[3] >= b[2]
}

/// 在跨日界线（|Δlon| > 170）处切分环，避免横穿全图拉丝；每段独立闭合。
fn ring_segments(ring: &[[f64; 2]]) -> Vec<Vec<[f64; 2]>> {
    let mut segments: Vec<Vec<[f64; 2]>> = vec![Vec::new()];
    for (index, point) in ring.iter().enumerate() {
        if index > 0 && (point[0] - ring[index - 1][0]).abs() > 170.0 {
            segments.push(Vec::new());
        }
        if let Some(current) = segments.last_mut() {
            current.push(*point);
        }
    }
    segments.retain(|segment| segment.len() >= 3);
    segments
}

fn path_from_rings(rings: &[Vec<[f64; 2]>], projection: &Projection, y_offset: f64) -> String {
    let mut path = String::new();
    for ring in rings {
        let mut first = true;
        for point in ring {
            let (x, y) = projection.project(point[0], point[1]);
            let y = y + y_offset;
            if first {
                path.push_str(&format!("M{x:.1} {y:.1}"));
                first = false;
            } else {
                path.push_str(&format!("L{x:.1} {y:.1}"));
            }
        }
        if !first {
            path.push('Z');
        }
    }
    path
}

fn centroid(polygons: &[Vec<Vec<[f64; 2]>>]) -> Option<[f64; 2]> {
    let mut best: Option<(usize, [f64; 2])> = None;
    for polygon in polygons {
        let Some(outer) = polygon.first() else {
            continue;
        };
        if outer.len() < 3 {
            continue;
        }
        let mut sum_x = 0.0;
        let mut sum_y = 0.0;
        for point in outer {
            sum_x += point[0];
            sum_y += point[1];
        }
        let center = [sum_x / outer.len() as f64, sum_y / outer.len() as f64];
        if best.map_or(true, |(length, _)| outer.len() > length) {
            best = Some((outer.len(), center));
        }
    }
    best.map(|(_, center)| center)
}

fn marker_radius(marker: &MarkerSpec, min_value: f64, max_value: f64) -> f64 {
    if let Some(size) = marker.size {
        return size.clamp(2.0, 28.0);
    }
    let Some(value) = marker.value else {
        return 5.0;
    };
    let span = (max_value - min_value).max(1e-9);
    let ratio = ((value - min_value) / span).clamp(0.0, 1.0);
    4.0 + ratio * 10.0
}

fn nice_scale_km(span_km: f64) -> f64 {
    let target = span_km / 4.0;
    let magnitude = 10_f64.powf(target.log10().floor());
    let normalized = target / magnitude;
    let nice = if normalized >= 5.0 {
        5.0
    } else if normalized >= 2.0 {
        2.0
    } else {
        1.0
    };
    (nice * magnitude).max(1.0)
}

pub fn build(spec: &MapSpec, countries: &[Country]) -> Result<RenderOutput, IpcError> {
    let width = spec.width() as f64;
    let height = spec.height() as f64;
    let title_height = if spec.title_text().is_some() || spec.subtitle_text().is_some() {
        46.0
    } else {
        12.0
    };
    let map_height = height - title_height - 18.0;
    let bounds = spec.bounds();
    let projection = Projection::new(bounds, width, map_height, 18.0);
    let y_offset = title_height;

    let ocean = color::normalize_color(spec.ocean_color.as_deref(), "#F5F8FB");
    let land = color::normalize_color(spec.land_color.as_deref(), "#DCE6EE");
    let border = color::normalize_color(spec.border_color.as_deref(), "#FFFFFF");
    let theme = color::normalize_color(spec.theme_color.as_deref(), "#0F4761");
    let highlight_default = color::normalize_color(spec.highlight_color.as_deref(), &theme);
    let no_data = color::normalize_color(spec.no_data_color.as_deref(), "#EEF1F4");

    let mut warnings: Vec<String> = Vec::new();

    // 1. 解析高亮与数值键到国家 id。
    let mut highlighted: BTreeMap<String, String> = BTreeMap::new();
    if let Some(highlight) = &spec.highlight {
        match highlight {
            serde_json::Value::Array(items) => {
                for item in items {
                    if let Some(key) = item.as_str() {
                        match resolve_country_id(key, countries) {
                            Some(id) => {
                                highlighted.insert(id, highlight_default.clone());
                            }
                            None => warnings.push(format!("未识别的高亮区域：{key}")),
                        }
                    }
                }
            }
            serde_json::Value::Object(map) => {
                for (key, value) in map {
                    match resolve_country_id(key, countries) {
                        Some(id) => {
                            let color = color::normalize_color(
                                value.as_str(),
                                &highlight_default,
                            );
                            highlighted.insert(id, color);
                        }
                        None => warnings.push(format!("未识别的高亮区域：{key}")),
                    }
                }
            }
            _ => {}
        }
    }
    let mut values: BTreeMap<String, f64> = BTreeMap::new();
    for (key, value) in &spec.values {
        match resolve_country_id(key, countries) {
            Some(id) => {
                values.insert(id, *value);
            }
            None => warnings.push(format!("未匹配到国家的数值：{key}")),
        }
    }
    if !spec.values.is_empty() && values.is_empty() {
        return Err(IpcError::new(
            "AG_MAP_VALUES_UNMATCHED",
            "values 中的区域名全部无法匹配；请使用英文国名（如 China / Japan）或 ISO 数字/两位代码",
            false,
            false,
        ));
    }
    let value_min = values.values().copied().fold(f64::MAX, f64::min);
    let value_max = values.values().copied().fold(f64::MIN, f64::max);
    let palette = spec
        .color_scale
        .clone()
        .filter(|colors| !colors.is_empty())
        .unwrap_or_else(color::default_palette);
    let breaks = if let Some(breaks) = spec.breaks.clone().filter(|breaks| !breaks.is_empty()) {
        breaks
    } else if values.is_empty() {
        Vec::new()
    } else {
        color::quantile_breaks(values.values().copied().collect(), 5)
    };
    let legend_entries = if values.is_empty() {
        Vec::new()
    } else {
        color::legend_entries(value_min, value_max, &breaks, &palette)
    };

    let mut svg = String::with_capacity(64 * 1024);
    svg.push_str(&format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0}" height="{height:.0}" viewBox="0 0 {width:.0} {height:.0}">"##
    ));
    svg.push_str(&format!(
        r##"<rect x="0" y="0" width="{width:.0}" height="{height:.0}" fill="{ocean}"/>"##
    ));

    // 2. 经纬网。
    if spec.graticule.unwrap_or(true) {
        let [min_lon, max_lon, min_lat, max_lat] = bounds;
        let mut lon = (min_lon / 30.0).ceil() * 30.0;
        while lon <= max_lon {
            let (x, _) = projection.project(lon, (min_lat + max_lat) / 2.0);
            if x >= 0.0 && x <= width {
                svg.push_str(&format!(
                    r##"<line x1="{x:.1}" y1="{y_offset:.1}" x2="{x:.1}" y2="{:.1}" stroke="#C9D6E2" stroke-width="0.5" stroke-dasharray="3 4"/>"##,
                    map_height + y_offset
                ));
            }
            lon += 30.0;
        }
        let mut lat = (min_lat / 30.0).ceil() * 30.0;
        while lat <= max_lat {
            let (_, y) = projection.project(min_lon, lat);
            let y = y + y_offset;
            if y >= y_offset && y <= map_height + y_offset {
                svg.push_str(&format!(
                    r##"<line x1="0" y1="{y:.1}" x2="{width:.0}" y2="{y:.1}" stroke="#C9D6E2" stroke-width="0.5" stroke-dasharray="3 4"/>"##
                ));
            }
            lat += 30.0;
        }
    }

    // 3. 国家面与国界。
    let mut labeled: Vec<(String, [f64; 2])> = Vec::new();
    let mut occupied: Vec<[f64; 4]> = Vec::new();
    for country in countries {
        if country.id == "010" || country.name.eq_ignore_ascii_case("Antarctica") {
            continue;
        }
        let mut country_paths: Vec<String> = Vec::new();
        for polygon in &country.polygons {
            if !bbox_intersects(polygon_bbox(polygon), bounds) {
                continue;
            }
            let mut rings: Vec<Vec<[f64; 2]>> = Vec::new();
            for ring in polygon {
                rings.extend(ring_segments(ring));
            }
            if rings.is_empty() {
                continue;
            }
            let path = path_from_rings(&rings, &projection, y_offset);
            if !path.is_empty() {
                country_paths.push(path);
            }
        }
        if country_paths.is_empty() {
            continue;
        }
        let fill = if let Some(value) = values.get(&country.id) {
            let position = color::value_position(*value, &breaks, value_min, value_max);
            color::palette_color(&palette, position)
        } else if let Some(highlight) = highlighted.get(&country.id) {
            highlight.clone()
        } else if !values.is_empty() {
            no_data.clone()
        } else {
            land.clone()
        };
        let stroke = if values.is_empty() && !highlighted.contains_key(&country.id) {
            border.clone()
        } else {
            "#FFFFFF".to_string()
        };
        let bucket = values
            .get(&country.id)
            .map(|value| breaks.iter().filter(|break_value| value >= *break_value).count());
        let data_value = values
            .get(&country.id)
            .map(|value| format!("{value}"))
            .unwrap_or_default();
        let data_name = escape_xml(&country.name);
        let data_bucket = bucket.map(|index| index.to_string()).unwrap_or_default();
        for path in &country_paths {
            svg.push_str(&format!(
                r##"<path d="{path}" data-country="{id}" data-name="{data_name}" data-value="{data_value}" data-bucket="{data_bucket}" fill="{fill}" stroke="{stroke}" stroke-width="0.6" fill-rule="evenodd"/>"##,
                id = country.id
            ));
        }
        if (values.contains_key(&country.id) || highlighted.contains_key(&country.id))
            && spec.labels.unwrap_or(true)
        {
            if let Some(center) = centroid(&country.polygons) {
                labeled.push((country.name.clone(), center));
            }
        }
    }

    // 4. 国名标签（仅高亮/有数值的国家，简单避让；避开城市点）。
    let marker_points: Vec<(f64, f64)> = spec
        .markers
        .iter()
        .map(|marker| {
            let (x, y) = projection.project(marker.lon, marker.lat);
            (x, y + y_offset)
        })
        .collect();
    for (name, [lon, lat]) in labeled {
        let (x, y) = projection.project(lon, lat);
        let y = y + y_offset;
        let rect = [x - 30.0, y - 6.0, x + 30.0, y + 6.0];
        if occupied.iter().any(|used| {
            rect[0] <= used[2] && rect[2] >= used[0] && rect[1] <= used[3] && rect[3] >= used[1]
        }) {
            continue;
        }
        if marker_points
            .iter()
            .any(|(marker_x, marker_y)| (marker_x - x).hypot(marker_y - y) < 42.0)
        {
            continue;
        }
        occupied.push(rect);
        let label = escape_xml(&name);
        svg.push_str(&format!(
            r##"<text x="{x:.1}" y="{y:.1}" text-anchor="middle" font-family="{FONT_STACK}" font-size="8.5" font-weight="600" fill="#334155" stroke="#FFFFFF" stroke-width="2.2" paint-order="stroke">{label}</text>"##
        ));
    }

    // 5. 路线（折线 + 终点箭头）。
    for route in &spec.routes {
        let (Some(from), Some(to)) = (route.from, route.to) else {
            continue;
        };
        let (x1, y1) = projection.project(from[0], from[1]);
        let (x2, y2) = projection.project(to[0], to[1]);
        let route_color = color::normalize_color(route.color.as_deref(), "#C0392B");
        svg.push_str(&format!(
            r##"<line x1="{x1:.1}" y1="{:.1}" x2="{x2:.1}" y2="{:.1}" stroke="{route_color}" stroke-width="{:.1}" stroke-linecap="round"/>"##,
            y1 + y_offset,
            y2 + y_offset,
            route.width.unwrap_or(1.8).clamp(0.5, 6.0)
        ));
        if let Some(label) = route.label.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
            let label = escape_xml(label);
            let mid_x = (x1 + x2) / 2.0;
            let mid_y = (y1 + y2) / 2.0 + y_offset - 4.0;
            svg.push_str(&format!(
                r##"<text x="{mid_x:.1}" y="{mid_y:.1}" text-anchor="middle" font-family="{FONT_STACK}" font-size="8" fill="{route_color}" stroke="#FFFFFF" stroke-width="2" paint-order="stroke">{label}</text>"##
            ));
        }
    }

    // 6. 城市标记与气泡。
    let marker_min = spec
        .markers
        .iter()
        .filter_map(|marker| marker.value)
        .fold(f64::MAX, f64::min);
    let marker_max = spec
        .markers
        .iter()
        .filter_map(|marker| marker.value)
        .fold(f64::MIN, f64::max);
    for marker in &spec.markers {
        let (x, y) = projection.project(marker.lon, marker.lat);
        let y = y + y_offset;
        let radius = marker_radius(marker, marker_min, marker_max);
        let fill = color::normalize_color(marker.color.as_deref(), "#C0392B");
        svg.push_str(&format!(
            r##"<circle cx="{x:.1}" cy="{y:.1}" r="{radius:.1}" fill="{fill}" fill-opacity="0.82" stroke="#FFFFFF" stroke-width="1.2"/>"##
        ));
        if !marker.name.trim().is_empty() {
            let label = escape_xml(marker.name.trim());
            svg.push_str(&format!(
                r##"<text x="{:.1}" y="{:.1}" font-family="{FONT_STACK}" font-size="8.5" font-weight="600" fill="#0F172A" stroke="#FFFFFF" stroke-width="2.2" paint-order="stroke">{label}</text>"##,
                x + radius + 4.0,
                y + 3.0
            ));
        }
    }

    // 7. 标题与副标题。
    if let Some(title) = spec.title_text() {
        svg.push_str(&format!(
            r##"<text x="18" y="26" font-family="{FONT_STACK}" font-size="16" font-weight="700" fill="#0F172A">{}</text>"##,
            escape_xml(title)
        ));
    }
    if let Some(subtitle) = spec.subtitle_text() {
        svg.push_str(&format!(
            r##"<text x="18" y="41" font-family="{FONT_STACK}" font-size="10" fill="#475569">{}</text>"##,
            escape_xml(subtitle)
        ));
    }

    // 8. 图例（数值分级）。
    if !legend_entries.is_empty() && spec.legend.unwrap_or(true) {
        let row_height = 16.0;
        let legend_width = 190.0;
        let legend_height = row_height * legend_entries.len() as f64 + 30.0;
        let x = 18.0;
        let y = height - legend_height - 14.0;
        svg.push_str(&format!(
            r##"<rect x="{x:.1}" y="{y:.1}" width="{legend_width:.1}" height="{legend_height:.1}" rx="6" fill="#FFFFFF" fill-opacity="0.92" stroke="#CBD5E1" stroke-width="0.8"/>"##
        ));
        svg.push_str(&format!(
            r##"<text x="{:.1}" y="{:.1}" font-family="{FONT_STACK}" font-size="9" font-weight="700" fill="#334155">图例</text>"##,
            x + 10.0,
            y + 15.0
        ));
        for (index, entry) in legend_entries.iter().enumerate() {
            let row_y = y + 24.0 + index as f64 * row_height;
            svg.push_str(&format!(
                r##"<g class="binder-map-legend-row" data-bucket="{index}" style="cursor:pointer"><rect x="{:.1}" y="{row_y:.1}" width="12" height="12" rx="2" fill="{}"/><text x="{:.1}" y="{:.1}" font-family="{FONT_STACK}" font-size="8.5" fill="#334155">{}</text></g>"##,
                x + 10.0,
                entry.color,
                x + 28.0,
                row_y + 10.0,
                escape_xml(&entry.label)
            ));
        }
    }

    // 9. 比例尺（中心纬度近似）。
    if spec.scale_bar.unwrap_or(true) {
        let [_, _, min_lat, max_lat] = bounds;
        let mid_lat = (min_lat + max_lat) / 2.0;
        let km_per_degree = 111.32 * mid_lat.to_radians().cos().abs().max(0.05);
        let span_km = km_per_degree * (bounds[1] - bounds[0]);
        let scale_km = nice_scale_km(span_km);
        let px = scale_km / km_per_degree * projection.pixels_per_degree();
        let bar_y = height - 12.0;
        let x2 = width - 18.0;
        let x1 = (x2 - px).max(18.0);
        svg.push_str(&format!(
            r##"<line x1="{x1:.1}" y1="{bar_y:.1}" x2="{x2:.1}" y2="{bar_y:.1}" stroke="#334155" stroke-width="1.6"/><line x1="{x1:.1}" y1="{:.1}" x2="{x1:.1}" y2="{:.1}" stroke="#334155" stroke-width="1.2"/><line x1="{x2:.1}" y1="{:.1}" x2="{x2:.1}" y2="{:.1}" stroke="#334155" stroke-width="1.2"/>"##,
            bar_y - 3.0,
            bar_y + 3.0,
            bar_y - 3.0,
            bar_y + 3.0
        ));
        svg.push_str(&format!(
            r##"<text x="{:.1}" y="{:.1}" text-anchor="end" font-family="{FONT_STACK}" font-size="8" fill="#334155">{scale_km:.0} km</text>"##,
            x2,
            bar_y - 5.0
        ));
    }

    // 10. 指北针。
    if spec.north_arrow.unwrap_or(true) {
        let cx = width - 26.0;
        let cy = y_offset + 22.0;
        svg.push_str(&format!(
            r##"<polygon points="{cx:.1},{:.1} {:.1},{:.1} {:.1},{:.1}" fill="#334155"/><text x="{cx:.1}" y="{:.1}" text-anchor="middle" font-family="{FONT_STACK}" font-size="8" fill="#334155">N</text>"##,
            cy - 10.0,
            cx - 5.0,
            cy + 2.0,
            cx + 5.0,
            cy + 2.0,
            cy + 12.0
        ));
    }

    // 11. 底图来源注记。
    svg.push_str(&format!(
        r##"<text x="{:.1}" y="{:.1}" text-anchor="end" font-family="{FONT_STACK}" font-size="7.5" fill="#64748B">底图：Natural Earth（公共领域）</text>"##,
        width - 18.0,
        height - 2.0
    ));
    svg.push_str("</svg>");

    Ok(RenderOutput {
        svg,
        legend: legend_entries,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::map::data;
    use crate::map::spec::{MapSpec, Resolution};
    use serde_json::json;

    // covers: BR-AG-DATA-021
    #[test]
    fn renders_choropleth_world_map_with_legend_and_markers() {
        let spec = MapSpec::parse(&json!({
            "scope": "world",
            "title": "全球示例",
            "values": {"China": 12.5, "United States of America": 8.2, "Brazil": 3.1},
            "markers": [{"name": "上海", "lon": 121.47, "lat": 31.23, "value": 9.0}],
            "routes": [{"from": [0.0, 0.0], "to": [116.4, 39.9], "label": "路线"}]
        }))
        .unwrap();
        let output = build(&spec, data::countries(Resolution::R110)).unwrap();
        assert!(output.svg.starts_with("<svg"));
        assert!(output.svg.contains("path"));
        assert!(output.svg.contains("图例"));
        assert!(output.svg.contains("上海"));
        assert!(output.svg.contains("Natural Earth"));
        assert!(output.legend.len() >= 3, "legend={}", output.legend.len());
        assert!(!output.svg.contains("NaN"));
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn rejects_unmatched_values_instead_of_drawing_empty_map() {
        let spec = MapSpec::parse(&json!({
            "scope": "world",
            "values": {"Wakanda": 1.0}
        }))
        .unwrap();
        let error = build(&spec, data::countries(Resolution::R110)).unwrap_err();
        assert_eq!(error.code, "AG_MAP_VALUES_UNMATCHED");
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn legacy_highlight_spec_still_renders() {
        let spec = MapSpec::parse(&json!({
            "scope": "asia",
            "highlight": ["cn", "JP"],
            "markers": [{"name": "东京", "lon": 139.69, "lat": 35.68}]
        }))
        .unwrap();
        let output = build(&spec, data::countries(Resolution::R50)).unwrap();
        assert!(output.svg.contains("东京"));
        assert!(output.warnings.is_empty());
    }
}
