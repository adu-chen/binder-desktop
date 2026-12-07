use super::*;
use crate::ipc::IpcError;
use std::collections::{BTreeMap, HashSet};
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
pub fn mutate_rows_or_cols_in_bytes(
    source_bytes: &[u8],
    sheet_id: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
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
        250_000,
    )?;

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

    let mut sheet_data_xml = String::from("<sheetData>");
    for (row0, mut row_cells) in rows_map {
        row_cells.sort_by_key(|c| c.col);
        let row1 = row0 + 1;
        sheet_data_xml.push_str(&format!("<row r=\"{row1}\">"));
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
    let target_part = sheet.part_path.clone();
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
                let patched = patch_worksheet_merge_cells(xml.as_bytes(), &shifted_merges);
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

