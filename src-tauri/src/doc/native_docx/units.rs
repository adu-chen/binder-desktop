//! DOC-CONVERT · 颜色、CSS 单位与图片尺寸转换。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

pub(super) fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('#').trim();
    if trimmed.eq_ignore_ascii_case("auto")
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("transparent")
        || trimmed.eq_ignore_ascii_case("inherit")
        || trimmed.is_empty()
    {
        return None;
    }
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some(trimmed.to_ascii_uppercase());
    }
    if trimmed.len() == 3 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut out = String::with_capacity(6);
        for c in trimmed.chars() {
            out.push(c.to_ascii_uppercase());
            out.push(c.to_ascii_uppercase());
        }
        return Some(out);
    }
    // rgb(r, g, b) or rgba(r, g, b, a)
    let lower = trimmed.to_ascii_lowercase();
    let inner_opt =
        if let Some(inner) = lower.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
            Some(inner)
        } else {
            lower
                .strip_prefix("rgba(")
                .and_then(|s| s.strip_suffix(')'))
        };
    if let Some(inner) = inner_opt {
        let parts: Vec<&str> = inner.split(',').collect();
        if parts.len() >= 3 {
            let r = parts[0].trim().parse::<u8>().ok()?;
            let g = parts[1].trim().parse::<u8>().ok()?;
            let b = parts[2].trim().parse::<u8>().ok()?;
            if parts.len() >= 4 {
                let a = parts[3].trim().parse::<f64>().ok().unwrap_or(1.0);
                if a <= 0.05 {
                    return None;
                }
            }
            return Some(format!("{r:02X}{g:02X}{b:02X}"));
        }
    }
    None
}

pub(super) fn format_emu_as_in(emu: u64) -> String {
    let inches = emu as f64 / 914_400.0;
    let formatted = format!("{inches:.5}");
    let trimmed = formatted.trim_end_matches('0').trim_end_matches('.');
    format!("{trimmed}in")
}

pub(super) fn css_length_to_emu(value: &str, unitless_is_px: bool) -> Option<u64> {
    let value = value.trim().to_ascii_lowercase();
    let split = value
        .find(|ch: char| !ch.is_ascii_digit() && ch != '.')
        .unwrap_or(value.len());
    let number = value[..split].parse::<f64>().ok()?;
    if !number.is_finite() || number <= 0.0 {
        return None;
    }
    let unit = value[split..].trim();
    let factor = match unit {
        "" if unitless_is_px => 9_525.0,
        "px" => 9_525.0,
        "in" => 914_400.0,
        "cm" => 360_000.0,
        "mm" => 36_000.0,
        "pt" => 12_700.0,
        "pc" => 152_400.0,
        _ => return None,
    };
    Some((number * factor).round() as u64)
}

pub(super) fn css_font_size_to_half_pt(value: &str) -> Option<u32> {
    let v = value.trim().to_ascii_lowercase();
    if let Some(pt_str) = v.strip_suffix("pt") {
        let pt = pt_str.trim().parse::<f64>().ok()?;
        if pt > 0.0 {
            return Some((pt * 2.0).round() as u32);
        }
    } else if let Some(px_str) = v.strip_suffix("px") {
        let px = px_str.trim().parse::<f64>().ok()?;
        if px > 0.0 {
            // 1px = 0.75pt -> half-pt = px * 1.5
            return Some((px * 1.5).round() as u32);
        }
    } else if let Ok(pt) = v.parse::<f64>() {
        if pt > 0.0 {
            return Some((pt * 2.0).round() as u32);
        }
    }
    None
}

pub(super) fn highlight_name_to_css(val: &str) -> Option<&'static str> {
    match val.trim().to_ascii_lowercase().as_str() {
        "yellow" => Some("#ffff00"),
        "green" => Some("#00ff00"),
        "cyan" => Some("#00ffff"),
        "magenta" => Some("#ff00ff"),
        "blue" => Some("#0000ff"),
        "red" => Some("#ff0000"),
        "darkblue" => Some("#00008b"),
        "darkcyan" => Some("#008b8b"),
        "darkgreen" => Some("#006400"),
        "darkmagenta" => Some("#8b008b"),
        "darkred" => Some("#8b0000"),
        "darkyellow" => Some("#808000"),
        "darkgray" | "darkgrey" => Some("#a9a9a9"),
        "lightgray" | "lightgrey" => Some("#d3d3d3"),
        "black" => Some("#000000"),
        "none" => None,
        _ => None,
    }
}

pub(super) fn match_standard_highlight_name(raw: &str) -> Option<&'static str> {
    let norm = raw.trim().to_ascii_lowercase();
    match norm.as_str() {
        "yellow" | "#ffff00" => Some("yellow"),
        "green" | "#00ff00" => Some("green"),
        "cyan" | "#00ffff" => Some("cyan"),
        "magenta" | "#ff00ff" => Some("magenta"),
        "blue" | "#0000ff" => Some("blue"),
        "red" | "#ff0000" => Some("red"),
        "darkblue" | "#00008b" => Some("darkBlue"),
        "darkcyan" | "#008b8b" => Some("darkCyan"),
        "darkgreen" | "#006400" => Some("darkGreen"),
        "darkmagenta" | "#8b008b" => Some("darkMagenta"),
        "darkred" | "#8b0000" => Some("darkRed"),
        "darkyellow" | "#808000" => Some("darkYellow"),
        "darkgray" | "darkgrey" | "#a9a9a9" => Some("darkGray"),
        "lightgray" | "lightgrey" | "#d3d3d3" => Some("lightGray"),
        "black" | "#000000" => Some("black"),
        _ => None,
    }
}

pub(super) fn inspect_image_pixel_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG: 8-byte signature + IHDR chunk (width at 16..20, height at 20..24)
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG: scan SOF0..SOF2 markers
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            if marker == 0xFF {
                i += 1;
                continue;
            }
            if matches!(marker, 0xC0 | 0xC1 | 0xC2) {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
                break;
            }
            if matches!(marker, 0xD8 | 0xD9 | 0x01) || (0xD0..=0xD7).contains(&marker) {
                i += 2;
                continue;
            }
            let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    None
}
