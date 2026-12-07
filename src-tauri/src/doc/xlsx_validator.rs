//! DOC-CONVERT · 纯 Rust 标准 XLSX OOXML 发布级 8 项硬校验器（BR-DOC-DATA-004 / WP-1.1）
//!
//! 参照 `native_docx/ooxml_validator.rs` 范式，在任何 `.xlsx` 落盘前执行八道硬校验，
//! 把坏包彻底拦截在磁盘之外，杜绝 Excel / WPS 打开出现“发现部分内容有问题”修复弹窗：
//! 1. ZIP 安全预检（防炸弹/超条目/超压缩比/加密/签名/VBA 宏）+ 无重复条目名；
//! 2. 4 个必备核心部件存在 + `[Content_Types].xml` Override 指向的部件均存在于 ZIP；
//! 3. 全部 `.xml` / `.rels` 部件均通过 `quick_xml` 严格单根元素良构性校验（杜绝多根坏包）；
//! 4. 全包所有 `_rels/*.rels`（含 `worksheets/_rels`、`drawings/_rels`、`pivotTables/_rels`）无重复 `Id` 且内部关系目标必存在；
//! 5. `xl/workbook.xml` 的全部 `<sheet r:id="..."/>` 均映射到 worksheet 关系，且 `activeTab` 与 `definedName/@localSheetId` 不越界；
//! 6. `xl/styles.xml` 区块隔离计数与 `cellXfs` 的 `fontId` / `fillId` / `borderId` 边界硬校验（不受 `<dxfs>` 污染）；
//! 7. 全部工作表 `<sheetData>` 内 `<row r>` 严格升序、同行 `<c r>` 严格升序、`<c s>` 不越界且公式格禁止 `t="inlineStr"`；
//! 8. 全部工作表 `<worksheet>` 顶层直接子节点严格遵守 ECMA-376 `WorksheetChildSlot` 单调非递减序。

use crate::doc::native_xlsx::zip_safety::{
    enforce_package_security, preflight_validate_zip, read_entry_bounded, ZipSafetyLimits,
};
use crate::doc::native_xlsx::{parse_a1, WorksheetChildSlot};
use crate::ipc::IpcError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use zip::ZipArchive;

/// 严检报告摘要（供测试与诊断审计留痕）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ValidationReport {
    pub xml_single_root_checked: usize,
    pub rels_parts_checked: usize,
    pub sheets_order_checked: usize,
    pub styles_refs_checked: usize,
}

fn local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

fn resolve_rel_target(base_dir: &str, target: &str) -> String {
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

fn rels_base_dir(rels_path: &str) -> String {
    let normalized = rels_path.replace('\\', "/");
    if normalized == "_rels/.rels" {
        return String::new();
    }
    if let Some(idx) = normalized.rfind("/_rels/") {
        return normalized[..idx].to_string();
    }
    String::new()
}

/// 规则 3：严格单根 XML 良构性校验（`root_closed` 后严禁再出现任何 `Event::Start` / `Event::Empty`）。
fn check_xml_well_formed_single_root(part_name: &str, bytes: &[u8]) -> Result<(), IpcError> {
    let mut reader = Reader::from_reader(bytes);
    reader.trim_text(false);
    let mut depth: i32 = 0;
    let mut root_seen = false;
    let mut root_closed = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(_)) => {
                if root_closed {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_XML_MULTI_ROOT",
                        &format!("XLSX 校验失败：{part_name} 根元素闭合后存在多余顶层节点（多根 XML）"),
                        false,
                        false,
                    ));
                }
                if depth == 0 {
                    root_seen = true;
                }
                depth += 1;
            }
            Ok(Event::Empty(_)) => {
                if root_closed {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_XML_MULTI_ROOT",
                        &format!("XLSX 校验失败：{part_name} 根元素闭合后存在多余自闭合节点（多根 XML）"),
                        false,
                        false,
                    ));
                }
                if depth == 0 {
                    root_seen = true;
                    root_closed = true;
                }
            }
            Ok(Event::End(_)) => {
                depth -= 1;
                if depth < 0 {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_XML_MALFORMED",
                        &format!("XLSX 校验失败：{part_name} XML 闭合标签不匹配"),
                        false,
                        false,
                    ));
                }
                if depth == 0 {
                    root_closed = true;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_VALIDATOR_XML_MALFORMED",
                    &format!("XLSX 校验失败：{part_name} XML 语法无效: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }
    if depth != 0 || !root_seen {
        return Err(IpcError::new(
            "DOC_XLSX_VALIDATOR_XML_MALFORMED",
            &format!("XLSX 校验失败：{part_name} XML 缺少根节点或存在未闭合节点"),
            false,
            false,
        ));
    }
    Ok(())
}

/// 规则 4：校验任意 `.rels` 部件无重复 `Id` 且所有内部目标存在于 ZIP，返回 `Id -> (ResolvedTarget, RelType)`。
fn validate_rels_part(
    rels_path: &str,
    rels_xml: &[u8],
    all_entries: &HashSet<String>,
) -> Result<HashMap<String, (String, String)>, IpcError> {
    let base_dir = rels_base_dir(rels_path);
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut internal_map: HashMap<String, (String, String)> = HashMap::new();

    let mut reader = Reader::from_reader(rels_xml);
    reader.trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e))
                if local_name(e.name().as_ref()) == b"Relationship" =>
            {
                let mut id = None;
                let mut target = None;
                let mut rel_type = String::new();
                let mut external = false;
                for attr in e.attributes().flatten() {
                    match attr.key.as_ref() {
                        b"Id" => id = attr.unescape_value().ok().map(|v| v.into_owned()),
                        b"Target" => target = attr.unescape_value().ok().map(|v| v.into_owned()),
                        b"Type" => {
                            if let Ok(v) = attr.unescape_value() {
                                rel_type = v.into_owned();
                            }
                        }
                        b"TargetMode" => {
                            if let Ok(v) = attr.unescape_value() {
                                external = v.eq_ignore_ascii_case("External");
                            }
                        }
                        _ => {}
                    }
                }
                if let (Some(id), Some(target)) = (id, target) {
                    if !seen_ids.insert(id.clone()) {
                        return Err(IpcError::new(
                            "DOC_XLSX_VALIDATOR_DUPLICATE_REL_ID",
                            &format!("XLSX 校验失败：{rels_path} 存在重复关系 Id={id}"),
                            false,
                            false,
                        ));
                    }
                    if !external {
                        let resolved = resolve_rel_target(&base_dir, &target);
                        if !all_entries.contains(&resolved) {
                            return Err(IpcError::new(
                                "DOC_XLSX_VALIDATOR_DANGLING_REL",
                                &format!(
                                    "XLSX 校验失败：{rels_path} 关系 {id} 指向不存在的部件 {resolved}"
                                ),
                                false,
                                false,
                            ));
                        }
                        internal_map.insert(id, (resolved, rel_type));
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_VALIDATOR_XML_MALFORMED",
                    &format!("XLSX 校验失败：{rels_path} 解析异常: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }
    Ok(internal_map)
}

/// 规则 7 & 8：校验单张工作表顶层子元素 ECMA-376 单调顺序、`<row r>` 升序、`<c r>` 升序、`<c s>` 边界及公式格禁 `t="inlineStr"`。
fn validate_worksheet_strict(
    part_name: &str,
    sheet_xml: &[u8],
    xf_count: usize,
) -> Result<(), IpcError> {
    let mut reader = Reader::from_reader(sheet_xml);
    reader.trim_text(false);
    let mut depth: i32 = 0;
    let mut last_slot: Option<WorksheetChildSlot> = None;
    let mut in_sheet_data = false;
    let mut prev_row: Option<u32> = None;
    let mut prev_col: Option<u32> = None;
    let mut cur_cell_is_inline_str = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if depth == 1 {
                    if let Some(slot) = WorksheetChildSlot::from_local_name(ln) {
                        if let Some(prev) = last_slot {
                            if slot < prev {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_SHEET_CHILD_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 顶层元素 <{}> 违反 ECMA-376 子元素顺序",
                                        String::from_utf8_lossy(ln)
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        last_slot = Some(slot);
                    }
                    if ln == b"sheetData" {
                        in_sheet_data = true;
                        prev_row = None;
                    }
                } else if in_sheet_data && depth == 2 && ln == b"row" {
                    let mut row_num = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            row_num = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok());
                        }
                    }
                    if let Some(r) = row_num {
                        if let Some(pr) = prev_row {
                            if r <= pr {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_ROW_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 行序非严格升序（row r={r} 位于 r={pr} 之后）"
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        prev_row = Some(r);
                    }
                    prev_col = None;
                } else if in_sheet_data && depth == 3 && ln == b"c" {
                    cur_cell_is_inline_str = false;
                    let mut col_idx = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => {
                                if let Ok(v) = attr.unescape_value() {
                                    col_idx = parse_a1(&v).map(|(_, c)| c);
                                }
                            }
                            b"s" => {
                                if xf_count > 0 {
                                    if let Ok(v) = attr.unescape_value() {
                                        if let Ok(idx) = v.parse::<usize>() {
                                            if idx >= xf_count {
                                                return Err(IpcError::new(
                                                    "DOC_XLSX_VALIDATOR_STYLE_INDEX_OOB",
                                                    &format!(
                                                        "XLSX 校验失败：{part_name} 单元格样式索引 s={idx} 超出 styles.xml cellXfs 上界 ({xf_count})"
                                                    ),
                                                    false,
                                                    false,
                                                ));
                                            }
                                        }
                                    }
                                }
                            }
                            b"t" => {
                                if let Ok(v) = attr.unescape_value() {
                                    cur_cell_is_inline_str = v.as_ref() == "inlineStr";
                                }
                            }
                            _ => {}
                        }
                    }
                    if let Some(c) = col_idx {
                        if let Some(pc) = prev_col {
                            if c <= pc {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_CELL_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 同行单元格列序非严格升序（col={c} 位于 col={pc} 之后）"
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        prev_col = Some(c);
                    }
                } else if in_sheet_data && depth == 4 && ln == b"f" && cur_cell_is_inline_str {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_FORMULA_INLINE_STR",
                        &format!("XLSX 校验失败：{part_name} 公式单元格非法使用 t=\"inlineStr\""),
                        false,
                        false,
                    ));
                }
                depth += 1;
            }
            Ok(Event::Empty(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if depth == 1 {
                    if let Some(slot) = WorksheetChildSlot::from_local_name(ln) {
                        if let Some(prev) = last_slot {
                            if slot < prev {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_SHEET_CHILD_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 顶层元素 <{}> 违反 ECMA-376 子元素顺序",
                                        String::from_utf8_lossy(ln)
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        last_slot = Some(slot);
                    }
                } else if in_sheet_data && depth == 2 && ln == b"row" {
                    let mut row_num = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            row_num = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok());
                        }
                    }
                    if let Some(r) = row_num {
                        if let Some(pr) = prev_row {
                            if r <= pr {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_ROW_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 行序非严格升序（row r={r} 位于 r={pr} 之后）"
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        prev_row = Some(r);
                    }
                    prev_col = None;
                } else if in_sheet_data && depth == 3 && ln == b"c" {
                    let mut col_idx = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => {
                                if let Ok(v) = attr.unescape_value() {
                                    col_idx = parse_a1(&v).map(|(_, c)| c);
                                }
                            }
                            b"s" => {
                                if xf_count > 0 {
                                    if let Ok(v) = attr.unescape_value() {
                                        if let Ok(idx) = v.parse::<usize>() {
                                            if idx >= xf_count {
                                                return Err(IpcError::new(
                                                    "DOC_XLSX_VALIDATOR_STYLE_INDEX_OOB",
                                                    &format!(
                                                        "XLSX 校验失败：{part_name} 单元格样式索引 s={idx} 超出 styles.xml cellXfs 上界 ({xf_count})"
                                                    ),
                                                    false,
                                                    false,
                                                ));
                                            }
                                        }
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                    if let Some(c) = col_idx {
                        if let Some(pc) = prev_col {
                            if c <= pc {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_CELL_ORDER",
                                    &format!(
                                        "XLSX 校验失败：{part_name} 同行单元格列序非严格升序（col={c} 位于 col={pc} 之后）"
                                    ),
                                    false,
                                    false,
                                ));
                            }
                        }
                        prev_col = Some(c);
                    }
                } else if in_sheet_data && depth == 4 && ln == b"f" && cur_cell_is_inline_str {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_FORMULA_INLINE_STR",
                        &format!("XLSX 校验失败：{part_name} 公式单元格非法使用 t=\"inlineStr\""),
                        false,
                        false,
                    ));
                }
            }
            Ok(Event::End(e)) => {
                depth -= 1;
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if depth == 1 && ln == b"sheetData" {
                    in_sheet_data = false;
                } else if depth == 3 && ln == b"c" {
                    cur_cell_is_inline_str = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-309
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=CandidateXlsxZipBytes | out=ValidationReportOrStrictIpcErrorBeforeDiskWrite | effect=none | does_not=modifyBytesOrAllowCorruptPackageToDisk
 */
/// 发布级 8 项规则 XLSX OOXML 硬校验门禁（全 8 项不通过直接阻断落盘）。
pub fn validate_xlsx_bytes_strict(bytes: &[u8]) -> Result<ValidationReport, IpcError> {
    let limits = ZipSafetyLimits::default();
    // 规则 1：ZIP 炸弹/宏/签名/加密预检
    let sec_kind = preflight_validate_zip(bytes, &limits).map_err(|e| {
        if e.code == "DOC_XLSX_INVALID_ARCHIVE" {
            IpcError::new("DOC_XLSX_VALIDATOR_INVALID_ZIP", &e.message, false, false)
        } else {
            e
        }
    })?;
    enforce_package_security(sec_kind)?;

    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_VALIDATOR_INVALID_ZIP",
            &format!("XLSX 校验失败：非合法 ZIP 归档: {e}"),
            false,
            false,
        )
    })?;

    let mut report = ValidationReport::default();
    let mut names = HashSet::with_capacity(archive.len());
    let mut xml_parts: HashMap<String, Vec<u8>> = HashMap::new();
    let mut rels_parts: Vec<(String, Vec<u8>)> = Vec::new();

    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_VALIDATOR_INVALID_ZIP",
                &format!("XLSX 校验失败：读取 ZIP 条目失败: {e}"),
                false,
                false,
            )
        })?;
        let name = entry.name().to_string();
        if !names.insert(name.clone()) {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_DUPLICATE_ENTRY",
                &format!("XLSX 校验失败：存在重复 ZIP 条目 {name}"),
                false,
                false,
            ));
        }
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".xml") || lower.ends_with(".rels") {
            let buf = read_entry_bounded(entry, &name, limits.max_part_uncompressed_bytes)?;
            // 规则 3：全部 .xml / .rels 严格单根元素校验
            check_xml_well_formed_single_root(&name, &buf)?;
            report.xml_single_root_checked += 1;
            if lower.ends_with(".rels") {
                rels_parts.push((name, buf));
            } else if matches!(
                name.as_str(),
                "[Content_Types].xml" | "xl/workbook.xml" | "xl/styles.xml"
            ) || (name.starts_with("xl/worksheets/") && lower.ends_with(".xml"))
            {
                xml_parts.insert(name, buf);
            }
        }
    }

    // 规则 2a：4 核心部件存在
    for required in ["[Content_Types].xml", "xl/workbook.xml"] {
        if !xml_parts.contains_key(required) {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_MISSING_PART",
                &format!("XLSX 校验失败：缺少必需核心部件 {required}"),
                false,
                false,
            ));
        }
    }
    for required_rel in ["_rels/.rels", "xl/_rels/workbook.xml.rels"] {
        if !rels_parts.iter().any(|(p, _)| p == required_rel) {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_MISSING_PART",
                &format!("XLSX 校验失败：缺少必需核心部件 {required_rel}"),
                false,
                false,
            ));
        }
    }

    // 规则 2b：[Content_Types].xml Override 与 ZIP 条目一致性
    {
        let ct_xml = &xml_parts["[Content_Types].xml"];
        let mut reader = Reader::from_reader(ct_xml.as_slice());
        reader.trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e))
                    if local_name(e.name().as_ref()) == b"Override" =>
                {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"PartName" {
                            if let Ok(v) = attr.unescape_value() {
                                let part_rel = v.trim_start_matches('/');
                                if !part_rel.is_empty() && !names.contains(part_rel) {
                                    return Err(IpcError::new(
                                        "DOC_XLSX_VALIDATOR_DANGLING_CONTENT_TYPE",
                                        &format!(
                                            "XLSX 校验失败：[Content_Types].xml Override 指向不存在的部件 /{part_rel}"
                                        ),
                                        false,
                                        false,
                                    ));
                                }
                            }
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    // 规则 4：全包所有 .rels 关系闭环校验
    let mut wb_rels: HashMap<String, (String, String)> = HashMap::new();
    for (rels_path, rels_bytes) in &rels_parts {
        let map = validate_rels_part(rels_path, rels_bytes, &names)?;
        report.rels_parts_checked += 1;
        if rels_path == "xl/_rels/workbook.xml.rels" {
            wb_rels = map;
        }
    }

    // 规则 5：xl/workbook.xml 工作表 r:id 映射 + activeTab 与 definedName/@localSheetId 边界
    let wb_xml = &xml_parts["xl/workbook.xml"];
    let mut sheet_parts: Vec<String> = Vec::new();
    let mut active_tabs: Vec<usize> = Vec::new();
    let mut local_sheet_ids: Vec<usize> = Vec::new();
    {
        let mut reader = Reader::from_reader(wb_xml.as_slice());
        reader.trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    let qn = e.name();
                    match local_name(qn.as_ref()) {
                        b"sheet" => {
                            let mut r_id = None;
                            for attr in e.attributes().flatten() {
                                if local_name(attr.key.as_ref()) == b"id" {
                                    r_id = attr.unescape_value().ok().map(|v| v.into_owned());
                                }
                            }
                            let Some(rid) = r_id else {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_MISSING_SHEET_RID",
                                    "XLSX 校验失败：工作表声明缺少 r:id",
                                    false,
                                    false,
                                ));
                            };
                            let Some((target, rel_type)) = wb_rels.get(&rid) else {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_DANGLING_REL",
                                    &format!("XLSX 校验失败：工作表 r:id={rid} 未在 workbook.xml.rels 中声明"),
                                    false,
                                    false,
                                ));
                            };
                            if !rel_type.is_empty()
                                && !rel_type.ends_with("/worksheet")
                                && !rel_type.ends_with("/chartsheet")
                            {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_SHEET_REL_TYPE",
                                    &format!("XLSX 校验失败：工作表 r:id={rid} 关系类型非 worksheet: {rel_type}"),
                                    false,
                                    false,
                                ));
                            }
                            sheet_parts.push(target.clone());
                        }
                        b"workbookView" => {
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"activeTab" {
                                    if let Ok(v) = attr.unescape_value() {
                                        if let Ok(n) = v.parse::<usize>() {
                                            active_tabs.push(n);
                                        }
                                    }
                                }
                            }
                        }
                        b"definedName" => {
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"localSheetId" {
                                    if let Ok(v) = attr.unescape_value() {
                                        if let Ok(n) = v.parse::<usize>() {
                                            local_sheet_ids.push(n);
                                        }
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    let sheet_count = sheet_parts.len();
    if sheet_count == 0 {
        return Err(IpcError::new(
            "DOC_XLSX_VALIDATOR_EMPTY_WORKBOOK",
            "XLSX 校验失败：工作簿不含任何工作表",
            false,
            false,
        ));
    }
    for tab in active_tabs {
        if tab >= sheet_count {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_ACTIVE_TAB_OOB",
                &format!("XLSX 校验失败：workbookView activeTab={tab} 超出工作表总数 ({sheet_count})"),
                false,
                false,
            ));
        }
    }
    for local_id in local_sheet_ids {
        if local_id >= sheet_count {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_LOCAL_SHEET_ID_OOB",
                &format!(
                    "XLSX 校验失败：definedName localSheetId={local_id} 超出工作表总数 ({sheet_count})"
                ),
                false,
                false,
            ));
        }
    }

    // 规则 6：styles.xml 区块隔离计数与 xf/@fontId,@fillId,@borderId 边界硬校验
    let mut xf_count = 0usize;
    if let Some(st_xml) = xml_parts.get("xl/styles.xml") {
        let summary = crate::doc::xlsx_styles::inspect_styles_sections(st_xml);
        xf_count = summary.cell_xf_count;
        for (idx, (font_id, fill_id, border_id, _num_fmt_id)) in summary.xf_refs.iter().enumerate() {
            if let Some(fid) = *font_id {
                if summary.font_count > 0 && fid >= summary.font_count {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_STYLE_REF_OOB",
                        &format!(
                            "XLSX 校验失败：styles.xml cellXfs[{idx}] fontId={fid} 超出 fonts 数量 ({})",
                            summary.font_count
                        ),
                        false,
                        false,
                    ));
                }
            }
            if let Some(fill) = *fill_id {
                if summary.fill_count > 0 && fill >= summary.fill_count {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_STYLE_REF_OOB",
                        &format!(
                            "XLSX 校验失败：styles.xml cellXfs[{idx}] fillId={fill} 超出 fills 数量 ({})",
                            summary.fill_count
                        ),
                        false,
                        false,
                    ));
                }
            }
            if let Some(bid) = *border_id {
                if summary.border_count > 0 && bid >= summary.border_count {
                    return Err(IpcError::new(
                        "DOC_XLSX_VALIDATOR_STYLE_REF_OOB",
                        &format!(
                            "XLSX 校验失败：styles.xml cellXfs[{idx}] borderId={bid} 超出 borders 数量 ({})",
                            summary.border_count
                        ),
                        false,
                        false,
                    ));
                }
            }
            report.styles_refs_checked += 1;
        }
    }

    // 规则 7 & 8：全部工作表行/列序、样式边界、公式禁 inlineStr 与顶层元素 ECMA-376 顺序
    for part in sheet_parts {
        if let Some(sh_xml) = xml_parts.get(&part) {
            validate_worksheet_strict(&part, sh_xml, xf_count)?;
            report.sheets_order_checked += 1;
        }
    }

    Ok(report)
}

/// 校验候选 `.xlsx` 字节流的 ZIP、核心部件、XML 单根良构性、全包关系闭环、样式边界与工作表顺序（落盘前硬门禁，委托 `validate_xlsx_bytes_strict`）。
pub fn validate_xlsx_bytes(bytes: &[u8]) -> Result<(), IpcError> {
    validate_xlsx_bytes_strict(bytes).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use zip::write::FileOptions;
    use zip::ZipWriter;

    // covers: BR-DOC-DATA-004
    #[test]
    fn validator_accepts_valid_blank_and_rejects_malformed_xml_or_dangling_rel() {
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        assert!(validate_xlsx_bytes(&blank).is_ok());

        // 构造悬挂关系（引用不存在的 calcChain.xml）
        let mut buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut buf);
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                if e.name() == "xl/_rels/workbook.xml.rels" {
                    zw.start_file("xl/_rels/workbook.xml.rels", FileOptions::default())
                        .unwrap();
                    zw.write_all(
                        br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/>
</Relationships>"#,
                    )
                    .unwrap();
                } else {
                    let mut raw = Vec::new();
                    e.read_to_end(&mut raw).unwrap();
                    zw.start_file(e.name(), FileOptions::default()).unwrap();
                    zw.write_all(&raw).unwrap();
                }
            }
            zw.finish().unwrap();
        }
        let err = validate_xlsx_bytes(&buf.into_inner()).unwrap_err();
        assert_eq!(err.code, "DOC_XLSX_VALIDATOR_DANGLING_REL");

        // S3 · 样式索引越界（<c r="A1" s="99"/>）必须被硬校验拦截
        let mut oob_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut oob_buf);
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                let mut raw = Vec::new();
                e.read_to_end(&mut raw).unwrap();
                zw.start_file(e.name(), FileOptions::default()).unwrap();
                if e.name() == "xl/worksheets/sheet1.xml" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "<sheetData/>",
                        "<sheetData><row r=\"1\"><c r=\"A1\" s=\"99\"><v>1</v></c></row></sheetData>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else {
                    zw.write_all(&raw).unwrap();
                }
            }
            zw.finish().unwrap();
        }
        let oob_err = validate_xlsx_bytes(&oob_buf.into_inner()).unwrap_err();
        assert_eq!(oob_err.code, "DOC_XLSX_VALIDATOR_STYLE_INDEX_OOB");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn strict_validator_rejects_multi_root_row_order_child_order_and_inline_str_formula() {
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();

        let rewrite_part = |src_bytes: &[u8], target_part: &str, new_content: &[u8]| -> Vec<u8> {
            let mut out = Cursor::new(Vec::new());
            {
                let mut src = ZipArchive::new(Cursor::new(src_bytes)).unwrap();
                let mut zw = ZipWriter::new(&mut out);
                for i in 0..src.len() {
                    let mut e = src.by_index(i).unwrap();
                    let name = e.name().to_string();
                    let mut raw = Vec::new();
                    e.read_to_end(&mut raw).unwrap();
                    zw.start_file(&name, FileOptions::default()).unwrap();
                    if name == target_part {
                        zw.write_all(new_content).unwrap();
                    } else {
                        zw.write_all(&raw).unwrap();
                    }
                }
                zw.finish().unwrap();
            }
            out.into_inner()
        };

        // 1. 多根 XML 必须拦截
        let multi_root = rewrite_part(
            &blank,
            "xl/worksheets/sheet1.xml",
            br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet><extra/>"#,
        );
        assert_eq!(
            validate_xlsx_bytes_strict(&multi_root).unwrap_err().code,
            "DOC_XLSX_VALIDATOR_XML_MULTI_ROOT"
        );

        // 2. 行序非严格升序必须拦截
        let bad_row_order = rewrite_part(
            &blank,
            "xl/worksheets/sheet1.xml",
            br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="5"/><row r="2"/></sheetData></worksheet>"#,
        );
        assert_eq!(
            validate_xlsx_bytes_strict(&bad_row_order).unwrap_err().code,
            "DOC_XLSX_VALIDATOR_ROW_ORDER"
        );

        // 3. 工作表顶层子元素乱序（<pageMargins> 出现在 <mergeCells> 之前）必须拦截
        let bad_child_order = rewrite_part(
            &blank,
            "xl/worksheets/sheet1.xml",
            br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>"#,
        );
        assert_eq!(
            validate_xlsx_bytes_strict(&bad_child_order).unwrap_err().code,
            "DOC_XLSX_VALIDATOR_SHEET_CHILD_ORDER"
        );

        // 4. 公式格非法使用 t="inlineStr" 必须拦截
        let bad_formula_str = rewrite_part(
            &blank,
            "xl/worksheets/sheet1.xml",
            br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><f>1+1</f></c></row></sheetData></worksheet>"#,
        );
        assert_eq!(
            validate_xlsx_bytes_strict(&bad_formula_str).unwrap_err().code,
            "DOC_XLSX_VALIDATOR_FORMULA_INLINE_STR"
        );
    }
}
