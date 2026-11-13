//! DOC-CONVERT · HTML 与 OOXML 图片对齐结果校验。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::detect_protected_kind;
use super::blocks::{NormalizedRun};
use super::html::{extract_html_align, parse_inline_html, ActiveInlineMarks};
use super::xml::{direct_child_elements, find_first_child, xml_attr};
use crate::doc::image_media;
use crate::ipc::IpcError;

fn verify_image_paragraph_alignment_from_tag(open: &str) -> &'static str {
    match extract_html_align(open).as_deref() {
        Some("center") => "center",
        Some("right") => "right",
        _ => "left",
    }
}

fn collect_html_image_alignments_recursive(fragment: &str, found: &mut Vec<Option<&'static str>>) {
    for el in direct_child_elements(fragment) {
        let tag = el.name.to_ascii_lowercase();
        let open = el.open_tag(fragment);
        if xml_attr(open, "data-docx-protected").as_deref() == Some("1") {
            continue;
        }
        if tag == "div" {
            let dt = xml_attr(open, "data-type").unwrap_or_default();
            if matches!(dt.as_str(), "cover-page" | "toc" | "math") {
                continue;
            }
            collect_html_image_alignments_recursive(el.inner_xml(fragment), found);
        } else if tag == "p" {
            let body = el.inner_xml(fragment);
            let mut runs = Vec::new();
            parse_inline_html(body, &ActiveInlineMarks::default(), &mut runs);
            let image_count = runs
                .iter()
                .filter(|r| matches!(r, NormalizedRun::Image { .. }))
                .count();
            if image_count > 0 {
                let only_ws_around = runs.iter().all(|r| match r {
                    NormalizedRun::Image { .. } => true,
                    NormalizedRun::Text { text, .. } => {
                        text.replace('\u{00a0}', " ").trim().is_empty()
                    }
                    _ => false,
                });
                let standalone = image_count == 1 && only_ws_around;
                found.push(standalone.then(|| verify_image_paragraph_alignment_from_tag(open)));
            }
        } else if matches!(
            tag.as_str(),
            "blockquote"
                | "ul"
                | "ol"
                | "li"
                | "table"
                | "thead"
                | "tbody"
                | "tfoot"
                | "tr"
                | "td"
                | "th"
        ) {
            collect_html_image_alignments_recursive(el.inner_xml(fragment), found);
        }
    }
}

pub(super) fn collect_standalone_image_paragraph_alignments(html: &str) -> Vec<Option<&'static str>> {
    let mut found = Vec::new();
    collect_html_image_alignments_recursive(html, &mut found);
    found
}

fn is_protected_docx_image_tag(name: &str) -> bool {
    matches!(
        name,
        "w:txbxContent"
            | "v:textbox"
            | "c:chart"
            | "w:ins"
            | "w:del"
            | "w:commentReference"
            | "w:commentRangeStart"
            | "w:commentRangeEnd"
            | "w:footnoteReference"
            | "w:endnoteReference"
            | "mc:AlternateContent"
            | "w:fldSimple"
            | "w:sdt"
            | "w:instrText"
    ) || name.starts_with("dgm:")
        || name.starts_with("w:customXml")
}

fn container_has_image_blip(xml: &str) -> bool {
    for child in direct_child_elements(xml) {
        if is_protected_docx_image_tag(&child.name) {
            continue;
        }
        if child.name == "a:blip" || child.name == "v:imagedata" {
            let open = child.open_tag(xml);
            if xml_attr(open, "r:embed").is_some() || xml_attr(open, "r:id").is_some() {
                return true;
            }
        }
        if container_has_image_blip(child.inner_xml(xml)) {
            return true;
        }
    }
    false
}

fn paragraph_has_rendered_docx_image(p_inner: &str) -> bool {
    for child in direct_child_elements(p_inner) {
        if is_protected_docx_image_tag(&child.name) {
            continue;
        }
        match child.name.as_str() {
            "w:r" => {
                let r_inner = child.inner_xml(p_inner);
                for sub in direct_child_elements(r_inner) {
                    if (sub.name == "w:drawing" || sub.name == "w:pict")
                        && container_has_image_blip(sub.inner_xml(r_inner))
                    {
                        return true;
                    }
                }
            }
            "w:hyperlink" => {
                let link_inner = child.inner_xml(p_inner);
                for sub in direct_child_elements(link_inner) {
                    if sub.name == "w:r" {
                        let r_inner = sub.inner_xml(link_inner);
                        for rsub in direct_child_elements(r_inner) {
                            if (rsub.name == "w:drawing" || rsub.name == "w:pict")
                                && container_has_image_blip(rsub.inner_xml(r_inner))
                            {
                                return true;
                            }
                        }
                    }
                }
            }
            "w:drawing" | "w:pict" => {
                if container_has_image_blip(child.inner_xml(p_inner)) {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

fn paragraph_direct_jc_alignment(p_inner: &str) -> &'static str {
    let Some(ppr) = find_first_child(p_inner, "w:pPr") else {
        return "left";
    };
    let ppr_inner = ppr.inner_xml(p_inner);
    let Some(jc) = find_first_child(ppr_inner, "w:jc") else {
        return "left";
    };
    match xml_attr(jc.open_tag(ppr_inner), "w:val")
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "center" => "center",
        "right" | "end" => "right",
        _ => "left",
    }
}

fn collect_docx_image_drawing_alignments(doc_xml: &str) -> Vec<&'static str> {
    let mut result = Vec::new();
    let Some(doc_el) = direct_child_elements(doc_xml)
        .into_iter()
        .find(|e| e.name == "w:document" || e.name.ends_with(":document"))
    else {
        return result;
    };
    let doc_inner = doc_el.inner_xml(doc_xml);
    let Some(body_el) = direct_child_elements(doc_inner)
        .into_iter()
        .find(|e| e.name == "w:body" || e.name.ends_with(":body"))
    else {
        return result;
    };
    let body_inner = body_el.inner_xml(doc_inner);
    for elem in direct_child_elements(body_inner) {
        if elem.name == "w:p" {
            let p_raw = elem.full_xml(body_inner);
            if detect_protected_kind("w:p", p_raw).is_some() {
                continue;
            }
            let p_inner = elem.inner_xml(body_inner);
            if paragraph_has_rendered_docx_image(p_inner) {
                result.push(paragraph_direct_jc_alignment(p_inner));
            }
        } else if elem.name == "w:tbl" {
            let tbl_inner = elem.inner_xml(body_inner);
            for tr in direct_child_elements(tbl_inner) {
                if tr.name != "w:tr" {
                    continue;
                }
                let tr_inner = tr.inner_xml(tbl_inner);
                for tc in direct_child_elements(tr_inner) {
                    if tc.name != "w:tc" {
                        continue;
                    }
                    let tc_inner = tc.inner_xml(tr_inner);
                    for p in direct_child_elements(tc_inner) {
                        if p.name == "w:p" {
                            let p_inner = p.inner_xml(tc_inner);
                            if paragraph_has_rendered_docx_image(p_inner) {
                                result.push(paragraph_direct_jc_alignment(p_inner));
                            }
                        }
                    }
                }
            }
        }
    }
    result
}

/// 校验独立图片段落对齐（代替原 Pandoc/BINDER_IMAGE_LAYOUT_ 后处理校验，DOCX-NATIVE-ALIGNMENT-01）。
/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-024
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=editHtmlAndDocxArchiveBytes | out=imageAlignmentCheckOrIpcError | consumer=patch_docx_with_html_and_page_setup
 */
#[cfg(test)]
pub fn verify_docx_image_layouts(html: &str, docx: &[u8]) -> Result<(), IpcError> {
    verify_docx_image_alignments(&collect_standalone_image_paragraph_alignments(html), docx)
}

pub(super) fn verify_docx_image_alignments(expected: &[Option<&'static str>], docx: &[u8]) -> Result<(), IpcError> {
    let mut archive = image_media::open_bounded_zip_archive(docx, "DOC_IMAGE_LAYOUT_INVALID")?;
    let mut total_bytes = 0u64;
    let doc_xml = image_media::read_bounded_zip_by_name_string(
        &mut archive,
        "word/document.xml",
        &mut total_bytes,
        "DOC_IMAGE_LAYOUT_INVALID",
    )?;
    let actual = collect_docx_image_drawing_alignments(&doc_xml);
    if expected.len() != actual.len()
        || expected
            .iter()
            .zip(&actual)
            .any(|(exp, act)| exp.is_some_and(|value| value != *act))
    {
        return Err(IpcError::new(
            "DOC_IMAGE_LAYOUT_INVALID",
            &format!(
                "DOCX 独立图片段落对齐不一致（期望 {:?}，实际 {:?}）",
                expected, actual
            ),
            true,
            false,
        ));
    }
    Ok(())
}
