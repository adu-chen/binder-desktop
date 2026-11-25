//! DOC-CONVERT · 段落、字符与表格 OOXML 生成。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::blocks::{NormalizedParagraph, NormalizedRun, NormalizedTable, ProtectedTextLayout, ProtectedTextRun};
use super::math::{latex_to_omml, omml_is_editable, omml_local_name, omml_to_latex};
use super::package::PackageBuilderState;
use super::styles::{
    detect_heading_level, detect_subtitle_style, detect_title_style, DocxStyleDef, ListKind,
};
use super::units::{match_standard_highlight_name, normalize_hex_color};
use super::xml::{
    direct_child_elements, escape_xml_attr, escape_xml_text, find_first_child, xml_attr,
};
use crate::ipc::IpcError;
use std::collections::BTreeMap;
use std::path::Path;

fn generate_run_ooxml(
    run: &NormalizedRun,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    match run {
        NormalizedRun::LineBreak => Ok("<w:r><w:br/></w:r>".to_string()),
        NormalizedRun::PageBreak => Ok(r#"<w:r><w:br w:type="page"/></w:r>"#.to_string()),
        NormalizedRun::Math { latex, display } => latex_to_omml(latex, *display),
        NormalizedRun::Image {
            src,
            alt,
            width_emu,
            height_emu,
            crop_pct,
        } => {
            let (r_id, px_w, px_h) = state.register_image(src, media_dir)?;
            let cx = width_emu.unwrap_or_else(|| (px_w as u64) * 9_525);
            let cy = height_emu.unwrap_or_else(|| {
                if let Some(w_emu) = *width_emu {
                    if px_w > 0 {
                        (w_emu * (px_h as u64)) / (px_w as u64)
                    } else {
                        w_emu
                    }
                } else {
                    (px_h as u64) * 9_525
                }
            });
            let doc_pr_id = state.alloc_doc_pr_id();
            let descr = escape_xml_attr(alt);
            let name = format!("Picture {doc_pr_id}");
            let src_rect_xml = match crop_pct {
                Some([t, r, b, l]) if *t > 0 || *r > 0 || *b > 0 || *l > 0 => format!(
                    r#"<a:srcRect t="{}" r="{}" b="{}" l="{}"/>"#,
                    u32::from((*t).min(45)) * 1000,
                    u32::from((*r).min(45)) * 1000,
                    u32::from((*b).min(45)) * 1000,
                    u32::from((*l).min(45)) * 1000,
                ),
                _ => String::new(),
            };
            Ok(format!(
                concat!(
                    "<w:r><w:drawing>",
                    r#"<wp:inline distT="0" distB="0" distL="0" distR="0">"#,
                    r#"<wp:extent cx="{cx}" cy="{cy}"/>"#,
                    r#"<wp:effectExtent l="0" t="0" r="0" b="0"/>"#,
                    r#"<wp:docPr id="{doc_pr_id}" name="{name}" descr="{descr}"/>"#,
                    "<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>",
                    "<a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">",
                    "<a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">",
                    "<pic:pic xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">",
                    "<pic:nvPicPr>",
                    r#"<pic:cNvPr id="{doc_pr_id}" name="{name}" descr="{descr}"/>"#,
                    "<pic:cNvPicPr/>",
                    "</pic:nvPicPr>",
                    "<pic:blipFill>",
                    r#"<a:blip r:embed="{r_id}"/>"#,
                    "{src_rect_xml}",
                    "<a:stretch><a:fillRect/></a:stretch>",
                    "</pic:blipFill>",
                    "<pic:spPr>",
                    r#"<a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>"#,
                    r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#,
                    "</pic:spPr>",
                    "</pic:pic>",
                    "</a:graphicData>",
                    "</a:graphic>",
                    "</wp:inline>",
                    "</w:drawing></w:r>"
                ),
                cx = cx,
                cy = cy,
                doc_pr_id = doc_pr_id,
                name = name,
                descr = descr,
                r_id = r_id,
                src_rect_xml = src_rect_xml,
            ))
        }
        NormalizedRun::Text {
            text,
            bold,
            italic,
            underline,
            strike,
            vert_align,
            code,
            color,
            highlight,
            font_size_half_pt,
            font_family,
            link_href,
        } => {
            let mut rpr = String::new();
            if *code {
                rpr.push_str(r#"<w:rStyle w:val="VerbatimChar"/><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>"#);
            } else if let Some(ref ff) = font_family {
                let esc = escape_xml_attr(ff);
                rpr.push_str(&format!(
                    r#"<w:rFonts w:ascii="{esc}" w:hAnsi="{esc}" w:eastAsia="{esc}" w:cs="{esc}"/>"#
                ));
            }
            if link_href.is_some() && !*underline && color.is_none() {
                rpr.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
            }
            if *bold {
                rpr.push_str("<w:b/><w:bCs/>");
            }
            if *italic {
                rpr.push_str("<w:i/><w:iCs/>");
            }
            if *underline || link_href.is_some() {
                rpr.push_str(r#"<w:u w:val="single"/>"#);
            }
            if *strike {
                rpr.push_str("<w:strike/>");
            }
            if let Some(ref hex) = color {
                rpr.push_str(&format!(r#"<w:color w:val="{hex}"/>"#));
            } else if link_href.is_some() {
                rpr.push_str(r#"<w:color w:val="0563C1"/>"#);
            }
            if let Some(half_pt) = font_size_half_pt {
                rpr.push_str(&format!(
                    r#"<w:sz w:val="{half_pt}"/><w:szCs w:val="{half_pt}"/>"#
                ));
            }
            if let Some(ref hl) = highlight {
                if let Some(hl_name) = match_standard_highlight_name(hl) {
                    rpr.push_str(&format!(r#"<w:highlight w:val="{hl_name}"/>"#));
                } else if let Some(hex) = normalize_hex_color(hl) {
                    rpr.push_str(&format!(
                        r#"<w:shd w:val="clear" w:color="auto" w:fill="{hex}"/>"#
                    ));
                } else {
                    rpr.push_str(r#"<w:highlight w:val="yellow"/>"#);
                }
            }
            if let Some(ref va) = vert_align {
                rpr.push_str(&format!(
                    r#"<w:vertAlign w:val="{}"/>"#,
                    escape_xml_attr(va)
                ));
            }

            let rpr_xml = if rpr.is_empty() {
                String::new()
            } else {
                format!("<w:rPr>{rpr}</w:rPr>")
            };
            let run_xml = format!(
                r#"<w:r>{rpr_xml}<w:t xml:space="preserve">{}</w:t></w:r>"#,
                escape_xml_text(text)
            );
            if let Some(ref href) = link_href {
                let r_id = state.register_hyperlink(href);
                Ok(format!(
                    r#"<w:hyperlink r:id="{r_id}">{run_xml}</w:hyperlink>"#
                ))
            } else {
                Ok(run_xml)
            }
        }
    }
}

/// 从原 `<w:p>` 的 `<w:pPr>` 中提取未在 HTML 层显式建模但应当保留的子节点（如段落级 `<w:sectPr>`、`<w:spacing>`、`<w:ind>` 等）。
fn extract_preserved_ppr_children(
    paragraph: &NormalizedParagraph,
    orig_p_xml: Option<&str>,
    is_list_or_heading: bool,
    has_custom_spacing: bool,
    has_custom_ind: bool,
) -> String {
    let Some(raw) = orig_p_xml else {
        return String::new();
    };
    let Some(p_span) = direct_child_elements(raw).into_iter().next() else {
        return String::new();
    };
    let p_inner = p_span.inner_xml(raw);
    let Some(ppr_span) = find_first_child(p_inner, "w:pPr") else {
        return String::new();
    };
    let ppr_inner = ppr_span.inner_xml(p_inner);
    let mut kept = String::new();
    for child in direct_child_elements(ppr_inner) {
        match child.name.as_str() {
            // 始终保留段落内的分节符 <w:sectPr>
            "w:sectPr" => kept.push_str(child.full_xml(ppr_inner)),
            // 非标题/列表段落且未显式覆盖时保留原有的行距与缩进设置
            "w:spacing" if !is_list_or_heading && !has_custom_spacing => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:ind" if !is_list_or_heading && !has_custom_ind => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:keepNext" if paragraph.keep_next.is_none() => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:keepLines" if paragraph.keep_lines.is_none() => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:widowControl" if paragraph.widow_control.is_none() => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            _ => {}
        }
    }
    kept
}

fn original_paragraph_property<'a>(raw: Option<&'a str>, name: &str) -> Option<&'a str> {
    let raw = raw?;
    let root = direct_child_elements(raw).into_iter().next()?;
    let inner = root.inner_xml(raw);
    let props = find_first_child(inner, "w:pPr")?.inner_xml(inner);
    Some(find_first_child(props, name)?.full_xml(props))
}

fn extract_orig_ind_open_tag(orig_p_xml: Option<&str>) -> Option<String> {
    let raw = orig_p_xml?;
    let p_span = direct_child_elements(raw).into_iter().next()?;
    let p_inner = p_span.inner_xml(raw);
    let ppr_span = find_first_child(p_inner, "w:pPr")?;
    let ppr_inner = ppr_span.inner_xml(p_inner);
    let ind_span = find_first_child(ppr_inner, "w:ind")?;
    Some(ind_span.open_tag(ppr_inner).to_string())
}

fn build_merged_ind_xml(
    p: &NormalizedParagraph,
    orig_p_xml: Option<&str>,
    preserve_orig: bool,
) -> String {
    let mut ind_attrs = String::new();
    let orig_tag = if preserve_orig {
        extract_orig_ind_open_tag(orig_p_xml)
    } else {
        None
    };

    if let Some(left) = p.indent_left_twips {
        ind_attrs.push_str(&format!(r#" w:left="{left}""#));
    } else if let Some(ref tag) = orig_tag {
        for key in ["w:left", "w:start", "w:leftChars"] {
            if let Some(val) = xml_attr(tag, key) {
                ind_attrs.push_str(&format!(r#" {key}="{}""#, escape_xml_attr(&val)));
            }
        }
    }

    if let Some(right) = p.indent_right_twips {
        ind_attrs.push_str(&format!(r#" w:right="{right}""#));
    } else if let Some(ref tag) = orig_tag {
        for key in ["w:right", "w:end", "w:rightChars"] {
            if let Some(val) = xml_attr(tag, key) {
                ind_attrs.push_str(&format!(r#" {key}="{}""#, escape_xml_attr(&val)));
            }
        }
    }

    if let Some(first) = p.indent_first_line_twips {
        if first < 0 {
            ind_attrs.push_str(&format!(r#" w:hanging="{}""#, first.unsigned_abs()));
        } else {
            ind_attrs.push_str(&format!(r#" w:firstLine="{first}""#));
        }
    } else if let Some(ref tag) = orig_tag {
        for key in [
            "w:firstLine",
            "w:firstLineChars",
            "w:hanging",
            "w:hangingChars",
        ] {
            if let Some(val) = xml_attr(tag, key) {
                ind_attrs.push_str(&format!(r#" {key}="{}""#, escape_xml_attr(&val)));
            }
        }
    }

    format!("<w:ind{ind_attrs}/>")
}

fn is_structural_paragraph_style(sid: &str, styles: &BTreeMap<String, DocxStyleDef>) -> bool {
    detect_heading_level(sid, sid).is_some()
        || detect_title_style(sid, sid)
        || detect_subtitle_style(sid, sid)
        || sid.to_ascii_lowercase().contains("quote")
        || styles
            .get(sid)
            .is_some_and(|s| s.heading_level.is_some() || s.is_title || s.is_subtitle || s.is_quote)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-022
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=normalizedParagraphOriginalXmlAndPackageBuilderState | out=paragraphXml | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn generate_paragraph_ooxml(
    p: &NormalizedParagraph,
    orig_p_xml: Option<&str>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    let mut ppr_parts = String::new();
    let is_list_or_heading = p.heading_level.is_some() || p.list_kind.is_some() || p.is_quote;

    if let Some(lvl) = p.heading_level {
        let lvl = lvl.clamp(1, 6);
        let style_val = p
            .style_id
            .as_deref()
            .filter(|sid| {
                orig_p_xml.is_some()
                    && (state.styles.get(*sid).and_then(|s| s.heading_level) == Some(lvl)
                        || detect_heading_level(sid, sid) == Some(lvl))
            })
            .map(str::to_string)
            .unwrap_or_else(|| format!("Heading{lvl}"));
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(&style_val)
        ));
    } else if p.style_role.as_deref() == Some("title") {
        let style_val = p.style_id.as_deref().unwrap_or("Title");
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(style_val)
        ));
    } else if p.style_role.as_deref() == Some("subtitle") {
        let style_val = p.style_id.as_deref().unwrap_or("Subtitle");
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(style_val)
        ));
    } else if p.is_quote {
        ppr_parts.push_str(r#"<w:pStyle w:val="Quote"/>"#);
    } else if let Some(kind) = p.list_kind {
        state.ensure_numbering_relationship();
        let ilvl = p.list_level.min(8);
        let source_num_id = original_paragraph_property(orig_p_xml, "w:numPr").and_then(|raw| {
            let root = direct_child_elements(raw).into_iter().next()?;
            let inner = root.inner_xml(raw);
            xml_attr(find_first_child(inner, "w:numId")?.open_tag(inner), "w:val")
        });
        let num_id = source_num_id
            .filter(|id| state.numbering_kind.get(&(id.clone(), ilvl)) == Some(&kind))
            .unwrap_or_else(|| match kind {
                ListKind::Bullet => state.bullet_num_id.clone(),
                ListKind::Ordered => state.ordered_num_id.clone(),
            });
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num_id}"/></w:numPr>"#
        ));
    } else if let Some(ref sid) = p.style_id {
        if !sid.eq_ignore_ascii_case("Normal")
            && !sid.eq_ignore_ascii_case("a")
            && !is_structural_paragraph_style(sid, &state.styles)
        {
            ppr_parts.push_str(&format!(r#"<w:pStyle w:val="{}"/>"#, escape_xml_attr(sid)));
        }
    }

    for (tag, flag) in [
        ("w:keepNext", p.keep_next),
        ("w:keepLines", p.keep_lines),
        ("w:widowControl", p.widow_control),
    ] {
        if let Some(flag) = flag {
            ppr_parts.push_str(&format!(
                r#"<{tag} w:val="{}"/>"#,
                if flag { "1" } else { "0" }
            ));
        }
    }
    if p.page_break_before {
        ppr_parts.push_str("<w:pageBreakBefore/>");
    }

    let has_custom_spacing = p.line_height_240.is_some()
        || p.space_before_twips.is_some()
        || p.space_after_twips.is_some();
    if has_custom_spacing {
        let mut sp_attrs = String::new();
        if let Some(before) = p.space_before_twips {
            sp_attrs.push_str(&format!(r#" w:before="{before}""#));
        }
        if let Some(after) = p.space_after_twips {
            sp_attrs.push_str(&format!(r#" w:after="{after}""#));
        }
        if let Some(line) = p.line_height_240 {
            let rule = match p.line_rule.as_deref() {
                Some("exact") => "exact",
                Some("atLeast") => "atLeast",
                _ => "auto",
            };
            sp_attrs.push_str(&format!(r#" w:line="{line}" w:lineRule="{rule}""#));
        }
        ppr_parts.push_str(&format!("<w:spacing{sp_attrs}/>"));
    }

    let has_custom_ind = p.indent_left_twips.is_some()
        || p.indent_right_twips.is_some()
        || p.indent_first_line_twips.is_some();
    if has_custom_ind {
        ppr_parts.push_str(&build_merged_ind_xml(
            p,
            orig_p_xml,
            !is_list_or_heading && !p.is_callout,
        ));
    } else if p.is_callout {
        ppr_parts.push_str(r#"<w:ind w:left="240" w:right="240"/>"#);
    }

    if let Some(ref hex) = p.shading_hex {
        ppr_parts.push_str(&format!(
            r#"<w:shd w:val="clear" w:color="auto" w:fill="{hex}"/>"#
        ));
    }

    if p.is_callout {
        let border_hex = p.callout_border_color.as_deref().unwrap_or("3B82F6");
        let source_border = original_paragraph_property(orig_p_xml, "w:pBdr").filter(|xml| {
            let Some(root) = direct_child_elements(xml).into_iter().next() else {
                return false;
            };
            let inner = root.inner_xml(xml);
            find_first_child(inner, "w:left")
                .and_then(|left| xml_attr(left.open_tag(inner), "w:color"))
                .is_some_and(|color| color.eq_ignore_ascii_case(border_hex))
        });
        if let Some(source_border) = source_border {
            ppr_parts.push_str(source_border);
        } else {
            ppr_parts.push_str(&format!(
                r#"<w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="{border_hex}"/><w:left w:val="single" w:sz="24" w:space="10" w:color="{border_hex}"/><w:bottom w:val="single" w:sz="6" w:space="6" w:color="{border_hex}"/><w:right w:val="single" w:sz="6" w:space="6" w:color="{border_hex}"/></w:pBdr>"#
            ));
        }
    } else if let Some(ref bdr_hex) = p.border_bottom_color {
        ppr_parts.push_str(&format!(
            r#"<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="{bdr_hex}"/></w:pBdr>"#
        ));
    }

    if let Some(ref align) = p.align {
        let jc = match align.as_str() {
            "center" => "center",
            "right" => "right",
            "justify" => "both",
            _ => "left",
        };
        if jc != "left" {
            ppr_parts.push_str(&format!(r#"<w:jc w:val="{jc}"/>"#));
        }
    }

    ppr_parts.push_str(&extract_preserved_ppr_children(
        p,
        orig_p_xml,
        is_list_or_heading,
        has_custom_spacing,
        has_custom_ind || p.is_callout,
    ));

    let ppr_xml = if ppr_parts.is_empty() {
        String::new()
    } else {
        format!("<w:pPr>{ppr_parts}</w:pPr>")
    };

    let source_math = original_paragraph_math(orig_p_xml);
    let current_math: Vec<_> = p
        .runs
        .iter()
        .filter_map(|run| match run {
            NormalizedRun::Math { latex, display } => Some((latex.as_str(), *display)),
            _ => None,
        })
        .collect();
    let same_math_sequence = source_math
        .iter()
        .map(|(_, latex, display)| (latex.as_str(), *display))
        .eq(current_math.iter().copied());

    let mut runs_xml = String::new();
    let mut math_index = 0;
    let mut used_sources = vec![false; source_math.len()];
    for run in &p.runs {
        if let NormalizedRun::Math { latex, display } = run {
            let previous = if same_math_sequence {
                Some(math_index)
            } else {
                let mut candidates =
                    source_math
                        .iter()
                        .enumerate()
                        .filter(|(index, (_, value, mode))| {
                            !used_sources[*index] && value == latex && mode == display
                        });
                let first = candidates.next().map(|(index, _)| index);
                if candidates.next().is_some() {
                    return Err(IpcError::new(
                        "DOCX_MATH_SOURCE_AMBIGUOUS",
                        "此段落含有多个相同公式，无法安全定位要保留的原公式",
                        true,
                        false,
                    ));
                }
                first
            };
            math_index += 1;
            if let Some(index) = previous {
                used_sources[index] = true;
                runs_xml.push_str(source_math[index].0);
                continue;
            }
        }
        runs_xml.push_str(&generate_run_ooxml(run, state, media_dir)?);
    }
    if source_math
        .iter()
        .zip(used_sources)
        .any(|((xml, _, _), used)| !used && !omml_is_editable(xml))
    {
        return Err(IpcError::new(
            "DOCX_MATH_SOURCE_UNSUPPORTED",
            "该公式结构无法安全改写",
            true,
            false,
        ));
    }

    Ok(format!("<w:p>{ppr_xml}{runs_xml}</w:p>"))
}

fn original_paragraph_math(raw: Option<&str>) -> Vec<(&str, String, bool)> {
    let Some(raw) = raw else { return Vec::new() };
    let Some(root) = direct_child_elements(raw).into_iter().next() else {
        return Vec::new();
    };
    let nodes = if root.name == "w:p" {
        root.inner_xml(raw)
    } else {
        raw
    };
    direct_child_elements(nodes)
        .into_iter()
        .filter_map(|node| {
            let display = match omml_local_name(&node.name) {
                "oMathPara" => true,
                "oMath" => false,
                _ => return None,
            };
            let xml = node.full_xml(nodes);
            Some((xml, omml_to_latex(xml), display))
        })
        .collect()
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-023
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=normalizedTableOriginalXmlAndPackageBuilderState | out=tableXml | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn generate_table_ooxml(
    tbl: &NormalizedTable,
    orig_tbl_xml: Option<&str>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    // 计算列数
    let mut num_cols = 0usize;
    if let Some(first_row) = tbl.rows.first() {
        num_cols = first_row.iter().map(|c| c.colspan).sum();
    }
    num_cols = num_cols.max(1);

    // 若原表格存在，优先复用其 <w:tblPr>（及列数相同时的 <w:tblGrid>）
    let mut tbl_pr_xml = None;
    let mut tbl_grid_xml = None;
    if let Some(raw) = orig_tbl_xml {
        if let Some(tbl_span) = direct_child_elements(raw).into_iter().next() {
            let inner = tbl_span.inner_xml(raw);
            if let Some(pr) = find_first_child(inner, "w:tblPr") {
                tbl_pr_xml = Some(pr.full_xml(inner).to_string());
            }
            if let Some(grid) = find_first_child(inner, "w:tblGrid") {
                let grid_cols = direct_child_elements(grid.inner_xml(inner))
                    .iter()
                    .filter(|e| e.name == "w:gridCol")
                    .count();
                if grid_cols == num_cols {
                    tbl_grid_xml = Some(grid.full_xml(inner).to_string());
                }
            }
        }
    }

    let explicit_borders_xml: Option<&'static str> = match tbl.border_style.as_deref() {
        Some("horizontal") => Some(concat!(
            "<w:tblBorders>",
            r#"<w:top w:val="single" w:sz="12" w:space="0" w:color="334155"/>"#,
            r#"<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:bottom w:val="single" w:sz="12" w:space="0" w:color="334155"/>"#,
            r#"<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>"#,
            r#"<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            "</w:tblBorders>"
        )),
        Some("none") => Some(concat!(
            "<w:tblBorders>",
            r#"<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            r#"<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#,
            "</w:tblBorders>"
        )),
        Some("grid") => Some(concat!(
            "<w:tblBorders>",
            r#"<w:top w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:left w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:right w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            "</w:tblBorders>"
        )),
        _ => None,
    };

    let tbl_pr = if let Some(borders_xml) = explicit_borders_xml {
        if let Some(orig_pr) = tbl_pr_xml {
            if let Some(pr_span) = direct_child_elements(&orig_pr).into_iter().next() {
                let pr_inner = pr_span.inner_xml(&orig_pr);
                if let Some(b_span) = find_first_child(pr_inner, "w:tblBorders") {
                    format!(
                        "<w:tblPr>{}{}{}</w:tblPr>",
                        &pr_inner[..b_span.open_start],
                        borders_xml,
                        &pr_inner[b_span.close_end..],
                    )
                } else {
                    format!("<w:tblPr>{pr_inner}{borders_xml}</w:tblPr>")
                }
            } else {
                orig_pr
            }
        } else {
            format!(
                concat!(
                    "<w:tblPr>",
                    r#"<w:tblW w:w="0" w:type="auto"/>"#,
                    "{}",
                    r#"<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>"#,
                    "</w:tblPr>"
                ),
                borders_xml
            )
        }
    } else {
        tbl_pr_xml.unwrap_or_else(|| {
            concat!(
                "<w:tblPr>",
                r#"<w:tblW w:w="0" w:type="auto"/>"#,
                "<w:tblBorders>",
                r#"<w:top w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                r#"<w:left w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                r#"<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                r#"<w:right w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                r#"<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                r#"<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
                "</w:tblBorders>",
                r#"<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>"#,
                "</w:tblPr>"
            )
            .to_string()
        })
    };

    // 若 HTML 携带了列宽则按列宽生成 w:tblGrid 与 w:tcW；否则优先复用原有 tblGrid
    let default_col_tw = ((9000 / num_cols).max(720)) as u32;
    let has_explicit_widths = tbl.col_widths_px.iter().any(|w| w.is_some());
    let resolved_col_twips: Vec<u32> = (0..num_cols)
        .map(|ci| {
            tbl.col_widths_px
                .get(ci)
                .copied()
                .flatten()
                .map(|px| px.saturating_mul(15).max(360))
                .unwrap_or(default_col_tw)
        })
        .collect();

    let tbl_grid = if has_explicit_widths {
        let cols: String = resolved_col_twips
            .iter()
            .map(|w| format!(r#"<w:gridCol w:w="{w}"/>"#))
            .collect();
        format!("<w:tblGrid>{cols}</w:tblGrid>")
    } else {
        tbl_grid_xml.unwrap_or_else(|| {
            let cols: String = resolved_col_twips
                .iter()
                .map(|w| format!(r#"<w:gridCol w:w="{w}"/>"#))
                .collect();
            format!("<w:tblGrid>{cols}</w:tblGrid>")
        })
    };

    // 处理 rowspan (vMerge restart + continue)
    // pending_vmerge[col] = Some((remaining_rows, colspan, shading_hex))
    let mut pending_vmerge: Vec<Option<(usize, usize, Option<String>)>> = vec![None; num_cols];
    let mut rows_xml = String::new();

    for (row_index, row) in tbl.rows.iter().enumerate() {
        let is_header_row = tbl
            .row_headers
            .get(row_index)
            .copied()
            .flatten()
            .unwrap_or_else(|| !row.is_empty() && row.iter().all(|c| c.is_header));
        let tr_pr = if is_header_row {
            "<w:trPr><w:tblHeader/></w:trPr>"
        } else {
            ""
        };
        let mut cells_xml = String::new();
        let mut col = 0usize;
        let mut cell_iter = row.iter();

        while col < num_cols {
            if let Some((rem, span, ref shd)) = pending_vmerge[col].clone() {
                // 输出被 rowspan 覆盖的 vMerge continue 占位单元格
                let mut tc_pr = String::new();
                if has_explicit_widths {
                    let span_w: u32 = (col..col + span)
                        .filter_map(|ci| resolved_col_twips.get(ci).copied())
                        .sum();
                    if span_w > 0 {
                        tc_pr.push_str(&format!(r#"<w:tcW w:w="{span_w}" w:type="dxa"/>"#));
                    }
                }
                if span > 1 {
                    tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
                }
                tc_pr.push_str("<w:vMerge/>");
                if let Some(ref hex) = shd {
                    tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
                }
                cells_xml.push_str(&format!("<w:tc><w:tcPr>{tc_pr}</w:tcPr><w:p></w:p></w:tc>"));
                if rem > 1 {
                    pending_vmerge[col] = Some((rem - 1, span, shd.clone()));
                } else {
                    pending_vmerge[col] = None;
                }
                col += span;
                continue;
            }

            let Some(cell) = cell_iter.next() else {
                break;
            };
            let span = cell.colspan.max(1);
            let mut tc_pr = String::new();
            if has_explicit_widths {
                let span_w: u32 = (col..col + span)
                    .filter_map(|ci| resolved_col_twips.get(ci).copied())
                    .sum();
                if span_w > 0 {
                    tc_pr.push_str(&format!(r#"<w:tcW w:w="{span_w}" w:type="dxa"/>"#));
                }
            }
            if span > 1 {
                tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
            }
            if cell.rowspan > 1 {
                tc_pr.push_str(r#"<w:vMerge w:val="restart"/>"#);
                if col < pending_vmerge.len() {
                    pending_vmerge[col] = Some((cell.rowspan - 1, span, cell.shading_hex.clone()));
                }
            }
            if let Some(ref hex) = cell.shading_hex {
                tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
            }
            let tc_pr_xml = if tc_pr.is_empty() {
                String::new()
            } else {
                format!("<w:tcPr>{tc_pr}</w:tcPr>")
            };

            let mut cell_ps_xml = String::new();
            for p in &cell.paragraphs {
                cell_ps_xml.push_str(&generate_paragraph_ooxml(p, None, state, media_dir)?);
            }
            if cell_ps_xml.is_empty() {
                cell_ps_xml.push_str("<w:p></w:p>");
            }
            cells_xml.push_str(&format!("<w:tc>{tc_pr_xml}{cell_ps_xml}</w:tc>"));
            col += span;
        }

        // 若行内还有剩余未消费单元格（例如表格列数动态扩展）
        for cell in cell_iter {
            let span = cell.colspan.max(1);
            let mut tc_pr = String::new();
            if span > 1 {
                tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
            }
            if cell.rowspan > 1 {
                tc_pr.push_str(r#"<w:vMerge w:val="restart"/>"#);
            }
            if let Some(ref hex) = cell.shading_hex {
                tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
            }
            let tc_pr_xml = if tc_pr.is_empty() {
                String::new()
            } else {
                format!("<w:tcPr>{tc_pr}</w:tcPr>")
            };
            let mut cell_ps_xml = String::new();
            for p in &cell.paragraphs {
                cell_ps_xml.push_str(&generate_paragraph_ooxml(p, None, state, media_dir)?);
            }
            if cell_ps_xml.is_empty() {
                cell_ps_xml.push_str("<w:p></w:p>");
            }
            cells_xml.push_str(&format!("<w:tc>{tc_pr_xml}{cell_ps_xml}</w:tc>"));
        }

        rows_xml.push_str(&format!("<w:tr>{tr_pr}{cells_xml}</w:tr>"));
    }

    Ok(format!("<w:tbl>{tbl_pr}{tbl_grid}{rows_xml}</w:tbl>"))
}


/// 生成 Binder 创建的浮动文本框（VML textbox，`position:absolute`）。
/// 结构与 `protected_text::parse` 的 textbox 分支严格对应：外层 w:p > w:r > w:pict >
/// v:shape > v:textbox > w:txbxContent，文本仍落在普通 w:r/w:t 中，供后续受保护文本 patch 定位。
pub(super) fn generate_floating_text_box_ooxml(
    layout: &ProtectedTextLayout,
    block_id: Option<&str>,
    fallback_index: usize,
) -> Result<String, IpcError> {
    let (width, height, left, top) = text_box_geometry(&layout.box_style);
    let raw_id = block_id.unwrap_or("textbox");
    let id_suffix: String = raw_id
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .take(40)
        .collect();
    let shape_id = if id_suffix.is_empty() {
        format!("BinderTextBox{fallback_index}")
    } else {
        format!("BinderTextBox{id_suffix}")
    };
    let mut paragraphs = String::new();
    for line in &layout.lines {
        let align = line.align.as_deref().unwrap_or("");
        let mut ppr = String::new();
        if matches!(align, "left" | "center" | "right" | "justify") {
            ppr.push_str(&format!(r#"<w:pPr><w:jc w:val="{align}"/></w:pPr>"#));
        }
        let mut runs = String::new();
        for run in &line.runs {
            let (text, style) = match run {
                ProtectedTextRun::Text { text, style, .. } => (text, style),
                ProtectedTextRun::Locked { text, style, .. } => (text, style),
            };
            if text.is_empty() {
                continue;
            }
            let props = text_box_run_properties(style);
            let preserve = if text.trim() != text {
                r#" xml:space="preserve""#
            } else {
                ""
            };
            runs.push_str(&format!(
                "<w:r>{props}<w:t{preserve}>{}</w:t></w:r>",
                escape_xml_text(text)
            ));
        }
        if runs.is_empty() {
            paragraphs.push_str(&format!("<w:p>{ppr}</w:p>"));
        } else {
            paragraphs.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
        }
    }
    let style = format!(
        "position:absolute;margin-left:{left}pt;margin-top:{top}pt;width:{width}pt;height:{height}pt;z-index:251659264;mso-position-horizontal-relative:page;mso-position-vertical-relative:page"
    );
    Ok(format!(
        concat!(
            r#"<w:p><w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">"#,
            r#"<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>"#,
            r##"<v:shape id="{}" type="#_x0000_t202" style="{}" fillcolor="#FFFFFF" strokecolor="#B8B8B8" strokeweight="0.75pt">"##,
            r#"<v:textbox inset="7.2pt,3.6pt,7.2pt,3.6pt"><w:txbxContent>{}</w:txbxContent></v:textbox>"#,
            r#"</v:shape></w:pict></w:r></w:p>"#
        ),
        escape_xml_attr(&shape_id),
        escape_xml_attr(&style),
        paragraphs,
    ))
}

fn text_box_geometry(box_style: &str) -> (f64, f64, f64, f64) {
    let read = |name: &str| -> Option<f64> {
        box_style
            .split(';')
            .filter_map(|declaration| declaration.split_once(':'))
            .find_map(|(key, value)| {
                (key.trim().eq_ignore_ascii_case(name)).then(|| {
                    value
                        .trim()
                        .strip_suffix("pt")
                        .and_then(|v| v.parse::<f64>().ok())
                        .filter(|v| v.is_finite() && *v > 0.0)
                })?
            })
    };
    let width = read("width").unwrap_or(240.0).clamp(36.0, 1000.0);
    let height = read("min-height").or_else(|| read("height")).unwrap_or(96.0).clamp(24.0, 1000.0);
    let left = read("left").or_else(|| read("margin-left")).unwrap_or(72.0).clamp(0.0, 2000.0);
    let top = read("top").or_else(|| read("margin-top")).unwrap_or(96.0).clamp(0.0, 2000.0);
    (width, height, left, top)
}

fn text_box_run_properties(style: &str) -> String {
    let prop = |name: &str| -> Option<&str> {
        style.split(';').find_map(|declaration| {
            let (key, value) = declaration.split_once(':')?;
            key.trim().eq_ignore_ascii_case(name).then(|| value.trim())
        })
    };
    let mut out = String::new();
    if prop("font-weight").is_some_and(|value| value.eq_ignore_ascii_case("bold") || value == "700") {
        out.push_str("<w:b/>");
    }
    if prop("font-style").is_some_and(|value| value.eq_ignore_ascii_case("italic")) {
        out.push_str("<w:i/>");
    }
    if prop("text-decoration").is_some_and(|value| value.contains("underline")) {
        out.push_str(r#"<w:u w:val="single"/>"#);
    }
    if prop("text-decoration").is_some_and(|value| value.contains("line-through")) {
        out.push_str("<w:strike/>");
    }
    if let Some(color) = prop("color").and_then(normalize_hex_color) {
        out.push_str(&format!(r#"<w:color w:val="{color}"/>"#));
    }
    if let Some(size) = prop("font-size")
        .and_then(|value| value.strip_suffix("pt"))
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite() && *value > 0.0)
    {
        out.push_str(&format!(r#"<w:sz w:val="{}"/>"#, (size * 2.0).round() as u32));
    }
    if let Some(font) = prop("font-family") {
        let font = font.trim_matches(['"', '\'']).trim();
        if !font.is_empty() && !font.contains(['"', '<', '>', '&']) {
            out.push_str(&format!(
                r#"<w:rFonts w:ascii="{}" w:hAnsi="{}" w:eastAsia="{}"/>"#,
                escape_xml_attr(font),
                escape_xml_attr(font),
                escape_xml_attr(font),
            ));
        }
    }
    if let Some(background) = prop("background-color").and_then(normalize_hex_color) {
        out.push_str(&format!(
            r#"<w:shd w:val="clear" w:color="auto" w:fill="{background}"/>"#
        ));
    }
    if prop("vertical-align").is_some_and(|value| value.eq_ignore_ascii_case("super")) {
        out.push_str(r#"<w:vertAlign w:val="superscript"/>"#);
    } else if prop("vertical-align").is_some_and(|value| value.eq_ignore_ascii_case("sub")) {
        out.push_str(r#"<w:vertAlign w:val="subscript"/>"#);
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("<w:rPr>{out}</w:rPr>")
    }
}
