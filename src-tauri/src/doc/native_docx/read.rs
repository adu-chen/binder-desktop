//! DOC-CONVERT · 受限 ZIP 读取、编辑 HTML 与恢复报告编排。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::{
    assemble_top_blocks_html, detect_protected_kind, protected_kind_label, split_document_body,
    OpenMetrics, RawBodyElement, RenderedTopBlock,
};
use super::math::render_omml_html;
use super::read_paragraphs::render_paragraph_top_block;
use super::read_runs::extract_plain_text_from_w_t;
use super::read_tables::{protected_table_kind, render_table_top_block};
use super::sdt::try_render_cover_page_sdt;
use super::sections::extract_page_setup;
use super::styles::{
    parse_numbering_xml, parse_rels_xml, parse_styles_xml_with_theme, parse_theme_xml,
    DocxPackageContext,
};
use super::toc::try_render_toc_sdt;
use super::xml::escape_html_text;
use super::{convert_fail, PageSetupMeta};
use crate::doc::block_backfill;
use crate::doc::docx_cell_shading::CellShadingRecovery;
use crate::doc::docx_color::ColorRecovery;
use crate::doc::edit_chain::EditHtml;
use crate::doc::image_media;
use crate::doc::image_media::ImageRecovery;
use crate::doc::style_subset;
use crate::ipc::IpcError;
use std::collections::BTreeMap;
use std::path::Path;

pub(super) fn is_safe_media_entry_name(rel_media: &str) -> bool {
    !rel_media.is_empty()
        && !rel_media.contains('\\')
        && !rel_media.contains('\0')
        && Path::new(rel_media)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-020
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=docxArchiveBytesAndOptionalMediaDirectory | out=editHtmlPackageContextOriginalSlicesAndOpenMetrics | consumer=docx_to_edit_html
 */
pub(super) fn parse_docx_bytes_to_raw_html_and_context(
    source_docx: &[u8],
    work_dir: Option<&Path>,
) -> Result<DocxProjection, IpcError> {
    read_docx_projection(source_docx, work_dir)
}

pub(super) fn read_page_metadata(bytes: &[u8]) -> Result<PageSetupMeta, IpcError> {
    Ok(read_docx_source(bytes, None)?.page_setup)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-211
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=docxBytes | out=topLevelParagraphBlocksFromOOXML | consumer=native_projection_migration
 */
/// 直接从 `word/document.xml` 产出顶层块（不经整篇 HTML）。
/// 覆盖段落、表格、封面与目录；受保护对象仍走既有渲染链，本函数不伪造它们。
#[cfg(test)]
fn protected_marker(
    docx_index: usize,
    kind_xml: &str,
    text_xml: &str,
    allow_label: bool,
) -> super::blocks::NormalizedTopBlock {
    let kind = super::body::detect_protected_kind("w:sdt", kind_xml).unwrap_or("object");
    let text = super::read_runs::extract_plain_text_from_w_t(text_xml);
    super::blocks::NormalizedTopBlock {
        block_id: None,
        docx_index: Some(docx_index),
        protected: true,
        content: super::blocks::NormalizedBlockContent::Protected {
            kind: kind.to_string(),
            fallback: if text.trim().is_empty() {
                // 打开侧对表格不写占位标签（渲染为空表体），只有 SDT/其它对象回退为类型标签。
                if allow_label {
                    super::body::protected_kind_label(kind).to_string()
                } else {
                    String::new()
                }
            } else {
                text
            },
        },
    }
}

#[cfg(test)]
fn block_for_element(
    element: &RawBodyElement,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<super::blocks::NormalizedTopBlock> {
    match element.name.as_str() {
        "w:p" => {
            if let Some(rows) = super::chart::read(&element.raw_xml, ctx) {
                return Some(super::blocks::NormalizedTopBlock { block_id: None, docx_index: Some(element.docx_index), protected: false, content: super::blocks::NormalizedBlockContent::ColumnChart(rows) });
            }
            if let Some(shape) = super::shape_read::parse_shape_with_widths(&element.raw_xml, &ctx.theme.colors, &ctx.theme.line_widths) {
                return Some(super::blocks::NormalizedTopBlock {
                    block_id: None,
                    docx_index: Some(element.docx_index),
                    protected: false,
                    content: super::blocks::NormalizedBlockContent::Shape(Box::new(shape)),
                });
            }
            super::read_paragraphs::render_paragraph_block(
                element.docx_index,
                &element.raw_xml,
                ctx,
                metrics,
            )
        }
        "w:tbl" => {
            // 受保护表格在打开侧被整体标记为受保护对象，块层必须与之一致，不能展开成普通表格。
            if super::read_tables::protected_table_kind(&element.raw_xml).is_some() {
                Some(protected_marker(
                    element.docx_index,
                    &element.raw_xml,
                    // 受保护表格在打开侧渲染为空表体（嵌套文本框内容不展开），fallback 与之一致。
                    "",
                    false,
                ))
            } else {
                super::read_tables::render_table_block(
                    element.docx_index,
                    &element.raw_xml,
                    ctx,
                    metrics,
                )
            }
        }
        "w:sdt" => super::sdt::render_cover_block(
            element.docx_index,
            &element.raw_xml,
            ctx,
            metrics,
        )
            .or_else(|| super::toc::render_toc_block(element.docx_index, &element.raw_xml))
            // 既非封面也非目录的 SDT，打开侧回退为受保护只读块。
            .or_else(|| Some(protected_marker(
                element.docx_index,
                &element.raw_xml,
                &element.raw_xml,
                true,
            ))),
        "m:oMathPara" | "m:oMath" => {
            let formula =
                super::math::project_formula(&element.raw_xml, element.name == "m:oMathPara");
            (!formula.latex.is_empty()).then(|| super::blocks::NormalizedTopBlock {
                block_id: None,
                docx_index: Some(element.docx_index),
                protected: false,
                content: super::blocks::NormalizedBlockContent::Paragraph(
                    super::blocks::NormalizedParagraph {
                        runs: vec![super::blocks::NormalizedRun::Math {
                            latex: formula.latex,
                            display: formula.display,
                        }],
                        ..Default::default()
                    },
                ),
            })
        }
        // 其余顶层对象在打开侧一律回退为受保护只读块。
        _ => Some(protected_marker(
            element.docx_index,
            &element.raw_xml,
            &element.raw_xml,
            true,
        )),
    }
}

/// 双跑对照专用：独立读取 docx 并产出块列表，供测试与原生投影逐块比较。
#[cfg(test)]
pub(super) fn read_docx_blocks(
    bytes: &[u8],
) -> Result<Vec<super::blocks::NormalizedTopBlock>, IpcError> {
    let source = read_docx_source(bytes, None)?;
    let mut metrics = empty_open_metrics(source.detected_resources);
    Ok(source
        .elements
        .iter()
        .filter_map(|element| block_for_element(element, &source.context, &mut metrics))
        .collect())
}

#[cfg(test)]
pub(super) fn read_saved_revision_paragraphs(
    bytes: &[u8],
    indices: impl IntoIterator<Item = usize>,
) -> Result<(PageSetupMeta, BTreeMap<usize, String>), IpcError> {
    let indices: std::collections::BTreeSet<_> = indices.into_iter().collect();
    let source = read_docx_source(bytes, None)?;
    let layout = source.page_setup.layout.as_ref().ok_or_else(|| convert_fail("DOC_LAYOUT_MISSING"))?;
    let mut metrics = empty_open_metrics(source.detected_resources);
    let mut paragraphs = BTreeMap::new();
    for &index in &indices {
        let element = source.elements.get(index)
            .filter(|element| element.docx_index == index && element.name == "w:p")
            .ok_or_else(|| convert_fail("无法定位保存后的修订段落"))?;
        let RenderedTopBlock::Normal(markup) =
            render_paragraph_top_block(index, &element.raw_xml, &source.context, &mut metrics)
        else {
            // Grouped paragraphs need the same surrounding context as a full reopen.
            let (html, _) = render_docx_source(&source)?;
            let paragraphs = super::xml::direct_child_elements(&html)
                .into_iter()
                .filter_map(|element| {
                    let index = super::xml::xml_attr(element.open_tag(&html), "data-docx-index")?
                        .parse().ok()?;
                    indices.contains(&index).then(|| (index, element.full_xml(&html).to_owned()))
                })
                .collect();
            return Ok((source.page_setup, paragraphs));
        };
        paragraphs.insert(index, super::layout::annotate_html(markup, layout));
    }
    Ok((source.page_setup, paragraphs))
}

type DocxProjection = (
    String,
    DocxPackageContext,
    Vec<RawBodyElement>,
    OpenMetrics,
    PageSetupMeta,
    String,
);

struct DocxSource {
    context: DocxPackageContext,
    elements: Vec<RawBodyElement>,
    page_setup: PageSetupMeta,
    section_properties: String,
    detected_resources: usize,
}

fn read_docx_source(
    source_docx: &[u8],
    work_dir: Option<&Path>,
) -> Result<DocxSource, IpcError> {
    let mut archive = image_media::open_bounded_zip_archive(source_docx, "DOC_CONVERT_FAILED")?;
    let mut total_bytes = 0u64;

    let mut document_xml = String::new();
    let mut styles_xml = String::new();
    let mut theme_xml = String::new();
    let mut numbering_xml = String::new();
    let mut rels_xml = String::new();
    let mut other_relationships = Vec::new();
    let mut parts_xml: BTreeMap<String, String> = BTreeMap::new();
    let mut detected_resources = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| convert_fail(format!("读取 docx 条目失败: {e}")))?;
        let name = entry.name().to_string();
        if name == "word/document.xml" {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            document_xml = String::from_utf8(bytes)
                .map_err(|e| convert_fail(format!("word/document.xml UTF-8 无效: {e}")))?;
        } else if name == "word/styles.xml" {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Ok(s) = String::from_utf8(bytes) {
                styles_xml = s;
            }
        } else if name == "word/theme/theme1.xml" {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Ok(s) = String::from_utf8(bytes) {
                theme_xml = s;
            }
        } else if name == "word/numbering.xml" {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Ok(s) = String::from_utf8(bytes) {
                numbering_xml = s;
            }
        } else if name == "word/_rels/document.xml.rels" {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Ok(s) = String::from_utf8(bytes) {
                rels_xml = s;
            }
        } else if name.ends_with(".rels") {
            let bytes = image_media::read_bounded_zip_file_bytes(&mut entry, &name, &mut total_bytes, "DOC_CONVERT_FAILED")?;
            other_relationships.push((name, String::from_utf8_lossy(&bytes).into_owned()));
        } else if name.starts_with("word/")
            && !name.starts_with("word/media/")
            && name.ends_with(".xml")
        {
            let bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Ok(s) = String::from_utf8(bytes) {
                parts_xml.insert(name, s);
            }
        } else if name.starts_with("word/media/") && !name.ends_with('/') {
            let rel_media = name.trim_start_matches("word/");
            if !is_safe_media_entry_name(rel_media) {
                return Err(convert_fail(format!("非法 docx 媒体条目路径: {name}")));
            }
            detected_resources += 1;
            let media_bytes = image_media::read_bounded_zip_file_bytes(
                &mut entry,
                &name,
                &mut total_bytes,
                "DOC_CONVERT_FAILED",
            )?;
            if let Some(dir) = work_dir {
                let dest = dir.join(rel_media);
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|e| convert_fail(format!("创建媒体目录失败: {e}")))?;
                }
                std::fs::write(&dest, &media_bytes)
                    .map_err(|e| convert_fail(format!("写入媒体资源 {name} 失败: {e}")))?;
            }
        }
    }

    if document_xml.is_empty() {
        return Err(convert_fail("docx 缺少 word/document.xml"));
    }

    let theme = parse_theme_xml(&theme_xml);
    let styles = parse_styles_xml_with_theme(&styles_xml, &theme);
    let (numbering_kind, default_bullet_num_id, default_ordered_num_id, numbering_presentation) =
        parse_numbering_xml(&numbering_xml);
    let relationships = parse_rels_xml(&rels_xml);
    let default_paragraph_style =
        super::styles::default_paragraph_style(&styles_xml, &theme, &styles);
    let ctx = DocxPackageContext {
        chart_parts: super::chart::editable_parts(&document_xml, &relationships, &other_relationships, &parts_xml),
        default_paragraph_style,
        theme,
        styles,
        numbering_kind,
        numbering_presentation,
        default_bullet_num_id,
        default_ordered_num_id,
        relationships,
    };

    let (_prefix, elements, sect_pr_xml, _suffix) = split_document_body(&document_xml)?;
    let mut page_setup = extract_page_setup(&document_xml, &sect_pr_xml, &ctx, &parts_xml);
    page_setup.layout = Some(super::layout::extract_layout(
        &document_xml, &elements, &sect_pr_xml, &ctx, &parts_xml,
    ));
    Ok(DocxSource {
        context: ctx,
        elements,
        page_setup,
        section_properties: sect_pr_xml,
        detected_resources,
    })
}

fn empty_open_metrics(detected_resources: usize) -> OpenMetrics {
    OpenMetrics {
        color: ColorRecovery::default(),
        cell_shading: CellShadingRecovery::default(),
        detected_images: 0,
        restored_images: 0,
        detected_sized_images: 0,
        restored_sized_images: 0,
        detected_resources,
    }
}

fn read_docx_projection(
    source_docx: &[u8],
    work_dir: Option<&Path>,
) -> Result<DocxProjection, IpcError> {
    let source = read_docx_source(source_docx, work_dir)?;
    let (html, metrics) = render_docx_source(&source)?;
    Ok((html, source.context, source.elements, metrics, source.page_setup, source.section_properties))
}

/// 形状 → HTML div（ED-X-R-07 P1c-2）：`-emu` 属性保证往返精确，px 仅用于显示。
pub(super) fn render_shape_div(docx_index: usize, shape: &super::shape_read::NormalizedShape) -> String {
    let px = |emu: i64| format!("{:.4}", emu as f64 / 9525.0);
    let px_u = |emu: u64| format!("{:.4}", emu as f64 / 9525.0);
    let mut attrs = format!(
        r#" data-type="shape" data-docx-index="{docx_index}" data-shape-preset="{}" data-shape-anchor="{}" data-shape-x-emu="{}" data-shape-y-emu="{}" data-shape-width-emu="{}" data-shape-height-emu="{}" data-shape-x="{}" data-shape-y="{}" data-shape-width="{}" data-shape-height="{}""#,
        super::xml::escape_html_attr(&shape.preset),
        super::xml::escape_html_attr(&shape.anchor),
        shape.x_emu,
        shape.y_emu,
        shape.width_emu,
        shape.height_emu,
        px(shape.x_emu),
        px(shape.y_emu),
        px_u(shape.width_emu),
        px_u(shape.height_emu),
    );
    if let Some(rotation) = shape.rotation_raw {
        attrs.push_str(&format!(r#" data-shape-rotation="{rotation}""#));
    }
    if let Some(color) = shape.fill_color.as_deref() {
        attrs.push_str(&format!(r#" data-shape-fill="{}""#, super::xml::escape_html_attr(color)));
    }
    if let Some(color) = shape.stroke_color.as_deref() {
        attrs.push_str(&format!(r#" data-shape-stroke="{}""#, super::xml::escape_html_attr(color)));
    }
    if let Some(width) = shape.stroke_width_emu {
        attrs.push_str(&format!(r#" data-shape-stroke-width-emu="{width}""#));
    }
    if shape.flip_h {
        attrs.push_str(r#" data-shape-flip-h="1""#);
    }
    if shape.flip_v {
        attrs.push_str(r#" data-shape-flip-v="1""#);
    }
    if let Some(id) = shape.shape_id.as_deref() {
        attrs.push_str(&format!(r#" data-shape-id="{}""#, super::xml::escape_html_attr(id)));
    }
    let text = super::xml::escape_html_text(&shape.text);
    format!(r#"<div{attrs}>{text}</div>"#)
}

fn render_docx_source(source: &DocxSource) -> Result<(String, OpenMetrics), IpcError> {
    let ctx = &source.context;
    let mut metrics = empty_open_metrics(source.detected_resources);
    let mut rendered_blocks = Vec::with_capacity(source.elements.len());
    for elem in &source.elements {
        match elem.name.as_str() {
            "w:p" => {
                if let Some(rows) = super::chart::read(&elem.raw_xml, ctx) {
                    let data = super::xml::escape_html_attr(&serde_json::to_string(&rows).unwrap());
                    rendered_blocks.push(RenderedTopBlock::Normal(format!(r#"<div data-type="columnChart" data-docx-index="{}" data-columns="{data}"></div>"#, elem.docx_index)));
                } else if let Some(shape) = super::shape_read::parse_shape_with_widths(&elem.raw_xml, &ctx.theme.colors, &ctx.theme.line_widths) {
                    rendered_blocks.push(RenderedTopBlock::Normal(render_shape_div(
                        elem.docx_index,
                        &shape,
                    )));
                } else {
                    rendered_blocks.push(render_paragraph_top_block(
                        elem.docx_index,
                        &elem.raw_xml,
                        ctx,
                        &mut metrics,
                    ));
                }
            }
            "w:tbl" => {
                let mut table =
                    render_table_top_block(elem.docx_index, &elem.raw_xml, ctx, &mut metrics);
                if let Some(kind) = protected_table_kind(&elem.raw_xml) {
                    table = table.replacen(
                        "<table ",
                        &format!(
                            r#"<table data-docx-protected="1" data-docx-protected-kind="{kind}" data-docx-text-layout="locked" "#
                        ),
                        1,
                    );
                }
                rendered_blocks.push(RenderedTopBlock::Normal(table));
            }
            "w:sdt" => {
                if let Some(cover_html) =
                    try_render_cover_page_sdt(elem.docx_index, &elem.raw_xml, ctx, &mut metrics)
                {
                    rendered_blocks.push(RenderedTopBlock::Normal(cover_html));
                } else if let Some(toc_html) = try_render_toc_sdt(elem.docx_index, &elem.raw_xml) {
                    rendered_blocks.push(RenderedTopBlock::Normal(toc_html));
                } else {
                    let kind = detect_protected_kind("w:sdt", &elem.raw_xml).unwrap_or("sdt");
                    let fallback_text = extract_plain_text_from_w_t(&elem.raw_xml);
                    let display = if fallback_text.trim().is_empty() {
                        protected_kind_label(kind).to_string()
                    } else {
                        escape_html_text(&fallback_text)
                    };
                    rendered_blocks.push(RenderedTopBlock::Normal(format!(
                        r#"<p data-docx-index="{}" data-docx-protected="1" data-docx-protected-kind="{kind}" data-docx-text-layout="locked">{display}</p>"#,
                        elem.docx_index
                    )));
                }
            }
            "m:oMathPara" | "m:oMath" => {
                let math = render_omml_html(&elem.raw_xml, elem.name == "m:oMathPara");
                rendered_blocks.push(RenderedTopBlock::Normal(format!(
                    r#"<p data-docx-index="{}">{math}</p>"#,
                    elem.docx_index,
                )));
            }
            _ => {
                let kind = detect_protected_kind(&elem.name, &elem.raw_xml).unwrap_or("sdt");
                let fallback_text = extract_plain_text_from_w_t(&elem.raw_xml);
                let display = if fallback_text.trim().is_empty() {
                    protected_kind_label(kind).to_string()
                } else {
                    escape_html_text(&fallback_text)
                };
                rendered_blocks.push(RenderedTopBlock::Normal(format!(
                    r#"<p data-docx-index="{}" data-docx-protected="1" data-docx-protected-kind="{kind}" data-docx-text-layout="locked">{display}</p>"#,
                    elem.docx_index
                )));
            }
        }
    }

    metrics.color.unrecovered_runs = metrics
        .color
        .detected_colored_runs
        .saturating_sub(metrics.color.restored_runs);
    metrics.cell_shading.unrecovered_cells = metrics
        .cell_shading
        .detected_shaded_cells
        .saturating_sub(metrics.cell_shading.restored_cells);
    let layout = source.page_setup.layout.as_ref().ok_or_else(|| convert_fail("DOC_LAYOUT_MISSING"))?;
    let raw_html = super::layout::annotate_html(assemble_top_blocks_html(rendered_blocks), layout);
    Ok((raw_html, metrics))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-193, BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-193
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=docxFilePathAndWorkdir | out=editableHtmlWithStylesAndMetrics | consumer=edit_chain::docx_to_edit_html
 */
/// 原生打开侧：解析 `.docx` 并生成编辑器 HTML、页面设置与样式恢复报告（零 Pandoc 进程）。
pub fn docx_to_edit_html(docx_path: &Path, work_dir: &Path) -> Result<EditHtml, IpcError> {
    let source_docx = std::fs::read(docx_path).map_err(|e| convert_fail(e.to_string()))?;
    docx_bytes_to_edit_html(&source_docx, work_dir)
}

fn assemble_edit_html(
    raw_html: String,
    metrics: OpenMetrics,
    page_setup: PageSetupMeta,
    source_docx: &[u8],
    work_dir: &Path,
) -> Result<EditHtml, IpcError> {
    let html = block_backfill::inject_missing_data_block_ids(&raw_html);
    let image_recovery = image_media::inspect_recovery(source_docx, &html, work_dir)
        .unwrap_or_else(|_| ImageRecovery {
            detected_images: metrics.detected_images,
            restored_images: metrics.restored_images,
            unrecovered_images: metrics
                .detected_images
                .saturating_sub(metrics.restored_images),
            detected_resources: metrics.detected_resources,
            restored_resources: metrics.restored_images,
            detected_sized_images: metrics.detected_sized_images,
            restored_sized_images: metrics.restored_sized_images,
            unrecovered_sized_images: metrics
                .detected_sized_images
                .saturating_sub(metrics.restored_sized_images),
            missing_resources: Vec::new(),
        });
    let style_report =
        style_subset::inspect_html(&html, metrics.color, metrics.cell_shading, image_recovery);
    Ok(EditHtml {
        html,
        style_report,
        page_setup: Some(page_setup),
    })
}

pub(crate) fn docx_bytes_to_edit_html(
    source_docx: &[u8],
    work_dir: &Path,
) -> Result<EditHtml, IpcError> {
    std::fs::create_dir_all(work_dir).map_err(|e| convert_fail(e.to_string()))?;
    let (raw_html, _ctx, _elements, metrics, page_setup, _sect_pr_xml) =
        parse_docx_bytes_to_raw_html_and_context(source_docx, Some(work_dir))?;
    assemble_edit_html(raw_html, metrics, page_setup, source_docx, work_dir)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-217
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=docxBytesAndWorkdir | out=editableHtmlAndNativeBlockProjection | consumer=doc.open_for_edit
 */
/// 一次读取同时产出编辑 HTML 与结构化投影：投影由原生块直接生成，不再解析 HTML。
/// 块解析使用独立的指标实例，打开侧的样式恢复统计不受影响。
#[cfg(test)]
pub(crate) fn docx_bytes_to_edit_html_with_projection(
    source_docx: &[u8],
    work_dir: &Path,
) -> Result<(EditHtml, super::projection::DocProjection), IpcError> {
    std::fs::create_dir_all(work_dir).map_err(|e| convert_fail(e.to_string()))?;
    let (raw_html, ctx, elements, metrics, page_setup, _sect_pr_xml) =
        parse_docx_bytes_to_raw_html_and_context(source_docx, Some(work_dir))?;
    // 分节归属来自同一次解析的版面元数据（与打开侧 HTML 注释同源）。
    let edit_page_layout = page_setup.layout.clone();
    let mut block_metrics = empty_open_metrics(0);
    let blocks: Vec<super::blocks::NormalizedTopBlock> = elements
        .iter()
        .filter_map(|element| block_for_element(element, &ctx, &mut block_metrics))
        .collect();
    let edit_html = assemble_edit_html(raw_html, metrics, page_setup, source_docx, work_dir)?;
    Ok((
        edit_html,
        super::projection::project_blocks(&blocks, edit_page_layout.as_ref()),
    ))
}
