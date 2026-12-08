use super::*;
use crate::ipc::IpcError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::Cursor;
use std::path::Path;
use zip::ZipArchive;

pub(super) fn resolve_rel_target(base_dir: &str, target: &str) -> String {
    let t = target.replace('\\', "/");
    if let Some(stripped) = t.strip_prefix('/') {
        return stripped.to_string();
    }
    let combined = if base_dir.is_empty() {
        t
    } else {
        format!("{base_dir}/{t}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for seg in combined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

pub(super) fn parse_rels(xml: &[u8], base_dir: &str) -> Result<HashMap<String, String>, IpcError> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut map = HashMap::new();
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e))
                if local_name(e.name().as_ref()) == b"Relationship" =>
            {
                let mut id = None;
                let mut target = None;
                for attr in e.attributes().flatten() {
                    match attr.key.as_ref() {
                        b"Id" => id = attr.unescape_value().ok().map(|v| v.into_owned()),
                        b"Target" => target = attr.unescape_value().ok().map(|v| v.into_owned()),
                        _ => {}
                    }
                }
                if let (Some(id), Some(target)) = (id, target) {
                    map.insert(id, resolve_rel_target(base_dir, &target));
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("解析关系部件失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }
    Ok(map)
}

#[derive(Debug)]
pub(super) struct WorkbookStructure {
    date1904: bool,
    workbook_protected: bool,
    sheets: Vec<(String, String, String)>, // (sheet_id, name, part_path)
}

pub(super) fn parse_workbook_structure(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
) -> Result<WorkbookStructure, IpcError> {
    let wb_xml = read_zip_part(archive, "xl/workbook.xml")?;
    let rels_xml = read_zip_part(archive, "xl/_rels/workbook.xml.rels")?;
    let rels = parse_rels(&rels_xml, "xl")?;

    let mut reader = Reader::from_reader(wb_xml.as_slice());
    reader.trim_text(false);
    let mut date1904 = false;
    let mut workbook_protected = false;
    let mut sheets = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"workbookPr" => {
                    for attr in e.attributes().flatten() {
                        if local_name(attr.key.as_ref()) == b"date1904" {
                            if let Ok(v) = attr.unescape_value() {
                                date1904 = v == "1" || v.eq_ignore_ascii_case("true");
                            }
                        }
                    }
                }
                b"workbookProtection" => {
                    workbook_protected = true;
                }
                b"sheet" => {
                    let mut name = None;
                    let mut sheet_id = None;
                    let mut r_id = None;
                    for attr in e.attributes().flatten() {
                        match local_name(attr.key.as_ref()) {
                            b"name" => name = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"sheetId" => {
                                sheet_id = attr.unescape_value().ok().map(|v| v.into_owned())
                            }
                            b"id" => r_id = attr.unescape_value().ok().map(|v| v.into_owned()),
                            _ => {}
                        }
                    }
                    if let (Some(name), Some(sheet_id), Some(r_id)) = (name, sheet_id, r_id) {
                        let part_path = rels.get(&r_id).cloned().ok_or_else(|| {
                            IpcError::new(
                                "DOC_XLSX_PART_MISSING",
                                &format!("工作表 {name} 缺少关系目标 {r_id}"),
                                false,
                                false,
                            )
                        })?;
                        sheets.push((sheet_id, name, part_path));
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("解析 xl/workbook.xml 失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    if sheets.is_empty() {
        return Err(IpcError::new(
            "DOC_XLSX_EMPTY_WORKBOOK",
            "工作簿不包含任何工作表",
            false,
            false,
        ));
    }

    Ok(WorkbookStructure {
        date1904,
        workbook_protected,
        sheets,
    })
}

pub(super) fn inspect_worksheet_xml(
    xml: &[u8],
) -> Result<(u32, u32, bool, Vec<XlsxMergeRange>), IpcError> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut max_row: u32 = 0;
    let mut max_col: u32 = 0;
    let mut protected = false;
    let mut merges = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"dimension" => {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"ref" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Some(rg) = parse_a1_range(&v) {
                                    max_row = max_row.max(rg.end_row + 1);
                                    max_col = max_col.max(rg.end_col + 1);
                                }
                            }
                        }
                    }
                }
                b"sheetProtection" => {
                    protected = true;
                }
                b"mergeCell" => {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"ref" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Some(rg) = parse_a1_range(&v) {
                                    max_row = max_row.max(rg.end_row + 1);
                                    max_col = max_col.max(rg.end_col + 1);
                                    merges.push(rg);
                                }
                            }
                        }
                    }
                }
                b"c" => {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Some((r, c)) = parse_a1(&v) {
                                    max_row = max_row.max(r + 1);
                                    max_col = max_col.max(c + 1);
                                }
                            }
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("解析工作表结构失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    Ok((max_row, max_col, protected, merges))
}

pub(super) fn parse_shared_strings(xml: &[u8]) -> Result<Vec<String>, IpcError> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut out = Vec::new();
    let mut in_si = false;
    let mut in_t = false;
    let mut in_rph = false;
    let mut current = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"si" => {
                    in_si = true;
                    current.clear();
                }
                b"rPh" => in_rph = true,
                b"t" if in_si && !in_rph => in_t = true,
                _ => {}
            },
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"si" => {
                    in_si = false;
                    out.push(std::mem::take(&mut current));
                }
                b"rPh" => in_rph = false,
                b"t" => in_t = false,
                _ => {}
            },
            Ok(Event::Text(t)) if in_si && in_t && !in_rph => {
                let unescaped = t.unescape().map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_XML_INVALID",
                        &format!("解析 sharedStrings 文本失败: {e}"),
                        false,
                        false,
                    )
                })?;
                current.push_str(&unescaped);
            }
            Ok(Event::CData(c)) if in_si && in_t && !in_rph => {
                current.push_str(&String::from_utf8_lossy(c.as_ref()));
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("解析 xl/sharedStrings.xml 失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }
    Ok(out)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-302
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxArchiveBytes | out=XlsxWorkbookOverviewWithStableSheetIdsAndMerges | effect=none | does_not=modifySourceBytesOrDropSheetMetadata
 */
/// 解析标准 XLSX 工作簿概览（稳定 `sheetId`、部件路径、保护标记、合并区、日期系统与 SHA-256）。
pub fn inspect_workbook_bytes(bytes: &[u8]) -> Result<XlsxWorkbookOverview, IpcError> {
    let mut archive = open_and_validate_zip(bytes)?;
    let structure = parse_workbook_structure(&mut archive)?;
    let mut sheets = Vec::with_capacity(structure.sheets.len());

    // WP-2.3：先解析主题调色板（`a:clrScheme` 12 槽位），再把它喂给样式解析，
    // 让 `<color theme="N" tint="±x"/>` 落到真实 `#RRGGBB`，而不是硬编码近似色。
    let theme_palette = match read_zip_part_optional(&mut archive, "xl/theme/theme1.xml")? {
        Some(theme_xml) => crate::doc::xlsx_styles::parse_theme_palette(&theme_xml),
        None => None,
    };
    let styles = match read_zip_part_optional(&mut archive, "xl/styles.xml")? {
        Some(styles_xml) => crate::doc::xlsx_styles::parse_styles_xml_with_theme(
            &styles_xml,
            theme_palette.as_ref(),
        ),
        None => Vec::new(),
    };

    let sheet_ids: Vec<String> = structure
        .sheets
        .iter()
        .map(|(sheet_id, _, _)| sheet_id.clone())
        .collect();
    let (print_areas, print_titles) = match read_zip_part_optional(&mut archive, "xl/workbook.xml")? {
        Some(workbook_xml) => (
            parse_workbook_print_areas(&workbook_xml, &sheet_ids),
            parse_workbook_print_titles(&workbook_xml, &sheet_ids),
        ),
        None => (HashMap::new(), HashMap::new()),
    };
    for (sheet_id, name, part_path) in structure.sheets {
        let xml = read_zip_part(&mut archive, &part_path)?;
        let (row_count, col_count, protected, merges) = inspect_worksheet_xml(&xml)?;
        let (col_widths, row_heights) =
            crate::doc::xlsx_styles::parse_sheet_dimensions_layout(&xml);
        let (freeze_row, freeze_col) = crate::doc::xlsx_styles::parse_sheet_freeze_panes(&xml);
        let extras = crate::doc::xlsx_styles::parse_sheet_extras(&xml);
        let charts = parse_sheet_charts_from_archive(&mut archive, &part_path, &xml);
        let pivot_tables = parse_sheet_pivot_tables(&mut archive, &part_path);
        let mut page_setup = crate::doc::xlsx_styles::parse_sheet_page_setup(&xml);
        if let Some(area) = print_areas.get(&sheet_id) {
            page_setup
                .get_or_insert_with(crate::doc::native_xlsx::XlsxPageSetup::default)
                .print_area = Some(area.clone());
        }
        if let Some(titles) = print_titles.get(&sheet_id) {
            page_setup
                .get_or_insert_with(crate::doc::native_xlsx::XlsxPageSetup::default)
                .print_titles = Some(titles.clone());
        }
        sheets.push(XlsxSheetMeta {
            sheet_id,
            name,
            part_path,
            row_count,
            col_count,
            protected,
            merges,
            col_widths,
            row_heights,
            freeze_row,
            freeze_col,
            hidden_rows: extras.hidden_rows,
            hidden_cols: extras.hidden_cols,
            tab_color: extras.tab_color,
            auto_filter_ref: extras.auto_filter_ref,
            data_validations: extras.data_validations,
            conditional_formats: extras.conditional_formats,
            charts,
            page_setup,
            pivot_tables,
        });
    }

    Ok(XlsxWorkbookOverview {
        date1904: structure.date1904,
        workbook_protected: structure.workbook_protected,
        sheets,
        styles,
        sha256: sha256_hex(bytes),
    })
}

/// 解析工作表 rels 关联的 `xl/pivotTables/pivotTableN.xml`（名称/输出区/字段摘要）。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-333
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SheetRelationshipsAndPivotTableXml | out=PivotTableNameLocationAndFieldSummary | effect=none | does_not=mutatePivotPartsOrCache
 */
pub(super) fn parse_sheet_pivot_tables(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    sheet_part_path: &str,
) -> Vec<crate::doc::xlsx_styles::XlsxPivotTableMeta> {
    let sheet_file = sheet_part_path.rsplit('/').next().unwrap_or("sheet1.xml");
    let rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");
    let Ok(rels_bytes) = read_zip_part(archive, &rels_path) else {
        return Vec::new();
    };
    let rels = parse_relationships_map(&rels_bytes);
    let mut targets: Vec<String> = rels
        .values()
        .filter(|target| target.contains("pivotTable"))
        .cloned()
        .collect();
    targets.sort();
    targets.dedup();
    let mut out = Vec::new();
    for target in targets {
        let path = resolve_ooxml_relative_target("xl/worksheets", &target);
        let Ok(bytes) = read_zip_part(archive, &path) else {
            continue;
        };
        let text = String::from_utf8_lossy(&bytes);
        let name = text
            .find("<pivotTableDefinition")
            .and_then(|start| {
                let tag_end = find_tag_end(&text, start)?;
                let attrs = parse_raw_attributes(&text[start..=tag_end]);
                attr_value(&attrs, "name").map(str::to_string)
            })
            .unwrap_or_else(|| path.rsplit('/').next().unwrap_or("PivotTable").to_string());
        let location_ref = text
            .find("<location ")
            .and_then(|start| {
                let tag_end = find_tag_end(&text, start)?;
                let attrs = parse_raw_attributes(&text[start..=tag_end]);
                attr_value(&attrs, "ref").map(str::to_string)
            })
            .unwrap_or_default();
        let mut row_field_count = 0u32;
        let mut col_field_count = 0u32;
        let mut cursor = 0usize;
        while let Some(pos) = text[cursor..].find("<pivotField") {
            let start = cursor + pos;
            let Some(tag_end) = find_tag_end(&text, start) else {
                break;
            };
            let attrs = parse_raw_attributes(&text[start..=tag_end]);
            match attr_value(&attrs, "axis") {
                Some("axisRow") => row_field_count += 1,
                Some("axisCol") => col_field_count += 1,
                _ => {}
            }
            cursor = tag_end + 1;
        }
        let mut value_fields = Vec::new();
        let mut cursor = 0usize;
        while let Some(pos) = text[cursor..].find("<dataField") {
            let start = cursor + pos;
            let Some(tag_end) = find_tag_end(&text, start) else {
                break;
            };
            let attrs = parse_raw_attributes(&text[start..=tag_end]);
            if let Some(name) = attr_value(&attrs, "name") {
                if !name.is_empty() {
                    value_fields.push(name.to_string());
                }
            }
            cursor = tag_end + 1;
        }
        if !location_ref.is_empty() {
            out.push(crate::doc::xlsx_styles::XlsxPivotTableMeta {
                name,
                location_ref,
                row_field_count,
                col_field_count,
                value_fields,
            });
        }
    }
    out
}

/// 解析 `xl/workbook.xml` 的 `_xlnm.Print_Area` 定义（`localSheetId` → 稳定 sheet_id），
/// 返回归一化打印区域（去掉表名与 `$`，如 `A1:C10`）。
pub(super) fn parse_workbook_print_areas(
    workbook_xml: &[u8],
    sheet_ids: &[String],
) -> HashMap<String, String> {
    parse_workbook_defined_names(workbook_xml, sheet_ids, "_xlnm.Print_Area")
}

/// 解析 `_xlnm.Print_Titles`（打印重复标题行/列），归一化为去掉 `$` 的 `1:2` / `A:B`。
pub(super) fn parse_workbook_print_titles(
    workbook_xml: &[u8],
    sheet_ids: &[String],
) -> HashMap<String, String> {
    parse_workbook_defined_names(workbook_xml, sheet_ids, "_xlnm.Print_Titles")
}

fn parse_workbook_defined_names(
    workbook_xml: &[u8],
    sheet_ids: &[String],
    defined_name: &str,
) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut reader = Reader::from_reader(workbook_xml);
    reader.trim_text(false);
    let mut current_name: Option<String> = None;
    let mut current_local_sheet: Option<usize> = None;
    let mut text = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                if local_name(e.name().as_ref()) == b"definedName" {
                    current_name = None;
                    current_local_sheet = None;
                    text.clear();
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"name" => {
                                current_name = attr.unescape_value().ok().map(|v| v.into_owned())
                            }
                            b"localSheetId" => {
                                current_local_sheet = attr
                                    .unescape_value()
                                    .ok()
                                    .and_then(|v| v.parse::<usize>().ok())
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::Text(value)) => {
                if current_name.is_some() {
                    if let Ok(t) = value.unescape() {
                        text.push_str(&t);
                    }
                }
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == b"definedName" {
                    if current_name.as_deref() == Some(defined_name) {
                        if let Some(index) = current_local_sheet {
                            if let Some(sheet_id) = sheet_ids.get(index) {
                                let raw = text.trim().trim_start_matches('=');
                                let without_sheet = raw.rsplit('!').next().unwrap_or(raw);
                                let normalized = without_sheet.replace('$', "");
                                if !normalized.is_empty() {
                                    out.insert(sheet_id.clone(), normalized);
                                }
                            }
                        }
                    }
                    current_name = None;
                    current_local_sheet = None;
                    text.clear();
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    out
}

/// 从磁盘路径读取并检查工作簿概览。
pub fn inspect_workbook_path(path: &Path) -> Result<XlsxWorkbookOverview, IpcError> {
    let bytes = std::fs::read(path).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取工作簿文件失败: {e}"),
            true,
            false,
        )
    })?;
    inspect_workbook_bytes(&bytes)
}

/// 单工作表 XML 稀疏行锚点索引（`(0-based row, <row> 起始字节偏移)`）。
#[derive(Debug, Clone, Default)]
pub struct XlsxSheetRowIndex {
    pub anchors: Vec<(u32, usize)>,
    pub total_rows: u32,
    pub total_cols: u32,
}

/// 稀疏行锚点步长：每 256 行记录一个锚点。
pub const XLSX_ROW_ANCHOR_STRIDE: u32 = 256;

/// 扫描单工作表 XML，构建 `<sheetData>` 内 `<row>` 的稀疏字节偏移索引。
pub fn build_sheet_row_index(sheet_xml: &[u8]) -> Result<XlsxSheetRowIndex, IpcError> {
    let (total_rows, total_cols, _, _) = inspect_worksheet_xml(sheet_xml)?;
    let mut reader = Reader::from_reader(sheet_xml);
    reader.trim_text(false);
    let mut anchors: Vec<(u32, usize)> = Vec::new();
    let mut next_row_0: u32 = 0;
    let mut in_sheet_data = false;
    let mut depth: usize = 0;

    loop {
        let pos = reader.buffer_position();
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let name = local_name(qn.as_ref());
                if !in_sheet_data {
                    if name == b"sheetData" {
                        in_sheet_data = true;
                        depth = 0;
                    }
                    continue;
                }
                let mut parsed_row_0: Option<u32> = None;
                if name == b"row" {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(value) = attr.unescape_value() {
                                if let Ok(row_1) = value.parse::<u32>() {
                                    parsed_row_0 = Some(row_1.saturating_sub(1));
                                }
                            }
                        }
                    }
                }
                if depth == 0 && name == b"row" {
                    let row_0 = parsed_row_0.unwrap_or(next_row_0);
                    next_row_0 = row_0.saturating_add(1);
                    if anchors.is_empty() || row_0 % XLSX_ROW_ANCHOR_STRIDE == 0 {
                        anchors.push((row_0, pos));
                    }
                }
                depth += 1;
            }
            Ok(Event::Empty(e)) => {
                let qn = e.name();
                let name = local_name(qn.as_ref());
                if in_sheet_data && depth == 0 && name == b"row" {
                    let mut parsed_row_0: Option<u32> = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(value) = attr.unescape_value() {
                                if let Ok(row_1) = value.parse::<u32>() {
                                    parsed_row_0 = Some(row_1.saturating_sub(1));
                                }
                            }
                        }
                    }
                    let row_0 = parsed_row_0.unwrap_or(next_row_0);
                    next_row_0 = row_0.saturating_add(1);
                    if anchors.is_empty() || row_0 % XLSX_ROW_ANCHOR_STRIDE == 0 {
                        anchors.push((row_0, pos));
                    }
                }
            }
            Ok(Event::End(e)) => {
                if !in_sheet_data {
                    continue;
                }
                let qn = e.name();
                let name = local_name(qn.as_ref());
                if depth == 0 && name == b"sheetData" {
                    break;
                }
                depth = depth.saturating_sub(1);
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("构建工作表行索引失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    Ok(XlsxSheetRowIndex {
        anchors,
        total_rows,
        total_cols,
    })
}

/// 归档静默快照：共享字符串表 + 各工作表原始 XML（供会话级缓存构建）。
#[derive(Debug, Clone)]
pub struct XlsxSheetXmlPart {
    pub sheet_id: String,
    pub name: String,
    pub part_path: String,
    pub xml: Vec<u8>,
}

#[derive(Debug, Clone, Default)]
pub struct XlsxArchiveParts {
    pub shared_strings: Vec<String>,
    pub sheets: Vec<XlsxSheetXmlPart>,
}

/// 一次性读出共享字符串表与全部工作表 XML，用于会话级缓存（调用方负责大小上限）。
pub fn read_archive_parts(bytes: &[u8]) -> Result<XlsxArchiveParts, IpcError> {
    let mut archive = open_and_validate_zip(bytes)?;
    let structure = parse_workbook_structure(&mut archive)?;
    let shared_strings = match read_zip_part_optional(&mut archive, "xl/sharedStrings.xml")? {
        Some(xml) => parse_shared_strings(&xml)?,
        None => Vec::new(),
    };
    let mut sheets = Vec::with_capacity(structure.sheets.len());
    for (sheet_id, name, part_path) in structure.sheets {
        let xml = read_zip_part(&mut archive, &part_path)?;
        sheets.push(XlsxSheetXmlPart {
            sheet_id,
            name,
            part_path,
            xml,
        });
    }
    Ok(XlsxArchiveParts {
        shared_strings,
        sheets,
    })
}

/// 基于「工作表 XML + 稀疏行锚点」定点读取矩形范围：
/// 从 `<= start_row` 的最近锚点切入 XML 流，行号超过 `end_row` 立即提前终止。
#[allow(clippy::too_many_arguments)]
pub fn read_range_from_sheet_cache(
    sheet_xml: &[u8],
    anchors: &[(u32, usize)],
    shared_strings: &[String],
    sheet_id: &str,
    sheet_name: &str,
    total_rows: u32,
    total_cols: u32,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    max_cells: usize,
) -> Result<XlsxRangeReadResult, IpcError> {
    if start_row > end_row || start_col > end_col {
        return Err(IpcError::new(
            "DOC_XLSX_INVALID_RANGE",
            "读取范围起点不能大于终点",
            false,
            false,
        ));
    }
    let budget = if max_cells == 0 {
        DEFAULT_MAX_READ_CELLS
    } else {
        max_cells
    };
    let anchor_idx = anchors.partition_point(|(row, _)| *row <= start_row);
    let (seed_row, offset) = if anchor_idx == 0 {
        (anchors.first().map(|(row, _)| *row).unwrap_or(0), 0)
    } else {
        anchors[anchor_idx - 1]
    };
    let slice = sheet_xml.get(offset..).unwrap_or(sheet_xml);
    let (cells, truncated) = parse_range_cells_from_slice(
        slice,
        shared_strings,
        start_row,
        end_row,
        start_col,
        end_col,
        budget,
        Some(seed_row),
    )?;
    Ok(XlsxRangeReadResult {
        sheet_id: sheet_id.to_string(),
        sheet_name: sheet_name.to_string(),
        start_row,
        end_row,
        start_col,
        end_col,
        total_rows,
        total_cols,
        truncated,
        cells,
    })
}

/// 从工作表 XML 的任意字节切片解析 `[start_row..=end_row] × [start_col..=end_col]` 单元格。
///
/// - `xml_slice` 可以是完整 `<worksheet>`，也可以是从稀疏行锚点切入的片段；
/// - `seed_row` 用于片段首行缺少 `r` 属性时推断行号；
/// - 行号超过 `end_row` 立即 Early Exit，不再扫描后续 XML。
#[allow(clippy::too_many_arguments)]
pub(super) fn parse_range_cells_from_slice(
    xml_slice: &[u8],
    shared_strings: &[String],
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    budget: usize,
    seed_row: Option<u32>,
) -> Result<(Vec<XlsxCell>, bool), IpcError> {
    let mut cells: Vec<XlsxCell> = Vec::new();
    let mut truncated = false;

    let mut reader = Reader::from_reader(xml_slice);
    reader.trim_text(false);
    // 从稀疏行锚点切入的片段缺少祖先开标签（worksheet/sheetData），
    // 关闭 end-name 配对校验，避免把合法的 `</sheetData>` 误判为不匹配。
    if seed_row.is_some() {
        reader.check_end_names(false);
    }

    struct ActiveCell {
        row: u32,
        col: u32,
        address: String,
        cell_type: Option<String>,
        style_index: Option<u32>,
        in_range: bool,
        formula: Option<String>,
        raw_value: Option<String>,
        inline_text: String,
        has_inline: bool,
    }

    let mut active: Option<ActiveCell> = None;
    let mut in_v = false;
    let mut in_f = false;
    let mut in_is = false;
    let mut in_is_t = false;
    let mut current_row_0: u32 = seed_row.unwrap_or(0);
    let mut next_row_0: u32 = current_row_0;
    let mut next_col_0: u32 = 0;

    let finalize_cell = |ac: ActiveCell,
                         sst: &[String],
                         cells: &mut Vec<XlsxCell>,
                         truncated: &mut bool| {
        if !ac.in_range {
            return;
        }
        let ctype = ac.cell_type.as_deref().unwrap_or("");
        let value = match ctype {
            "s" => {
                if let Some(idx) = ac.raw_value.as_deref().and_then(|s| s.trim().parse::<usize>().ok()) {
                    XlsxCellValue::Text(sst.get(idx).cloned().unwrap_or_default())
                } else {
                    XlsxCellValue::Empty
                }
            }
            "inlineStr" => {
                if ac.has_inline {
                    XlsxCellValue::Text(ac.inline_text)
                } else {
                    XlsxCellValue::Empty
                }
            }
            "str" => match ac.raw_value {
                Some(s) => XlsxCellValue::Text(s),
                None => XlsxCellValue::Empty,
            },
            "b" => match ac.raw_value.as_deref().map(str::trim) {
                Some("1") | Some("true") | Some("TRUE") => XlsxCellValue::Bool(true),
                Some("0") | Some("false") | Some("FALSE") => XlsxCellValue::Bool(false),
                _ => XlsxCellValue::Empty,
            },
            "e" => match ac.raw_value {
                Some(e) => XlsxCellValue::Error(e),
                None => XlsxCellValue::Error("#VALUE!".to_string()),
            },
            _ => match ac.raw_value.as_deref().map(str::trim) {
                Some(s) if !s.is_empty() => match s.parse::<f64>() {
                    Ok(n) if n.is_finite() => XlsxCellValue::Number(n),
                    _ => XlsxCellValue::Text(s.to_string()),
                },
                _ => XlsxCellValue::Empty,
            },
        };

        let cache_state = if ac.formula.is_some() {
            match &value {
                XlsxCellValue::Empty => Some(FormulaCacheState::NeedsRecalc),
                XlsxCellValue::Error(_) => Some(FormulaCacheState::Error),
                _ => Some(FormulaCacheState::OriginalCache),
            }
        } else {
            None
        };

        if matches!(value, XlsxCellValue::Empty) && ac.formula.is_none() && ac.style_index.is_none() {
            return;
        }
        if cells.len() >= budget {
            *truncated = true;
            return;
        }
        cells.push(XlsxCell {
            row: ac.row,
            col: ac.col,
            address: ac.address,
            value,
            formula: ac.formula,
            cache_state,
            style_index: ac.style_index,
        });
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match local_name(e.name().as_ref()) {
                b"row" => {
                    let mut parsed_row_0: Option<u32> = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Ok(r1) = v.parse::<u32>() {
                                    parsed_row_0 = Some(r1.saturating_sub(1));
                                }
                            }
                        }
                    }
                    current_row_0 = parsed_row_0.unwrap_or(next_row_0);
                    next_row_0 = current_row_0.saturating_add(1);
                    if current_row_0 > end_row {
                        break;
                    }
                    next_col_0 = 0;
                }
                b"c" => {
                    let mut addr_str = None;
                    let mut cell_type = None;
                    let mut style_index = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => addr_str = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"t" => cell_type = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"s" => {
                                style_index = attr
                                    .unescape_value()
                                    .ok()
                                    .and_then(|v| v.parse::<u32>().ok())
                            }
                            _ => {}
                        }
                    }
                    let (r, c, address) = if let Some(a) = addr_str {
                        if let Some((r, c)) = parse_a1(&a) {
                            next_col_0 = c + 1;
                            (r, c, a)
                        } else {
                            let c = next_col_0;
                            next_col_0 += 1;
                            (current_row_0, c, format_a1(current_row_0, c))
                        }
                    } else {
                        let c = next_col_0;
                        next_col_0 += 1;
                        (current_row_0, c, format_a1(current_row_0, c))
                    };
                    let in_range =
                        r >= start_row && r <= end_row && c >= start_col && c <= end_col;
                    active = Some(ActiveCell {
                        row: r,
                        col: c,
                        address,
                        cell_type,
                        style_index,
                        in_range,
                        formula: None,
                        raw_value: None,
                        inline_text: String::new(),
                        has_inline: false,
                    });
                }
                b"v" if active.is_some() => in_v = true,
                b"f" if active.is_some() => {
                    in_f = true;
                    if let Some(ac) = active.as_mut() {
                        if ac.formula.is_none() {
                            ac.formula = Some(String::new());
                        }
                    }
                }
                b"is" if active.is_some() => {
                    in_is = true;
                    if let Some(ac) = active.as_mut() {
                        ac.has_inline = true;
                    }
                }
                b"t" if active.is_some() && in_is => in_is_t = true,
                _ => {}
            },
            Ok(Event::Empty(e)) => match local_name(e.name().as_ref()) {
                b"row" => {
                    let mut parsed_row_0: Option<u32> = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Ok(r1) = v.parse::<u32>() {
                                    parsed_row_0 = Some(r1.saturating_sub(1));
                                }
                            }
                        }
                    }
                    current_row_0 = parsed_row_0.unwrap_or(next_row_0);
                    next_row_0 = current_row_0.saturating_add(1);
                    if current_row_0 > end_row {
                        break;
                    }
                }
                b"c" => {
                    let mut addr_str = None;
                    let mut style_index = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => addr_str = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"s" => {
                                style_index = attr
                                    .unescape_value()
                                    .ok()
                                    .and_then(|v| v.parse::<u32>().ok())
                            }
                            _ => {}
                        }
                    }
                    let (r, c, address) = if let Some(a) = addr_str {
                        if let Some((r, c)) = parse_a1(&a) {
                            next_col_0 = c + 1;
                            (r, c, a)
                        } else {
                            let c = next_col_0;
                            next_col_0 += 1;
                            (current_row_0, c, format_a1(current_row_0, c))
                        }
                    } else {
                        let c = next_col_0;
                        next_col_0 += 1;
                        (current_row_0, c, format_a1(current_row_0, c))
                    };
                    if r >= start_row
                        && r <= end_row
                        && c >= start_col
                        && c <= end_col
                        && style_index.is_some()
                    {
                        if cells.len() < budget {
                            cells.push(XlsxCell {
                                row: r,
                                col: c,
                                address,
                                value: XlsxCellValue::Empty,
                                formula: None,
                                cache_state: None,
                                style_index,
                            });
                        } else {
                            truncated = true;
                        }
                    }
                }
                b"f" if active.is_some() => {
                    if let Some(ac) = active.as_mut() {
                        if ac.formula.is_none() {
                            ac.formula = Some(String::new());
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Text(t)) => {
                if let Some(ac) = active.as_mut() {
                    if ac.in_range {
                        if let Ok(text) = t.unescape() {
                            if in_v {
                                ac.raw_value.get_or_insert_with(String::new).push_str(&text);
                            } else if in_f {
                                ac.formula.get_or_insert_with(String::new).push_str(&text);
                            } else if in_is && in_is_t {
                                ac.inline_text.push_str(&text);
                            }
                        }
                    }
                }
            }
            Ok(Event::CData(c)) => {
                if let Some(ac) = active.as_mut() {
                    if ac.in_range {
                        let text = String::from_utf8_lossy(c.as_ref());
                        if in_v {
                            ac.raw_value.get_or_insert_with(String::new).push_str(&text);
                        } else if in_f {
                            ac.formula.get_or_insert_with(String::new).push_str(&text);
                        } else if in_is && in_is_t {
                            ac.inline_text.push_str(&text);
                        }
                    }
                }
            }
            Ok(Event::End(e)) => match local_name(e.name().as_ref()) {
                b"c" => {
                    in_v = false;
                    in_f = false;
                    in_is = false;
                    in_is_t = false;
                    if let Some(ac) = active.take() {
                        finalize_cell(ac, &shared_strings, &mut cells, &mut truncated);
                    }
                }
                b"v" => in_v = false,
                b"f" => in_f = false,
                b"is" => {
                    in_is = false;
                    in_is_t = false;
                }
                b"t" => in_is_t = false,
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("读取工作表单元格失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    Ok((cells, truncated))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxBytesSheetIdAndBoundedRect | out=TypedXlsxRangeReadResultWithFormulaAndCacheState | effect=none | does_not=mutateWorkbookOrLoseLeadingZeros
 */
/// 按稳定 `sheet_id` 与 0-based 矩形范围读取类型化单元格（含公式原文、缓存状态与样式引用）。
pub fn read_range_from_bytes(
    bytes: &[u8],
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    max_cells: usize,
) -> Result<XlsxRangeReadResult, IpcError> {
    if start_row > end_row || start_col > end_col {
        return Err(IpcError::new(
            "DOC_XLSX_INVALID_RANGE",
            "读取范围起点不能大于终点",
            false,
            false,
        ));
    }
    let mut archive = open_and_validate_zip(bytes)?;
    let structure = parse_workbook_structure(&mut archive)?;
    let (_, sheet_name, part_path) = structure
        .sheets
        .into_iter()
        .find(|(sid, _, _)| sid == sheet_id)
        .ok_or_else(|| {
            IpcError::new(
                "DOC_XLSX_SHEET_NOT_FOUND",
                &format!("未找到 sheetId={sheet_id} 的工作表"),
                false,
                false,
            )
        })?;

    let shared_strings = match read_zip_part_optional(&mut archive, "xl/sharedStrings.xml")? {
        Some(sst_xml) => parse_shared_strings(&sst_xml)?,
        None => Vec::new(),
    };

    let ws_xml = read_zip_part(&mut archive, &part_path)?;
    let (total_rows, total_cols, _, _) = inspect_worksheet_xml(&ws_xml)?;

    let budget = if max_cells == 0 {
        DEFAULT_MAX_READ_CELLS
    } else {
        max_cells
    };
    let (cells, truncated) = parse_range_cells_from_slice(
        &ws_xml,
        &shared_strings,
        start_row,
        end_row,
        start_col,
        end_col,
        budget,
        None,
    )?;

    Ok(XlsxRangeReadResult {
        sheet_id: sheet_id.to_string(),
        sheet_name,
        start_row,
        end_row,
        start_col,
        end_col,
        total_rows,
        total_cols,
        truncated,
        cells,
    })
}

