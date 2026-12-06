//! 分级设色：颜色解析、色带插值、分位断点与图例条目。

/// 默认顺序色带（浅 → 深）。
pub fn default_palette() -> Vec<String> {
    ["#EAF2F8", "#C5DEEC", "#95C0D9", "#5E9CBF", "#2F6E99", "#123F5E"]
        .iter()
        .map(|value| value.to_string())
        .collect()
}

/// 解析 `#RGB` / `#RRGGBB`。
pub fn parse_hex(input: &str) -> Option<(u8, u8, u8)> {
    let value = input.trim();
    let hex = value.strip_prefix('#').unwrap_or(value);
    match hex.len() {
        3 => {
            let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
            let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
            let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
            Some((r, g, b))
        }
        6 => {
            let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
            let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
            let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
            Some((r, g, b))
        }
        _ => None,
    }
}

/// 校验并归一化颜色；非法值回退到 fallback（同样需要合法）。
pub fn normalize_color(input: Option<&str>, fallback: &str) -> String {
    match input.map(parse_hex) {
        Some(Some((r, g, b))) => format!("#{r:02X}{g:02X}{b:02X}"),
        _ => parse_hex(fallback)
            .map(|(r, g, b)| format!("#{r:02X}{g:02X}{b:02X}"))
            .unwrap_or_else(|| "#888888".to_string()),
    }
}

/// 在色带上按 0..1 取色（分段线性插值）。
pub fn palette_color(palette: &[String], t: f64) -> String {
    if palette.is_empty() {
        return "#888888".to_string();
    }
    if palette.len() == 1 {
        return normalize_color(palette.first().map(String::as_str), "#888888");
    }
    let clamped = t.clamp(0.0, 1.0);
    let position = clamped * (palette.len() - 1) as f64;
    let low = position.floor() as usize;
    let high = (low + 1).min(palette.len() - 1);
    let local = position - low as f64;
    let low_rgb = parse_hex(palette.get(low).map(String::as_str).unwrap_or(""))
        .unwrap_or((136, 136, 136));
    let high_rgb = parse_hex(palette.get(high).map(String::as_str).unwrap_or(""))
        .unwrap_or((136, 136, 136));
    let mix = |a: u8, b: u8| -> u8 {
        (a as f64 + (b as f64 - a as f64) * local)
            .round()
            .clamp(0.0, 255.0) as u8
    };
    format!(
        "#{:02X}{:02X}{:02X}",
        mix(low_rgb.0, high_rgb.0),
        mix(low_rgb.1, high_rgb.1),
        mix(low_rgb.2, high_rgb.2)
    )
}

/// 计算 n 等分分位断点（返回值不含最小/最大，长度 = buckets - 1）。
pub fn quantile_breaks(mut values: Vec<f64>, buckets: usize) -> Vec<f64> {
    values.retain(|value| value.is_finite());
    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if values.len() < 2 || buckets < 2 {
        return Vec::new();
    }
    let buckets = buckets.min(values.len());
    let mut breaks = Vec::with_capacity(buckets.saturating_sub(1));
    for bucket in 1..buckets {
        let index = (bucket * values.len()) / buckets;
        let index = index.clamp(1, values.len() - 1);
        let value = values[index];
        if breaks.last().map_or(true, |previous| value > *previous) {
            breaks.push(value);
        }
    }
    breaks
}

/// 图例条目：一段区间与颜色。
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegendEntry {
    pub label: String,
    pub color: String,
}

fn format_bound(value: f64) -> String {
    if (value - value.round()).abs() < 1e-9 {
        format!("{}", value.round() as i64)
    } else if value.abs() >= 100.0 {
        format!("{value:.0}")
    } else if value.abs() >= 1.0 {
        format!("{value:.1}")
    } else {
        format!("{value:.2}")
    }
}

/// 依据断点与色带生成图例条目（含首尾开区间）。
pub fn legend_entries(
    min_value: f64,
    max_value: f64,
    breaks: &[f64],
    palette: &[String],
) -> Vec<LegendEntry> {
    let bucket_count = breaks.len() + 1;
    let mut edges = Vec::with_capacity(bucket_count + 1);
    edges.push(min_value);
    edges.extend_from_slice(breaks);
    edges.push(max_value);
    (0..bucket_count)
        .map(|index| {
            let low = edges[index];
            let high = edges[index + 1];
            let color = palette_color(palette, if bucket_count <= 1 {
                0.5
            } else {
                index as f64 / (bucket_count - 1) as f64
            });
            LegendEntry {
                label: format!("{} – {}", format_bound(low), format_bound(high)),
                color,
            }
        })
        .collect()
}

/// 给定数值返回色带位置（0..1）。
pub fn value_position(value: f64, breaks: &[f64], min_value: f64, max_value: f64) -> f64 {
    if breaks.is_empty() {
        let span = (max_value - min_value).max(1e-9);
        return ((value - min_value) / span).clamp(0.0, 1.0);
    }
    let bucket = breaks.iter().filter(|break_value| value >= **break_value).count();
    let bucket_count = breaks.len() + 1;
    if bucket_count <= 1 {
        return 0.5;
    }
    bucket as f64 / (bucket_count - 1) as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-021
    #[test]
    fn parses_and_normalizes_colors() {
        assert_eq!(parse_hex("#0F8"), Some((0, 255, 136)));
        assert_eq!(normalize_color(Some("#abc"), "#000000"), "#AABBCC");
        assert_eq!(normalize_color(Some("not-a-color"), "#123456"), "#123456");
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn builds_quantile_breaks_and_legend_ranges() {
        let values = vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
        let breaks = quantile_breaks(values, 4);
        assert_eq!(breaks.len(), 3);
        assert!(breaks.windows(2).all(|pair| pair[0] < pair[1]));
        let legend = legend_entries(1.0, 8.0, &breaks, &default_palette());
        assert_eq!(legend.len(), 4);
        assert!(legend[0].label.starts_with("1 – "));
        assert_eq!(legend[0].color, "#EAF2F8");
    }

    // covers: BR-AG-DATA-021
    #[test]
    fn value_position_grows_with_value() {
        let breaks = vec![10.0, 20.0];
        assert!(value_position(5.0, &breaks, 0.0, 30.0) < value_position(15.0, &breaks, 0.0, 30.0));
        assert!(value_position(15.0, &breaks, 0.0, 30.0) < value_position(25.0, &breaks, 0.0, 30.0));
    }
}
