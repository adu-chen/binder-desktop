//! DOC-CONVERT · 增量关系、媒体与包内容类型登记。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::read::is_safe_media_entry_name;
use super::styles::{DocxPackageContext, DocxRelationship, DocxStyleDef, ListKind};
use super::units::inspect_image_pixel_dimensions;
use super::xml::escape_xml_attr;
use super::{REL_TYPE_HYPERLINK, REL_TYPE_IMAGE, REL_TYPE_NUMBERING};
use crate::ipc::IpcError;
use std::collections::BTreeMap;
use std::path::Path;
use zip::CompressionMethod;

pub(super) struct PackageBuilderState {
    pub(super) styles: BTreeMap<String, DocxStyleDef>,
    pub(super) relationships: BTreeMap<String, DocxRelationship>,
    pub(super) next_rel_num: u32,
    pub(super) next_doc_pr_id: u32,
    pub(super) media_files: BTreeMap<String, Vec<u8>>, // key: "word/media/..."
    pub(super) bullet_num_id: String,
    pub(super) ordered_num_id: String,
    pub(super) numbering_kind: BTreeMap<(String, u8), ListKind>,
    pub(super) needs_numbering_part: bool,
}

impl PackageBuilderState {
    pub(super) fn new(ctx: &DocxPackageContext, existing_media: BTreeMap<String, Vec<u8>>) -> Self {
        let mut max_rel = 2u32;
        for id in ctx.relationships.keys() {
            if let Some(num) = id.strip_prefix("rId").and_then(|s| s.parse::<u32>().ok()) {
                max_rel = max_rel.max(num);
            }
        }
        Self {
            styles: ctx.styles.clone(),
            relationships: ctx.relationships.clone(),
            next_rel_num: max_rel + 1,
            next_doc_pr_id: 1,
            media_files: existing_media,
            bullet_num_id: ctx.default_bullet_num_id.clone(),
            ordered_num_id: ctx.default_ordered_num_id.clone(),
            numbering_kind: ctx.numbering_kind.clone(),
            needs_numbering_part: false,
        }
    }

    fn alloc_rel_id(&mut self) -> String {
        while self
            .relationships
            .contains_key(&format!("rId{}", self.next_rel_num))
        {
            self.next_rel_num += 1;
        }
        let id = format!("rId{}", self.next_rel_num);
        self.next_rel_num += 1;
        id
    }

    pub(super) fn alloc_doc_pr_id(&mut self) -> u32 {
        let id = self.next_doc_pr_id;
        self.next_doc_pr_id += 1;
        id
    }

    pub(super) fn register_hyperlink(&mut self, href: &str) -> String {
        for rel in self.relationships.values() {
            if rel.rel_type == REL_TYPE_HYPERLINK
                && rel.target == href
                && rel.target_mode.as_deref() == Some("External")
            {
                return rel.id.clone();
            }
        }
        let id = self.alloc_rel_id();
        self.relationships.insert(
            id.clone(),
            DocxRelationship {
                id: id.clone(),
                rel_type: REL_TYPE_HYPERLINK.to_string(),
                target: href.to_string(),
                target_mode: Some("External".to_string()),
            },
        );
        id
    }

    pub(super) fn register_image(
        &mut self,
        src: &str,
        media_dir: Option<&Path>,
    ) -> Result<(String, u32, u32), IpcError> {
        // 解析图片字节
        let normalized_rel = src
            .trim()
            .trim_start_matches('/')
            .trim_start_matches("word/");
        if !is_safe_media_entry_name(normalized_rel) {
            return Err(IpcError::new(
                "DOC_IMAGE_RESOURCE_INVALID",
                &format!("非法的图片媒体相对路径: {src}"),
                true,
                false,
            ));
        }
        let zip_key = if normalized_rel.starts_with("media/") {
            format!("word/{normalized_rel}")
        } else {
            format!("word/media/{normalized_rel}")
        };
        let target_in_rels = zip_key.trim_start_matches("word/").to_string();

        // 优先从 media_dir 读取最新媒体文件；若无 media_dir 则尝试包内既有媒体
        let bytes = if let Some(dir) = media_dir {
            let candidate = dir.join(normalized_rel);
            if candidate.is_file() {
                std::fs::read(&candidate).map_err(|e| {
                    IpcError::new(
                        "DOC_IMAGE_RESOURCE_MISSING",
                        &format!("读取图片媒体 {normalized_rel} 失败: {e}"),
                        true,
                        false,
                    )
                })?
            } else if let Some(existing) = self.media_files.get(&zip_key) {
                existing.clone()
            } else {
                return Err(IpcError::new(
                    "DOC_IMAGE_RESOURCE_MISSING",
                    &format!("图片资源不存在: {normalized_rel}"),
                    true,
                    false,
                ));
            }
        } else if let Some(existing) = self.media_files.get(&zip_key) {
            existing.clone()
        } else {
            return Err(IpcError::new(
                "DOC_IMAGE_RESOURCE_MISSING",
                &format!("缺少媒体目录且包内无该图片资源: {normalized_rel}"),
                true,
                false,
            ));
        };

        let dims = inspect_image_pixel_dimensions(&bytes).unwrap_or((96, 96));
        self.media_files.insert(zip_key, bytes);

        for rel in self.relationships.values() {
            if rel.rel_type == REL_TYPE_IMAGE
                && rel.target.trim_start_matches("../") == target_in_rels
            {
                return Ok((rel.id.clone(), dims.0, dims.1));
            }
        }
        let id = self.alloc_rel_id();
        self.relationships.insert(
            id.clone(),
            DocxRelationship {
                id: id.clone(),
                rel_type: REL_TYPE_IMAGE.to_string(),
                target: target_in_rels,
                target_mode: None,
            },
        );
        Ok((id, dims.0, dims.1))
    }

    pub(super) fn ensure_numbering_relationship(&mut self) {
        self.needs_numbering_part = true;
        let has_num_rel = self
            .relationships
            .values()
            .any(|r| r.rel_type == REL_TYPE_NUMBERING || r.target.ends_with("numbering.xml"));
        if !has_num_rel {
            let id = self.alloc_rel_id();
            self.relationships.insert(
                id.clone(),
                DocxRelationship {
                    id,
                    rel_type: REL_TYPE_NUMBERING.to_string(),
                    target: "numbering.xml".to_string(),
                    target_mode: None,
                },
            );
        }
    }
}

pub(super) fn serialize_rels_xml(relationships: &BTreeMap<String, DocxRelationship>) -> String {
    let mut out = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for rel in relationships.values() {
        let mode_attr = rel
            .target_mode
            .as_deref()
            .map(|m| format!(r#" TargetMode="{}""#, escape_xml_attr(m)))
            .unwrap_or_default();
        out.push_str(&format!(
            r#"<Relationship Id="{}" Type="{}" Target="{}"{mode_attr}/>"#,
            escape_xml_attr(&rel.id),
            escape_xml_attr(&rel.rel_type),
            escape_xml_attr(&rel.target),
        ));
    }
    out.push_str("</Relationships>");
    out
}

pub(super) const DEFAULT_SETTINGS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:displayBackgroundShape/></w:settings>"#;

pub(super) fn ensure_content_types_extensions(
    content_types_xml: &str,
    ensure_numbering: bool,
    header_zip_path: Option<&str>,
    footer_zip_path: Option<&str>,
    ensure_settings: bool,
) -> String {
    let mut xml = content_types_xml.to_string();
    let defaults = [
        ("png", "image/png"),
        ("jpeg", "image/jpeg"),
        ("jpg", "image/jpeg"),
        ("gif", "image/gif"),
        ("webp", "image/webp"),
        ("svg", "image/svg+xml"),
    ];
    for (ext, mime) in defaults {
        let needle = format!(r#"Extension="{ext}""#);
        if !xml.contains(&needle) {
            if let Some(close_pos) = xml.rfind("</Types>") {
                xml.insert_str(
                    close_pos,
                    &format!(r#"<Default Extension="{ext}" ContentType="{mime}"/>"#),
                );
            }
        }
    }
    let header_part = header_zip_path.map(|p| format!("/{}", p.trim_start_matches('/')));
    let footer_part = footer_zip_path.map(|p| format!("/{}", p.trim_start_matches('/')));
    let overrides: Vec<(bool, &str, &str)> = vec![
        (
            ensure_numbering,
            "/word/numbering.xml",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
        ),
        (
            header_part.is_some(),
            header_part.as_deref().unwrap_or("/word/header1.xml"),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
        ),
        (
            footer_part.is_some(),
            footer_part.as_deref().unwrap_or("/word/footer1.xml"),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml",
        ),
        (
            ensure_settings,
            "/word/settings.xml",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
        ),
    ];
    for (enabled, part, ctype) in overrides {
        if enabled && !xml.contains(part) {
            if let Some(close_pos) = xml.rfind("</Types>") {
                xml.insert_str(
                    close_pos,
                    &format!(r#"<Override PartName="{part}" ContentType="{ctype}"/>"#),
                );
            }
        }
    }
    xml
}

pub(super) fn register_package_rel_if_absent(
    state: &mut PackageBuilderState,
    rel_type: &str,
    target: &str,
) -> String {
    let target_norm = target.trim_start_matches("../");
    for rel in state.relationships.values() {
        if rel.rel_type == rel_type && rel.target.trim_start_matches("../") == target_norm {
            return rel.id.clone();
        }
    }
    let id = state.alloc_rel_id();
    state.relationships.insert(
        id.clone(),
        DocxRelationship {
            id: id.clone(),
            rel_type: rel_type.to_string(),
            target: target_norm.to_string(),
            target_mode: None,
        },
    );
    id
}

pub(super) fn choose_default_part_zip_path(
    orig_default: Option<&(String, String)>,
    zip_entries: &[(String, CompressionMethod, Vec<u8>)],
    prefix: &str,
) -> String {
    if let Some((_, existing_path)) = orig_default {
        return existing_path.clone();
    }
    for n in 1u32..=99 {
        let candidate = format!("word/{prefix}{n}.xml");
        if !zip_entries.iter().any(|(name, _, _)| name == &candidate) {
            return candidate;
        }
    }
    format!("word/{prefix}1.xml")
}
