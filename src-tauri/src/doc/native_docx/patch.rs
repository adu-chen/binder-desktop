//! DOC-CONVERT · 原始块复用、部件更新与 ZIP 写回编排。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::archive::{
    prepare_package, read_package, write_package_splicing_base, LoadedDocxPackage,
    PackagePartUpdates,
};
use super::blank::build_blank_docx_bytes;
use super::body::{split_document_body, RawBodyElement};
use super::blocks::{NormalizedBlockContent, NormalizedTopBlock};
use super::html::parse_html_to_top_blocks;
use super::images::{collect_standalone_image_paragraph_alignments, verify_docx_image_alignments};
use super::package::{register_package_rel_if_absent, PackageBuilderState};
use super::read::parse_docx_bytes_to_raw_html_and_context;
use super::sdt::{generate_cover_page_sdt_ooxml, patch_cover_page_sdt};
use super::sections::{apply_page_color_to_body_prefix, sync_settings_display_background_shape};
use super::styles::DocxPackageContext;
use super::toc::generate_toc_sdt_ooxml;
use super::units::normalize_hex_color;
use super::write_blocks::{generate_paragraph_ooxml, generate_table_ooxml};
use super::{PageSetupMeta, NS_A, NS_M, NS_PIC, NS_R, NS_WP, REL_TYPE_SETTINGS};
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
    patch_submitted_blocks(base_docx, html, parse_html_to_top_blocks(html), media_dir, page_setup)
}

pub(super) fn patch_submitted_blocks(
    base_docx: &[u8],
    html: &str,
    edited_blocks: Vec<NormalizedTopBlock>,
    media_dir: Option<&Path>,
    page_setup: Option<&PageSetupMeta>,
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

    let expected_images = image_media::expected_docx_images(html)?;
    let expected_alignments = collect_standalone_image_paragraph_alignments(html);
    let (original_html, context, elements, _, original_page_setup, _) =
        parse_docx_bytes_to_raw_html_and_context(base_docx, None)?;
    let original = OriginalBlocks {
        context,
        elements,
        blocks: parse_html_to_top_blocks(&original_html),
        page_setup: original_page_setup,
    };
    let bytes = patch_docx_blocks(base_docx, original, edited_blocks, media_dir, page_setup)?;
    image_media::verify_docx_image_occurrences(&expected_images, &bytes, media_dir)?;
    verify_docx_image_alignments(&expected_alignments, &bytes)?;
    Ok(bytes)
}

struct OriginalBlocks {
    context: DocxPackageContext,
    elements: Vec<RawBodyElement>,
    blocks: Vec<NormalizedTopBlock>,
    page_setup: PageSetupMeta,
}

fn patch_docx_blocks(
    base_docx: &[u8],
    original: OriginalBlocks,
    mut edited_blocks: Vec<NormalizedTopBlock>,
    media_dir: Option<&Path>,
    page_setup: Option<&PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    let OriginalBlocks {
        context: ctx,
        elements: orig_elements,
        blocks: orig_parsed_blocks,
        page_setup: orig_page_setup,
    } = original;
    let original_layout = orig_page_setup
        .layout
        .as_ref()
        .ok_or_else(|| super::convert_fail("DOC_LAYOUT_MISSING"))?;
    let mut effective_layout =
        super::layout::normalize_requested_layout(&orig_page_setup, page_setup)?;
    let page_color = page_setup.map_or(orig_page_setup.page_color.as_deref(), |ps| {
        ps.page_color.as_deref()
    });
    let page_color_changed = page_color.and_then(normalize_hex_color)
        != orig_page_setup
            .page_color
            .as_deref()
            .and_then(normalize_hex_color);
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

    let boundary_indices: BTreeSet<_> = original_layout
        .sections
        .iter()
        .filter_map(|s| s.end_index)
        .collect();
    let expected_boundaries = || original_layout.sections.iter().filter_map(|s| s.end_index);
    let validate_boundaries = |blocks: &[super::blocks::NormalizedTopBlock]| {
        let submitted = blocks
            .iter()
            .filter_map(|b| b.docx_index)
            .filter(|index| boundary_indices.contains(index));
        if !submitted.eq(expected_boundaries()) {
            return Err(super::convert_fail(
                "DOC_LAYOUT_CONFLICT: 分节边界被删除、复制或重排",
            ));
        }
        Ok(())
    };
    validate_boundaries(&edited_blocks)?;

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
    validate_boundaries(&edited_blocks)?;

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

    if page_setup
        .and_then(|settings| settings.layout.as_ref())
        .is_none()
        && edited_blocks
            .iter()
            .any(|block| matches!(block.content, NormalizedBlockContent::CoverPage { .. }))
        && !orig_parsed_blocks
            .iter()
            .any(|block| matches!(block.content, NormalizedBlockContent::CoverPage { .. }))
    {
        if let Some(last) = effective_layout.sections.last_mut() {
            last.title_page = true;
        }
    }
    let layout_changed = effective_layout.sections != original_layout.sections
        || effective_layout.even_and_odd_headers != original_layout.even_and_odd_headers;
    let mut section_index = 0;
    let block_sections: Vec<_> = edited_blocks
        .iter()
        .map(|block| {
            let section = section_index;
            if block
                .docx_index
                .is_some_and(|index| boundary_indices.contains(&index))
            {
                section_index += 1;
            }
            section
        })
        .collect();
    let toc_tab_stops = |index: usize, position: usize| {
        let source_section = original_layout
            .sections
            .iter()
            .rev()
            .find(|section| section.start_index <= index)
            .unwrap_or(&original_layout.sections[0]);
        (
            super::toc::toc_tab_stop(source_section),
            super::toc::toc_tab_stop(&effective_layout.sections[block_sections[position]]),
        )
    };
    let needs_toc_geometry = |position: usize, block: &super::blocks::NormalizedTopBlock| {
        matches!(block.content, NormalizedBlockContent::Toc { .. })
            && block.docx_index.is_some_and(|index| {
                let (before, after) = toc_tab_stops(index, position);
                before != after
                    && orig_elem_by_index.get(&index).is_some_and(|element| {
                        super::toc::has_generated_toc_tab(&element.raw_xml, before)
                    })
            })
    };

    // 4. 快速路径：若块数量一致、每个块的 docx_index == 0..N 且内容与页面设置均未变，直接返回 base_docx 原始字节！
    if !page_color_changed
        && toc_bookmarks.is_empty()
        && edited_blocks.len() == orig_elements.len()
        && edited_blocks.iter().enumerate().all(|(i, b)| {
            b.docx_index == Some(i)
                && !needs_toc_geometry(i, b)
                && (matches!(b.content, NormalizedBlockContent::Protected { .. })
                    || orig_by_index
                        .get(&i)
                        .is_some_and(|orig_c| *orig_c == &b.content))
        })
    {
        let bytes = if layout_changed {
            let loaded = toc_package.map_or_else(|| read_package(base_docx), Ok)?;
            let mut entries = loaded.zip_entries;
            super::layout::patch_layout(&mut entries, original_layout, &effective_layout)?;
            write_package_splicing_base(base_docx, entries, &loaded.original_fingerprints)?
        } else {
            base_docx.to_vec()
        };
        return Ok(bytes);
    }

    // 5. 读取 base_docx 中的所有 ZIP 条目与既有媒体（使用统一边界限制）
    let LoadedDocxPackage {
        zip_entries,
        original_fingerprints,
        existing_media,
        base_document_xml,
        has_numbering_xml,
    } = match toc_package {
        Some(package) => package,
        None => read_package(base_docx)?,
    };

    let (mut body_prefix, _orig_elems, sect_pr_xml, body_suffix) =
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
    state.reserve_drawing_ids(&base_document_xml)?;
    let mut new_body_inner = String::new();

    if edited_blocks.is_empty() {
        new_body_inner.push_str("<w:p></w:p>");
    } else {
        for (position, block) in edited_blocks.iter().enumerate() {
            let orig_el = block
                .docx_index
                .and_then(|idx| orig_elem_by_index.get(&idx).copied());
            let orig_slice = orig_el.map(|el| el.raw_xml.as_str());
            let section = &effective_layout.sections[block_sections[position]];
            let bookmarks = toc_bookmarks
                .get(&position)
                .map(Vec::as_slice)
                .unwrap_or_default();
            // 手术式复用判定：有唯一 docx_index 且（protected 或 规范化内容未变）
            if let Some(idx) = block.docx_index {
                let is_unmodified = matches!(block.content, NormalizedBlockContent::Protected { .. })
                    || orig_by_index
                        .get(&idx)
                        .is_some_and(|orig_c| *orig_c == &block.content);
                if is_unmodified && !needs_toc_geometry(position, block) {
                    if let Some(orig_el) = orig_el {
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

            if let Some(el) = orig_el {
                new_body_inner.push_str(&el.leading_markers);
            }
            match &block.content {
                NormalizedBlockContent::ColumnChart(rows) => {
                    new_body_inner.push_str(&super::chart::write(rows, orig_slice, &mut state)?);
                }
                NormalizedBlockContent::Shape(shape) => {
                    new_body_inner.push_str(&super::shape_write::write_shape(&shape.as_ref().into(), orig_slice, &mut state)?);
                }
                NormalizedBlockContent::Paragraph(p) => {
                    let orig_p = block
                        .docx_index
                        .and_then(|idx| orig_by_index.get(&idx).copied())
                        .and_then(|c| match c {
                            NormalizedBlockContent::Paragraph(op) => Some(op),
                            _ => None,
                        });
                    let mut paragraph = match (orig_slice, orig_p) {
                        (Some(raw), Some(op)) => {
                            if let Some(patched) =
                                super::text_patch::try_patch_paragraph_text_in_place(raw, op, p)
                            {
                                patched
                            } else {
                                generate_paragraph_ooxml(p, orig_slice, &mut state, media_dir)?
                            }
                        }
                        _ => generate_paragraph_ooxml(p, orig_slice, &mut state, media_dir)?,
                    };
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
                    lines,
                    page_break,
                    owned,
                    ..
                } => {
                    if let Some(raw) = orig_slice {
                        let texts: Vec<String> = lines.iter().map(|line| line.text.clone()).collect();
                        // 文本未变 → 原样保留（含未改动封面零字节变化）；文本或格式有变 →
                        // Binder 生成的封面整块重生成，导入封面仍按行补丁文本。
                        let unchanged = super::sdt::cover_texts_unchanged(raw, &texts)?;
                        if unchanged {
                            new_body_inner.push_str(raw);
                        } else if *owned {
                            new_body_inner.push_str(&super::sdt::generate_cover_sdt_from_lines(
                                lines,
                                *page_break,
                                &mut state,
                                media_dir,
                            )?);
                        } else {
                            new_body_inner.push_str(&patch_cover_page_sdt(raw, &texts)?);
                        }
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
                    ..
                } => {
                    let tab_stop = super::toc::toc_tab_stop(section);
                    if let (
                        Some(original_index),
                        Some(raw),
                        Some(NormalizedBlockContent::Toc {
                            title: source_title,
                            max_level: source_level,
                            entries: source_entries,
                            ..
                        }),
                    ) = (
                        block.docx_index,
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
                            toc_tab_stops(original_index, position),
                        )?);
                    } else {
                        new_body_inner.push_str(&generate_toc_sdt_ooxml(
                            title, *max_level, entries, tab_stop,
                        ));
                    }
                }
                NormalizedBlockContent::ProtectedText { kind, edits, layout } => {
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
                    } else if kind == "textbox" {
                        let layout = layout.as_ref().ok_or_else(|| {
                            IpcError::new(
                                "DOCX_TEXTBOX_INVALID",
                                "无法解析文本框内容，已拒绝保存",
                                true,
                                false,
                            )
                        })?;
                        new_body_inner.push_str(&super::write_blocks::generate_floating_text_box_ooxml(
                            layout,
                            block.block_id.as_deref(),
                            position,
                        )?);
                    } else {
                        return Err(IpcError::new(
                            "DOCX_PROTECTED_TEXT_CHANGED",
                            "缺少受保护对象的来源 XML",
                            true,
                            false,
                        ));
                    }
                }
                NormalizedBlockContent::Protected { .. } => {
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

    let updated_settings_xml = if page_color_changed {
        body_prefix = apply_page_color_to_body_prefix(&body_prefix, page_color);
        let settings = zip_entries
            .iter()
            .find(|(name, _, _)| name == "word/settings.xml")
            .and_then(|(_, _, data)| std::str::from_utf8(data).ok());
        let updated = sync_settings_display_background_shape(
            settings,
            page_color.and_then(normalize_hex_color).is_some(),
        );
        if updated.is_some() {
            register_package_rel_if_absent(&mut state, REL_TYPE_SETTINGS, "settings.xml");
        }
        updated
    } else {
        None
    };

    new_body_inner.push_str(&sect_pr_xml);
    let new_document_xml = format!("{body_prefix}{new_body_inner}{body_suffix}");
    if !layout_changed {
        let (_, resulting_elements, _, _) = split_document_body(&new_document_xml)?;
        if super::layout::section_count(&resulting_elements) != effective_layout.sections.len() {
            return Err(super::convert_fail(
                "DOC_LAYOUT_CONFLICT: 分节边界已被编辑删除，不能自动合并页面设置",
            ));
        }
    }
    let mut entries = prepare_package(
        zip_entries,
        state,
        has_numbering_xml,
        PackagePartUpdates {
            new_document_xml,
            updated_settings_xml,
        },
    );
    if layout_changed {
        super::layout::patch_layout(&mut entries, original_layout, &effective_layout)?;
    }
    write_package_splicing_base(base_docx, entries, &original_fingerprints)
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
