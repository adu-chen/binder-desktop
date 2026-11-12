//! DOC-CONVERT · 原始块复用、部件更新与 ZIP 写回编排。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::archive::{read_package, write_package, LoadedDocxPackage, PackagePartUpdates};
use super::blank::build_blank_docx_bytes;
use super::body::{split_document_body, RawBodyElement};
use super::html::{parse_html_to_top_blocks, NormalizedBlockContent};
use super::images::verify_docx_image_layouts;
use super::package::{
    choose_default_part_zip_path, register_package_rel_if_absent, PackageBuilderState,
};
use super::read::parse_docx_bytes_to_raw_html_and_context;
use super::sdt::{generate_cover_page_sdt_ooxml, patch_cover_page_sdt};
use super::sections::{
    apply_page_color_to_body_prefix, build_footer_xml, build_header_xml, build_or_update_sect_pr,
    find_default_sect_ref_rid_and_target, page_setup_equivalent,
    sync_settings_display_background_shape, DefaultRefAction,
};
use super::toc::generate_toc_sdt_ooxml;
use super::units::normalize_hex_color;
use super::write_blocks::{generate_paragraph_ooxml, generate_table_ooxml};
use super::xml::direct_child_elements;
use super::{
    PageSetupMeta, NS_A, NS_M, NS_PIC, NS_R, NS_WP, REL_TYPE_FOOTER, REL_TYPE_HEADER,
    REL_TYPE_SETTINGS,
};
use crate::doc::image_media;
use crate::ipc::IpcError;
use std::collections::BTreeMap;
use std::collections::BTreeSet;
use std::path::Path;

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-194, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-194
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=baseDocxBytesHtmlMediaDirAndOptionalPageSetup | out=patchedDocxBytes | consumer=edit_chain::patch_docx_with_html_and_page_setup
 */
/// 基于 `base_docx` 对编辑后的 `html` 与可选 `page_setup` 执行手术式块级 Patch 保存。
///
/// - 若所有块与 `base_docx` 初始块在语义和顺序上完全一致且页面设置未改变，直接返回 `base_docx.to_vec()`（100% 字节恒等）；
/// - 若部分块修改，未修改块直接复用 `base_docx` 的原始 XML 切片，其余 ZIP 条目原样保留；
/// - 若页面设置变化，双向同步 `<w:sectPr>`、`<w:background>`、`word/settings.xml`、默认页眉/页脚部件（保留既有非默认部件与样式）。
pub fn patch_docx_with_html_and_page_setup(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
    page_setup: Option<&PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    let (_, _, _, _, original, _) = parse_docx_bytes_to_raw_html_and_context(base_docx, None)?;
    if let Some(requested) = page_setup.and_then(|p| p.layout.as_ref()) {
        let mut global = original.clone();
        global.page_color = page_setup.and_then(|p| p.page_color.clone());
        let bytes = patch_document_package(base_docx, html, media_dir, Some(&global), true)?;
        return super::layout::patch_layout(
            &bytes,
            original
                .layout
                .as_ref()
                .ok_or_else(|| super::convert_fail("DOC_LAYOUT_MISSING"))?,
            requested,
        );
    }
    if original
        .layout
        .as_ref()
        .is_some_and(|l| l.sections.len() > 1)
        && page_setup.is_some_and(|p| !page_setup_equivalent(p, &original))
    {
        return Err(super::convert_fail(
            "DOC_LAYOUT_MIGRATION_REQUIRED: 旧页面快照涉及多节，无法安全自动套用",
        ));
    }
    patch_document_package(base_docx, html, media_dir, page_setup, false)
}

fn patch_document_package(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
    page_setup: Option<&PageSetupMeta>,
    preserve_section_layout: bool,
) -> Result<Vec<u8>, IpcError> {
    // 1. 保存前校验 HTML 中引用的本地图片资源必须存在
    let preflight = image_media::inspect_html_resources(html, media_dir)?;
    if !preflight.missing_resources.is_empty() {
        return Err(IpcError::new(
            "DOC_IMAGE_RESOURCE_MISSING",
            &format!(
                "检测到缺失的图片资源（{}），已拒绝覆盖原文档",
                preflight.missing_resources.join("、")
            ),
            true,
            false,
        ));
    }

    // 2. 解析 base_docx 的原始块与初始 HTML 块
    let (orig_raw_html, ctx, orig_elements, _metrics, orig_page_setup, orig_sect_pr_xml) =
        parse_docx_bytes_to_raw_html_and_context(base_docx, None)?;
    let orig_parsed_blocks = parse_html_to_top_blocks(&orig_raw_html);
    let mut orig_by_index: BTreeMap<usize, &NormalizedBlockContent> = BTreeMap::new();
    let mut orig_elem_by_index: BTreeMap<usize, &RawBodyElement> = BTreeMap::new();
    for el in &orig_elements {
        orig_elem_by_index.insert(el.docx_index, el);
    }
    for b in &orig_parsed_blocks {
        if let Some(idx) = b.docx_index {
            orig_by_index.insert(idx, &b.content);
        }
    }

    // 3. 解析当前编辑后的 HTML 块
    let mut edited_blocks = parse_html_to_top_blocks(html);

    // 去重 data-docx-index：若段落拆分导致两个块共享同一 docx_index，仅保留与原块匹配者或首个块，后续副本视为新块
    let mut index_counts: BTreeMap<usize, usize> = BTreeMap::new();
    for b in &edited_blocks {
        if let Some(idx) = b.docx_index {
            *index_counts.entry(idx).or_insert(0) += 1;
        }
    }
    let mut seen_indices: BTreeSet<usize> = BTreeSet::new();
    for b in &mut edited_blocks {
        if let Some(idx) = b.docx_index {
            if index_counts.get(&idx).copied().unwrap_or(0) > 1 {
                let matches_orig = orig_by_index
                    .get(&idx)
                    .is_some_and(|orig_c| *orig_c == &b.content);
                if matches_orig && !seen_indices.contains(&idx) {
                    seen_indices.insert(idx);
                } else {
                    b.docx_index = None;
                }
            } else {
                seen_indices.insert(idx);
            }
        }
    }

    // 对于缺少 data-docx-index 的块，若与同位置未使用的原块内容完全相等，则自动配对
    for (pos, b) in edited_blocks.iter_mut().enumerate() {
        if b.docx_index.is_none() && !seen_indices.contains(&pos) {
            if let Some(orig_c) = orig_by_index.get(&pos) {
                if *orig_c == &b.content {
                    b.docx_index = Some(pos);
                    seen_indices.insert(pos);
                }
            }
        }
    }

    // Legacy snapshots lacked a repeat-header flag. Carry it forward when
    // the table still has the source row and cell structure.
    for block in &mut edited_blocks {
        let Some(source) = block.docx_index.and_then(|index| orig_by_index.get(&index)) else {
            continue;
        };
        let (NormalizedBlockContent::Table(edited), NormalizedBlockContent::Table(original)) =
            (&mut block.content, *source)
        else {
            continue;
        };
        let same_structure = edited.rows.len() == original.rows.len()
            && edited.rows.iter().zip(&original.rows).all(|(left, right)| {
                left.len() == right.len()
                    && left
                        .iter()
                        .zip(right)
                        .all(|(a, b)| a.colspan == b.colspan && a.rowspan == b.rowspan)
            });
        if same_structure {
            for (current, source) in edited.row_headers.iter_mut().zip(&original.row_headers) {
                if current.is_none() {
                    *current = *source;
                }
            }
        }
    }

    // Source protection belongs to the base package.
    let retained_protected: BTreeSet<_> = edited_blocks
        .iter()
        .filter(|block| block.protected)
        .filter_map(|block| block.docx_index)
        .collect();
    let original_protected: BTreeSet<_> = orig_parsed_blocks
        .iter()
        .filter(|block| block.protected)
        .filter_map(|block| block.docx_index)
        .collect();
    if original_protected != retained_protected
        || edited_blocks.iter().filter(|block| block.protected).count() != retained_protected.len()
    {
        return Err(IpcError::new(
            "DOCX_PROTECTED_SOURCE_CHANGED",
            "编辑内容缺少原文档受保护对象或来源不匹配，已拒绝保存",
            false,
            false,
        ));
    }

    let has_toc_targets = edited_blocks.iter().any(|block| {
        matches!(&block.content, NormalizedBlockContent::Toc { entries, .. } if entries.iter().any(|entry| entry.target_block_id.is_some()))
    });
    let toc_package = has_toc_targets
        .then(|| read_package(base_docx))
        .transpose()?;
    let toc_bookmarks = if let Some(package) = &toc_package {
        super::toc::bookmark_requests(
            &mut edited_blocks,
            &orig_elem_by_index,
            &package.base_document_xml,
        )?
    } else {
        BTreeMap::new()
    };

    let has_cover_page = edited_blocks
        .iter()
        .any(|b| matches!(b.content, NormalizedBlockContent::CoverPage { .. }));
    let page_setup_changed = page_setup
        .is_some_and(|ps| !page_setup_equivalent(ps, &orig_page_setup))
        || (!preserve_section_layout && has_cover_page && !orig_sect_pr_xml.contains("<w:titlePg"));

    // 4. 快速路径：若块数量一致、每个块的 docx_index == 0..N 且内容与页面设置均未变，直接返回 base_docx 原始字节！
    if !page_setup_changed
        && toc_bookmarks.is_empty()
        && edited_blocks.len() == orig_elements.len()
        && edited_blocks.iter().enumerate().all(|(i, b)| {
            b.docx_index == Some(i)
                && (matches!(b.content, NormalizedBlockContent::Protected)
                    || orig_by_index
                        .get(&i)
                        .is_some_and(|orig_c| *orig_c == &b.content))
        })
    {
        image_media::verify_docx_images(html, base_docx, media_dir)?;
        verify_docx_image_layouts(html, base_docx)?;
        return Ok(base_docx.to_vec());
    }

    // 5. 读取 base_docx 中的所有 ZIP 条目与既有媒体（使用统一边界限制）
    let LoadedDocxPackage {
        zip_entries,
        existing_media,
        base_document_xml,
        has_numbering_xml,
    } = match toc_package {
        Some(package) => package,
        None => read_package(base_docx)?,
    };

    let (mut body_prefix, _orig_elems, mut sect_pr_xml, body_suffix) =
        split_document_body(&base_document_xml)?;
    // 确保 <w:document> 声明了绘图与公式所需的命名空间
    for (ns_prefix, ns_uri) in [
        ("xmlns:r=", NS_R),
        ("xmlns:m=", NS_M),
        ("xmlns:wp=", NS_WP),
        ("xmlns:a=", NS_A),
        ("xmlns:pic=", NS_PIC),
    ] {
        if !body_prefix.contains(ns_prefix) {
            if let Some(doc_pos) = body_prefix.find("<w:document") {
                if let Some(gt_rel) = body_prefix[doc_pos..].find('>') {
                    let insert_at = doc_pos + gt_rel;
                    let attr_name = ns_prefix.trim_end_matches('=');
                    body_prefix.insert_str(insert_at, &format!(r#" {attr_name}="{ns_uri}""#));
                }
            }
        }
    }

    let mut state = PackageBuilderState::new(&ctx, existing_media);
    let mut new_body_inner = String::new();

    if edited_blocks.is_empty() {
        new_body_inner.push_str("<w:p></w:p>");
    } else {
        for (position, block) in edited_blocks.iter().enumerate() {
            let bookmarks = toc_bookmarks
                .get(&position)
                .map(Vec::as_slice)
                .unwrap_or_default();
            // 手术式复用判定：有唯一 docx_index 且（protected 或 规范化内容未变）
            if let Some(idx) = block.docx_index {
                let is_unmodified = matches!(block.content, NormalizedBlockContent::Protected)
                    || orig_by_index
                        .get(&idx)
                        .is_some_and(|orig_c| *orig_c == &block.content);
                if is_unmodified {
                    if let Some(orig_el) = orig_elem_by_index.get(&idx) {
                        if bookmarks.is_empty() {
                            new_body_inner.push_str(&orig_el.full_slice_with_markers());
                        } else {
                            let mut raw = orig_el.raw_xml.clone();
                            super::toc::add_paragraph_bookmarks(&mut raw, bookmarks);
                            new_body_inner.push_str(&orig_el.leading_markers);
                            new_body_inner.push_str(&raw);
                            new_body_inner.push_str(&orig_el.trailing_markers);
                        }
                        continue;
                    }
                }
            }

            let orig_el = block
                .docx_index
                .and_then(|idx| orig_elem_by_index.get(&idx).copied());
            let orig_slice = orig_el.map(|el| el.raw_xml.as_str());
            if let Some(el) = orig_el {
                new_body_inner.push_str(&el.leading_markers);
            }
            match &block.content {
                NormalizedBlockContent::Paragraph(p) => {
                    let mut paragraph =
                        generate_paragraph_ooxml(p, orig_slice, &mut state, media_dir)?;
                    if let Some(raw) = orig_slice {
                        super::toc::restore_toc_bookmarks(&mut paragraph, raw);
                    }
                    super::toc::add_paragraph_bookmarks(&mut paragraph, bookmarks);
                    new_body_inner.push_str(&paragraph);
                }
                NormalizedBlockContent::Table(tbl) => {
                    new_body_inner.push_str(&generate_table_ooxml(
                        tbl, orig_slice, &mut state, media_dir,
                    )?);
                }
                NormalizedBlockContent::CoverPage {
                    title,
                    subtitle,
                    author,
                    date,
                } => {
                    if let Some(raw) = orig_slice {
                        new_body_inner
                            .push_str(&patch_cover_page_sdt(raw, [title, subtitle, author, date])?);
                    } else {
                        new_body_inner.push_str(&generate_cover_page_sdt_ooxml(
                            title, subtitle, author, date,
                        ));
                    }
                }
                NormalizedBlockContent::Toc {
                    title,
                    max_level,
                    entries,
                } => {
                    let tab_stop = super::toc::toc_tab_stop(
                        &orig_page_setup,
                        page_setup,
                        block.docx_index,
                        position,
                    );
                    if let (
                        Some(raw),
                        Some(NormalizedBlockContent::Toc {
                            title: source_title,
                            max_level: source_level,
                            entries: source_entries,
                        }),
                    ) = (
                        orig_slice,
                        block
                            .docx_index
                            .and_then(|index| orig_by_index.get(&index).copied()),
                    ) {
                        new_body_inner.push_str(&super::toc::patch_toc_sdt(
                            raw,
                            title,
                            *max_level,
                            entries,
                            title != source_title,
                            max_level != source_level || entries != source_entries,
                            tab_stop,
                        )?);
                    } else {
                        new_body_inner.push_str(&generate_toc_sdt_ooxml(
                            title, *max_level, entries, tab_stop,
                        ));
                    }
                }
                NormalizedBlockContent::ProtectedText { kind, edits } => {
                    if let Some(raw) = orig_slice {
                        let source_kind = super::body::detect_protected_kind("w:p", raw);
                        if source_kind != Some(kind.as_str())
                            || orig_el.is_some_and(|el| el.name != "w:p")
                        {
                            return Err(IpcError::new(
                                "DOCX_PROTECTED_TEXT_CHANGED",
                                "受保护对象的来源类型已变化",
                                true,
                                false,
                            ));
                        }
                        new_body_inner.push_str(&super::protected_text::patch(
                            raw,
                            edits.as_ref(),
                            kind,
                            &ctx,
                        )?);
                    }
                }
                NormalizedBlockContent::Protected => {
                    if let Some(raw_slice) = orig_slice {
                        new_body_inner.push_str(raw_slice);
                    }
                }
            }
            if let Some(el) = orig_el {
                new_body_inner.push_str(&el.trailing_markers);
            }
        }
    }

    let mut updated_header_xml: Option<String> = None;
    let mut header_target_zip_path: Option<String> = None;
    let mut updated_footer_xml: Option<String> = None;
    let mut footer_target_zip_path: Option<String> = None;
    let mut updated_settings_xml: Option<String> = None;

    if page_setup_changed {
        let effective_ps = page_setup.unwrap_or(&orig_page_setup);
        let opt_str = |s: &Option<String>| {
            s.as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_string)
        };
        let opt_color = |s: &Option<String>| s.as_deref().and_then(normalize_hex_color);

        let want_page_color = opt_color(&effective_ps.page_color).is_some();
        let page_color_changed =
            opt_color(&effective_ps.page_color) != opt_color(&orig_page_setup.page_color);
        if page_color_changed {
            body_prefix =
                apply_page_color_to_body_prefix(&body_prefix, effective_ps.page_color.as_deref());
        }

        let orig_settings_xml = zip_entries
            .iter()
            .find(|(name, _, _)| name == "word/settings.xml")
            .and_then(|(_, _, data)| String::from_utf8(data.clone()).ok());
        let needs_settings_sync = page_color_changed
            || (want_page_color
                && orig_settings_xml
                    .as_deref()
                    .is_none_or(|s| !s.contains("displayBackgroundShape")));
        if needs_settings_sync {
            updated_settings_xml = sync_settings_display_background_shape(
                orig_settings_xml.as_deref(),
                want_page_color,
            );
            if updated_settings_xml.is_some() {
                register_package_rel_if_absent(&mut state, REL_TYPE_SETTINGS, "settings.xml");
            }
        }

        let orig_sect_inner = direct_child_elements(&orig_sect_pr_xml)
            .into_iter()
            .next()
            .map(|el| el.inner_xml(&orig_sect_pr_xml))
            .unwrap_or("");
        let orig_default_header = find_default_sect_ref_rid_and_target(
            orig_sect_inner,
            "w:headerReference",
            &ctx,
            "word/header1.xml",
        );
        let orig_default_footer = find_default_sect_ref_rid_and_target(
            orig_sect_inner,
            "w:footerReference",
            &ctx,
            "word/footer1.xml",
        );

        let header_or_watermark_changed = opt_str(&effective_ps.header_text)
            != opt_str(&orig_page_setup.header_text)
            || opt_str(&effective_ps.watermark) != opt_str(&orig_page_setup.watermark);
        let footer_changed = opt_str(&effective_ps.footer_text)
            != opt_str(&orig_page_setup.footer_text)
            || effective_ps.show_page_number != orig_page_setup.show_page_number;

        let hdr_rid_owned: String;
        let header_action = if !header_or_watermark_changed {
            DefaultRefAction::KeepOriginal
        } else if let Some(hdr_xml) = build_header_xml(effective_ps) {
            let zip_path =
                choose_default_part_zip_path(orig_default_header.as_ref(), &zip_entries, "header");
            let rel_target = zip_path.trim_start_matches("word/");
            let rid = register_package_rel_if_absent(&mut state, REL_TYPE_HEADER, rel_target);
            header_target_zip_path = Some(zip_path);
            updated_header_xml = Some(hdr_xml);
            hdr_rid_owned = rid;
            DefaultRefAction::SetDefault(&hdr_rid_owned)
        } else {
            DefaultRefAction::RemoveDefault
        };

        let ftr_rid_owned: String;
        let footer_action = if !footer_changed {
            DefaultRefAction::KeepOriginal
        } else if let Some(ftr_xml) = build_footer_xml(effective_ps) {
            let zip_path =
                choose_default_part_zip_path(orig_default_footer.as_ref(), &zip_entries, "footer");
            let rel_target = zip_path.trim_start_matches("word/");
            let rid = register_package_rel_if_absent(&mut state, REL_TYPE_FOOTER, rel_target);
            footer_target_zip_path = Some(zip_path);
            updated_footer_xml = Some(ftr_xml);
            ftr_rid_owned = rid;
            DefaultRefAction::SetDefault(&ftr_rid_owned)
        } else {
            DefaultRefAction::RemoveDefault
        };

        if !preserve_section_layout {
            sect_pr_xml = build_or_update_sect_pr(
                &sect_pr_xml,
                effective_ps,
                has_cover_page,
                header_action,
                footer_action,
            );
        }
    }

    new_body_inner.push_str(&sect_pr_xml);
    let new_document_xml = format!("{body_prefix}{new_body_inner}{body_suffix}");
    let bytes = write_package(
        zip_entries,
        &state,
        has_numbering_xml,
        PackagePartUpdates {
            new_document_xml,
            header_target_zip_path,
            updated_header_xml,
            footer_target_zip_path,
            updated_footer_xml,
            updated_settings_xml,
        },
    )?;
    image_media::verify_docx_images(html, &bytes, media_dir)?;
    verify_docx_image_layouts(html, &bytes)?;
    Ok(bytes)
}

pub fn patch_docx_with_html(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
) -> Result<Vec<u8>, IpcError> {
    patch_docx_with_html_and_page_setup(base_docx, html, media_dir, None)
}

pub fn html_to_docx_with_page_setup(
    html: &str,
    media_dir: Option<&Path>,
    page_setup: Option<&PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    let blank = build_blank_docx_bytes()?;
    patch_docx_with_html_and_page_setup(&blank, html, media_dir, page_setup)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-195
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=editedHtmlAndOptionalMediaDir | out=docxArchiveBytes | consumer=edit_chain::html_to_docx | delegate=html_to_docx_with_page_setup
 */
/// 无原文档基线时，将编辑器 HTML 直接转换为标准 `.docx` 字节（零 Pandoc 进程）。
pub fn html_to_docx(html: &str, media_dir: Option<&Path>) -> Result<Vec<u8>, IpcError> {
    html_to_docx_with_page_setup(html, media_dir, None)
}
