//! DOC-CONVERT · 受限归档读取与 ZIP 序列化。块匹配和页面语义由 patch 持有。
use super::blank::BLANK_NUMBERING_XML;
use super::convert_fail;
use super::package::{ensure_content_types_extensions, serialize_rels_xml, PackageBuilderState};
use super::read::is_safe_media_entry_name;
use crate::doc::image_media;
use crate::ipc::IpcError;
use std::collections::BTreeMap;
use std::io::{Cursor, Write};
use zip::write::FileOptions;
use zip::{CompressionMethod, ZipWriter};

pub(super) type PackageEntry = (String, CompressionMethod, Vec<u8>);

pub(super) struct LoadedDocxPackage {
    pub(super) zip_entries: Vec<PackageEntry>,
    pub(super) existing_media: BTreeMap<String, Vec<u8>>,
    pub(super) base_document_xml: String,
    pub(super) has_numbering_xml: bool,
}

pub(super) struct PackagePartUpdates {
    pub(super) new_document_xml: String,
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
    let mut zip_entries: Vec<PackageEntry> = Vec::new();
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
 * boundary: in=originalZipEntriesPackageBuilderStateAndPackagePartUpdates | out=preparedPackageEntries | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn prepare_package(
    mut entries: Vec<PackageEntry>,
    state: PackageBuilderState,
    has_numbering_xml: bool,
    updates: PackagePartUpdates,
) -> Vec<PackageEntry> {
    let add_numbering_xml = state.needs_numbering_part && !has_numbering_xml;
    let ensure_settings = updates.updated_settings_xml.is_some();
    let mut replacements = state.media_files;
    let chart_names: Vec<_> = state.chart_updates.keys().cloned().collect();
    replacements.extend(state.chart_updates);
    replacements.insert(
        "word/document.xml".into(),
        updates.new_document_xml.into_bytes(),
    );
    replacements.insert(
        "word/_rels/document.xml.rels".into(),
        serialize_rels_xml(&state.relationships).into_bytes(),
    );
    if add_numbering_xml {
        replacements.insert(
            "word/numbering.xml".into(),
            BLANK_NUMBERING_XML.as_bytes().to_vec(),
        );
    }
    if let Some(settings) = updates.updated_settings_xml {
        replacements.insert("word/settings.xml".into(), settings.into_bytes());
    }
    for (name, _, data) in &mut entries {
        if name == "[Content_Types].xml" {
            let mut types = ensure_content_types_extensions(
                &String::from_utf8_lossy(data),
                add_numbering_xml,
                ensure_settings,
            );
            for name in &chart_names {
                let part = format!(r#"PartName="/{name}""#);
                if !types.contains(&part) {
                    if let Some(pos) = types.rfind("</Types>") {
                        types.insert_str(pos, &format!(r#"<Override {part} ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>"#));
                    }
                }
            }
            *data = types.into_bytes();
        } else if let Some(replacement) = replacements.remove(name) {
            *data = replacement;
        }
    }
    entries.extend(
        replacements
            .into_iter()
            .map(|(name, data)| (name, CompressionMethod::Deflated, data)),
    );
    entries
}

/**
 * @GOV
 * codes: UTIL-DOC-DOC-CONVERT-207
 * type: UTIL
 * chain: DOC-CONVERT
 * rules: []
 * boundary: in=PreparedDocxPackageEntries | out=DocxArchiveBytesOrArchiveError | does_not=own_decision
 */
pub(super) fn write_package(entries: Vec<PackageEntry>) -> Result<Vec<u8>, IpcError> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, compression, data) in entries {
        let compression = if compression == CompressionMethod::Stored {
            CompressionMethod::Stored
        } else {
            CompressionMethod::Deflated
        };
        writer
            .start_file(
                &name,
                FileOptions::default().compression_method(compression),
            )
            .map_err(|e| convert_fail(format!("写入 ZIP 条目 {name} 失败: {e}")))?;
        writer
            .write_all(&data)
            .map_err(|e| convert_fail(e.to_string()))?;
    }
    Ok(writer
        .finish()
        .map_err(|e| convert_fail(e.to_string()))?
        .into_inner())
}
