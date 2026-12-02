//! DOC-CONVERT · Versioned section semantics. No browser geometry or document writes.
use super::body::{split_document_body, RawBodyElement};
use super::math::resolve_word_rel_zip_path;
use super::sections::{extract_header_footer_non_field_text, extract_page_setup};
use super::styles::{parse_rels_xml, DocxPackageContext};
use super::xml::{direct_child_elements, find_first_child, xml_attr};
use super::{PageSetupMeta, WatermarkStyle};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentTypography {
    pub font_family: String,
    pub font_size_pt: f64,
    pub color: String,
    pub line_spacing: f64,
    pub line_rule: String,
    pub line_raw_twips: Option<u32>,
    pub space_before_twips: u32,
    pub space_after_twips: u32,
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFooterContent {
    pub part: String,
    pub text: String,
    pub page_number: bool,
    pub watermark: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watermark_style: Option<WatermarkStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_rule: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraphs: Option<Vec<PageObjectParagraph>>,
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageObjectParagraph {
    pub align: Option<String>,
    pub runs: Vec<PageObjectRun>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageObjectRun {
    pub text: String,
    pub field: Option<String>,
    pub bold: bool,
    pub italic: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size_pt: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFooterVariants {
    pub default: Option<HeaderFooterContent>,
    pub first: Option<HeaderFooterContent>,
    pub even: Option<HeaderFooterContent>,
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SectionSettings {
    pub paper_size: String,
    pub orientation: String,
    pub margin_top_mm: f64,
    pub margin_right_mm: f64,
    pub margin_bottom_mm: f64,
    pub margin_left_mm: f64,
    pub columns: u32,
}
impl From<PageSetupMeta> for SectionSettings {
    fn from(p: PageSetupMeta) -> Self {
        Self {
            paper_size: p.paper_size,
            orientation: p.orientation,
            margin_top_mm: p.margin_top_mm,
            margin_right_mm: p.margin_right_mm,
            margin_bottom_mm: p.margin_bottom_mm,
            margin_left_mm: p.margin_left_mm,
            columns: p.columns,
        }
    }
}
impl SectionSettings {
    fn page_setup(&self) -> PageSetupMeta {
        PageSetupMeta {
            paper_size: self.paper_size.clone(),
            orientation: self.orientation.clone(),
            margin_top_mm: self.margin_top_mm,
            margin_right_mm: self.margin_right_mm,
            margin_bottom_mm: self.margin_bottom_mm,
            margin_left_mm: self.margin_left_mm,
            columns: self.columns,
            ..PageSetupMeta::default()
        }
    }
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutSection {
    pub id: String,
    pub start_index: usize,
    pub end_index: Option<usize>,
    pub settings: SectionSettings,
    pub page_width: u32,
    pub page_height: u32,
    #[serde(default)]
    pub column_gap: Option<u32>,
    #[serde(default)]
    pub column_widths: Option<Vec<u32>>,
    pub header_distance: u32,
    pub footer_distance: u32,
    pub title_page: bool,
    pub start_type: String,
    pub page_number_start: Option<u32>,
    pub page_number_format: String,
    pub headers: HeaderFooterVariants,
    pub footers: HeaderFooterVariants,
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentLayoutMetadata {
    #[serde(deserialize_with = "deserialize_layout_version")]
    pub schema_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_anchors: Option<BTreeMap<String, usize>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub typography: Option<DocumentTypography>,
    pub even_and_odd_headers: bool,
    pub sections: Vec<LayoutSection>,
}

fn deserialize_layout_version<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    let version = <u32 as serde::Deserialize>::deserialize(deserializer)?;
    if version != 1 {
        return Err(serde::de::Error::custom("DOC_LAYOUT_VERSION_UNSUPPORTED"));
    }
    Ok(version)
}

pub(super) fn section_xml(raw: &str) -> Option<&str> {
    let el = direct_child_elements(raw).into_iter().next()?;
    if el.name == "w:sectPr" {
        return Some(el.full_xml(raw));
    }
    let inner = el.inner_xml(raw);
    let ppr = find_first_child(inner, "w:pPr")?;
    let props = ppr.inner_xml(inner);
    find_first_child(props, "w:sectPr").map(|e| e.full_xml(props))
}
fn attr(raw: &str, tag: &str, name: &str) -> Option<String> {
    let el = direct_child_elements(raw).into_iter().next()?;
    let inner = el.inner_xml(raw);
    let c = find_first_child(inner, tag)?;
    xml_attr(c.open_tag(inner), name)
}
fn flag_on(xml: &str, name: &str) -> bool {
    direct_child_elements(xml).first().is_some_and(|root| {
        let inner = root.inner_xml(xml);
        find_first_child(inner, name).is_some_and(|element| {
            !matches!(
                xml_attr(element.open_tag(inner), "w:val").as_deref(),
                Some("0" | "false" | "off")
            )
        })
    })
}

fn explicit_column_widths(section: &str) -> Option<Vec<u32>> {
    let root = direct_child_elements(section).into_iter().next()?;
    let inner = root.inner_xml(section);
    let cols = find_first_child(inner, "w:cols")?;
    if !matches!(
        xml_attr(cols.open_tag(inner), "w:equalWidth").as_deref(),
        Some("0" | "false" | "off")
    ) {
        return None;
    }
    let content = cols.inner_xml(inner);
    Some(
        direct_child_elements(content)
            .iter()
            .filter(|col| col.name == "w:col")
            .map(|col| {
                xml_attr(col.open_tag(content), "w:w")
                    .and_then(|value| value.parse().ok())
                    .unwrap_or(0)
            })
            .collect(),
    )
}

fn variant_refs(
    raw: &str,
    kind: &str,
    ctx: &DocxPackageContext,
    parts: &BTreeMap<String, String>,
    previous: &HeaderFooterVariants,
) -> HeaderFooterVariants {
    let mut refs = previous.clone();
    let Some(el) = direct_child_elements(raw).into_iter().next() else {
        return refs;
    };
    let inner = el.inner_xml(raw);
    for r in direct_child_elements(inner)
        .into_iter()
        .filter(|e| e.name == kind)
    {
        let open = r.open_tag(inner);
        let content = xml_attr(open, "r:id")
            .and_then(|id| ctx.relationships.get(&id))
            .and_then(resolve_word_rel_zip_path)
            .map(|part| {
                let (text, page_number, watermark) = parts
                    .get(&part)
                    .map(|xml| extract_header_footer_non_field_text(xml))
                    .unwrap_or_default();
                let watermark_style = parts
                    .get(&part)
                    .and_then(|xml| super::sections::extract_watermark_style(xml));
                let border_rule = parts
                    .get(&part)
                    .map(|xml| {
                        super::sections::extract_header_footer_border_rule(
                            xml,
                            kind == "w:headerReference",
                        )
                    })
                    .filter(|&b| b);
                let paragraphs = parts
                    .get(&part)
                    .and_then(|xml| super::sections::page_object_paragraphs(xml));
                HeaderFooterContent {
                    part,
                    text,
                    page_number: paragraphs.as_ref().map_or(page_number, |paragraphs| {
                        paragraphs
                            .iter()
                            .any(|p| p.runs.iter().any(|r| r.field.as_deref() == Some("page")))
                    }),
                    watermark,
                    watermark_style,
                    border_rule,
                    paragraphs,
                }
            });
        match xml_attr(open, "w:type").as_deref().unwrap_or("default") {
            "first" => refs.first = content,
            "even" => refs.even = content,
            _ => refs.default = content,
        }
    }
    refs
}
/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-196
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=documentXmlOriginalBodySlicesAndPackageContext | out=versionedSectionMetadata | consumer=docx_to_edit_html
 */
pub(super) fn extract_layout(
    document: &str,
    elements: &[RawBodyElement],
    final_section: &str,
    ctx: &DocxPackageContext,
    parts: &BTreeMap<String, String>,
) -> DocumentLayoutMetadata {
    let mut sections = Vec::new();
    let mut start = 0;
    let mut headers = HeaderFooterVariants::default();
    let mut footers = HeaderFooterVariants::default();
    let boundaries = elements
        .iter()
        .filter_map(|e| section_xml(&e.raw_xml).map(|s| (Some(e.docx_index), s)))
        .chain(std::iter::once((None, final_section)));
    for (end, xml) in boundaries {
        let settings = extract_page_setup(document, xml, ctx, parts).into();
        headers = variant_refs(xml, "w:headerReference", ctx, parts, &headers);
        footers = variant_refs(xml, "w:footerReference", ctx, parts, &footers);
        sections.push(LayoutSection {
            id: format!("section-{}", sections.len()),
            start_index: start,
            end_index: end,
            settings,
            page_width: attr(xml, "w:pgSz", "w:w")
                .and_then(|s| s.parse().ok())
                .unwrap_or(11906),
            column_gap: attr(xml, "w:cols", "w:space").and_then(|s| s.parse().ok()),
            column_widths: explicit_column_widths(xml),
            page_height: attr(xml, "w:pgSz", "w:h")
                .and_then(|s| s.parse().ok())
                .unwrap_or(16838),
            header_distance: attr(xml, "w:pgMar", "w:header")
                .and_then(|s| s.parse().ok())
                .unwrap_or(720),
            footer_distance: attr(xml, "w:pgMar", "w:footer")
                .and_then(|s| s.parse().ok())
                .unwrap_or(720),
            title_page: flag_on(xml, "w:titlePg"),
            start_type: attr(xml, "w:type", "w:val").unwrap_or_else(|| "nextPage".into()),
            page_number_start: attr(xml, "w:pgNumType", "w:start").and_then(|s| s.parse().ok()),
            page_number_format: attr(xml, "w:pgNumType", "w:fmt")
                .unwrap_or_else(|| "decimal".into()),
            headers: headers.clone(),
            footers: footers.clone(),
        });
        if let Some(i) = end {
            start = i + 1;
        }
    }
    DocumentLayoutMetadata {
        schema_version: 1,
        source_anchors: None,
        typography: Some(DocumentTypography {
            font_family: ctx
                .default_paragraph_style
                .font_family
                .clone()
                .or_else(|| ctx.theme.minor_ea.clone())
                .or_else(|| ctx.theme.minor_latin.clone())
                .unwrap_or_else(|| "等线".into()),
            font_size_pt: ctx.default_paragraph_style.font_size_half_pt.unwrap_or(21) as f64 / 2.0,
            color: format!(
                "#{}",
                ctx.default_paragraph_style
                    .color
                    .as_deref()
                    .filter(|s| *s != "auto")
                    .unwrap_or("1f2328")
            ),
            line_spacing: ctx
                .default_paragraph_style
                .line_spacing_twips
                .unwrap_or(276) as f64
                / 240.0,
            line_rule: ctx
                .default_paragraph_style
                .line_rule
                .clone()
                .unwrap_or_else(|| "auto".into()),
            line_raw_twips: ctx.default_paragraph_style.line_spacing_twips,
            space_before_twips: ctx.default_paragraph_style.space_before_twips.unwrap_or(0),
            space_after_twips: ctx.default_paragraph_style.space_after_twips.unwrap_or(0),
        }),
        even_and_odd_headers: parts
            .get("word/settings.xml")
            .is_some_and(|s| flag_on(s, "w:evenAndOddHeaders")),
        sections,
    }
}

pub(super) fn annotate_html(mut html: String, layout: &DocumentLayoutMetadata) -> String {
    for s in &layout.sections {
        let last = s.end_index.unwrap_or(usize::MAX);
        // Only existing source anchors receive section identity; new nodes inherit via the editor adapter.
        let needle = "data-docx-index=\"";
        let mut pos = 0;
        while let Some(at) = html[pos..].find(needle) {
            let at = pos + at;
            let begin = at + needle.len();
            let Some(end) = html[begin..].find('"').map(|n| n + begin) else {
                break;
            };
            if let Ok(i) = html[begin..end].parse::<usize>() {
                if i >= s.start_index && i <= last {
                    let attrs = format!(
                        " data-layout-section=\"{}\"{}",
                        s.id,
                        if s.end_index == Some(i) {
                            " data-layout-section-end=\"1\""
                        } else {
                            ""
                        }
                    );
                    html.insert_str(end + 1, &attrs);
                    pos = end + 1 + attrs.len();
                    continue;
                }
            }
            pos = end + 1;
        }
    }
    html
}

fn replace_child(xml: &str, name: &str, replacement: &str) -> String {
    let Some(root) = direct_child_elements(xml).into_iter().next() else {
        return xml.into();
    };
    let inner = root.inner_xml(xml);
    if let Some(c) = find_first_child(inner, name) {
        let mut result = xml.to_owned();
        result.replace_range(
            root.inner_start + c.open_start..root.inner_start + c.close_end,
            replacement,
        );
        return result;
    }
    if root.open_tag(xml).trim_end().ends_with("/>") {
        return format!(
            "{}>{replacement}</{}>",
            root.open_tag(xml)
                .trim_end()
                .trim_end_matches("/>")
                .trim_end(),
            root.name
        );
    }
    let order = [
        "w:headerReference",
        "w:footerReference",
        "w:footnotePr",
        "w:endnotePr",
        "w:type",
        "w:pgSz",
        "w:pgMar",
        "w:paperSrc",
        "w:pgBorders",
        "w:lnNumType",
        "w:pgNumType",
        "w:cols",
        "w:formProt",
        "w:vAlign",
        "w:noEndnote",
        "w:titlePg",
        "w:textDirection",
        "w:bidi",
        "w:rtlGutter",
        "w:docGrid",
        "w:printerSettings",
        "w:sectPrChange",
    ];
    let rank = order.iter().position(|n| *n == name);
    let before = rank.and_then(|rank| {
        direct_child_elements(inner)
            .into_iter()
            .find(|e| {
                order
                    .iter()
                    .position(|n| *n == e.name)
                    .is_some_and(|r| r > rank)
            })
            .map(|e| root.inner_start + e.open_start)
    });
    let at = before.unwrap_or(root.inner_end);
    let mut result = xml.to_string();
    result.insert_str(at, replacement);
    result
}

fn insert_section_reference(
    xml: &str,
    tag: &str,
    reference: &str,
) -> Result<String, crate::ipc::IpcError> {
    if xml.trim_end().ends_with("/>") {
        return Ok(replace_child(xml, tag, reference));
    }
    let root = direct_child_elements(xml)
        .into_iter()
        .next()
        .ok_or_else(|| super::convert_fail("DOC_LAYOUT_CONFLICT: 无法找到节属性标签"))?;
    let inner = root.inner_xml(xml);
    let at = if tag == "w:footerReference" {
        direct_child_elements(inner)
            .iter()
            .take_while(|child| child.name == "w:headerReference")
            .last()
            .map(|child| root.inner_start + child.close_end)
            .unwrap_or(root.inner_start)
    } else {
        root.inner_start
    };
    let mut result = xml.to_string();
    result.insert_str(at, reference);
    Ok(result)
}

fn same_section_identity(a: &LayoutSection, b: &LayoutSection) -> bool {
    a.id == b.id && a.start_index == b.start_index && a.end_index == b.end_index
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-201
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=originalPageSetupAndRequestedPageSetup | out=effectiveSectionMetadataOrLayoutConflict | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn normalize_requested_layout(
    original: &PageSetupMeta,
    requested: Option<&PageSetupMeta>,
) -> Result<DocumentLayoutMetadata, crate::ipc::IpcError> {
    let base = original
        .layout
        .as_ref()
        .ok_or_else(|| super::convert_fail("DOC_LAYOUT_MISSING"))?;
    let mut effective = base.clone();
    if let Some(requested) = requested {
        if let Some(layout) = &requested.layout {
            if layout.schema_version != 1
                || layout.sections.len() != base.sections.len()
                || !layout
                    .sections
                    .iter()
                    .zip(&base.sections)
                    .all(|(a, b)| same_section_identity(a, b))
            {
                return Err(super::convert_fail(
                    "DOC_LAYOUT_CONFLICT: 未知页面版本或分节边界不一致，已保留编辑内容并拒绝保存",
                ));
            }
            effective = layout.clone();
        } else {
            let mut flat = requested.clone();
            flat.page_color.clone_from(&original.page_color);
            if !super::sections::page_setup_equivalent(&flat, original) {
                let [section] = effective.sections.as_mut_slice() else {
                    return Err(super::convert_fail(
                        "DOC_LAYOUT_MIGRATION_REQUIRED: 旧页面快照涉及多节，无法安全自动套用",
                    ));
                };
                // Apply only changed legacy fields to their canonical targets. Clearing a
                // text field leaves the surrounding part (including other fields) in place.
                let clean = |value: &Option<String>| {
                    value
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                };
                if flat.paper_size != original.paper_size {
                    section.settings.paper_size = flat.paper_size;
                }
                if flat.orientation != original.orientation {
                    section.settings.orientation = flat.orientation;
                }
                for (setting, before, after) in [
                    (
                        &mut section.settings.margin_top_mm,
                        original.margin_top_mm,
                        flat.margin_top_mm,
                    ),
                    (
                        &mut section.settings.margin_right_mm,
                        original.margin_right_mm,
                        flat.margin_right_mm,
                    ),
                    (
                        &mut section.settings.margin_bottom_mm,
                        original.margin_bottom_mm,
                        flat.margin_bottom_mm,
                    ),
                    (
                        &mut section.settings.margin_left_mm,
                        original.margin_left_mm,
                        flat.margin_left_mm,
                    ),
                ] {
                    if (before - after).abs() >= 0.25 {
                        *setting = after;
                    }
                }
                if flat.columns.max(1) != original.columns.max(1) {
                    section.settings.columns = flat.columns.clamp(1, 4);
                }
                let empty_part = || HeaderFooterContent {
                    part: String::new(),
                    text: String::new(),
                    page_number: false,
                    watermark: None,
                    watermark_style: None,
                    border_rule: None,
                    paragraphs: None,
                };
                if clean(&flat.header_text) != clean(&original.header_text)
                    || clean(&flat.watermark) != clean(&original.watermark)
                    || flat.watermark_style != original.watermark_style
                {
                    let header = section.headers.default.get_or_insert_with(empty_part);
                    if clean(&flat.header_text) != clean(&original.header_text) {
                        header.text = clean(&flat.header_text).unwrap_or_default();
                    }
                    if clean(&flat.watermark) != clean(&original.watermark) {
                        header.watermark = clean(&flat.watermark);
                    }
                    if flat.watermark_style != original.watermark_style {
                        header.watermark_style = flat.watermark_style.clone();
                    }
                }
                if clean(&flat.footer_text) != clean(&original.footer_text)
                    || flat.show_page_number != original.show_page_number
                {
                    let footer = section.footers.default.get_or_insert_with(empty_part);
                    if clean(&flat.footer_text) != clean(&original.footer_text) {
                        footer.text = clean(&flat.footer_text).unwrap_or_default();
                    }
                    if flat.show_page_number != original.show_page_number {
                        footer.page_number = flat.show_page_number;
                    }
                }
            }
        }
    }
    for (before, after) in base.sections.iter().zip(&mut effective.sections) {
        after.column_widths = if before.settings.columns == after.settings.columns {
            before.column_widths.clone()
        } else {
            None
        };
        let geometry_changed = before.settings.paper_size != after.settings.paper_size
            || before.settings.orientation != after.settings.orientation;
        if before.settings.paper_size != after.settings.paper_size {
            (after.page_width, after.page_height) =
                super::sections::paper_size_portrait_twips(&after.settings.paper_size);
        }
        if geometry_changed
            || before.page_width != after.page_width
            || before.page_height != after.page_height
        {
            let landscape = after.settings.orientation == "landscape";
            if (landscape && after.page_width < after.page_height)
                || (!landscape && after.page_width > after.page_height)
            {
                std::mem::swap(&mut after.page_width, &mut after.page_height);
            }
        }
    }
    Ok(effective)
}

pub(super) fn section_count(elements: &[RawBodyElement]) -> usize {
    1 + elements
        .iter()
        .filter(|element| section_xml(&element.raw_xml).is_some())
        .count()
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-017
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=SourceSectPrAndChangedPagePropertyAttributes | out=LocallyPatchedSectPr | does_not=rebuild_other_section_children
 */
fn patch_section_attributes(
    xml: &str,
    name: &str,
    changes: &[(&str, String)],
    discard_children: bool,
) -> Result<String, crate::ipc::IpcError> {
    use quick_xml::events::BytesStart;
    let root = direct_child_elements(xml)
        .into_iter()
        .next()
        .ok_or_else(|| super::convert_fail("DOC_LAYOUT_CONFLICT: 缺少分节属性"))?;
    let inner = root.inner_xml(xml);
    let element = find_first_child(inner, name);
    let mut tag = BytesStart::new(name);
    if let Some(element) = &element {
        let open = element.open_tag(inner);
        let content = open.trim_end_matches('>').trim_end_matches('/').trim_end();
        for attribute in BytesStart::from_content(&content[1..], name.len()).attributes() {
            let attribute = attribute.map_err(|e| super::convert_fail(e.to_string()))?;
            if !changes
                .iter()
                .any(|(key, _)| key.as_bytes() == attribute.key.as_ref())
            {
                tag.push_attribute(attribute);
            }
        }
    }
    for (key, value) in changes {
        tag.push_attribute((*key, value.as_str()));
    }
    let tag = std::str::from_utf8(&tag).map_err(|e| super::convert_fail(e.to_string()))?;
    let content = element.as_ref().map_or("", |e| e.inner_xml(inner));
    let replacement = if discard_children || content.is_empty() {
        format!("<{tag}/>")
    } else {
        format!("<{tag}>{content}</{name}>")
    };
    Ok(replace_child(xml, name, &replacement))
}

fn remove_package_xml_children(xml: &str, remove: impl Fn(&str) -> bool) -> String {
    let Some(root) = direct_child_elements(xml).into_iter().next() else {
        return xml.to_owned();
    };
    let inner = root.inner_xml(xml);
    let mut result = xml.to_owned();
    for child in direct_child_elements(inner).into_iter().rev() {
        if remove(child.open_tag(inner)) {
            result.replace_range(
                root.inner_start + child.open_start..root.inner_start + child.close_end,
                "",
            );
        }
    }
    result
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-208
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=PreparedDocxPackageWithReplacedPageObjectReferences | out=DocxPackageWithoutUnreferencedBinderPageObjects | does_not=remove_imported_parts_or_shared_resources
 */
fn remove_retired_page_objects(entries: &mut Vec<super::archive::PackageEntry>) {
    const DOCUMENT_RELS: &str = "word/_rels/document.xml.rels";
    let Some(document) = entries
        .iter()
        .find(|(name, _, _)| name == "word/document.xml")
        .and_then(|(_, _, bytes)| std::str::from_utf8(bytes).ok())
    else {
        return;
    };
    let Some((_, _, relationships)) = entries.iter().find(|(name, _, _)| name == DOCUMENT_RELS)
    else {
        return;
    };
    let Ok(relationships) = std::str::from_utf8(relationships) else {
        return;
    };
    let rels = parse_rels_xml(relationships);
    let referenced_ids: BTreeSet<_> = document
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|token| token.starts_with("binderLayout"))
        .collect();
    let candidates: BTreeMap<_, _> = rels
        .iter()
        .filter_map(|(id, rel)| {
            let uuid = id.strip_prefix("binderLayout")?;
            if uuid.len() != 32
                || uuid::Uuid::parse_str(uuid).is_err()
                || referenced_ids.contains(id.as_str())
            {
                return None;
            }
            let kind = rel.rel_type.rsplit('/').next()?;
            if !matches!(kind, "header" | "footer") {
                return None;
            }
            let part = resolve_word_rel_zip_path(rel)?;
            let basename = part.strip_prefix("word/")?;
            let stem = basename
                .strip_prefix(&format!("binder-layout-{kind}-"))?
                .strip_suffix(".xml")?;
            if stem.contains('/')
                || uuid::Uuid::parse_str(stem.split_once('-')?.1.split_once('-')?.1).is_err()
            {
                return None;
            }
            Some((id.as_str(), part))
        })
        .collect();
    if candidates.is_empty() {
        return;
    }
    let mut retained_names = BTreeSet::new();
    for (name, _, data) in entries
        .iter()
        .filter(|(name, _, _)| name.ends_with(".rels"))
    {
        let Ok(xml) = std::str::from_utf8(data) else {
            return;
        };
        for rel in parse_rels_xml(xml).values() {
            if name == DOCUMENT_RELS && candidates.contains_key(rel.id.as_str()) {
                continue;
            }
            if rel
                .target_mode
                .as_deref()
                .is_some_and(|mode| mode.eq_ignore_ascii_case("external"))
            {
                continue;
            }
            // Encoded targets may alias the generated part. Leave it intact when that cannot be resolved safely.
            if rel.target.contains('%') {
                return;
            }
            if let Some(basename) = rel
                .target
                .split(['/', '\\', '#', '?'])
                .rfind(|s| s.to_ascii_lowercase().ends_with(".xml"))
            {
                retained_names.insert(basename.to_ascii_lowercase());
            }
        }
    }
    let removed: BTreeSet<_> = candidates
        .values()
        .filter(|part| {
            part.rsplit('/')
                .next()
                .is_some_and(|name| !retained_names.contains(&name.to_ascii_lowercase()))
        })
        .map(String::as_str)
        .collect();
    let removed_sidecars: BTreeSet<_> = removed
        .iter()
        .filter_map(|part| {
            part.strip_prefix("word/")
                .map(|name| format!("word/_rels/{name}.rels"))
        })
        .collect();
    entries.retain(|(name, _, _)| {
        !removed.contains(name.as_str()) && !removed_sidecars.contains(name)
    });
    for (name, _, data) in entries {
        if name != DOCUMENT_RELS && name != "[Content_Types].xml" {
            continue;
        }
        let Ok(xml) = std::str::from_utf8(data) else {
            continue;
        };
        if name == DOCUMENT_RELS {
            *data = remove_package_xml_children(xml, |tag| {
                xml_attr(tag, "Id").is_some_and(|id| candidates.contains_key(id.as_str()))
            })
            .into_bytes();
        } else if name == "[Content_Types].xml" && !removed.is_empty() {
            *data = remove_package_xml_children(xml, |tag| {
                xml_attr(tag, "PartName")
                    .is_some_and(|part| removed.contains(part.trim_start_matches('/')))
            })
            .into_bytes();
        }
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-197
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=preparedDocxPackageEntriesAndEffectiveSectionMetadata | out=sectionPatchedPackageEntriesOrLayoutConflict | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn patch_layout(
    entries: &mut Vec<super::archive::PackageEntry>,
    original: &DocumentLayoutMetadata,
    requested: &DocumentLayoutMetadata,
) -> Result<(), crate::ipc::IpcError> {
    use super::convert_fail;
    use super::sections::{build_footer_xml, build_header_xml, patch_existing_page_object};
    use super::xml::escape_xml_attr;
    let document = entries
        .iter()
        .find(|(name, _, _)| name == "word/document.xml")
        .and_then(|(_, _, data)| std::str::from_utf8(data).ok())
        .ok_or_else(|| convert_fail("DOC_LAYOUT_CONFLICT: 无法读取正文 XML"))?;
    let (_, elements, last, _) = split_document_body(document)?;
    let sections: Vec<&str> = elements
        .iter()
        .filter_map(|e| section_xml(&e.raw_xml))
        .chain(std::iter::once(last.as_str()))
        .collect();
    if sections.len() != requested.sections.len() {
        return Err(convert_fail(
            "DOC_LAYOUT_CONFLICT: 分节边界已被编辑删除，不能自动合并页面设置",
        ));
    }
    let mut replacements = Vec::new();
    let mut extra: BTreeMap<String, String> = BTreeMap::new();
    let mut new_rels = String::new();
    let mut new_types = String::new();
    let mut changed_parts: BTreeMap<String, String> = BTreeMap::new();
    let original_rels = entries
        .iter()
        .find(|(name, _, _)| name == "word/_rels/document.xml.rels")
        .and_then(|(_, _, bytes)| std::str::from_utf8(bytes).ok())
        .map(parse_rels_xml)
        .unwrap_or_default();
    if requested.even_and_odd_headers != original.even_and_odd_headers
        && !entries
            .iter()
            .any(|(name, _, _)| name == "word/settings.xml")
    {
        extra.insert("word/settings.xml".into(),format!(r#"<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">{}</w:settings>"#,if requested.even_and_odd_headers{"<w:evenAndOddHeaders/>"}else{""}));
        new_rels.push_str(r#"<Relationship Id="binderLayoutSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>"#);
        new_types.push_str(r#"<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>"#);
    }
    for (i, ((before, after), xml)) in original
        .sections
        .iter()
        .zip(&requested.sections)
        .zip(sections)
        .enumerate()
    {
        let mut updated = if xml.is_empty() {
            "<w:sectPr/>".into()
        } else {
            xml.to_owned()
        };
        let margins = [
            (
                "w:top",
                before.settings.margin_top_mm,
                after.settings.margin_top_mm,
            ),
            (
                "w:right",
                before.settings.margin_right_mm,
                after.settings.margin_right_mm,
            ),
            (
                "w:bottom",
                before.settings.margin_bottom_mm,
                after.settings.margin_bottom_mm,
            ),
            (
                "w:left",
                before.settings.margin_left_mm,
                after.settings.margin_left_mm,
            ),
        ];
        if margins.iter().any(|(_, a, b)| a != b) {
            let mut changes: Vec<_> = margins
                .into_iter()
                .filter(|(key, a, b)| a != b || attr(xml, "w:pgMar", key).is_none())
                .map(|(key, _, b)| (key, super::sections::mm_to_twips(b).to_string()))
                .collect();
            for (key, value) in [
                ("w:header", after.header_distance),
                ("w:footer", after.footer_distance),
                ("w:gutter", 0),
            ] {
                if attr(xml, "w:pgMar", key).is_none() {
                    changes.push((key, value.to_string()));
                }
            }
            updated = patch_section_attributes(&updated, "w:pgMar", &changes, false)?;
        }
        if before.settings.columns != after.settings.columns {
            updated = patch_section_attributes(
                &updated,
                "w:cols",
                &[
                    ("w:num", after.settings.columns.clamp(1, 4).to_string()),
                    ("w:equalWidth", "1".into()),
                ],
                true,
            )?;
        }
        if before.page_width != after.page_width
            || before.page_height != after.page_height
            || before.settings.orientation != after.settings.orientation
        {
            updated = patch_section_attributes(
                &updated,
                "w:pgSz",
                &[
                    ("w:w", after.page_width.to_string()),
                    ("w:h", after.page_height.to_string()),
                    ("w:orient", after.settings.orientation.clone()),
                ],
                false,
            )?;
        }
        if before.start_type != after.start_type {
            updated = replace_child(
                &updated,
                "w:type",
                &format!(
                    r#"<w:type w:val="{}"/>"#,
                    escape_xml_attr(&after.start_type)
                ),
            );
        }
        if before.title_page != after.title_page {
            updated = replace_child(
                &updated,
                "w:titlePg",
                if after.title_page { "<w:titlePg/>" } else { "" },
            );
        }
        if before.page_number_start != after.page_number_start
            || before.page_number_format != after.page_number_format
        {
            let raw = direct_child_elements(&updated)
                .first()
                .map(|root| root.inner_xml(&updated))
                .unwrap_or("");
            let old = find_first_child(raw, "w:pgNumType").map(|el| el.open_tag(raw));
            let mut optional = String::new();
            for attr in ["w:chapStyle", "w:chapSep"] {
                if let Some(value) = old.and_then(|tag| xml_attr(tag, attr)) {
                    optional.push_str(&format!(r#" {attr}="{}""#, escape_xml_attr(&value)));
                }
            }
            let start = after
                .page_number_start
                .map(|n| format!(r#" w:start="{n}""#))
                .unwrap_or_default();
            updated = replace_child(
                &updated,
                "w:pgNumType",
                &format!(
                    r#"<w:pgNumType w:fmt="{}"{start}{optional}/>"#,
                    escape_xml_attr(&after.page_number_format)
                ),
            );
        }
        for (kind, old, new) in [
            ("header", &before.headers, &after.headers),
            ("footer", &before.footers, &after.footers),
        ] {
            for (variant, a, b) in [
                ("default", &old.default, &new.default),
                ("first", &old.first, &new.first),
                ("even", &old.even, &new.even),
            ] {
                let tag = format!("w:{kind}Reference");
                let root = direct_child_elements(&updated)
                    .into_iter()
                    .next()
                    .ok_or_else(|| convert_fail("DOC_LAYOUT_CONFLICT: 无法定位节属性"))?;
                let inner = root.inner_xml(&updated);
                let old_ref = direct_child_elements(inner)
                    .into_iter()
                    .find(|c| {
                        c.name == tag
                            && xml_attr(c.open_tag(inner), "w:type")
                                .as_deref()
                                .unwrap_or("default")
                                == variant
                    })
                    .map(|c| c.full_xml(inner).to_string());
                if old_ref.is_none() && i > 0 {
                    let inherited = |layout: &DocumentLayoutMetadata| {
                        let prior = &layout.sections[i - 1];
                        let variants = if kind == "header" {
                            &prior.headers
                        } else {
                            &prior.footers
                        };
                        match variant {
                            "first" => variants.first.clone(),
                            "even" => variants.even.clone(),
                            _ => variants.default.clone(),
                        }
                    };
                    if *b == inherited(requested) {
                        continue;
                    }
                    if a == b && *a == inherited(original) {
                        if let Some(part) = b {
                            let rid = original_rels
                                .iter()
                                .find(|(_, rel)| {
                                    rel.rel_type.ends_with(&format!("/{kind}"))
                                        && resolve_word_rel_zip_path(rel).as_deref()
                                            == Some(part.part.as_str())
                                })
                                .map(|(rid, _)| rid)
                                .ok_or_else(|| {
                                    convert_fail(
                                        "DOC_LAYOUT_CONFLICT: 无法保留后续节原有页眉页脚引用",
                                    )
                                })?;
                            let reference = format!(
                                r#"<{tag} w:type="{variant}" r:id="{}"/>"#,
                                escape_xml_attr(rid)
                            );
                            updated = insert_section_reference(&updated, &tag, &reference)?;
                            continue;
                        }
                        // The old variant was blank by inheritance. Materialize that empty
                        // variant below so the subsequent section cannot inherit a new part.
                    } else if a == b {
                        continue;
                    }
                } else if a == b {
                    continue;
                }
                let cache_key = format!("{kind}:{a:?}:{b:?}");
                let mut source_xml = None;
                if let Some(content) = a {
                    if let Some((_, _, bytes)) =
                        entries.iter().find(|(name, _, _)| name == &content.part)
                    {
                        let raw = std::str::from_utf8(bytes).map_err(|_| {
                            convert_fail(
                                "DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 页眉页脚编码无法安全编辑",
                            )
                        })?;
                        if raw.contains("<w:tbl")
                            || raw.contains("<w:drawing")
                            || raw.contains("<w:sdt")
                        {
                            return Err(convert_fail("DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 复杂页眉页脚仅保留，不能用纯文本替换；正文编辑仍已保留"));
                        }
                        source_xml = Some(raw);
                    }
                    if !content.part.is_empty() && source_xml.is_none() {
                        return Err(convert_fail(
                            "DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 找不到原页眉页脚部件",
                        ));
                    }
                }
                let rid = if let Some(rid) = changed_parts.get(&cache_key) {
                    rid.clone()
                } else {
                    let target = format!(
                        "binder-layout-{kind}-{i}-{variant}-{}.xml",
                        uuid::Uuid::new_v4()
                    );
                    let rid = format!("binderLayout{}", uuid::Uuid::new_v4().simple());
                    let mut ps = after.settings.page_setup();
                    ps.layout = None;
                    ps.header_text = None;
                    ps.footer_text = None;
                    ps.show_page_number = false;
                    ps.watermark = None;
                    if let Some(content) = b {
                        if kind == "header" {
                            ps.header_text = Some(content.text.clone());
                            ps.watermark = content.watermark.clone()
                        } else {
                            ps.footer_text = Some(content.text.clone());
                            ps.show_page_number = content.page_number
                        }
                    }
                    // Copy-on-write preserves any untouched section references and original bytes.
                    let part = if let (Some(xml), Some(before), Some(after)) = (source_xml, a, b) {
                        let (parent, name) = before.part.rsplit_once('/').ok_or_else(|| {
                            convert_fail(
                                "DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 无法定位页眉页脚关系目录",
                            )
                        })?;
                        let source_relationships = format!("{parent}/_rels/{name}.rels");
                        if let Some((_, _, relationships)) =
                            entries.iter().find(|(n, _, _)| n == &source_relationships)
                        {
                            if parent != "word" {
                                return Err(convert_fail("DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 不支持移动依赖关系跨目录的页眉页脚"));
                            }
                            let relationships = String::from_utf8(relationships.clone()).map_err(|_| convert_fail("DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 页眉页脚关系文件编码无法读取"))?;
                            extra.insert(format!("word/_rels/{target}.rels"), relationships);
                        }
                        patch_existing_page_object(xml, kind, before, after)?
                    } else {
                        let empty = if kind == "header" { "hdr" } else { "ftr" };
                        let part = (if kind == "header" { build_header_xml(&ps) } else { build_footer_xml(&ps) })
                            .unwrap_or_else(|| format!(r#"<w:{empty} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p/></w:{empty}>"#));
                        if kind == "header" && b.as_ref().is_some_and(|content| content.page_number)
                        {
                            let mut before = b.as_ref().unwrap().clone();
                            before.page_number = false;
                            patch_existing_page_object(&part, kind, &before, b.as_ref().unwrap())?
                        } else {
                            part
                        }
                    };
                    extra.insert(format!("word/{target}"), part);
                    new_rels.push_str(&format!(r#"<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{target}"/>"#));
                    new_types.push_str(&format!(r#"<Override PartName="/word/{target}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>"#));
                    changed_parts.insert(cache_key, rid.clone());
                    rid
                };
                let new_ref = format!(r#"<{tag} w:type="{variant}" r:id="{rid}"/>"#);
                if let Some(old_ref) = old_ref {
                    updated = updated.replacen(&old_ref, &new_ref, 1)
                } else {
                    updated = insert_section_reference(&updated, &tag, &new_ref)?;
                }
            }
        }
        if xml.is_empty() && updated == "<w:sectPr/>" {
            continue;
        }
        replacements.push((xml.to_string(), updated));
    }
    let mut new_document = document.to_owned();
    // Replace from document order, retaining every other byte and unknown property.
    let mut search = 0;
    for (old, new) in replacements {
        let at = if old.is_empty() {
            new_document.rfind("</w:body>")
        } else {
            new_document[search..].find(&old).map(|p| p + search)
        };
        if let Some(at) = at {
            new_document.replace_range(at..at + old.len(), &new);
            search = at + new.len()
        } else {
            return Err(convert_fail("DOC_LAYOUT_CONFLICT: 找不到来源节属性"));
        }
    }
    let mut has_rels = false;
    let mut document_bytes = Some(new_document.into_bytes());
    let xml_part = |data: &mut Vec<u8>| {
        String::from_utf8(std::mem::take(data)).map_err(|e| convert_fail(e.to_string()))
    };
    for (name, _, data) in entries.iter_mut() {
        match name.as_str() {
            "word/document.xml" => {
                *data = document_bytes
                    .take()
                    .ok_or_else(|| convert_fail("DOC_LAYOUT_CONFLICT: 正文部件重复"))?;
            }
            "word/_rels/document.xml.rels" => {
                has_rels = true;
                if !new_rels.is_empty() {
                    *data = xml_part(data)?
                        .replace("</Relationships>", &format!("{new_rels}</Relationships>"))
                        .into_bytes();
                }
            }
            "[Content_Types].xml" if !new_types.is_empty() => {
                *data = xml_part(data)?
                    .replace("</Types>", &format!("{new_types}</Types>"))
                    .into_bytes();
            }
            "word/settings.xml"
                if requested.even_and_odd_headers != original.even_and_odd_headers =>
            {
                *data = replace_child(
                    &xml_part(data)?,
                    "w:evenAndOddHeaders",
                    if requested.even_and_odd_headers {
                        "<w:evenAndOddHeaders/>"
                    } else {
                        ""
                    },
                )
                .into_bytes();
            }
            _ => {}
        }
    }
    if !new_rels.is_empty() && !has_rels {
        extra.insert("word/_rels/document.xml.rels".into(), format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{new_rels}</Relationships>"#
        ));
    }
    entries.extend(
        extra
            .into_iter()
            .map(|(name, data)| (name, zip::CompressionMethod::Deflated, data.into_bytes())),
    );
    remove_retired_page_objects(entries);
    Ok(())
}
