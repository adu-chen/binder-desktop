//! DOC-CONVERT · 受限归档读取与 ZIP 序列化。块匹配和页面语义由 patch 持有。
use super::blank::BLANK_NUMBERING_XML;
use super::convert_fail;
use super::package::{ensure_content_types_extensions, serialize_rels_xml, PackageBuilderState};
use super::read::is_safe_media_entry_name;
use crate::doc::image_media;
use crate::ipc::IpcError;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Write};
use zip::write::FileOptions;
use zip::{CompressionMethod, ZipWriter};

pub(super) struct LoadedDocxPackage {
    pub(super) zip_entries: Vec<(String, CompressionMethod, Vec<u8>)>,
    pub(super) existing_media: BTreeMap<String, Vec<u8>>,
    pub(super) base_document_xml: String,
    pub(super) has_numbering_xml: bool,
}

pub(super) struct PackagePartUpdates {
    pub(super) new_document_xml: String,
    pub(super) header_target_zip_path: Option<String>,
    pub(super) updated_header_xml: Option<String>,
    pub(super) footer_target_zip_path: Option<String>,
    pub(super) updated_footer_xml: Option<String>,
    pub(super) updated_settings_xml: Option<String>,
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-190
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=baseDocxArchiveBytes | out=LoadedDocxPackageOrIpcError | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn read_package(base_docx: &[u8]) -> Result<LoadedDocxPackage, IpcError> {
    let mut archive = image_media::open_bounded_zip_archive(base_docx, "DOC_CONVERT_FAILED")?;
    let mut total_bytes = 0u64;
    let mut zip_entries: Vec<(String, CompressionMethod, Vec<u8>)> = Vec::new();
    let mut existing_media: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut base_document_xml = String::new();
    let mut has_numbering_xml = false;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| convert_fail(format!("读取 base_docx 条目失败: {e}")))?;
        let name = entry.name().to_string();
        let compression = entry.compression();
        let data = image_media::read_bounded_zip_file_bytes(
            &mut entry,
            &name,
            &mut total_bytes,
            "DOC_CONVERT_FAILED",
        )?;
        if name == "word/document.xml" {
            base_document_xml = String::from_utf8(data.clone())
                .map_err(|e| convert_fail(format!("word/document.xml UTF-8 无效: {e}")))?;
        } else if name == "word/numbering.xml" {
            has_numbering_xml = true;
        } else if let Some(rel_media) = name.strip_prefix("word/media/") {
            if !name.ends_with('/') && is_safe_media_entry_name(rel_media) {
                existing_media.insert(name.clone(), data.clone());
            }
        }
        zip_entries.push((name, compression, data));
    }
    Ok(LoadedDocxPackage {
        zip_entries,
        existing_media,
        base_document_xml,
        has_numbering_xml,
    })
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-191
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=originalZipEntriesPackageBuilderStateAndPackagePartUpdates | out=patchedArchiveBytesOrIpcError | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn write_package(
    zip_entries: Vec<(String, CompressionMethod, Vec<u8>)>,
    state: &PackageBuilderState,
    has_numbering_xml: bool,
    updates: PackagePartUpdates,
) -> Result<Vec<u8>, IpcError> {
    let PackagePartUpdates {
        new_document_xml,
        header_target_zip_path,
        updated_header_xml,
        footer_target_zip_path,
        updated_footer_xml,
        updated_settings_xml,
    } = updates;
    let new_rels_xml = serialize_rels_xml(&state.relationships);
    let add_numbering_xml = state.needs_numbering_part && !has_numbering_xml;

    // 6. 写回 ZIP 包（保留所有原有条目，按需更新 document.xml、rels、settings、目标页眉/页脚、Content_Types 及媒体/编号）
    let mut out_buf = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        let mut written_names = BTreeSet::new();
        for (name, compression, data) in zip_entries {
            let options = FileOptions::default().compression_method(
                if compression == CompressionMethod::Stored {
                    CompressionMethod::Stored
                } else {
                    CompressionMethod::Deflated
                },
            );
            writer
                .start_file(&name, options)
                .map_err(|e| convert_fail(format!("写入 ZIP 条目 {name} 失败: {e}")))?;
            if name == "word/document.xml" {
                writer
                    .write_all(new_document_xml.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if name == "word/_rels/document.xml.rels" {
                writer
                    .write_all(new_rels_xml.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if header_target_zip_path.as_deref() == Some(name.as_str()) {
                if let Some(ref hdr) = updated_header_xml {
                    writer
                        .write_all(hdr.as_bytes())
                        .map_err(|e| convert_fail(e.to_string()))?;
                } else {
                    writer
                        .write_all(&data)
                        .map_err(|e| convert_fail(e.to_string()))?;
                }
            } else if footer_target_zip_path.as_deref() == Some(name.as_str()) {
                if let Some(ref ftr) = updated_footer_xml {
                    writer
                        .write_all(ftr.as_bytes())
                        .map_err(|e| convert_fail(e.to_string()))?;
                } else {
                    writer
                        .write_all(&data)
                        .map_err(|e| convert_fail(e.to_string()))?;
                }
            } else if name == "word/settings.xml" {
                if let Some(ref settings_xml) = updated_settings_xml {
                    writer
                        .write_all(settings_xml.as_bytes())
                        .map_err(|e| convert_fail(e.to_string()))?;
                } else {
                    writer
                        .write_all(&data)
                        .map_err(|e| convert_fail(e.to_string()))?;
                }
            } else if name == "[Content_Types].xml" {
                let ct_str = String::from_utf8_lossy(&data);
                let updated_ct = ensure_content_types_extensions(
                    &ct_str,
                    add_numbering_xml,
                    updated_header_xml
                        .as_ref()
                        .and(header_target_zip_path.as_deref()),
                    updated_footer_xml
                        .as_ref()
                        .and(footer_target_zip_path.as_deref()),
                    updated_settings_xml.is_some(),
                );
                writer
                    .write_all(updated_ct.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if let Some(updated_media) = state.media_files.get(&name) {
                writer
                    .write_all(updated_media)
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else {
                writer
                    .write_all(&data)
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
            written_names.insert(name);
        }

        let default_options =
            FileOptions::default().compression_method(CompressionMethod::Deflated);
        if !written_names.contains("word/_rels/document.xml.rels") {
            writer
                .start_file("word/_rels/document.xml.rels", default_options)
                .map_err(|e| convert_fail(e.to_string()))?;
            writer
                .write_all(new_rels_xml.as_bytes())
                .map_err(|e| convert_fail(e.to_string()))?;
        }
        if add_numbering_xml && !written_names.contains("word/numbering.xml") {
            writer
                .start_file("word/numbering.xml", default_options)
                .map_err(|e| convert_fail(e.to_string()))?;
            writer
                .write_all(BLANK_NUMBERING_XML.as_bytes())
                .map_err(|e| convert_fail(e.to_string()))?;
        }
        if let (Some(hdr_path), Some(hdr)) = (&header_target_zip_path, &updated_header_xml) {
            if !written_names.contains(hdr_path) {
                writer
                    .start_file(hdr_path, default_options)
                    .map_err(|e| convert_fail(e.to_string()))?;
                writer
                    .write_all(hdr.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
        }
        if let (Some(ftr_path), Some(ftr)) = (&footer_target_zip_path, &updated_footer_xml) {
            if !written_names.contains(ftr_path) {
                writer
                    .start_file(ftr_path, default_options)
                    .map_err(|e| convert_fail(e.to_string()))?;
                writer
                    .write_all(ftr.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
        }
        if let Some(ref settings_xml) = updated_settings_xml {
            if !written_names.contains("word/settings.xml") {
                writer
                    .start_file("word/settings.xml", default_options)
                    .map_err(|e| convert_fail(e.to_string()))?;
                writer
                    .write_all(settings_xml.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
        }
        for (media_name, media_bytes) in &state.media_files {
            if !written_names.contains(media_name) {
                writer
                    .start_file(media_name, default_options)
                    .map_err(|e| convert_fail(e.to_string()))?;
                writer
                    .write_all(media_bytes)
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
        }
        writer.finish().map_err(|e| convert_fail(e.to_string()))?;
    }

    let bytes = out_buf.into_inner();
    Ok(bytes)
}
