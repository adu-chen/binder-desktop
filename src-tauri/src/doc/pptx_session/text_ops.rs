//! PPTX session submodule: text_ops (mechanical extraction from the 8k-line monolith).
use super::*;

pub(crate) fn op_set_text(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let current = shape.plain_text(&xml);
    if let Some(exp) = expected_text {
        if current != exp {
            return Err("stale text value".into());
        }
    }
    let runs = shape.path(&["p:txBody", "a:p", "a:r", "a:t"]);
    let updated = if runs.len() == 1 && !new_text.contains('\n') {
        patch_node_text_unchecked(&xml, runs[0], new_text)?
    } else {
        // Multi-line or multi-run: preserve first paragraph/run formatting properties (`a:pPr`, `a:rPr`).
        let tx_body = one(shape.path(&["p:txBody"]))?;
        let first_p = tx_body.path(&["a:p"]).into_iter().next();
        let ppr_xml = first_p
            .and_then(|p| p.path(&["a:pPr"]).into_iter().next())
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_default();
        let rpr_xml = first_p
            .and_then(|p| p.path(&["a:r", "a:rPr"]).into_iter().next())
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_default();
        let body_pr = tx_body
            .path(&["a:bodyPr"])
            .into_iter()
            .next()
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_else(|| "<a:bodyPr/>".to_owned());
        let lst_style = tx_body
            .path(&["a:lstStyle"])
            .into_iter()
            .next()
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_else(|| "<a:lstStyle/>".to_owned());
        let mut paragraphs = String::new();
        for line in new_text.split('\n') {
            let escaped = quick_xml::escape::escape(line);
            paragraphs.push_str(&format!(
                "<a:p>{ppr_xml}<a:r>{rpr_xml}<a:t>{escaped}</a:t></a:r></a:p>"
            ));
        }
        let replacement = format!("{body_pr}{lst_style}{paragraphs}");
        let mut out = xml.to_vec();
        out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
        out
    };
    package.set(target_ref.slide_part.clone(), updated)
}

/// Surgical run-level text replacement (ED-X-R-13 §2 Redline 2 & 3):
/// replaces only the targeted `<a:t>` inside paragraph `paragraph_index`, run `run_index`,
/// preserving all adjacent `<a:r>`, `<a:fld>` fields, hyperlinks, `<a:pPr>`, `<a:rPr>`, and inheritance.
pub(crate) fn op_replace_text_run(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    paragraph_index: usize,
    run_index: usize,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let tx_body = one(shape.path(&["p:txBody"]))?;
    let paragraphs = tx_body.path(&["a:p"]);
    let para = paragraphs
        .get(paragraph_index)
        .ok_or("paragraph index out of range")?;
    let runs = para.path(&["a:r"]);
    let run = runs.get(run_index).ok_or("run index out of range")?;
    let t_node = one(run.path(&["a:t"]))?;
    if let Some(exp) = expected_text {
        let cur = if let Ok(span) = t_node.span() {
            quick_xml::escape::unescape(std::str::from_utf8(&xml[span])?)?.into_owned()
        } else {
            String::new()
        };
        if cur != exp {
            return Err("stale run text value".into());
        }
    }
    let updated = patch_node_text_unchecked(&xml, t_node, new_text)?;
    package.set(target_ref.slide_part.clone(), updated)
}

pub(crate) fn op_set_slide_size(package: &mut Package, width_emu: i64, height_emu: i64) -> Result<()> {
    if !(1_828_800..=51_206_400).contains(&width_emu)
        || !(1_828_800..=51_206_400).contains(&height_emu)
    {
        return Err("slide size out of valid OOXML range".into());
    }
    let xml = package.read("ppt/presentation.xml")?;
    let root = parse(&xml)?;
    let sld_sz = one(root.path(&["p:sldSz"]))?;
    let mut attrs = sld_sz.attrs.clone();
    attrs.insert("cx".to_owned(), width_emu.to_string());
    attrs.insert("cy".to_owned(), height_emu.to_string());
    if width_emu == 9_144_000 && height_emu == 6_858_000 {
        attrs.insert("type".to_owned(), "screen4x3".to_owned());
    } else if width_emu == 12_192_000 && height_emu == 6_858_000 {
        attrs.remove("type");
    } else {
        attrs.insert("type".to_owned(), "custom".to_owned());
    }
    let attr_str: String = attrs
        .iter()
        .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
        .collect();
    let rebuilt = format!("<p:sldSz{attr_str}/>");
    let mut out = xml.to_vec();
    out.splice(sld_sz.outer_span.clone(), rebuilt.into_bytes());
    package.set("ppt/presentation.xml".to_owned(), out)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn op_set_text_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    font_size_pt: Option<f32>,
    font_family: Option<&str>,
    color_hex: Option<&str>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
    align: Option<&str>,
    bullet: Option<&str>,
    line_spacing: Option<f32>,
    vertical_align: Option<&str>,
    text_direction: Option<&str>,
) -> Result<()> {
    if let Some(a) = align {
        if !matches!(a, "l" | "ctr" | "r" | "just") {
            return Err("invalid paragraph align (expected l|ctr|r|just)".into());
        }
    }
    if let Some(b) = bullet {
        if !matches!(b, "none" | "bullet" | "number") {
            return Err("invalid bullet mode (expected none|bullet|number)".into());
        }
    }
    if let Some(va) = vertical_align {
        if !matches!(va, "t" | "ctr" | "b") {
            return Err("invalid vertical align (expected t|ctr|b)".into());
        }
    }
    if let Some(td) = text_direction {
        if !matches!(td, "horz" | "eaVert" | "vert" | "vert270") {
            return Err("invalid text direction (expected horz|eaVert|vert|vert270)".into());
        }
    }
    if let Some(ls) = line_spacing {
        if !(0.5..=4.0).contains(&ls) {
            return Err("line spacing out of range (0.5..=4.0)".into());
        }
    }
    if let Some(sz) = font_size_pt {
        if !(4.0..=400.0).contains(&sz) {
            return Err("font size out of range (4..=400pt)".into());
        }
    }
    if let Some(ff) = font_family {
        validate_xml_text(ff)?;
    }
    if let Some(hex) = color_hex {
        let clean = hex.trim_start_matches('#');
        if clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid color hex".into());
        }
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let tx_body = one(shape.path(&["p:txBody"]))?;

    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();

    if vertical_align.is_some() || text_direction.is_some() {
        if let Some(body_pr) = tx_body.path(&["a:bodyPr"]).into_iter().next() {
            let mut attrs = body_pr.attrs.clone();
            if let Some(va) = vertical_align {
                attrs.insert("anchor".to_owned(), va.to_owned());
            }
            if let Some(td) = text_direction {
                if td == "horz" {
                    attrs.remove("vert");
                } else {
                    attrs.insert("vert".to_owned(), td.to_owned());
                }
            }
            let attr_str: String = attrs
                .iter()
                .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                .collect();
            let ns = namespace_attrs_from_tag(&xml, &body_pr.outer_span);
            let inner = &xml[body_pr.inner_span.clone()];
            let rebuilt = if inner.is_empty() {
                format!("<a:bodyPr{ns}{attr_str}/>")
            } else {
                format!("<a:bodyPr{ns}{attr_str}>{}</a:bodyPr>", String::from_utf8_lossy(inner))
            };
            edits.push((body_pr.outer_span.clone(), rebuilt.into_bytes()));
        }
    }

    for p in tx_body.path(&["a:p"]) {
        let has_para_style = align.is_some() || bullet.is_some() || line_spacing.is_some();
        if has_para_style {
            let ln_spc_xml = line_spacing.map(|ls| {
                format!(
                    "<a:lnSpc><a:spcPct val=\"{}\"/></a:lnSpc>",
                    (ls * 100_000.0).round() as i32
                )
            });
            let bullet_xml = bullet.map(|b| match b {
                "bullet" => "<a:buChar char=\"•\"/>".to_owned(),
                "number" => "<a:buAutoNum type=\"arabicPeriod\"/>".to_owned(),
                _ => "<a:buNone/>".to_owned(),
            });

            if let Some(ppr) = p.path(&["a:pPr"]).into_iter().next() {
                let mut attrs = ppr.attrs.clone();
                if let Some(a) = align {
                    attrs.insert("algn".to_owned(), a.to_owned());
                }
                if let Some(b) = bullet {
                    if b == "none" {
                        attrs.remove("marL");
                        attrs.remove("indent");
                    } else {
                        attrs.entry("marL".to_owned()).or_insert_with(|| "228600".to_owned());
                        attrs.entry("indent".to_owned()).or_insert_with(|| "-171450".to_owned());
                    }
                }
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();

                // Strip old lnSpc / bullet children that are being replaced.
                let mut strip_ranges: Vec<Range<usize>> = Vec::new();
                if line_spacing.is_some() {
                    for node in ppr.path(&["a:lnSpc"]) {
                        strip_ranges.push(
                            (node.outer_span.start - ppr.inner_span.start)
                                ..(node.outer_span.end - ppr.inner_span.start),
                        );
                    }
                }
                if bullet.is_some() {
                    for tag in ["a:buNone", "a:buChar", "a:buAutoNum"] {
                        for node in ppr.path(&[tag]) {
                            strip_ranges.push(
                                (node.outer_span.start - ppr.inner_span.start)
                                    ..(node.outer_span.end - ppr.inner_span.start),
                            );
                        }
                    }
                }
                strip_ranges.sort_by(|a, b| b.start.cmp(&a.start));
                let mut inner_str = String::from_utf8_lossy(&xml[ppr.inner_span.clone()]).into_owned();
                for r in strip_ranges {
                    inner_str.replace_range(r, "");
                }
                if let Some(ls_xml) = &ln_spc_xml {
                    inner_str.insert_str(0, ls_xml);
                }
                if let Some(bu_xml) = &bullet_xml {
                    inner_str.push_str(bu_xml);
                }
                let ns = namespace_attrs_from_tag(&xml, &ppr.outer_span);
                let rebuilt = if inner_str.is_empty() {
                    format!("<a:pPr{ns}{attr_str}/>")
                } else {
                    format!("<a:pPr{ns}{attr_str}>{inner_str}</a:pPr>")
                };
                edits.push((ppr.outer_span.clone(), rebuilt.into_bytes()));
            } else {
                let mut attrs = String::new();
                if let Some(a) = align {
                    attrs.push_str(&format!(" algn=\"{a}\""));
                }
                if matches!(bullet, Some("bullet") | Some("number")) {
                    attrs.push_str(" marL=\"228600\" indent=\"-171450\"");
                }
                let mut inner = String::new();
                if let Some(ls_xml) = &ln_spc_xml {
                    inner.push_str(ls_xml);
                }
                if let Some(bu_xml) = &bullet_xml {
                    inner.push_str(bu_xml);
                }
                let tag = if inner.is_empty() {
                    format!("<a:pPr{attrs}/>")
                } else {
                    format!("<a:pPr{attrs}>{inner}</a:pPr>")
                };
                edits.push((p.inner_span.start..p.inner_span.start, tag.into_bytes()));
            }
        }
        for r in p.path(&["a:r"]) {
            let has_run_style = font_size_pt.is_some()
                || font_family.is_some()
                || color_hex.is_some()
                || bold.is_some()
                || italic.is_some()
                || underline.is_some()
                || strikethrough.is_some();
            if !has_run_style {
                continue;
            }
            if let Some(rpr) = r.path(&["a:rPr"]).into_iter().next() {
                let mut attrs = rpr.attrs.clone();
                if let Some(sz) = font_size_pt {
                    attrs.insert("sz".to_owned(), format!("{}", (sz * 100.0).round() as i32));
                }
                if let Some(b) = bold {
                    attrs.insert("b".to_owned(), if b { "1" } else { "0" }.to_owned());
                }
                if let Some(i) = italic {
                    attrs.insert("i".to_owned(), if i { "1" } else { "0" }.to_owned());
                }
                if let Some(u) = underline {
                    if u {
                        attrs.insert("u".to_owned(), "sng".to_owned());
                    } else {
                        attrs.remove("u");
                    }
                }
                if let Some(s) = strikethrough {
                    if s {
                        attrs.insert("strike".to_owned(), "sngStrike".to_owned());
                    } else {
                        attrs.remove("strike");
                    }
                }
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();

                let mut strip_ranges: Vec<Range<usize>> = Vec::new();
                if color_hex.is_some() {
                    for sf in rpr.path(&["a:solidFill"]) {
                        strip_ranges.push(
                            (sf.outer_span.start - rpr.inner_span.start)
                                ..(sf.outer_span.end - rpr.inner_span.start),
                        );
                    }
                }
                if font_family.is_some() {
                    for tag in ["a:latin", "a:ea"] {
                        for node in rpr.path(&[tag]) {
                            strip_ranges.push(
                                (node.outer_span.start - rpr.inner_span.start)
                                    ..(node.outer_span.end - rpr.inner_span.start),
                            );
                        }
                    }
                }
                strip_ranges.sort_by(|a, b| b.start.cmp(&a.start));
                let mut inner_str = String::from_utf8_lossy(&xml[rpr.inner_span.clone()]).into_owned();
                for range in strip_ranges {
                    inner_str.replace_range(range, "");
                }
                if let Some(hex) = color_hex {
                    let clean = hex.trim_start_matches('#').to_ascii_uppercase();
                    inner_str.insert_str(
                        0,
                        &format!("<a:solidFill><a:srgbClr val=\"{clean}\"/></a:solidFill>"),
                    );
                }
                if let Some(ff) = font_family {
                    let esc = quick_xml::escape::escape(ff);
                    inner_str.push_str(&format!("<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"));
                }
                let ns = namespace_attrs_from_tag(&xml, &rpr.outer_span);
                let rebuilt = if inner_str.is_empty() {
                    format!("<a:rPr{ns}{attr_str}/>")
                } else {
                    format!("<a:rPr{ns}{attr_str}>{inner_str}</a:rPr>")
                };
                edits.push((rpr.outer_span.clone(), rebuilt.into_bytes()));
            } else {
                let mut attrs = String::new();
                if let Some(sz) = font_size_pt {
                    attrs.push_str(&format!(" sz=\"{}\"", (sz * 100.0).round() as i32));
                }
                if let Some(b) = bold {
                    attrs.push_str(&format!(" b=\"{}\"", if b { "1" } else { "0" }));
                }
                if let Some(i) = italic {
                    attrs.push_str(&format!(" i=\"{}\"", if i { "1" } else { "0" }));
                }
                if underline == Some(true) {
                    attrs.push_str(" u=\"sng\"");
                }
                if strikethrough == Some(true) {
                    attrs.push_str(" strike=\"sngStrike\"");
                }
                let mut inner = String::new();
                if let Some(h) = color_hex {
                    inner.push_str(&format!(
                        "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                        h.trim_start_matches('#').to_ascii_uppercase()
                    ));
                }
                if let Some(ff) = font_family {
                    let esc = quick_xml::escape::escape(ff);
                    inner.push_str(&format!("<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"));
                }
                let tag = if inner.is_empty() {
                    format!("<a:rPr{attrs}/>")
                } else {
                    format!("<a:rPr{attrs}>{inner}</a:rPr>")
                };
                edits.push((r.inner_span.start..r.inner_span.start, tag.into_bytes()));
            }
        }
    }
    // Apply splices from back to front so byte offsets remain valid.
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}


/// Character-level formatting for a single `<a:r>` run (PPT-2.3 canvas rich text).
pub(crate) fn op_set_run_text_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    paragraph_index: usize,
    run_index: usize,
    font_size_pt: Option<f32>,
    font_family: Option<&str>,
    color_hex: Option<&str>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
) -> Result<()> {
    if let Some(sz) = font_size_pt {
        if !(4.0..=400.0).contains(&sz) {
            return Err("font size out of range (4..=400pt)".into());
        }
    }
    if let Some(ff) = font_family {
        validate_xml_text(ff)?;
    }
    if let Some(hex) = color_hex {
        let clean = hex.trim_start_matches('#');
        if clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid color hex".into());
        }
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let paragraphs = shape.path(&["p:txBody", "a:p"]);
    let paragraph = paragraphs.get(paragraph_index).ok_or_else(|| {
        format!(
            "paragraph index {paragraph_index} out of range (paragraphs={})",
            paragraphs.len()
        )
    })?;
    let runs = paragraph.path(&["a:r"]);
    let run = runs.get(run_index).ok_or_else(|| {
        format!("run index {run_index} out of range (runs={})", runs.len())
    })?;

    let mut out = xml.to_vec();
    if let Some(rpr) = run.path(&["a:rPr"]).into_iter().next() {
        let mut attrs = rpr.attrs.clone();
        if let Some(sz) = font_size_pt {
            attrs.insert("sz".to_owned(), format!("{}", (sz * 100.0).round() as i32));
        }
        if let Some(b) = bold {
            attrs.insert("b".to_owned(), if b { "1" } else { "0" }.to_owned());
        }
        if let Some(i) = italic {
            attrs.insert("i".to_owned(), if i { "1" } else { "0" }.to_owned());
        }
        if let Some(u) = underline {
            attrs.insert("u".to_owned(), if u { "sng" } else { "none" }.to_owned());
        }
        if let Some(s) = strikethrough {
            attrs.insert(
                "strike".to_owned(),
                if s { "sngStrike" } else { "noStrike" }.to_owned(),
            );
        }
        let attr_str: String = attrs
            .iter()
            .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
            .collect();
        let ns = namespace_attrs_from_tag(&xml, &rpr.outer_span);
        let mut ranges: Vec<(usize, usize)> = rpr
            .children
            .iter()
            .filter(|child| matches!(child.name.as_str(), "a:solidFill" | "a:latin" | "a:ea"))
            .map(|child| {
                (
                    child.outer_span.start - rpr.inner_span.start,
                    child.outer_span.end - rpr.inner_span.start,
                )
            })
            .collect();
        ranges.sort_by(|a, b| b.0.cmp(&a.0));
        let mut inner =
            String::from_utf8_lossy(&xml[rpr.inner_span.clone()]).into_owned();
        for (start, end) in ranges {
            if end <= inner.len() {
                inner.replace_range(start..end, "");
            }
        }
        if let Some(hex) = color_hex {
            inner.insert_str(
                0,
                &format!(
                    "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                    hex.trim_start_matches('#').to_ascii_uppercase()
                ),
            );
        }
        if let Some(ff) = font_family {
            let esc = quick_xml::escape::escape(ff);
            inner.push_str(&format!(
                "<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"
            ));
        }
        let rebuilt = if inner.trim().is_empty() {
            format!("<a:rPr{ns}{attr_str}/>")
        } else {
            format!("<a:rPr{ns}{attr_str}>{inner}</a:rPr>")
        };
        out.splice(rpr.outer_span.clone(), rebuilt.into_bytes());
    } else {
        let mut attrs = String::new();
        if let Some(sz) = font_size_pt {
            attrs.push_str(&format!(" sz=\"{}\"", (sz * 100.0).round() as i32));
        }
        if let Some(b) = bold {
            attrs.push_str(&format!(" b=\"{}\"", if b { "1" } else { "0" }));
        }
        if let Some(i) = italic {
            attrs.push_str(&format!(" i=\"{}\"", if i { "1" } else { "0" }));
        }
        if let Some(u) = underline {
            attrs.push_str(&format!(" u=\"{}\"", if u { "sng" } else { "none" }));
        }
        if let Some(s) = strikethrough {
            attrs.push_str(&format!(
                " strike=\"{}\"",
                if s { "sngStrike" } else { "noStrike" }
            ));
        }
        let mut inner = String::new();
        if let Some(hex) = color_hex {
            inner.push_str(&format!(
                "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                hex.trim_start_matches('#').to_ascii_uppercase()
            ));
        }
        if let Some(ff) = font_family {
            let esc = quick_xml::escape::escape(ff);
            inner.push_str(&format!(
                "<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"
            ));
        }
        let tag = if inner.is_empty() {
            format!("<a:rPr{attrs}/>")
        } else {
            format!("<a:rPr{attrs}>{inner}</a:rPr>")
        };
        let pos = run.inner_span.start;
        out.splice(pos..pos, tag.into_bytes());
    }
    package.set(target_ref.slide_part.clone(), out)
}
