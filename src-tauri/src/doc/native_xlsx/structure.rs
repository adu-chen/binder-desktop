use super::*;
use crate::ipc::IpcError;
use quick_xml::events::Event as XmlEvent;
use quick_xml::Reader as XmlReader;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{Cursor, Read, Write};
use zip::write::FileOptions;
use zip::ZipWriter;

pub(super) fn validate_sheet_name(raw: &str, existing: &[XlsxSheetMeta], ignore_id: Option<&str>) -> Result<String, IpcError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 31 {
        return Err(IpcError::new(
            "DOC_XLSX_INVALID_SHEET_NAME",
            "工作表名称长度需在 1 至 31 个字符之间",
            false,
            false,
        ));
    }
    if trimmed.chars().any(|c| matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']')) {
        return Err(IpcError::new(
            "DOC_XLSX_INVALID_SHEET_NAME",
            "工作表名称不能包含 : \\ / ? * [ ] 字符",
            false,
            false,
        ));
    }
    if existing
        .iter()
        .any(|s| Some(s.sheet_id.as_str()) != ignore_id && s.name.eq_ignore_ascii_case(trimmed))
    {
        return Err(IpcError::new(
            "DOC_XLSX_DUPLICATE_SHEET_NAME",
            &format!("工作表「{trimmed}」已存在"),
            false,
            false,
        ));
    }
    Ok(trimmed.to_string())
}

pub(super) const BLANK_WORKSHEET_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>"#;

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-311
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SourceXlsxBytesAndNewSheetName | out=ValidXlsxBytesWithAddedWorksheet | effect=memory | does_not=corruptExistingSheetsOrRels
 */
/// 向标准 XLSX 工作簿安全追加一张空白工作表，并执行 ECMA-376 硬校验。
pub fn add_sheet_to_bytes(
    source_bytes: &[u8],
    sheet_name: &str,
) -> Result<(Vec<u8>, XlsxSheetMeta), IpcError> {
    add_sheet_xml_to_bytes(source_bytes, sheet_name, BLANK_WORKSHEET_XML.as_bytes())
}

/// 提取源工作表 `_rels` 中可安全复制的外部关系（如 `TargetMode="External"` 超链接），避免双表共享同一 `drawing`/`table`/`comments` 部件导致 Excel 弹修复窗。
fn extract_safe_external_sheet_rels(rels_xml: &[u8]) -> Option<Vec<u8>> {
    let text = std::str::from_utf8(rels_xml).ok()?;
    let mut kept = String::new();
    let mut rest = text;
    while let Some(pos) = rest.find("<Relationship ") {
        let after = &rest[pos..];
        let Some(end) = after.find("/>") else {
            break;
        };
        let elem = &after[..end + 2];
        let attrs = parse_raw_attributes(elem);
        if attr_value(&attrs, "TargetMode")
            .map(|m| m.eq_ignore_ascii_case("External"))
            .unwrap_or(false)
        {
            kept.push_str(elem);
        }
        rest = &after[end + 2..];
    }
    if kept.is_empty() {
        None
    } else {
        Some(
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{kept}</Relationships>"
            )
            .into_bytes(),
        )
    }
}

/// 修正 `xl/workbook.xml` 在删除工作表（`deleted_idx`，删除后剩余 `remaining_count` 张表）后的 `activeTab` 与 `definedName/@localSheetId`，杜绝越界索引。
fn sanitize_workbook_indices_after_delete(
    xml: &str,
    deleted_idx: usize,
    remaining_count: usize,
) -> String {
    let mut out = xml.to_string();
    // 1. 修正 <workbookView ... activeTab="N" .../>
    let views = collect_element_spans(&out, "workbookView");
    for (start, end) in views.into_iter().rev() {
        let tag = out[start..end].to_string();
        let mut attrs = parse_raw_attributes(&tag);
        if let Some(cur) = attr_value(&attrs, "activeTab").and_then(|v| v.parse::<usize>().ok()) {
            let next_tab = if cur > deleted_idx {
                cur.saturating_sub(1)
            } else if cur >= remaining_count {
                remaining_count.saturating_sub(1)
            } else {
                cur
            };
            if next_tab != cur {
                set_attr(&mut attrs, "activeTab", next_tab.to_string());
                let self_closing = tag.trim_end().ends_with("/>");
                let rendered = render_other_attributes(&attrs, &[]);
                let rebuilt = if self_closing {
                    format!("<workbookView{rendered}/>")
                } else {
                    let tag_end = find_tag_end(&tag, 0).map(|i| i + 1).unwrap_or(tag.len());
                    format!("<workbookView{rendered}>{}", &tag[tag_end..])
                };
                out.replace_range(start..end, &rebuilt);
            }
        }
    }

    // 2. 修正或移除 <definedName ... localSheetId="K">...</definedName>
    let dnames = collect_element_spans(&out, "definedName");
    for (start, end) in dnames.into_iter().rev() {
        let block = out[start..end].to_string();
        let tag_end = find_tag_end(&block, 0).map(|i| i + 1).unwrap_or(block.len());
        let open_tag = &block[..tag_end];
        let mut attrs = parse_raw_attributes(open_tag);
        if let Some(local_id) = attr_value(&attrs, "localSheetId").and_then(|v| v.parse::<usize>().ok()) {
            if local_id == deleted_idx {
                out.replace_range(start..end, "");
            } else if local_id > deleted_idx {
                let next_id = local_id - 1;
                set_attr(&mut attrs, "localSheetId", next_id.to_string());
                let self_closing = open_tag.trim_end().ends_with("/>");
                let rendered = render_other_attributes(&attrs, &[]);
                let rebuilt = if self_closing {
                    format!("<definedName{rendered}/>")
                } else {
                    format!("<definedName{rendered}>{}", &block[tag_end..])
                };
                out.replace_range(start..end, &rebuilt);
            }
        }
    }

    out
}

/// 复制指定 `source_sheet_id` 的工作表为新工作表 `new_name`（完整复制单元格、样式索引、合并区、冻结窗格与布局，剥离不可共享部件并复制外部 `_rels`），并执行 ECMA-376 硬校验。
pub fn duplicate_sheet_in_bytes(
    source_bytes: &[u8],
    source_sheet_id: &str,
    new_name: &str,
) -> Result<(Vec<u8>, XlsxSheetMeta), IpcError> {
    let overview = inspect_workbook_bytes(source_bytes)?;
    let src_sheet = overview
        .sheets
        .iter()
        .find(|s| s.sheet_id == source_sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "源工作表不存在", false, false))?;
    let mut archive = open_and_validate_zip(source_bytes)?;
    let src_xml = read_zip_part(&mut archive, &src_sheet.part_path)?;
    // 清理 tabSelected="1" 避免多表同时被 Excel 标为选中态
    let mut cleaned_xml = String::from_utf8_lossy(&src_xml)
        .replace(" tabSelected=\"1\"", "")
        .into_bytes();
    // 剥离不可由两张工作表共享的部件引用（drawing / legacyDrawing / tableParts），避免 Excel 修复弹窗
    if let Ok(mut patcher) = WorksheetOrderedPatcher::new(&cleaned_xml) {
        patcher.remove_slot(WorksheetChildSlot::Drawing);
        patcher.remove_slot(WorksheetChildSlot::LegacyDrawing);
        patcher.remove_slot(WorksheetChildSlot::TableParts);
        cleaned_xml = patcher.into_bytes();
    }
    let src_file = src_sheet
        .part_path
        .rsplit('/')
        .next()
        .unwrap_or("sheet1.xml");
    let src_rels_path = format!("xl/worksheets/_rels/{src_file}.rels");
    let copied_rels = read_zip_part_optional(&mut archive, &src_rels_path)?
        .and_then(|raw| extract_safe_external_sheet_rels(&raw));
    // 若未复制出任何超链接关系，则清理复制表中带 r:id 的 <hyperlinks> 避免悬挂关系
    if copied_rels.is_none() {
        if let Ok(mut patcher) = WorksheetOrderedPatcher::new(&cleaned_xml) {
            patcher.remove_slot(WorksheetChildSlot::Hyperlinks);
            cleaned_xml = patcher.into_bytes();
        }
    }
    add_sheet_xml_to_bytes_with_rels(source_bytes, new_name, &cleaned_xml, copied_rels.as_deref())
}

pub(super) fn add_sheet_xml_to_bytes(
    source_bytes: &[u8],
    sheet_name: &str,
    worksheet_xml: &[u8],
) -> Result<(Vec<u8>, XlsxSheetMeta), IpcError> {
    add_sheet_xml_to_bytes_with_rels(source_bytes, sheet_name, worksheet_xml, None)
}

fn add_sheet_xml_to_bytes_with_rels(
    source_bytes: &[u8],
    sheet_name: &str,
    worksheet_xml: &[u8],
    worksheet_rels_xml: Option<&[u8]>,
) -> Result<(Vec<u8>, XlsxSheetMeta), IpcError> {
    let overview = inspect_workbook_bytes(source_bytes)?;
    let valid_name = validate_sheet_name(sheet_name, &overview.sheets, None)?;

    let next_sheet_id = overview
        .sheets
        .iter()
        .filter_map(|s| s.sheet_id.parse::<u32>().ok())
        .max()
        .unwrap_or(0)
        + 1;
    let sheet_id_str = next_sheet_id.to_string();

    let mut archive = open_and_validate_zip(source_bytes)?;
    let mut existing_names = HashSet::new();
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            existing_names.insert(entry.name().to_string());
        }
    }
    let mut part_idx = overview.sheets.len() + 1;
    while existing_names.contains(&format!("xl/worksheets/sheet{part_idx}.xml")) {
        part_idx += 1;
    }
    let new_part_path = format!("xl/worksheets/sheet{part_idx}.xml");
    let rel_target = format!("worksheets/sheet{part_idx}.xml");

    // 读取 rels 确定不冲突的 rId
    let mut rels_xml_str = String::new();
    if let Ok(mut e) = archive.by_name("xl/_rels/workbook.xml.rels") {
        let _ = e.read_to_string(&mut rels_xml_str);
    }
    let mut rid_num = overview.sheets.len() + 10;
    while rels_xml_str.contains(&format!("Id=\"rId{rid_num}\"")) {
        rid_num += 1;
    }
    let new_rid = format!("rId{rid_num}");

    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len() + 1024));
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取原包条目失败: {e}"), false, false)
            })?;
            let name = entry.name().to_string();
            // 新增/复制表后清理过时 calcChain.xml，由 Excel 打开时无痛重建
            if name == "xl/calcChain.xml" {
                continue;
            }
            let options = FileOptions::default()
                .compression_method(entry.compression())
                .last_modified_time(entry.last_modified());

            if name == "xl/workbook.xml" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml 失败: {e}"), false, false)
                })?;
                let tag = format!(
                    "<sheet name=\"{}\" sheetId=\"{}\" r:id=\"{}\"/>",
                    xml_escape(&valid_name),
                    sheet_id_str,
                    new_rid
                );
                if let Some(pos) = xml.rfind("</sheets>") {
                    xml.insert_str(pos, &tag);
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 失败: {e}"), true, false)
                })?;
                writer.write_all(xml.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 内容失败: {e}"), true, false)
                })?;
            } else if name == "xl/_rels/workbook.xml.rels" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml.rels 失败: {e}"), false, false)
                })?;
                let mut cleaned = String::from_utf8_lossy(&remove_calc_chain_from_rels(xml.as_bytes())).into_owned();
                let rel_tag = format!(
                    "<Relationship Id=\"{new_rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"{rel_target}\"/>"
                );
                if let Some(pos) = cleaned.rfind("</Relationships>") {
                    cleaned.insert_str(pos, &rel_tag);
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 失败: {e}"), true, false)
                })?;
                writer.write_all(cleaned.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 内容失败: {e}"), true, false)
                })?;
            } else if name == "[Content_Types].xml" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 [Content_Types].xml 失败: {e}"), false, false)
                })?;
                let mut cleaned = String::from_utf8_lossy(&remove_calc_chain_from_content_types(xml.as_bytes())).into_owned();
                let ov_tag = format!(
                    "<Override PartName=\"/{new_part_path}\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
                );
                if let Some(pos) = cleaned.rfind("</Types>") {
                    cleaned.insert_str(pos, &ov_tag);
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 失败: {e}"), true, false)
                })?;
                writer.write_all(cleaned.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 内容失败: {e}"), true, false)
                })?;
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("透传部件 {name} 失败: {e}"), true, false)
                })?;
            }
        }
        writer
            .start_file(&new_part_path, FileOptions::default().compression_method(zip::CompressionMethod::Deflated))
            .map_err(|e| {
                IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("创建新工作表部件失败: {e}"), true, false)
            })?;
        writer.write_all(worksheet_xml).map_err(|e| {
            IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入新工作表内容失败: {e}"), true, false)
        })?;
        if let Some(rels_bytes) = worksheet_rels_xml {
            let new_rels_path = format!("xl/worksheets/_rels/sheet{part_idx}.xml.rels");
            writer
                .start_file(&new_rels_path, FileOptions::default().compression_method(zip::CompressionMethod::Deflated))
                .map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("创建复制表 _rels 失败: {e}"), true, false)
                })?;
            writer.write_all(rels_bytes).map_err(|e| {
                IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入复制表 _rels 内容失败: {e}"), true, false)
            })?;
        }
        writer.finish().map_err(|e| {
            IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("封装 ZIP 失败: {e}"), true, false)
        })?;
    }

    let out_bytes = out_buf.into_inner();
    crate::doc::xlsx_validator::validate_xlsx_bytes(&out_bytes)?;
    let new_overview = inspect_workbook_bytes(&out_bytes)?;
    let added = new_overview
        .sheets
        .into_iter()
        .find(|s| s.sheet_id == sheet_id_str)
        .ok_or_else(|| IpcError::new("DOC_XLSX_READBACK_MISMATCH", "新增工作表回读失败", false, false))?;
    Ok((out_bytes, added))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-312
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SourceXlsxBytesSheetIdAndNewName | out=ValidXlsxBytesWithRenamedWorksheet | effect=memory | does_not=modifySheetDataOrOtherSheets
 */
/// 重命名指定 `sheet_id` 的工作表并执行 ECMA-376 硬校验。
pub fn rename_sheet_in_bytes(
    source_bytes: &[u8],
    sheet_id: &str,
    new_name: &str,
) -> Result<Vec<u8>, IpcError> {
    let overview = inspect_workbook_bytes(source_bytes)?;
    if !overview.sheets.iter().any(|s| s.sheet_id == sheet_id) {
        return Err(IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false));
    }
    let valid_name = validate_sheet_name(new_name, &overview.sheets, Some(sheet_id))?;

    let mut archive = open_and_validate_zip(source_bytes)?;
    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len()));
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取原包条目失败: {e}"), false, false)
            })?;
            let name = entry.name().to_string();
            if name == "xl/workbook.xml" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml 失败: {e}"), false, false)
                })?;
                let needle = format!("sheetId=\"{sheet_id}\"");
                if let Some(id_pos) = xml.find(&needle) {
                    if let Some(tag_start) = xml[..id_pos].rfind("<sheet") {
                        if let Some(tag_end_rel) = xml[tag_start..].find("/>") {
                            let tag_end = tag_start + tag_end_rel + 2;
                            let mut tag = xml[tag_start..tag_end].to_string();
                            if let Some(np) = tag.find("name=\"") {
                                let vs = np + 6;
                                if let Some(qe) = tag[vs..].find('"') {
                                    tag.replace_range(vs..vs + qe, &xml_escape(&valid_name));
                                    xml.replace_range(tag_start..tag_end, &tag);
                                }
                            }
                        }
                    }
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 失败: {e}"), true, false)
                })?;
                writer.write_all(xml.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 内容失败: {e}"), true, false)
                })?;
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("透传部件 {name} 失败: {e}"), true, false)
                })?;
            }
        }
        writer.finish().map_err(|e| {
            IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("封装 ZIP 失败: {e}"), true, false)
        })?;
    }
    let out_bytes = out_buf.into_inner();
    crate::doc::xlsx_validator::validate_xlsx_bytes(&out_bytes)?;
    Ok(out_bytes)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-313
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SourceXlsxBytesAndTargetSheetId | out=ValidXlsxBytesWithWorksheetRemoved | effect=memory | does_not=deleteLastRemainingWorksheet
 */
/// 删除指定 `sheet_id` 的工作表（至少保留 1 张表），同步清理 `workbook.xml` / `workbook.xml.rels` / `[Content_Types].xml` 并通过 ECMA-376 硬校验。
pub fn delete_sheet_from_bytes(source_bytes: &[u8], sheet_id: &str) -> Result<Vec<u8>, IpcError> {
    let overview = inspect_workbook_bytes(source_bytes)?;
    if overview.sheets.len() <= 1 {
        return Err(IpcError::new(
            "DOC_XLSX_LAST_SHEET_DELETE_FORBIDDEN",
            "工作簿至少需保留一张工作表，不能删除最后一张表",
            false,
            false,
        ));
    }
    let (deleted_idx, target) = overview
        .sheets
        .iter()
        .enumerate()
        .find(|(_, s)| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    let remaining_count = overview.sheets.len() - 1;
    let target_part = target.part_path.clone();
    let target_file = target_part.rsplit('/').next().unwrap_or("");
    let target_rels_part = format!("xl/worksheets/_rels/{target_file}.rels");
    let target_rel_suffix = target_part.strip_prefix("xl/").unwrap_or(&target_part).to_string();

    let mut archive = open_and_validate_zip(source_bytes)?;
    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len()));
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取原包条目失败: {e}"), false, false)
            })?;
            let name = entry.name().to_string();
            if name == target_part || name == target_rels_part || name == "xl/calcChain.xml" {
                continue;
            }
            let options = FileOptions::default()
                .compression_method(entry.compression())
                .last_modified_time(entry.last_modified());

            if name == "xl/workbook.xml" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml 失败: {e}"), false, false)
                })?;
                let needle = format!("sheetId=\"{sheet_id}\"");
                if let Some(id_pos) = xml.find(&needle) {
                    if let Some(tag_start) = xml[..id_pos].rfind("<sheet") {
                        if let Some(tag_end_rel) = xml[tag_start..].find("/>") {
                            xml.replace_range(tag_start..tag_start + tag_end_rel + 2, "");
                        }
                    }
                }
                xml = sanitize_workbook_indices_after_delete(&xml, deleted_idx, remaining_count);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 失败: {e}"), true, false)
                })?;
                writer.write_all(xml.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 内容失败: {e}"), true, false)
                })?;
            } else if name == "xl/_rels/workbook.xml.rels" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml.rels 失败: {e}"), false, false)
                })?;
                let cleaned = String::from_utf8_lossy(&remove_calc_chain_from_rels(xml.as_bytes())).into_owned();
                let mut out = String::with_capacity(cleaned.len());
                let mut rest = cleaned.as_str();
                while let Some(idx) = rest.find("<Relationship ") {
                    out.push_str(&rest[..idx]);
                    let after = &rest[idx..];
                    if let Some(end) = after.find("/>") {
                        let elem = &after[..end + 2];
                        if !elem.contains(&format!("Target=\"{target_rel_suffix}\""))
                            && !elem.contains(&format!("Target=\"/{target_part}\""))
                        {
                            out.push_str(elem);
                        }
                        rest = &after[end + 2..];
                    } else {
                        out.push_str(after);
                        rest = "";
                        break;
                    }
                }
                out.push_str(rest);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 失败: {e}"), true, false)
                })?;
                writer.write_all(out.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 内容失败: {e}"), true, false)
                })?;
            } else if name == "[Content_Types].xml" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 [Content_Types].xml 失败: {e}"), false, false)
                })?;
                let cleaned = String::from_utf8_lossy(&remove_calc_chain_from_content_types(xml.as_bytes())).into_owned();
                let mut out = String::with_capacity(cleaned.len());
                let mut rest = cleaned.as_str();
                while let Some(idx) = rest.find("<Override") {
                    out.push_str(&rest[..idx]);
                    let after = &rest[idx..];
                    if let Some(end) = after.find("/>") {
                        let elem = &after[..end + 2];
                        if !elem.contains(&format!("PartName=\"/{target_part}\"")) {
                            out.push_str(elem);
                        }
                        rest = &after[end + 2..];
                    } else {
                        out.push_str(after);
                        rest = "";
                        break;
                    }
                }
                out.push_str(rest);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 失败: {e}"), true, false)
                })?;
                writer.write_all(out.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 内容失败: {e}"), true, false)
                })?;
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("透传部件 {name} 失败: {e}"), true, false)
                })?;
            }
        }
        writer.finish().map_err(|e| {
            IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("封装 ZIP 失败: {e}"), true, false)
        })?;
    }
    let out_bytes = out_buf.into_inner();
    crate::doc::xlsx_validator::validate_xlsx_bytes(&out_bytes)?;
    Ok(out_bytes)
}

/// 在指定工作表中插入或删除行/列（`delta > 0` 插入，`delta < 0` 删除），
/// 同步移位所有单元格坐标、公式引用（`shift_formula_for_row_col_edit`）与合并区，并执行 ECMA-376 硬校验。
pub(super) const STRUCTURE_MUTATION_MAX_CELLS: usize = 250_000;

pub fn mutate_rows_or_cols_in_bytes(
    source_bytes: &[u8],
    sheet_id: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
) -> Result<Vec<u8>, IpcError> {
    mutate_rows_or_cols_in_bytes_with_budget(
        source_bytes,
        sheet_id,
        is_row,
        at_index,
        delta,
        STRUCTURE_MUTATION_MAX_CELLS,
    )
}

/// 与 [`mutate_rows_or_cols_in_bytes`] 同语义，但允许测试注入更小的读取预算，
/// 用于证明截断时 fail-closed 且不重写 `<sheetData>`（DEF-01 回归）。
pub(super) fn mutate_rows_or_cols_in_bytes_with_budget(
    source_bytes: &[u8],
    sheet_id: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
    max_cells: usize,
) -> Result<Vec<u8>, IpcError> {
    if delta == 0 {
        return Ok(source_bytes.to_vec());
    }
    let overview = inspect_workbook_bytes(source_bytes)?;
    let sheet = overview
        .sheets
        .iter()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    if sheet.protected {
        return Err(IpcError::new(
            "DOC_XLSX_SHEET_PROTECTED",
            &format!("工作表「{}」受保护，拒绝插删行列", sheet.name),
            false,
            false,
        ));
    }

    let range = read_range_from_bytes(
        source_bytes,
        sheet_id,
        0,
        sheet.row_count.max(at_index + 1),
        0,
        sheet.col_count.max(at_index + 1),
        max_cells,
    )?;
    if range.truncated {
        return Err(IpcError::new(
            "ED_XLSX_OPERATION_TOO_LARGE",
            &format!(
                "工作表已用区域超过插删行列的安全读取预算（{} 格），已拒绝本次结构变更以避免截断丢数据",
                max_cells
            ),
            false,
            false,
        ));
    }

    // 读取原工作表 XML，收集行属性（行高/隐藏/自定义格式等），供移位后保留。
    let target_part = sheet.part_path.clone();
    let original_sheet_xml: String = {
        let mut archive = open_and_validate_zip(source_bytes)?;
        let mut entry = archive.by_name(&target_part).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_INVALID_ARCHIVE",
                &format!("读取工作表部件 {target_part} 失败: {e}"),
                false,
                false,
            )
        })?;
        let mut xml = String::new();
        entry.read_to_string(&mut xml).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_INVALID_ARCHIVE",
                &format!("工作表 XML 非合法 UTF-8: {e}"),
                false,
                false,
            )
        })?;
        xml
    };
    let original_row_attrs = collect_row_attributes(original_sheet_xml.as_bytes());

    // 1. 重建移位后的按行分组单元格
    let mut rows_map: BTreeMap<u32, Vec<XlsxCell>> = BTreeMap::new();
    for mut cell in range.cells {
        let (r, c) = (cell.row, cell.col);
        let mut next_r = r as i64;
        let mut next_c = c as i64;
        let mut drop_cell = false;
        if is_row {
            if delta > 0 && r >= at_index {
                next_r += delta as i64;
            } else if delta < 0 {
                let del_end = at_index as i64 + (-delta) as i64;
                if (r as i64) >= at_index as i64 && (r as i64) < del_end {
                    drop_cell = true;
                } else if (r as i64) >= del_end {
                    next_r += delta as i64;
                }
            }
        } else if delta > 0 && c >= at_index {
            next_c += delta as i64;
        } else if delta < 0 {
            let del_end = at_index as i64 + (-delta) as i64;
            if (c as i64) >= at_index as i64 && (c as i64) < del_end {
                drop_cell = true;
            } else if (c as i64) >= del_end {
                next_c += delta as i64;
            }
        }
        if drop_cell || next_r < 0 || next_c < 0 || next_r >= MAX_XLSX_ROWS as i64 || next_c >= MAX_XLSX_COLS as i64 {
            continue;
        }
        cell.row = next_r as u32;
        cell.col = next_c as u32;
        cell.address = format_a1(cell.row, cell.col);
        if let Some(ref f) = cell.formula {
            cell.formula = Some(crate::doc::xlsx_formula::shift_formula_for_row_col_edit(
                f, is_row, at_index, delta,
            ));
        }
        rows_map.entry(cell.row).or_default().push(cell);
    }

    let shifted_row_attrs: BTreeMap<u32, String> = if is_row {
        original_row_attrs
            .iter()
            .filter_map(|(row, attrs)| {
                shift_axis_i64(*row as i64, at_index, delta)
                    .filter(|next| *next >= 0 && *next < MAX_XLSX_ROWS as i64)
                    .map(|next| (next as u32, attrs.clone()))
            })
            .collect()
    } else {
        original_row_attrs.clone()
    };

    let mut row_numbers: BTreeSet<u32> = rows_map.keys().copied().collect();
    row_numbers.extend(shifted_row_attrs.keys().copied());

    let mut sheet_data_xml = String::from("<sheetData>");
    for row0 in row_numbers {
        let mut row_cells = rows_map.remove(&row0).unwrap_or_default();
        row_cells.sort_by_key(|c| c.col);
        let row1 = row0 + 1;
        let attrs = shifted_row_attrs.get(&row0).cloned().unwrap_or_default();
        if row_cells.is_empty() {
            // 仅行属性（行高/隐藏/自定义格式）没有单元格时也必须保留，否则移位后样式丢失。
            if !attrs.is_empty() {
                sheet_data_xml.push_str(&format!("<row r=\"{row1}\"{attrs}/>"));
            }
            continue;
        }
        sheet_data_xml.push_str(&format!("<row r=\"{row1}\"{attrs}>"));
        for cell in row_cells {
            let style_attr = cell.style_index.map(|s| s.to_string());
            let op = if let Some(ref f) = cell.formula {
                XlsxCellPatchOp::SetFormula { formula: f.clone() }
            } else if matches!(cell.value, XlsxCellValue::Empty) {
                if let Some(si) = cell.style_index {
                    XlsxCellPatchOp::SetStyle { style_index: si }
                } else {
                    continue;
                }
            } else {
                XlsxCellPatchOp::SetValue {
                    value: cell.value.clone(),
                }
            };
            if let Some(cell_xml) = serialize_cell_xml("", cell.row, cell.col, style_attr.as_deref(), &op) {
                sheet_data_xml.push_str(&cell_xml);
            }
        }
        sheet_data_xml.push_str("</row>");
    }
    sheet_data_xml.push_str("</sheetData>");

    // 2. 移位合并区
    let mut shifted_merges: Vec<XlsxMergeRange> = Vec::new();
    for m in &sheet.merges {
        let mut r0 = m.start_row as i64;
        let mut r1 = m.end_row as i64;
        let mut c0 = m.start_col as i64;
        let mut c1 = m.end_col as i64;
        if is_row {
            if delta > 0 {
                if r0 >= at_index as i64 {
                    r0 += delta as i64;
                }
                if r1 >= at_index as i64 {
                    r1 += delta as i64;
                }
            } else {
                let del_start = at_index as i64;
                let del_end = del_start + (-delta) as i64;
                if r0 >= del_start && r1 < del_end {
                    continue;
                }
                if r0 >= del_end {
                    r0 += delta as i64;
                } else if r0 >= del_start {
                    r0 = del_start;
                }
                if r1 >= del_end {
                    r1 += delta as i64;
                } else if r1 >= del_start {
                    r1 = del_start - 1;
                }
            }
        } else if delta > 0 {
            if c0 >= at_index as i64 {
                c0 += delta as i64;
            }
            if c1 >= at_index as i64 {
                c1 += delta as i64;
            }
        } else {
            let del_start = at_index as i64;
            let del_end = del_start + (-delta) as i64;
            if c0 >= del_start && c1 < del_end {
                continue;
            }
            if c0 >= del_end {
                c0 += delta as i64;
            } else if c0 >= del_start {
                c0 = del_start;
            }
            if c1 >= del_end {
                c1 += delta as i64;
            } else if c1 >= del_start {
                c1 = del_start - 1;
            }
        }
        if r0 >= 0 && c0 >= 0 && r1 >= r0 && c1 >= c0 && (r1 > r0 || c1 > c0) {
            let (sr, sc, er, ec) = (r0 as u32, c0 as u32, r1 as u32, c1 as u32);
            shifted_merges.push(XlsxMergeRange {
                start_row: sr,
                start_col: sc,
                end_row: er,
                end_col: ec,
                ref_a1: format!("{}:{}", format_a1(sr, sc), format_a1(er, ec)),
            });
        }
    }

    // 3. 写回目标 sheetN.xml，透传其他 ZIP 部件
    let mut archive = open_and_validate_zip(source_bytes)?;
    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len() + 2048));
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("遍历 ZIP 失败: {e}"), false, false)
            })?;
            let name = entry.name().to_string();
            // 插删行列后原有 calcChain.xml 坐标已失效，必须整包清理
            if name == "xl/calcChain.xml" {
                continue;
            }
            if name == target_part {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取工作表失败: {e}"), false, false)
                })?;
                if let Some(sd_start) = xml.find("<sheetData") {
                    if let Some(end_rel) = xml[sd_start..].find("</sheetData>") {
                        let sd_end = sd_start + end_rel + "</sheetData>".len();
                        xml.replace_range(sd_start..sd_end, &sheet_data_xml);
                    } else if let Some(empty_rel) = xml[sd_start..].find("/>") {
                        let sd_end = sd_start + empty_rel + 2;
                        xml.replace_range(sd_start..sd_end, &sheet_data_xml);
                    }
                }
                let merged = patch_worksheet_merge_cells(xml.as_bytes(), &shifted_merges);
                let patched = patch_worksheet_structure_refs(&merged, is_row, at_index, delta);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入工作表失败: {e}"), true, false)
                })?;
                writer.write_all(&patched).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入工作表内容失败: {e}"), true, false)
                })?;
            } else if name == "[Content_Types].xml" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut raw = Vec::new();
                entry.read_to_end(&mut raw).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 [Content_Types].xml 失败: {e}"), false, false)
                })?;
                let cleaned = remove_calc_chain_from_content_types(&raw);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 失败: {e}"), true, false)
                })?;
                writer.write_all(&cleaned).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 内容失败: {e}"), true, false)
                })?;
            } else if name == "xl/workbook.xml" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml 失败: {e}"), false, false)
                })?;
                let patched = shift_workbook_defined_names(&xml, is_row, at_index, delta);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 失败: {e}"), true, false)
                })?;
                writer.write_all(patched.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml 内容失败: {e}"), true, false)
                })?;
            } else if name.starts_with("xl/charts/") && name.ends_with(".xml") {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取图表部件 {name} 失败: {e}"), false, false)
                })?;
                let patched = shift_chart_reference_texts(&xml, is_row, at_index, delta);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入图表部件 {name} 失败: {e}"), true, false)
                })?;
                writer.write_all(patched.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入图表部件 {name} 内容失败: {e}"), true, false)
                })?;
            } else if name.starts_with("xl/drawings/") && name.ends_with(".xml") {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取绘图部件 {name} 失败: {e}"), false, false)
                })?;
                let patched = shift_drawing_anchors(&xml, is_row, at_index, delta);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入绘图部件 {name} 失败: {e}"), true, false)
                })?;
                writer.write_all(patched.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入绘图部件 {name} 内容失败: {e}"), true, false)
                })?;
            } else if name == "xl/_rels/workbook.xml.rels" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut raw = Vec::new();
                entry.read_to_end(&mut raw).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 workbook.xml.rels 失败: {e}"), false, false)
                })?;
                let cleaned = remove_calc_chain_from_rels(&raw);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 失败: {e}"), true, false)
                })?;
                writer.write_all(&cleaned).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 内容失败: {e}"), true, false)
                })?;
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("透传部件 {name} 失败: {e}"), true, false)
                })?;
            }
        }
        writer.finish().map_err(|e| {
            IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("封装 ZIP 失败: {e}"), true, false)
        })?;
    }
    let mut out_bytes = out_buf.into_inner();
    crate::doc::xlsx_validator::validate_xlsx_bytes(&out_bytes)?;

    // 4. 跨工作表公式引用联动移位：重写其他工作表中指向当前被编辑工作表的引用
    let mut cross_patches: Vec<XlsxCellPatch> = Vec::new();
    for other in &overview.sheets {
        if other.sheet_id == sheet_id {
            continue;
        }
        let Ok(other_range) = read_range_from_bytes(
            &out_bytes,
            &other.sheet_id,
            0,
            other.row_count.max(1),
            0,
            other.col_count.max(1),
            250_000,
        ) else {
            continue;
        };
        for cell in other_range.cells {
            if let Some(ref f) = cell.formula {
                let shifted = crate::doc::xlsx_formula::shift_cross_sheet_formula_for_row_col_edit(
                    f,
                    &sheet.name,
                    is_row,
                    at_index,
                    delta,
                );
                if shifted != *f {
                    cross_patches.push(XlsxCellPatch {
                        sheet_id: other.sheet_id.clone(),
                        row: cell.row,
                        col: cell.col,
                        action: XlsxCellPatchOp::SetFormula { formula: shifted },
                    });
                }
            }
        }
    }
    if !cross_patches.is_empty() {
        out_bytes = apply_cell_patches_to_bytes(&out_bytes, &cross_patches)?.0;
    }
    Ok(out_bytes)
}

fn shift_axis_i64(index: i64, at: u32, delta: i32) -> Option<i64> {
    if delta > 0 {
        Some(if index >= at as i64 { index + delta as i64 } else { index })
    } else {
        let count = (-delta) as i64;
        let at_i = at as i64;
        if index < at_i {
            Some(index)
        } else if index >= at_i + count {
            Some(index - count)
        } else {
            None
        }
    }
}

/// 扫描工作表 `<row>` 元素，保留除 `r`/`spans` 外的全部属性（行高、隐藏、自定义格式等）。
fn collect_row_attributes(xml: &[u8]) -> BTreeMap<u32, String> {
    let mut out = BTreeMap::new();
    let mut reader = XmlReader::from_reader(xml);
    reader.trim_text(false);
    loop {
        match reader.read_event() {
            Ok(XmlEvent::Start(e)) | Ok(XmlEvent::Empty(e)) if e.name().as_ref() == b"row" => {
                let mut row: Option<u32> = None;
                let mut attrs: Vec<(String, String)> = Vec::new();
                for attr in e.attributes().flatten() {
                    let key = String::from_utf8_lossy(attr.key.as_ref()).to_string();
                    let value = String::from_utf8_lossy(attr.value.as_ref()).to_string();
                    if key == "r" {
                        row = value.parse::<u32>().ok().and_then(|v| v.checked_sub(1));
                    } else if key != "spans" {
                        attrs.push((key, value));
                    }
                }
                if let Some(row) = row {
                    out.insert(row, render_other_attributes(&attrs, &[]));
                }
            }
            Ok(XmlEvent::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out
}

#[derive(Clone)]
struct StructureRefEndpoint {
    abs_col: bool,
    col: Option<u32>,
    abs_row: bool,
    row: Option<u32>,
}

fn col_letters_to_index(raw: &str) -> Option<u32> {
    let mut value: u32 = 0;
    for ch in raw.chars() {
        if !ch.is_ascii_alphabetic() || raw.len() > 3 {
            return None;
        }
        value = value.checked_mul(26)?.checked_add(ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1)?;
    }
    value.checked_sub(1)
}

fn index_to_col_letters(index: u32) -> String {
    let mut n = index + 1;
    let mut out = String::new();
    while n > 0 {
        let rem = ((n - 1) % 26) as u8;
        out.push((b'A' + rem) as char);
        n = (n - 1) / 26;
    }
    out.chars().rev().collect()
}

fn parse_structure_endpoint(raw: &str) -> Option<StructureRefEndpoint> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    let bytes = text.as_bytes();
    let mut i = 0usize;
    let abs_col = bytes.get(i) == Some(&b'$');
    if abs_col {
        i += 1;
    }
    let col_start = i;
    while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
        i += 1;
    }
    let col = if col_start == i {
        None
    } else {
        Some(col_letters_to_index(&text[col_start..i])?)
    };
    let abs_row = bytes.get(i) == Some(&b'$');
    if abs_row {
        i += 1;
    }
    let row_start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    let row = if row_start == i {
        None
    } else {
        let value: u32 = text[row_start..i].parse().ok()?;
        Some(value.checked_sub(1)?)
    };
    if i != bytes.len() || (col.is_none() && row.is_none()) {
        return None;
    }
    Some(StructureRefEndpoint {
        abs_col,
        col,
        abs_row,
        row,
    })
}

fn render_structure_endpoint(endpoint: &StructureRefEndpoint) -> String {
    let mut out = String::new();
    if let Some(col) = endpoint.col {
        if endpoint.abs_col {
            out.push('$');
        }
        out.push_str(&index_to_col_letters(col));
    }
    if let Some(row) = endpoint.row {
        if endpoint.abs_row {
            out.push('$');
        }
        out.push_str(&(row + 1).to_string());
    }
    out
}

fn shift_range_axis(start: u32, end: u32, at: u32, delta: i32) -> Option<(u32, u32)> {
    if delta > 0 {
        let next_start = if start >= at { start.checked_add(delta as u32)? } else { start };
        let next_end = if end >= at { end.checked_add(delta as u32)? } else { end };
        Some((next_start, next_end))
    } else {
        let count = (-delta) as u32;
        let at_end = at.checked_add(count)?;
        if end < at {
            return Some((start, end));
        }
        if start >= at_end {
            return Some((start - count, end - count));
        }
        let next_start = if start < at { start } else { at };
        let next_end = if end >= at_end { end - count } else { at.saturating_sub(1) };
        if next_end < next_start {
            None
        } else {
            Some((next_start, next_end))
        }
    }
}

fn shift_range_text(raw: &str, is_row: bool, at: u32, delta: i32) -> Option<String> {
    let (left, right) = match raw.split_once(':') {
        Some((a, b)) => (a, Some(b)),
        None => (raw, None),
    };
    let mut start = parse_structure_endpoint(left)?;
    let mut end = match right {
        Some(value) => parse_structure_endpoint(value)?,
        None => start.clone(),
    };
    if is_row {
        if start.row.is_some() || end.row.is_some() {
            let s = start.row.unwrap_or(0);
            let e = end.row.unwrap_or(s).max(s);
            let (next_start, next_end) = shift_range_axis(s, e, at, delta)?;
            if start.row.is_some() {
                start.row = Some(next_start);
            }
            if end.row.is_some() {
                end.row = Some(next_end);
            }
        }
    } else if start.col.is_some() || end.col.is_some() {
        let s = start.col.unwrap_or(0);
        let e = end.col.unwrap_or(s).max(s);
        let (next_start, next_end) = shift_range_axis(s, e, at, delta)?;
        if start.col.is_some() {
            start.col = Some(next_start);
        }
        if end.col.is_some() {
            end.col = Some(next_end);
        }
    }
    if right.is_some() {
        Some(format!(
            "{}:{}",
            render_structure_endpoint(&start),
            render_structure_endpoint(&end)
        ))
    } else {
        Some(render_structure_endpoint(&start))
    }
}

fn shift_refs_text(text: &str, is_row: bool, at: u32, delta: i32) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    for part in text.split_whitespace() {
        match shift_range_text(part, is_row, at, delta) {
            Some(shifted) => out.push(shifted),
            None => out.push(part.to_string()),
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out.join(" "))
    }
}

fn try_parse_formula_ref(
    chars: &[char],
    start: usize,
    is_row: bool,
    at: u32,
    delta: i32,
) -> Option<(usize, String)> {
    if start > 0 {
        let prev = chars[start - 1];
        if prev.is_alphanumeric() || prev == '_' || prev == '.' || prev == '$' {
            return None;
        }
    }
    let mut i = start;
    let mut first = String::new();
    if chars.get(i) == Some(&'$') {
        first.push('$');
        i += 1;
    }
    let letters_start = i;
    while i < chars.len() && chars[i].is_ascii_alphabetic() && i - letters_start < 3 {
        first.push(chars[i]);
        i += 1;
    }
    let has_letters = i > letters_start;
    if chars.get(i) == Some(&'$') {
        first.push('$');
        i += 1;
    }
    let digits_start = i;
    while i < chars.len() && chars[i].is_ascii_digit() {
        first.push(chars[i]);
        i += 1;
    }
    let has_digits = i > digits_start;

    if !has_digits && !has_letters {
        return None;
    }
    // 列字母后无行号时，只有 `A:A` 形式才是引用；函数名/命名区域不处理。
    if has_letters && !has_digits && chars.get(i) != Some(&':') {
        return None;
    }
    let mut end = i;
    let mut full = first.clone();
    if chars.get(end) == Some(&':') {
        end += 1;
        full.push(':');
        let mut second = String::new();
        if chars.get(end) == Some(&'$') {
            second.push('$');
            end += 1;
        }
        let second_letters_start = end;
        while end < chars.len() && chars[end].is_ascii_alphabetic() && end - second_letters_start < 3 {
            second.push(chars[end]);
            end += 1;
        }
        if chars.get(end) == Some(&'$') {
            second.push('$');
            end += 1;
        }
        let second_digits_start = end;
        while end < chars.len() && chars[end].is_ascii_digit() {
            second.push(chars[end]);
            end += 1;
        }
        if second.is_empty() || (second_letters_start == end && second_digits_start == end) {
            // 第二端点无字母也无数字，回退为不匹配
            return None;
        }
        full.push_str(&second);
    }
    if let Some(next) = chars.get(end) {
        if next.is_alphanumeric() || *next == '_' {
            return None;
        }
        // 函数名：`LOG10(` 之类不当作引用
        if *next == '(' {
            return None;
        }
    }
    let shifted = shift_range_text(&full, is_row, at, delta)?;
    Some((end - start, shifted))
}

fn shift_formula_reference_text(text: &str, is_row: bool, at: u32, delta: i32) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0usize;
    let mut in_string = false;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            in_string = !in_string;
            out.push(ch);
            i += 1;
            continue;
        }
        if in_string {
            out.push(ch);
            i += 1;
            continue;
        }
        if let Some((consumed, shifted)) = try_parse_formula_ref(&chars, i, is_row, at, delta) {
            out.push_str(&shifted);
            i += consumed;
        } else {
            out.push(ch);
            i += 1;
        }
    }
    out
}

fn patch_element_attr_values(
    xml: &str,
    tag: &str,
    attr: &str,
    f: impl Fn(&str) -> Option<String>,
) -> String {
    let mut out = xml.to_string();
    for (start, end) in collect_element_spans(&out, tag).into_iter().rev() {
        let block = out[start..end].to_string();
        let Some(tag_end) = find_tag_end(&block, 0) else {
            continue;
        };
        let open = &block[..=tag_end];
        let mut attrs = parse_raw_attributes(open);
        let Some(value) = attr_value(&attrs, attr).map(str::to_string) else {
            continue;
        };
        let Some(shifted) = f(&value) else {
            continue;
        };
        if shifted == value {
            continue;
        }
        set_attr(&mut attrs, attr, shifted);
        let self_closing = open.trim_end().ends_with("/>");
        let rendered = render_other_attributes(&attrs, &[]);
        let rebuilt = if self_closing {
            format!("<{tag}{rendered}/>")
        } else {
            format!("<{tag}{rendered}>{}", &block[tag_end + 1..])
        };
        out.replace_range(start..end, &rebuilt);
    }
    out
}

fn patch_element_text_values(xml: &str, tag: &str, f: impl Fn(&str) -> String) -> String {
    let mut out = xml.to_string();
    for (start, end) in collect_element_spans(&out, tag).into_iter().rev() {
        let block = out[start..end].to_string();
        let Some(tag_end) = find_tag_end(&block, 0) else {
            continue;
        };
        let open = &block[..=tag_end];
        if open.trim_end().ends_with("/>") {
            continue;
        }
        let close = format!("</{tag}>");
        let Some(close_pos) = block.rfind(&close) else {
            continue;
        };
        if close_pos < tag_end + 1 {
            continue;
        }
        let inner = &block[tag_end + 1..close_pos];
        let shifted = f(inner);
        if shifted == inner {
            continue;
        }
        let rebuilt = format!("{open}{shifted}{close}");
        out.replace_range(start..end, &rebuilt);
    }
    out
}

fn patch_col_elements(xml: &str, at: u32, delta: i32) -> String {
    let mut out = xml.to_string();
    for (start, end) in collect_element_spans(&out, "col").into_iter().rev() {
        let block = out[start..end].to_string();
        let Some(tag_end) = find_tag_end(&block, 0) else {
            continue;
        };
        let open = &block[..=tag_end];
        let mut attrs = parse_raw_attributes(open);
        let (Some(min), Some(max)) = (
            attr_value(&attrs, "min").and_then(|v| v.parse::<u32>().ok()),
            attr_value(&attrs, "max").and_then(|v| v.parse::<u32>().ok()),
        ) else {
            continue;
        };
        if min == 0 || max < min {
            continue;
        }
        let (start_col, end_col) = (min - 1, max - 1);
        let Some((next_start, next_end)) = shift_range_axis(start_col, end_col, at, delta) else {
            out.replace_range(start..end, "");
            continue;
        };
        set_attr(&mut attrs, "min", (next_start + 1).to_string());
        set_attr(&mut attrs, "max", (next_end + 1).to_string());
        let self_closing = open.trim_end().ends_with("/>");
        let rendered = render_other_attributes(&attrs, &[]);
        let rebuilt = if self_closing {
            format!("<col{rendered}/>")
        } else {
            format!("<col{rendered}>{}", &block[tag_end + 1..])
        };
        out.replace_range(start..end, &rebuilt);
    }
    out
}

fn patch_worksheet_structure_refs(
    xml: &[u8],
    is_row: bool,
    at: u32,
    delta: i32,
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let mut out = text.to_string();
    if !is_row {
        out = patch_col_elements(&out, at, delta);
    }
    out = patch_element_attr_values(&out, "conditionalFormatting", "sqref", |value| {
        shift_refs_text(value, is_row, at, delta)
    });
    out = patch_element_attr_values(&out, "dataValidation", "sqref", |value| {
        shift_refs_text(value, is_row, at, delta)
    });
    out = patch_element_attr_values(&out, "autoFilter", "ref", |value| {
        shift_refs_text(value, is_row, at, delta)
    });
    out.into_bytes()
}

fn shift_workbook_defined_names(xml: &str, is_row: bool, at: u32, delta: i32) -> String {
    patch_element_text_values(xml, "definedName", |text| {
        shift_formula_reference_text(text, is_row, at, delta)
    })
}

fn shift_chart_reference_texts(xml: &str, is_row: bool, at: u32, delta: i32) -> String {
    let shifted = patch_element_text_values(xml, "c:f", |text| {
        shift_formula_reference_text(text, is_row, at, delta)
    });
    let shifted = patch_element_text_values(&shifted, "formula", |text| {
        shift_formula_reference_text(text, is_row, at, delta)
    });
    // Binder 在 `<binderChartMeta>` 中保存图表定义 JSON；rangeRef 必须同步位移，
    // 否则 inspect 会优先读取旧 JSON 而看不到已移位的 c:f。
    patch_element_text_values(&shifted, "binderChartMeta", |text| {
        let unescaped = text
            .replace("&quot;", "\"")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">");
        let Ok(mut meta) = serde_json::from_str::<serde_json::Value>(&unescaped) else {
            return text.to_string();
        };
        let Some(range_ref) = meta.get("rangeRef").and_then(|value| value.as_str()) else {
            return text.to_string();
        };
        let shifted_range = shift_formula_reference_text(range_ref, is_row, at, delta);
        if shifted_range == range_ref {
            return text.to_string();
        }
        if let Some(object) = meta.as_object_mut() {
            object.insert(
                "rangeRef".to_string(),
                serde_json::Value::String(shifted_range),
            );
        }
        xml_escape(&meta.to_string())
    })
}

fn shift_drawing_anchors(xml: &str, is_row: bool, at: u32, delta: i32) -> String {
    let tag = if is_row { "xdr:row" } else { "xdr:col" };
    patch_element_text_values(xml, tag, |text| {
        match text.trim().parse::<i64>() {
            Ok(value) => shift_axis_i64(value, at, delta)
                .map(|next| next.to_string())
                .unwrap_or_else(|| text.to_string()),
            Err(_) => text.to_string(),
        }
    })
}


