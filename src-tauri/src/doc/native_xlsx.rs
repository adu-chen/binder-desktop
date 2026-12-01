//! W2 · 纯 Rust 原生标准 XLSX 读写与字节级局部补丁引擎（DOC-CONVERT / BR-DOC-DATA-004 / X-SEQ-004）
//!
//! 承接 `docs/01_modules/SYS/A-SYS-I-P-05_标准XLSX工作簿协议.md`：
//! - 零外部子进程、零新增 Cargo 依赖（复用现有 `zip` / `quick-xml` / `calamine` / `sha2`）；
//! - 合法标准空工作簿生成（可被 Excel / LibreOffice / calamine 直接重开）；
//! - 工作簿结构与稳定 `sheetId`、关系映射、合并区、工作表保护、日期系统解析；
//! - 按范围类型化读取（保留前导零文本、有限数、布尔、错误、公式原文、缓存状态与样式索引）；
//! - 原包字节级局部补丁写回：未触及 ZIP 部件 `raw_copy_file` 逐字节保留；目标工作表借鉴
//!   流式行/格拼接策略，保留 `<sheetData>` 外全部节点与未改行字节；改写后自动清理受影响公式 `<v>`
//!   缓存并同步清理 `xl/calcChain.xml` 引用（待 W4 接入确定性公式求值器后再写回可验证缓存）；
//! - 写后回读校验：每次输出包须通过结构与目标格重读校验后才允许交付 WS 原子落盘。

use crate::ipc::IpcError;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;
use zip::write::FileOptions;
use zip::{ZipArchive, ZipWriter};

/// Excel OOXML 单表最大行列边界（0-based）。
pub const MAX_XLSX_ROWS: u32 = 1_048_576;
pub const MAX_XLSX_COLS: u32 = 16_384;
/// 单次范围读取默认单元格上限。
pub const DEFAULT_MAX_READ_CELLS: usize = 20_000;

/// 类型化单元格值（区分空、前导零文本、有限数、布尔与错误）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum XlsxCellValue {
    Empty,
    Text(String),
    Number(f64),
    Bool(bool),
    Error(String),
}

/// 公式计算结果状态（与原始公式文本分离）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FormulaCacheState {
    Verified,
    OriginalCache,
    NeedsRecalc,
    Error,
}

/// 单个单元格的类型化视图。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCell {
    pub row: u32,
    pub col: u32,
    pub address: String,
    pub value: XlsxCellValue,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_state: Option<FormulaCacheState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style_index: Option<u32>,
}

/// 合并区域（0-based 闭区间）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxMergeRange {
    pub start_row: u32,
    pub start_col: u32,
    pub end_row: u32,
    pub end_col: u32,
    pub ref_a1: String,
}

impl XlsxMergeRange {
    /// 是否落在合并区内但不是左上角锚格。
    pub fn contains_non_anchor(&self, row: u32, col: u32) -> bool {
        row >= self.start_row
            && row <= self.end_row
            && col >= self.start_col
            && col <= self.end_col
            && !(row == self.start_row && col == self.start_col)
    }
}

/// 工作表元数据（以 `sheet_id` 作为稳定定位键）。
/// 工作表元数据（以 `sheet_id` 作为稳定定位键）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSheetMeta {
    pub sheet_id: String,
    pub name: String,
    pub part_path: String,
    pub row_count: u32,
    pub col_count: u32,
    pub protected: bool,
    pub merges: Vec<XlsxMergeRange>,
    /// 0-based 列号 -> Excel 字符列宽（解析自 `<cols>`）。
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub col_widths: HashMap<u32, f64>,
    /// 0-based 行号 -> 自定义行高 pt（解析自 `<row ht>`）。
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub row_heights: HashMap<u32, f64>,
    /// 冻结顶部行数（解析自 `<sheetViews><sheetView><pane ySplit="..."/>`）。
    #[serde(default)]
    pub freeze_row: u32,
    /// 冻结左侧列数（解析自 `<sheetViews><sheetView><pane xSplit="..."/>`）。
    #[serde(default)]
    pub freeze_col: u32,
    /// 隐藏的 0-based 行号列表（解析自 `<row hidden="1">`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden_rows: Vec<u32>,
    /// 隐藏的 0-based 列号列表（解析自 `<col hidden="1"/>`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden_cols: Vec<u32>,
    /// 工作表标签颜色 `#RRGGBB`（解析自 `<sheetPr><tabColor rgb="..."/></sheetPr>`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab_color: Option<String>,
    /// 自动筛选区域（解析自 `<autoFilter ref="..."/>`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_filter_ref: Option<String>,
    /// 数据验证下拉列表（解析自 `<dataValidations>`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub data_validations: Vec<crate::doc::xlsx_styles::XlsxDataValidationDef>,
    /// 条件格式规则（解析自 `<conditionalFormatting>`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditional_formats: Vec<crate::doc::xlsx_styles::XlsxConditionalFormatDef>,
    /// 原生 OOXML 图表（解析自 `xl/drawings/*.xml` + `xl/charts/*.xml`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub charts: Vec<crate::doc::xlsx_styles::XlsxChartDef>,
}

/// 工作表布局与结构扩展增量覆写（列宽、行高、冻结窗格、隐藏行列、标签色、自动筛选、数据验证、条件格式、原生图表），在显式保存时写回对应 OOXML 部件。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSheetLayoutOverride {
    #[serde(default)]
    pub col_widths: HashMap<u32, f64>,
    #[serde(default)]
    pub row_heights: HashMap<u32, f64>,
    pub freeze_row: Option<u32>,
    pub freeze_col: Option<u32>,
    pub hidden_rows: Option<Vec<u32>>,
    pub hidden_cols: Option<Vec<u32>>,
    pub tab_color: Option<Option<String>>,
    pub auto_filter_ref: Option<Option<String>>,
    pub data_validations: Option<Vec<crate::doc::xlsx_styles::XlsxDataValidationDef>>,
    pub conditional_formats: Option<Vec<crate::doc::xlsx_styles::XlsxConditionalFormatDef>>,
    pub charts: Option<Vec<crate::doc::xlsx_styles::XlsxChartDef>>,
}

impl XlsxSheetLayoutOverride {
    pub fn is_empty(&self) -> bool {
        self.col_widths.is_empty()
            && self.row_heights.is_empty()
            && self.freeze_row.is_none()
            && self.freeze_col.is_none()
            && self.hidden_rows.is_none()
            && self.hidden_cols.is_none()
            && self.tab_color.is_none()
            && self.auto_filter_ref.is_none()
            && self.data_validations.is_none()
            && self.conditional_formats.is_none()
            && self.charts.is_none()
    }
}

/// 工作簿概览元数据。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxWorkbookOverview {
    pub date1904: bool,
    pub workbook_protected: bool,
    pub sheets: Vec<XlsxSheetMeta>,
    /// 派生自 `xl/styles.xml` 的 `cellXfs` 展示样式表（按 `styleIndex` 索引）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub styles: Vec<crate::doc::xlsx_styles::XlsxStyleDef>,
    pub sha256: String,
}

/// 范围读取响应。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxRangeReadResult {
    pub sheet_id: String,
    pub sheet_name: String,
    pub start_row: u32,
    pub end_row: u32,
    pub start_col: u32,
    pub end_col: u32,
    pub total_rows: u32,
    pub total_cols: u32,
    pub truncated: bool,
    pub cells: Vec<XlsxCell>,
}

/// 单元格补丁动作。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum XlsxCellPatchOp {
    SetValue { value: XlsxCellValue },
    SetFormula { formula: String },
    SetStyle {
        #[serde(rename = "styleIndex")]
        style_index: u32,
    },
    Clear,
}

/// 单个单元格补丁请求（定位使用稳定 `sheet_id` + 0-based 行列）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCellPatch {
    pub sheet_id: String,
    pub row: u32,
    pub col: u32,
    #[serde(flatten)]
    pub action: XlsxCellPatchOp,
}

/// 补丁写回报告。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxPatchReport {
    pub patched_cells: usize,
    pub invalidated_formula_caches: usize,
    pub touched_parts: Vec<String>,
    pub new_sha256: String,
}

/// 计算字节流 SHA-256 十六进制摘要。
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// 0-based 列号转 A1 列字母（0 → "A", 25 → "Z", 26 → "AA"）。
pub fn col_to_letters(mut col: u32) -> String {
    let mut out = Vec::new();
    loop {
        out.push((b'A' + (col % 26) as u8) as char);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    out.into_iter().rev().collect()
}

/// A1 列字母转 0-based 列号。
pub fn letters_to_col(letters: &str) -> Option<u32> {
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let mut acc: u32 = 0;
    for b in letters.bytes() {
        let up = b.to_ascii_uppercase();
        if !up.is_ascii_uppercase() {
            return None;
        }
        acc = acc.checked_mul(26)?.checked_add((up - b'A') as u32 + 1)?;
    }
    let col = acc.checked_sub(1)?;
    if col >= MAX_XLSX_COLS {
        return None;
    }
    Some(col)
}

/// 解析 A1 坐标为 0-based `(row, col)`。
pub fn parse_a1(addr: &str) -> Option<(u32, u32)> {
    let trimmed = addr.trim();
    let split = trimmed.find(|c: char| c.is_ascii_digit())?;
    let (col_part, row_part) = trimmed.split_at(split);
    let col = letters_to_col(col_part)?;
    let row_1: u32 = row_part.parse().ok()?;
    if row_1 == 0 || row_1 > MAX_XLSX_ROWS {
        return None;
    }
    Some((row_1 - 1, col))
}

/// 0-based `(row, col)` 格式化为 A1 坐标。
pub fn format_a1(row: u32, col: u32) -> String {
    format!("{}{}", col_to_letters(col), row + 1)
}

/// 解析 A1 区域字符串（如 `"A1:C3"` 或单格 `"B2"`）。
pub fn parse_a1_range(ref_str: &str) -> Option<XlsxMergeRange> {
    let trimmed = ref_str.trim();
    if let Some((a, b)) = trimmed.split_once(':') {
        let (r0, c0) = parse_a1(a)?;
        let (r1, c1) = parse_a1(b)?;
        Some(XlsxMergeRange {
            start_row: r0.min(r1),
            start_col: c0.min(c1),
            end_row: r0.max(r1),
            end_col: c0.max(c1),
            ref_a1: trimmed.to_string(),
        })
    } else {
        let (r, c) = parse_a1(trimmed)?;
        Some(XlsxMergeRange {
            start_row: r,
            start_col: c,
            end_row: r,
            end_col: c,
            ref_a1: trimmed.to_string(),
        })
    }
}

fn local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

fn xml_escape(s: &str) -> String {
    quick_xml::escape::escape(s).into_owned()
}

fn sanitize_sheet_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | '?' | '*' | '[' | ']' | ':'))
        .take(31)
        .collect();
    if cleaned.is_empty() {
        "Sheet1".to_string()
    } else {
        cleaned
    }
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-IO-DOC-DOC-CONVERT-301
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=OptionalDefaultSheetName | out=ValidStandardBlankXlsxZipBytes | effect=none | does_not=writeDiskOrUseExternalProcess
 */
/// 生成符合 OOXML 标准的最小合法空白 `.xlsx` 字节包（可被 Excel / LibreOffice / calamine 重开）。
pub fn create_blank_xlsx_bytes(default_sheet_name: Option<&str>) -> Result<Vec<u8>, IpcError> {
    let sheet_name = sanitize_sheet_name(default_sheet_name.unwrap_or("Sheet1"));
    let escaped_name = xml_escape(&sheet_name);

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        let opts = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let write_part = |zip: &mut ZipWriter<&mut Cursor<Vec<u8>>>,
                          name: &str,
                          body: &str|
         -> Result<(), IpcError> {
            zip.start_file(name, opts).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_CREATE_FAILED",
                    &format!("写入空工作簿部件 {name} 失败: {e}"),
                    true,
                    false,
                )
            })?;
            zip.write_all(body.as_bytes()).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_CREATE_FAILED",
                    &format!("写入空工作簿部件 {name} 内容失败: {e}"),
                    true,
                    false,
                )
            })?;
            Ok(())
        };

        write_part(
            &mut zip,
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"#,
        )?;

        write_part(
            &mut zip,
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
        )?;

        write_part(
            &mut zip,
            "xl/workbook.xml",
            &format!(
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="{escaped_name}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"#
            ),
        )?;

        write_part(
            &mut zip,
            "xl/_rels/workbook.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"#,
        )?;

        write_part(
            &mut zip,
            "xl/styles.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>"#,
        )?;

        write_part(
            &mut zip,
            "xl/worksheets/sheet1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews>
  <sheetData/>
</worksheet>"#,
        )?;

        zip.finish().map_err(|e| {
            IpcError::new(
                "DOC_XLSX_CREATE_FAILED",
                &format!("封装空工作簿 ZIP 失败: {e}"),
                true,
                false,
            )
        })?;
    }
    Ok(buf.into_inner())
}

fn open_and_validate_zip(bytes: &[u8]) -> Result<ZipArchive<Cursor<&[u8]>>, IpcError> {
    // 识别 OLE2 复合文档（加密 XLSX 或旧版 .xls）
    if bytes.len() >= 8 && bytes[..8] == [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Err(IpcError::new(
            "DOC_XLSX_ENCRYPTED_OR_LEGACY",
            "该文件为加密工作簿或旧版二进制格式，不支持进入可编辑工作簿链",
            false,
            false,
        ));
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("无法解析标准 XLSX 压缩包: {e}"),
            false,
            false,
        )
    })?;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_INVALID_ARCHIVE",
                &format!("读取 XLSX 条目失败: {e}"),
                false,
                false,
            )
        })?;
        let name_lower = entry.name().to_ascii_lowercase();
        if name_lower.starts_with("_xmlsignatures/") {
            return Err(IpcError::new(
                "DOC_XLSX_SIGNED_UNSUPPORTED",
                "已数字签名的工作簿不支持直接编辑",
                false,
                false,
            ));
        }
        if name_lower == "encryptioninfo" || name_lower == "encryptedpackage" {
            return Err(IpcError::new(
                "DOC_XLSX_ENCRYPTED_OR_LEGACY",
                "受加密保护的工作簿不支持进入可编辑工作簿链",
                false,
                false,
            ));
        }
    }
    Ok(archive)
}

fn read_zip_part(archive: &mut ZipArchive<Cursor<&[u8]>>, name: &str) -> Result<Vec<u8>, IpcError> {
    let mut entry = archive.by_name(name).map_err(|_| {
        IpcError::new(
            "DOC_XLSX_PART_MISSING",
            &format!("工作簿缺少必需部件: {name}"),
            false,
            false,
        )
    })?;
    let mut out = Vec::with_capacity(entry.size() as usize);
    entry.read_to_end(&mut out).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("读取工作簿部件 {name} 失败: {e}"),
            false,
            false,
        )
    })?;
    Ok(out)
}

fn read_zip_part_optional(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    name: &str,
) -> Result<Option<Vec<u8>>, IpcError> {
    match archive.by_name(name) {
        Ok(mut entry) => {
            let mut out = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut out).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_INVALID_ARCHIVE",
                    &format!("读取工作簿部件 {name} 失败: {e}"),
                    false,
                    false,
                )
            })?;
            Ok(Some(out))
        }
        Err(zip::result::ZipError::FileNotFound) => Ok(None),
        Err(e) => Err(IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("访问工作簿部件 {name} 失败: {e}"),
            false,
            false,
        )),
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

fn parse_rels(xml: &[u8], base_dir: &str) -> Result<HashMap<String, String>, IpcError> {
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
struct WorkbookStructure {
    date1904: bool,
    workbook_protected: bool,
    sheets: Vec<(String, String, String)>, // (sheet_id, name, part_path)
}

fn parse_workbook_structure(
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

fn inspect_worksheet_xml(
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

fn parse_shared_strings(xml: &[u8]) -> Result<Vec<String>, IpcError> {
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

    let styles = match read_zip_part_optional(&mut archive, "xl/styles.xml")? {
        Some(styles_xml) => crate::doc::xlsx_styles::parse_styles_xml(&styles_xml),
        None => Vec::new(),
    };

    for (sheet_id, name, part_path) in structure.sheets {
        let xml = read_zip_part(&mut archive, &part_path)?;
        let (row_count, col_count, protected, merges) = inspect_worksheet_xml(&xml)?;
        let (col_widths, row_heights) =
            crate::doc::xlsx_styles::parse_sheet_dimensions_layout(&xml);
        let (freeze_row, freeze_col) = crate::doc::xlsx_styles::parse_sheet_freeze_panes(&xml);
        let extras = crate::doc::xlsx_styles::parse_sheet_extras(&xml);
        let charts = parse_sheet_charts_from_archive(&mut archive, &part_path, &xml);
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
    let mut cells = Vec::new();
    let mut truncated = false;

    let mut reader = Reader::from_reader(ws_xml.as_slice());
    reader.trim_text(false);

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
    let mut current_row_0: u32 = 0;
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
                    next_col_0 = 0;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Ok(r1) = v.parse::<u32>() {
                                    current_row_0 = r1.saturating_sub(1);
                                }
                            }
                        }
                    }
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

/// 构造单个 `<c>` 元素的 OOXML 字节串（带可选命名空间前缀与保留的 `s="..."` 样式属性）。
fn serialize_cell_xml(
    prefix: &str,
    row: u32,
    col: u32,
    style_attr: Option<&str>,
    action: &XlsxCellPatchOp,
) -> Option<String> {
    let addr = format_a1(row, col);
    let s_part = match style_attr {
        Some(s) if !s.is_empty() => format!(" s=\"{}\"", xml_escape(s)),
        _ => String::new(),
    };
    let tag = |name: &str| {
        if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}:{name}")
        }
    };
    let c_tag = tag("c");
    let v_tag = tag("v");
    let f_tag = tag("f");
    let is_tag = tag("is");
    let t_tag = tag("t");

    match action {
        XlsxCellPatchOp::Clear | XlsxCellPatchOp::SetValue { value: XlsxCellValue::Empty } => {
            if s_part.is_empty() {
                None
            } else {
                Some(format!("<{c_tag} r=\"{addr}\"{s_part}/>"))
            }
        }
        XlsxCellPatchOp::SetValue { value: XlsxCellValue::Text(text) } => {
            let needs_preserve = text.starts_with(' ')
                || text.ends_with(' ')
                || text.contains('\n')
                || text.contains('\r')
                || text.contains('\t');
            let space_attr = if needs_preserve {
                " xml:space=\"preserve\""
            } else {
                ""
            };
            let esc = xml_escape(text);
            Some(format!(
                "<{c_tag} r=\"{addr}\"{s_part} t=\"inlineStr\"><{is_tag}><{t_tag}{space_attr}>{esc}</{t_tag}></{is_tag}></{c_tag}>"
            ))
        }
        XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(n) } => {
            let num_str = if n.fract() == 0.0 && n.abs() < 1e15 {
                format!("{}", *n as i64)
            } else {
                n.to_string()
            };
            Some(format!(
                "<{c_tag} r=\"{addr}\"{s_part}><{v_tag}>{num_str}</{v_tag}></{c_tag}>"
            ))
        }
        XlsxCellPatchOp::SetValue { value: XlsxCellValue::Bool(b) } => {
            let v = if *b { "1" } else { "0" };
            Some(format!(
                "<{c_tag} r=\"{addr}\"{s_part} t=\"b\"><{v_tag}>{v}</{v_tag}></{c_tag}>"
            ))
        }
        XlsxCellPatchOp::SetValue { value: XlsxCellValue::Error(err) } => {
            let esc = xml_escape(err);
            Some(format!(
                "<{c_tag} r=\"{addr}\"{s_part} t=\"e\"><{v_tag}>{esc}</{v_tag}></{c_tag}>"
            ))
        }
        XlsxCellPatchOp::SetFormula { formula } => {
            let body = formula.trim().strip_prefix('=').unwrap_or(formula.trim());
            let esc = xml_escape(body);
            Some(format!(
                "<{c_tag} r=\"{addr}\"{s_part}><{f_tag}>{esc}</{f_tag}></{c_tag}>"
            ))
        }
        XlsxCellPatchOp::SetStyle { style_index } => Some(format!(
            "<{c_tag} r=\"{addr}\" s=\"{style_index}\"/>"
        )),
    }
}

/// 仅更新已有 `<c ...>` 节点的 `s="..."` 样式属性，完整保留其值/公式/富文本子节点。
fn replace_cell_style_attr(raw: &[u8], style_index: u32) -> Vec<u8> {
    let text = String::from_utf8_lossy(raw);
    let Some(gt) = text.find('>') else {
        return raw.to_vec();
    };
    let mut open = text[..gt].to_string();
    let tail = &text[gt..];
    if let Some(pos) = open.find(" s=\"") {
        let val_start = pos + 4;
        if let Some(q_rel) = open[val_start..].find('"') {
            open.replace_range(val_start..val_start + q_rel, &style_index.to_string());
            return format!("{open}{tail}").into_bytes();
        }
    }
    let insert_at = if open.ends_with('/') {
        open.len() - 1
    } else {
        open.len()
    };
    open.insert_str(insert_at, &format!(" s=\"{style_index}\""));
    format!("{open}{tail}").into_bytes()
}

/// 更新工作表 XML 的 `<mergeCells>` 节点（合并/取消合并后同步写回）。
fn patch_worksheet_merge_cells(xml: &[u8], merges: &[XlsxMergeRange]) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    let new_block = if merges.is_empty() {
        String::new()
    } else {
        let mut b = format!("<mergeCells count=\"{}\">", merges.len());
        for m in merges {
            b.push_str(&format!("<mergeCell ref=\"{}\"/>", m.ref_a1));
        }
        b.push_str("</mergeCells>");
        b
    };

    if let Some(start) = text.find("<mergeCells") {
        if let Some(end_rel) = text[start..].find("</mergeCells>") {
            let end = start + end_rel + "</mergeCells>".len();
            text.replace_range(start..end, &new_block);
            return text.into_bytes();
        }
        if let Some(empty_rel) = text[start..].find("/>") {
            let end = start + empty_rel + 2;
            text.replace_range(start..end, &new_block);
            return text.into_bytes();
        }
    }
    if !new_block.is_empty() {
        if let Some(pos) = text.find("</sheetData>") {
            let insert_at = pos + "</sheetData>".len();
            text.insert_str(insert_at, &new_block);
        } else if let Some(pos) = text.rfind("</worksheet>") {
            text.insert_str(pos, &new_block);
        }
    }
    text.into_bytes()
}

/// 更新工作表 XML 的 `<cols>`（列宽覆写与既有列宽合并，按列号升序写出）。
#[allow(dead_code)]
fn patch_worksheet_cols(xml: &[u8], col_widths: &HashMap<u32, f64>) -> Vec<u8> {
    if col_widths.is_empty() {
        return xml.to_vec();
    }
    let (mut merged, _) = crate::doc::xlsx_styles::parse_sheet_dimensions_layout(xml);
    for (&col_idx, &w) in col_widths {
        if w > 0.0 && w.is_finite() {
            merged.insert(col_idx, w);
        }
    }
    let mut ordered: Vec<(u32, f64)> = merged.into_iter().collect();
    ordered.sort_by_key(|(c, _)| *c);
    let mut cols_xml = String::from("<cols>");
    for (c0, w) in ordered {
        let c1 = c0 + 1;
        cols_xml.push_str(&format!(
            "<col min=\"{c1}\" max=\"{c1}\" width=\"{w:.2}\" customWidth=\"1\"/>"
        ));
    }
    cols_xml.push_str("</cols>");

    let mut text = String::from_utf8_lossy(xml).into_owned();
    if let Some(start) = text.find("<cols") {
        if let Some(end_rel) = text[start..].find("</cols>") {
            let end = start + end_rel + "</cols>".len();
            text.replace_range(start..end, &cols_xml);
            return text.into_bytes();
        }
        if let Some(empty_rel) = text[start..].find("/>") {
            let end = start + empty_rel + 2;
            text.replace_range(start..end, &cols_xml);
            return text.into_bytes();
        }
    }
    if let Some(pos) = text.find("<sheetData") {
        text.insert_str(pos, &cols_xml);
    }
    text.into_bytes()
}

/// 更新工作表 XML 中各 `<row r="N">` 的 `ht` 与 `customHeight="1"` 属性。
fn patch_worksheet_row_heights(xml: &[u8], row_heights: &HashMap<u32, f64>) -> Vec<u8> {
    if row_heights.is_empty() {
        return xml.to_vec();
    }
    let mut text = String::from_utf8_lossy(xml).into_owned();
    let mut missing_rows: Vec<(u32, f64)> = Vec::new();
    for (&row0, &ht) in row_heights {
        if !(ht > 0.0 && ht.is_finite()) {
            continue;
        }
        let row1 = row0 + 1;
        let needle = format!("<row r=\"{row1}\"");
        if let Some(start) = text.find(&needle) {
            if let Some(gt_rel) = text[start..].find('>') {
                let tag_end = start + gt_rel;
                let mut open = text[start..tag_end].to_string();
                if let Some(ht_pos) = open.find(" ht=\"") {
                    let val_start = ht_pos + 5;
                    if let Some(q_rel) = open[val_start..].find('"') {
                        open.replace_range(val_start..val_start + q_rel, &format!("{ht:.2}"));
                    }
                } else {
                    let ins = if open.ends_with('/') { open.len() - 1 } else { open.len() };
                    open.insert_str(ins, &format!(" ht=\"{ht:.2}\""));
                }
                if !open.contains("customHeight=") {
                    let ins = if open.ends_with('/') { open.len() - 1 } else { open.len() };
                    open.insert_str(ins, " customHeight=\"1\"");
                }
                text.replace_range(start..tag_end, &open);
                continue;
            }
        }
        missing_rows.push((row1, ht));
    }
    if !missing_rows.is_empty() {
        missing_rows.sort_by_key(|(r, _)| *r);
        let mut extra = String::new();
        for (row1, ht) in missing_rows {
            extra.push_str(&format!("<row r=\"{row1}\" ht=\"{ht:.2}\" customHeight=\"1\"/>"));
        }
        if let Some(pos) = text.find("</sheetData>") {
            text.insert_str(pos, &extra);
        } else if let Some(pos) = text.find("<sheetData/>") {
            text.replace_range(
                pos..pos + "<sheetData/>".len(),
                &format!("<sheetData>{extra}</sheetData>"),
            );
        }
    }
    text.into_bytes()
}

/// 更新工作表 XML 的 `<sheetViews><sheetView><pane .../></sheetView></sheetViews>` 冻结窗格定义。
fn patch_worksheet_freeze_panes(xml: &[u8], freeze_row: u32, freeze_col: u32) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    let pane_xml = if freeze_row == 0 && freeze_col == 0 {
        String::new()
    } else {
        let top_left = format_a1(freeze_row, freeze_col);
        let active_pane = match (freeze_row > 0, freeze_col > 0) {
            (true, true) => "bottomRight",
            (true, false) => "bottomLeft",
            (false, true) => "topRight",
            (false, false) => "topLeft",
        };
        let mut attrs = String::new();
        if freeze_col > 0 {
            attrs.push_str(&format!(" xSplit=\"{freeze_col}\""));
        }
        if freeze_row > 0 {
            attrs.push_str(&format!(" ySplit=\"{freeze_row}\""));
        }
        format!(
            "<pane{attrs} topLeftCell=\"{top_left}\" activePane=\"{active_pane}\" state=\"frozen\"/>"
        )
    };

    // 先清理既有 <pane .../>
    if let Some(p_start) = text.find("<pane") {
        if let Some(p_end_rel) = text[p_start..].find("/>") {
            let p_end = p_start + p_end_rel + 2;
            text.replace_range(p_start..p_end, &pane_xml);
            return text.into_bytes();
        }
    }
    if pane_xml.is_empty() {
        return text.into_bytes();
    }
    // 插入到 <sheetView ...> 内或新建 <sheetViews>
    if let Some(sv_start) = text.find("<sheetView") {
        if let Some(gt_rel) = text[sv_start..].find('>') {
            let gt = sv_start + gt_rel;
            if text.as_bytes().get(gt.saturating_sub(1)) == Some(&b'/') {
                // 自闭合 <sheetView .../> 展开为含 <pane/> 的双标签
                let open = &text[sv_start..gt - 1];
                let expanded = format!("{open}>{pane_xml}</sheetView>");
                text.replace_range(sv_start..=gt, &expanded);
            } else {
                text.insert_str(gt + 1, &pane_xml);
            }
            return text.into_bytes();
        }
    }
    let views_xml = format!(
        "<sheetViews><sheetView workbookViewId=\"0\">{pane_xml}</sheetView></sheetViews>"
    );
    if let Some(pos) = text.find("<cols") {
        text.insert_str(pos, &views_xml);
    } else if let Some(pos) = text.find("<sheetData") {
        text.insert_str(pos, &views_xml);
    }
    text.into_bytes()
}

/// 更新工作表 XML 的 `<cols>` 以写入列宽与隐藏列标记 `hidden="1"`。
fn patch_worksheet_cols_with_hidden(
    xml: &[u8],
    col_widths: &HashMap<u32, f64>,
    hidden_cols: Option<&[u32]>,
) -> Vec<u8> {
    let (mut merged_w, _) = crate::doc::xlsx_styles::parse_sheet_dimensions_layout(xml);
    for (&c, &w) in col_widths {
        if w > 0.0 && w.is_finite() {
            merged_w.insert(c, w);
        }
    }
    let hidden_set: std::collections::BTreeSet<u32> = match hidden_cols {
        Some(list) => list.iter().copied().collect(),
        None => crate::doc::xlsx_styles::parse_sheet_extras(xml)
            .hidden_cols
            .into_iter()
            .collect(),
    };
    let mut all_cols: std::collections::BTreeSet<u32> = merged_w.keys().copied().collect();
    all_cols.extend(hidden_set.iter().copied());
    if all_cols.is_empty() {
        return xml.to_vec();
    }
    let mut cols_xml = String::from("<cols>");
    for c0 in all_cols {
        let c1 = c0 + 1;
        let w = merged_w.get(&c0).copied().unwrap_or(12.0);
        let cw_attr = if merged_w.contains_key(&c0) { " customWidth=\"1\"" } else { "" };
        let hid_attr = if hidden_set.contains(&c0) { " hidden=\"1\"" } else { "" };
        cols_xml.push_str(&format!(
            "<col min=\"{c1}\" max=\"{c1}\" width=\"{w:.2}\"{cw_attr}{hid_attr}/>"
        ));
    }
    cols_xml.push_str("</cols>");

    let mut text = String::from_utf8_lossy(xml).into_owned();
    if let Some(start) = text.find("<cols") {
        if let Some(end_rel) = text[start..].find("</cols>") {
            text.replace_range(start..start + end_rel + "</cols>".len(), &cols_xml);
            return text.into_bytes();
        }
        if let Some(empty_rel) = text[start..].find("/>") {
            text.replace_range(start..start + empty_rel + 2, &cols_xml);
            return text.into_bytes();
        }
    }
    if let Some(pos) = text.find("<sheetData") {
        text.insert_str(pos, &cols_xml);
    }
    text.into_bytes()
}

/// 更新工作表 `<row>` 的 `hidden="1"` 属性（仅操作 `<sheetData>` 内部，绝不触碰 `<cols>` 的隐藏列标记）。
fn patch_worksheet_hidden_rows(xml: &[u8], hidden_rows: &[u32]) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    // 仅清理 <sheetData> 内部既有的 hidden="1" / hidden="true"
    if let (Some(sd_start), Some(sd_end_rel)) = (text.find("<sheetData"), text.find("</sheetData>")) {
        let sd_end = sd_end_rel + "</sheetData>".len();
        let cleaned_sd = text[sd_start..sd_end]
            .replace(" hidden=\"1\"", "")
            .replace(" hidden=\"true\"", "");
        text.replace_range(sd_start..sd_end, &cleaned_sd);
    }
    let mut missing = Vec::new();
    for &row0 in hidden_rows {
        let row1 = row0 + 1;
        let needle = format!("<row r=\"{row1}\"");
        if let Some(start) = text.find(&needle) {
            if let Some(gt_rel) = text[start..].find('>') {
                let tag_end = start + gt_rel;
                let mut open = text[start..tag_end].to_string();
                let ins = if open.ends_with('/') { open.len() - 1 } else { open.len() };
                open.insert_str(ins, " hidden=\"1\"");
                text.replace_range(start..tag_end, &open);
                continue;
            }
        }
        missing.push(row1);
    }
    if !missing.is_empty() {
        missing.sort_unstable();
        missing.dedup();
        let mut extra = String::new();
        for r1 in missing {
            extra.push_str(&format!("<row r=\"{r1}\" hidden=\"1\"/>"));
        }
        if let Some(pos) = text.find("</sheetData>") {
            text.insert_str(pos, &extra);
        } else if let Some(pos) = text.find("<sheetData/>") {
            text.replace_range(
                pos..pos + "<sheetData/>".len(),
                &format!("<sheetData>{extra}</sheetData>"),
            );
        }
    }
    text.into_bytes()
}

/// 更新工作表 `<sheetPr><tabColor rgb="..."/></sheetPr>` 标签颜色。
fn patch_worksheet_tab_color(xml: &[u8], tab_color: Option<&str>) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    // 移除既有 <sheetPr>...</sheetPr> 或 <sheetPr .../>
    if let Some(sp_start) = text.find("<sheetPr") {
        if let Some(end_rel) = text[sp_start..].find("</sheetPr>") {
            text.replace_range(sp_start..sp_start + end_rel + "</sheetPr>".len(), "");
        } else if let Some(empty_rel) = text[sp_start..].find("/>") {
            text.replace_range(sp_start..sp_start + empty_rel + 2, "");
        }
    }
    if let Some(hex) = tab_color {
        let clean = hex.trim().trim_start_matches('#').to_ascii_uppercase();
        if clean.len() == 6 && clean.bytes().all(|b| b.is_ascii_hexdigit()) {
            let block = format!("<sheetPr><tabColor rgb=\"FF{clean}\"/></sheetPr>");
            if let Some(ws_pos) = text.find("<worksheet") {
                if let Some(gt_rel) = text[ws_pos..].find('>') {
                    text.insert_str(ws_pos + gt_rel + 1, &block);
                }
            }
        }
    }
    text.into_bytes()
}

/// 更新工作表 `<autoFilter ref="..."/>`。
fn patch_worksheet_auto_filter(xml: &[u8], filter_ref: Option<&str>) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    if let Some(af_start) = text.find("<autoFilter") {
        if let Some(end_rel) = text[af_start..].find("</autoFilter>") {
            text.replace_range(af_start..af_start + end_rel + "</autoFilter>".len(), "");
        } else if let Some(empty_rel) = text[af_start..].find("/>") {
            text.replace_range(af_start..af_start + empty_rel + 2, "");
        }
    }
    if let Some(r) = filter_ref.map(str::trim).filter(|s| !s.is_empty()) {
        let block = format!("<autoFilter ref=\"{}\"/>", xml_escape(r));
        if let Some(pos) = text.find("</sheetData>") {
            text.insert_str(pos + "</sheetData>".len(), &block);
        } else if let Some(pos) = text.find("<sheetData/>") {
            text.insert_str(pos + "<sheetData/>".len(), &block);
        }
    }
    text.into_bytes()
}

/// 更新工作表 `<dataValidations>` 下拉列表定义。
fn patch_worksheet_data_validations(
    xml: &[u8],
    dvs: &[crate::doc::xlsx_styles::XlsxDataValidationDef],
) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    if let Some(dv_start) = text.find("<dataValidations") {
        if let Some(end_rel) = text[dv_start..].find("</dataValidations>") {
            text.replace_range(dv_start..dv_start + end_rel + "</dataValidations>".len(), "");
        } else if let Some(empty_rel) = text[dv_start..].find("/>") {
            text.replace_range(dv_start..dv_start + empty_rel + 2, "");
        }
    }
    if !dvs.is_empty() {
        let mut block = format!("<dataValidations count=\"{}\">", dvs.len());
        for dv in dvs {
            let joined = dv.options.join(",");
            block.push_str(&format!(
                "<dataValidation type=\"list\" allowBlank=\"1\" sqref=\"{}\"><formula1>&quot;{}&quot;</formula1></dataValidation>",
                xml_escape(&dv.sqref),
                xml_escape(&joined)
            ));
        }
        block.push_str("</dataValidations>");
        if let Some(pos) = text.rfind("</worksheet>") {
            text.insert_str(pos, &block);
        }
    }
    text.into_bytes()
}

/// 更新工作表 `<conditionalFormatting>` 规则（支持 dataBar / colorScale / cellIs 大于·小于）。
fn patch_worksheet_conditional_formats(
    xml: &[u8],
    cfs: &[crate::doc::xlsx_styles::XlsxConditionalFormatDef],
) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    while let Some(cf_start) = text.find("<conditionalFormatting") {
        if let Some(end_rel) = text[cf_start..].find("</conditionalFormatting>") {
            text.replace_range(
                cf_start..cf_start + end_rel + "</conditionalFormatting>".len(),
                "",
            );
        } else if let Some(empty_rel) = text[cf_start..].find("/>") {
            text.replace_range(cf_start..cf_start + empty_rel + 2, "");
        } else {
            break;
        }
    }
    if !cfs.is_empty() {
        let mut block = String::new();
        for (idx, cf) in cfs.iter().enumerate() {
            let prio = idx + 1;
            let to_argb = |hex: &str| {
                let clean = hex.trim().trim_start_matches('#').to_uppercase();
                if clean.len() == 6 {
                    format!("FF{clean}")
                } else {
                    "FFC24A2A".to_string()
                }
            };
            block.push_str(&format!(
                "<conditionalFormatting sqref=\"{}\">",
                xml_escape(&cf.sqref)
            ));
            match cf.kind.as_str() {
                "data_bar" => {
                    let argb = to_argb(cf.color.as_deref().unwrap_or("#C24A2A"));
                    block.push_str(&format!(
                        "<cfRule type=\"dataBar\" priority=\"{prio}\"><dataBar><cfvo type=\"min\"/><cfvo type=\"max\"/><color rgb=\"{argb}\"/></dataBar></cfRule>"
                    ));
                }
                "color_scale" => {
                    let c0 = to_argb(cf.low_color.as_deref().unwrap_or("#FEE2E2"));
                    let c1 = to_argb(cf.mid_color.as_deref().unwrap_or("#FEF3C7"));
                    let c2 = to_argb(cf.high_color.as_deref().unwrap_or("#DCFCE7"));
                    block.push_str(&format!(
                        "<cfRule type=\"colorScale\" priority=\"{prio}\"><colorScale><cfvo type=\"min\"/><cfvo type=\"percentile\" val=\"50\"/><cfvo type=\"max\"/><color rgb=\"{c0}\"/><color rgb=\"{c1}\"/><color rgb=\"{c2}\"/></colorScale></cfRule>"
                    ));
                }
                "highlight_gt" => {
                    let thr = cf.threshold.unwrap_or(0.0);
                    block.push_str(&format!(
                        "<cfRule type=\"cellIs\" operator=\"greaterThan\" priority=\"{prio}\"><formula>{thr}</formula></cfRule>"
                    ));
                }
                _ => {
                    let thr = cf.threshold.unwrap_or(0.0);
                    block.push_str(&format!(
                        "<cfRule type=\"cellIs\" operator=\"lessThan\" priority=\"{prio}\"><formula>{thr}</formula></cfRule>"
                    ));
                }
            }
            block.push_str("</conditionalFormatting>");
        }
        if let Some(pos) = text.rfind("</worksheet>") {
            text.insert_str(pos, &block);
        }
    }
    text.into_bytes()
}

/// 生成标准 ECMA-376 `xl/charts/chartN.xml`（兼容 Excel 打开，并在 `<c:extLst>` 保存 Binder 布局与配色元数据以实现无损往返）。
fn build_ooxml_chart_xml(
    chart: &crate::doc::xlsx_styles::XlsxChartDef,
    sheet_name: &str,
) -> Vec<u8> {
    let quoted_sheet = if sheet_name.contains(' ') || sheet_name.contains('!') || sheet_name.contains('\'') {
        format!("'{}'", sheet_name.replace('\'', "''"))
    } else {
        sheet_name.to_string()
    };
    let clean_range = chart.range_ref.trim();
    let full_ref = if clean_range.contains('!') {
        clean_range.to_string()
    } else {
        format!("{quoted_sheet}!{clean_range}")
    };
    let show_dlbl = if chart.show_data_labels { "1" } else { "0" };
    let series_block = format!(
        "<c:ser><c:idx val=\"0\"/><c:order val=\"0\"/><c:tx><c:v>{}</c:v></c:tx><c:val><c:numRef><c:f>{}</c:f></c:numRef></c:val></c:ser><c:dLbls><c:showVal val=\"{show_dlbl}\"/></c:dLbls>",
        xml_escape(&chart.title),
        xml_escape(&full_ref)
    );
    let plot_body = match chart.kind.as_str() {
        "hbar" => format!("<c:barChart><c:barDir val=\"bar\"/><c:grouping val=\"clustered\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:barChart>"),
        "line" => format!("<c:lineChart><c:grouping val=\"standard\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:lineChart>"),
        "area" => format!("<c:areaChart><c:grouping val=\"standard\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:areaChart>"),
        "pie" => format!("<c:pieChart>{series_block}</c:pieChart>"),
        "doughnut" => format!("<c:doughnutChart>{series_block}<c:holeSize val=\"50\"/></c:doughnutChart>"),
        "scatter" => format!("<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:ser><c:idx val=\"0\"/><c:order val=\"0\"/><c:yVal><c:numRef><c:f>{}</c:f></c:numRef></c:yVal></c:ser><c:dLbls><c:showVal val=\"{show_dlbl}\"/></c:dLbls><c:axId val=\"1\"/><c:axId val=\"2\"/></c:scatterChart>", xml_escape(&full_ref)),
        _ => format!("<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:barChart>"),
    };
    let axes = if chart.kind == "pie" || chart.kind == "doughnut" {
        String::new()
    } else {
        let grid = if chart.show_gridlines { "<c:majorGridlines/>" } else { "" };
        format!(
            "<c:catAx><c:axId val=\"1\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:crossAx val=\"2\"/></c:catAx><c:valAx><c:axId val=\"2\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/>{grid}<c:crossAx val=\"1\"/></c:valAx>"
        )
    };
    let legend = if chart.show_legend {
        "<c:legend><c:legendPos val=\"t\"/></c:legend>"
    } else {
        ""
    };
    let meta_json = serde_json::to_string(chart).unwrap_or_default();
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
<c:chart>\
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>\
<c:plotArea><c:layout/>{plot_body}{axes}</c:plotArea>\
{legend}\
</c:chart>\
<c:extLst><c:ext uri=\"{{BINDER-CHART-META-V1}}\"><binderChartMeta>{}</binderChartMeta></c:ext></c:extLst>\
</c:chartSpace>",
        xml_escape(&chart.title),
        xml_escape(&meta_json),
    );
    xml.into_bytes()
}

/// 生成工作表绘图部件 `xl/drawings/drawing_*.xml` 与对应 `.rels`。
fn build_ooxml_drawing_and_rels(
    sheet_stem: &str,
    charts: &[crate::doc::xlsx_styles::XlsxChartDef],
) -> (Vec<u8>, Vec<u8>) {
    let mut anchors = String::new();
    let mut rels = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">",
    );
    for (idx, ch) in charts.iter().enumerate() {
        let rid = format!("rId{}", idx + 1);
        let from_col = ((ch.x / 88.0).max(0.0) as u32).min(40);
        let from_row = ((ch.y / 24.0).max(0.0) as u32).min(200);
        let to_col = from_col + ((ch.width / 88.0).ceil().max(3.0) as u32);
        let to_row = from_row + ((ch.height / 24.0).ceil().max(8.0) as u32);
        anchors.push_str(&format!(
            "<xdr:twoCellAnchor><xdr:from><xdr:col>{from_col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{from_row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>\
<xdr:to><xdr:col>{to_col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{to_row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>\
<xdr:graphicFrame macro=\"\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{}\" name=\"{}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>\
<xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm>\
<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/chart\"><c:chart xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" r:id=\"{rid}\"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>",
            idx + 2,
            xml_escape(&ch.title)
        ));
        rels.push_str(&format!(
            "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart\" Target=\"../charts/chart_{sheet_stem}_{}.xml\"/>",
            idx + 1
        ));
    }
    rels.push_str("</Relationships>");
    let drawing = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><xdr:wsDr xmlns:xdr=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">{anchors}</xdr:wsDr>"
    );
    (drawing.into_bytes(), rels.into_bytes())
}

/// 从工作簿 ZIP 解析单个工作表关联的原生 OOXML 图表（兼容 Binder 扩展元数据与外部 Excel 生成的图表）。
fn parse_sheet_charts_from_archive(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    sheet_part_path: &str,
    sheet_xml: &[u8],
) -> Vec<crate::doc::xlsx_styles::XlsxChartDef> {
    let sheet_text = String::from_utf8_lossy(sheet_xml);
    // 查找 <drawing r:id="..."/>
    let mut drawing_rids: Vec<String> = Vec::new();
    let mut scan = sheet_text.as_ref();
    while let Some(pos) = scan.find("<drawing ") {
        let rest = &scan[pos..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..end];
        if let Some(rid_pos) = tag.find("r:id=\"") {
            let after = &tag[rid_pos + 6..];
            if let Some(q) = after.find('"') {
                drawing_rids.push(after[..q].to_string());
            }
        }
        scan = &rest[end + 1..];
    }
    if drawing_rids.is_empty() {
        return Vec::new();
    }
    let sheet_file = sheet_part_path.rsplit('/').next().unwrap_or("sheet1.xml");
    let sheet_rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");
    let Ok(sheet_rels_bytes) = read_zip_part(archive, &sheet_rels_path) else {
        return Vec::new();
    };
    let sheet_rels = parse_relationships_map(&sheet_rels_bytes);
    let mut out = Vec::new();
    for drid in drawing_rids {
        let Some(target) = sheet_rels.get(&drid) else { continue };
        let drawing_path = resolve_ooxml_relative_target("xl/worksheets", target);
        let drawing_file = drawing_path.rsplit('/').next().unwrap_or("drawing1.xml");
        let drawing_rels_path = format!("xl/drawings/_rels/{drawing_file}.rels");
        let Ok(drawing_rels_bytes) = read_zip_part(archive, &drawing_rels_path) else {
            continue;
        };
        let drawing_rels = parse_relationships_map(&drawing_rels_bytes);
        let mut chart_targets: Vec<(&String, &String)> = drawing_rels.iter().collect();
        chart_targets.sort_by(|a, b| a.0.cmp(b.0));
        for (idx, (_cid, ctarget)) in chart_targets.into_iter().enumerate() {
            if !ctarget.contains("chart") {
                continue;
            }
            let chart_path = resolve_ooxml_relative_target("xl/drawings", ctarget);
            let Ok(chart_bytes) = read_zip_part(archive, &chart_path) else {
                continue;
            };
            let chart_text = String::from_utf8_lossy(&chart_bytes);
            if let Some(start) = chart_text.find("<binderChartMeta>") {
                if let Some(end_rel) = chart_text[start..].find("</binderChartMeta>") {
                    let raw = &chart_text[start + "<binderChartMeta>".len()..start + end_rel];
                    let unescaped = raw
                        .replace("&quot;", "\"")
                        .replace("&amp;", "&")
                        .replace("&lt;", "<")
                        .replace("&gt;", ">");
                    if let Ok(def) =
                        serde_json::from_str::<crate::doc::xlsx_styles::XlsxChartDef>(&unescaped)
                    {
                        out.push(def);
                        continue;
                    }
                }
            }
            // 回退解析外部 Excel 原生图表（提取 kind / title / range_ref）
            let kind = if chart_text.contains("<c:barDir val=\"bar\"") {
                "hbar"
            } else if chart_text.contains("<c:lineChart") {
                "line"
            } else if chart_text.contains("<c:areaChart") {
                "area"
            } else if chart_text.contains("<c:doughnutChart") {
                "doughnut"
            } else if chart_text.contains("<c:pieChart") {
                "pie"
            } else if chart_text.contains("<c:scatterChart") {
                "scatter"
            } else {
                "bar"
            };
            let range_ref = chart_text
                .find("<c:f>")
                .and_then(|s| {
                    let after = &chart_text[s + 5..];
                    after.find("</c:f>").map(|e| {
                        let raw = after[..e].trim();
                        raw.rsplit('!').next().unwrap_or(raw).replace('$', "")
                    })
                })
                .unwrap_or_else(|| "A1:B5".to_string());
            let title = chart_text
                .find("<a:t>")
                .and_then(|s| {
                    let after = &chart_text[s + 5..];
                    after.find("</a:t>").map(|e| after[..e].trim().to_string())
                })
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| format!("图表 {}", idx + 1));
            out.push(crate::doc::xlsx_styles::XlsxChartDef {
                id: format!("chart-ooxml-{}-{}", sheet_file, idx + 1),
                kind: kind.to_string(),
                title,
                range_ref,
                x: 120.0 + (idx as f64) * 32.0,
                y: 64.0 + (idx as f64) * 32.0,
                width: 380.0,
                height: 240.0,
                show_legend: chart_text.contains("<c:legend"),
                show_data_labels: chart_text.contains("<c:showVal val=\"1\""),
                show_gridlines: chart_text.contains("Gridlines"),
                transpose: false,
                palette_idx: 0,
            });
        }
    }
    out
}

fn parse_relationships_map(xml: &[u8]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(true);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if local_name(e.name().as_ref()) == b"Relationship" {
                    let (mut id, mut target) = (None, None);
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"Id" => id = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"Target" => target = attr.unescape_value().ok().map(|v| v.into_owned()),
                            _ => {}
                        }
                    }
                    if let (Some(i), Some(t)) = (id, target) {
                        map.insert(i, t);
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    map
}

fn resolve_ooxml_relative_target(base_dir: &str, target: &str) -> String {
    let clean = target.trim_start_matches('/');
    if clean.starts_with("xl/") {
        return clean.to_string();
    }
    let mut parts: Vec<&str> = base_dir.split('/').collect();
    for seg in clean.split('/') {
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

fn patch_worksheet_drawing_ref(xml: &[u8], rid: Option<&str>) -> Vec<u8> {
    let mut text = String::from_utf8_lossy(xml).into_owned();
    // 移除先前由 Binder 写入的 rIdBinderDrawing 引用
    if let Some(pos) = text.find("<drawing r:id=\"rIdBinderDrawing\"/>") {
        text.replace_range(pos..pos + "<drawing r:id=\"rIdBinderDrawing\"/>".len(), "");
    }
    if let Some(r) = rid {
        // 确保根 <worksheet> 声明了 xmlns:r
        if !text.contains("xmlns:r=") {
            if let Some(ws_pos) = text.find("<worksheet ") {
                text.insert_str(
                    ws_pos + "<worksheet ".len(),
                    "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" ",
                );
            }
        }
        if let Some(pos) = text.rfind("</worksheet>") {
            text.insert_str(pos, &format!("<drawing r:id=\"{r}\"/>"));
        }
    }
    text.into_bytes()
}

/// 提取 `<c ...>` 起始标签内的 `r`、`s` 属性及是否包含复杂公式（shared/array）。
struct ParsedCellSpan {
    col: u32,
    style_attr: Option<String>,
    has_formula: bool,
    has_complex_formula: bool,
    has_cached_value: bool,
    raw: Vec<u8>,
}

/// 剥离单个公式单元格 `<c>...</c>` 中的 `<v>...</v>` 缓存，保留 `<f>` 与其余子节点。
fn strip_cached_value_from_formula_cell(cell_bytes: &[u8]) -> Option<Vec<u8>> {
    let mut reader = Reader::from_reader(cell_bytes);
    reader.trim_text(false);
    let mut depth = 0usize;
    let mut v_start: Option<usize> = None;
    let mut v_end: Option<usize> = None;

    loop {
        let pos_before = reader.buffer_position();
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                depth += 1;
                if depth == 2 && local_name(e.name().as_ref()) == b"v" {
                    v_start = Some(pos_before);
                }
            }
            Ok(Event::Empty(e)) => {
                if depth == 1 && local_name(e.name().as_ref()) == b"v" {
                    v_start = Some(pos_before);
                    v_end = Some(reader.buffer_position());
                    break;
                }
            }
            Ok(Event::End(e)) => {
                if depth == 2 && local_name(e.name().as_ref()) == b"v" && v_start.is_some() {
                    v_end = Some(reader.buffer_position());
                    break;
                }
                depth = depth.saturating_sub(1);
            }
            Ok(Event::Eof) => break,
            Err(_) => return None,
            _ => {}
        }
    }

    let (s, e) = (v_start?, v_end?);
    let mut out = Vec::with_capacity(cell_bytes.len() - (e - s));
    out.extend_from_slice(&cell_bytes[..s]);
    out.extend_from_slice(&cell_bytes[e..]);
    Some(out)
}

/// 解析单个 `<row ...>...</row>` 内部的 `<c>` 列表，返回 `(row_open_tag, row_close_tag, cells)`。
fn parse_row_cells(row_bytes: &[u8], row_0: u32) -> Result<(Vec<u8>, Vec<u8>, Vec<ParsedCellSpan>), IpcError> {
    let mut reader = Reader::from_reader(row_bytes);
    reader.trim_text(false);

    let mut row_open_end: Option<usize> = None;
    let mut row_close_start: Option<usize> = None;
    let mut depth = 0usize;
    let mut cells = Vec::new();
    let mut next_col: u32 = 0;

    let mut cur_start: Option<usize> = None;
    let mut cur_col: u32 = 0;
    let mut cur_style: Option<String> = None;
    let mut cur_has_formula = false;
    let mut cur_complex_formula = false;
    let mut cur_has_v = false;

    loop {
        let pos_before = reader.buffer_position();
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                depth += 1;
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if depth == 1 && lname == b"row" {
                    row_open_end = Some(reader.buffer_position());
                } else if depth == 2 && lname == b"c" {
                    cur_start = Some(pos_before);
                    cur_style = None;
                    cur_has_formula = false;
                    cur_complex_formula = false;
                    cur_has_v = false;
                    let mut parsed_col = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Some((_, c)) = parse_a1(&v) {
                                        parsed_col = Some(c);
                                    }
                                }
                            }
                            b"s" => {
                                cur_style = attr.unescape_value().ok().map(|v| v.into_owned());
                            }
                            _ => {}
                        }
                    }
                    cur_col = parsed_col.unwrap_or(next_col);
                    next_col = cur_col + 1;
                } else if depth == 3 && cur_start.is_some() {
                    if lname == b"f" {
                        cur_has_formula = true;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"t" {
                                if let Ok(v) = attr.unescape_value() {
                                    if matches!(v.as_ref(), "shared" | "array" | "dataTable") {
                                        cur_complex_formula = true;
                                    }
                                }
                            }
                        }
                    } else if lname == b"v" {
                        cur_has_v = true;
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if depth == 0 && lname == b"row" {
                    // 自闭合空行 `<row r="N"/>`
                    let mut open = row_bytes[..reader.buffer_position()].to_vec();
                    if open.ends_with(b"/>") {
                        open.truncate(open.len() - 2);
                        open.push(b'>');
                    }
                    return Ok((open, b"</row>".to_vec(), Vec::new()));
                } else if depth == 1 && lname == b"c" {
                    let mut style = None;
                    let mut parsed_col = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Some((_, c)) = parse_a1(&v) {
                                        parsed_col = Some(c);
                                    }
                                }
                            }
                            b"s" => style = attr.unescape_value().ok().map(|v| v.into_owned()),
                            _ => {}
                        }
                    }
                    let col = parsed_col.unwrap_or(next_col);
                    next_col = col + 1;
                    cells.push(ParsedCellSpan {
                        col,
                        style_attr: style,
                        has_formula: false,
                        has_complex_formula: false,
                        has_cached_value: false,
                        raw: row_bytes[pos_before..reader.buffer_position()].to_vec(),
                    });
                } else if depth == 2 && cur_start.is_some() {
                    if lname == b"f" {
                        cur_has_formula = true;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"t" {
                                if let Ok(v) = attr.unescape_value() {
                                    if matches!(v.as_ref(), "shared" | "array" | "dataTable") {
                                        cur_complex_formula = true;
                                    }
                                }
                            }
                        }
                    } else if lname == b"v" {
                        cur_has_v = true;
                    }
                }
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if depth == 2 && lname == b"c" {
                    if let Some(start) = cur_start.take() {
                        cells.push(ParsedCellSpan {
                            col: cur_col,
                            style_attr: cur_style.take(),
                            has_formula: cur_has_formula,
                            has_complex_formula: cur_complex_formula,
                            has_cached_value: cur_has_v,
                            raw: row_bytes[start..reader.buffer_position()].to_vec(),
                        });
                    }
                } else if depth == 1 && lname == b"row" {
                    row_close_start = Some(pos_before);
                }
                depth = depth.saturating_sub(1);
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("解析第 {} 行 XML 失败: {e}", row_0 + 1),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    let open = row_bytes[..row_open_end.unwrap_or(0)].to_vec();
    let close = row_bytes[row_close_start.unwrap_or(row_bytes.len())..].to_vec();
    Ok((open, close, cells))
}

/// 对单个工作表 XML 应用按行/列有序的字节级局部补丁，同时清理受影响公式 `<v>` 缓存。
/// 返回 `(patched_xml, invalidated_formula_cache_count)`。
fn patch_worksheet_xml(
    xml: &[u8],
    row_patches: &BTreeMap<u32, BTreeMap<u32, XlsxCellPatchOp>>,
) -> Result<(Vec<u8>, usize), IpcError> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);

    let mut sd_open_start: Option<usize> = None;
    let mut sd_open_end: Option<usize> = None;
    let mut sd_close_start: Option<usize> = None;
    let mut sd_close_end: Option<usize> = None;
    let mut sd_is_empty = false;
    let mut prefix = String::new();

    // 收集 `<sheetData>` 内部所有 `<row>` 的字节跨度与 0-based 行号
    struct RowSpan {
        row_0: u32,
        start: usize,
        end: usize,
    }
    let mut rows: Vec<RowSpan> = Vec::new();
    let mut in_sheet_data = false;
    let mut depth_in_sd = 0usize;
    let mut cur_row_start: Option<usize> = None;
    let mut cur_row_0: u32 = 0;
    let mut next_row_0: u32 = 0;

    loop {
        let pos_before = reader.buffer_position();
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let raw_name = e.name();
                let lname = local_name(raw_name.as_ref());
                if !in_sheet_data && lname == b"sheetData" {
                    in_sheet_data = true;
                    sd_open_start = Some(pos_before);
                    sd_open_end = Some(reader.buffer_position());
                    if let Some(colon) = raw_name.as_ref().iter().position(|&b| b == b':') {
                        prefix = String::from_utf8_lossy(&raw_name.as_ref()[..colon]).into_owned();
                    }
                } else if in_sheet_data {
                    depth_in_sd += 1;
                    if depth_in_sd == 1 && lname == b"row" {
                        cur_row_start = Some(pos_before);
                        let mut parsed_r = None;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"r" {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Ok(r1) = v.parse::<u32>() {
                                        parsed_r = Some(r1.saturating_sub(1));
                                    }
                                }
                            }
                        }
                        cur_row_0 = parsed_r.unwrap_or(next_row_0);
                        next_row_0 = cur_row_0 + 1;
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let raw_name = e.name();
                let lname = local_name(raw_name.as_ref());
                if !in_sheet_data && lname == b"sheetData" {
                    sd_is_empty = true;
                    sd_open_start = Some(pos_before);
                    sd_close_end = Some(reader.buffer_position());
                    if let Some(colon) = raw_name.as_ref().iter().position(|&b| b == b':') {
                        prefix = String::from_utf8_lossy(&raw_name.as_ref()[..colon]).into_owned();
                    }
                    break;
                } else if in_sheet_data && depth_in_sd == 0 && lname == b"row" {
                    let mut parsed_r = None;
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"r" {
                            if let Ok(v) = attr.unescape_value() {
                                if let Ok(r1) = v.parse::<u32>() {
                                    parsed_r = Some(r1.saturating_sub(1));
                                }
                            }
                        }
                    }
                    let r0 = parsed_r.unwrap_or(next_row_0);
                    next_row_0 = r0 + 1;
                    rows.push(RowSpan {
                        row_0: r0,
                        start: pos_before,
                        end: reader.buffer_position(),
                    });
                }
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                if in_sheet_data {
                    if depth_in_sd == 0 && lname == b"sheetData" {
                        sd_close_start = Some(pos_before);
                        sd_close_end = Some(reader.buffer_position());
                        break;
                    } else if depth_in_sd == 1 && lname == b"row" {
                        if let Some(rs) = cur_row_start.take() {
                            rows.push(RowSpan {
                                row_0: cur_row_0,
                                start: rs,
                                end: reader.buffer_position(),
                            });
                        }
                    }
                    depth_in_sd = depth_in_sd.saturating_sub(1);
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    &format!("扫描工作表 sheetData 失败: {e}"),
                    false,
                    false,
                ));
            }
            _ => {}
        }
    }

    let sd_tag = if prefix.is_empty() {
        "sheetData".to_string()
    } else {
        format!("{prefix}:sheetData")
    };
    let row_tag = if prefix.is_empty() {
        "row".to_string()
    } else {
        format!("{prefix}:row")
    };

    let emit_new_row = |out: &mut Vec<u8>, r0: u32, col_map: &BTreeMap<u32, XlsxCellPatchOp>| {
        let mut cell_xmls = Vec::new();
        for (&c0, action) in col_map {
            if let Some(cx) = serialize_cell_xml(&prefix, r0, c0, None, action) {
                cell_xmls.push(cx);
            }
        }
        if !cell_xmls.is_empty() {
            out.extend_from_slice(format!("<{row_tag} r=\"{}\">", r0 + 1).as_bytes());
            for cx in cell_xmls {
                out.extend_from_slice(cx.as_bytes());
            }
            out.extend_from_slice(format!("</{row_tag}>").as_bytes());
        }
    };

    let mut invalidated_caches = 0usize;

    if sd_is_empty {
        let start = sd_open_start.ok_or_else(|| {
            IpcError::new("DOC_XLSX_XML_INVALID", "工作表缺少 sheetData 节点", false, false)
        })?;
        let end = sd_close_end.unwrap_or(start);
        let mut out = Vec::with_capacity(xml.len() + 256);
        out.extend_from_slice(&xml[..start]);
        out.extend_from_slice(format!("<{sd_tag}>").as_bytes());
        for (&r0, col_map) in row_patches {
            emit_new_row(&mut out, r0, col_map);
        }
        out.extend_from_slice(format!("</{sd_tag}>").as_bytes());
        out.extend_from_slice(&xml[end..]);
        return Ok((out, 0));
    }

    let open_end = sd_open_end.ok_or_else(|| {
        IpcError::new("DOC_XLSX_XML_INVALID", "工作表缺少 sheetData 节点", false, false)
    })?;
    let close_start = sd_close_start.ok_or_else(|| {
        IpcError::new("DOC_XLSX_XML_INVALID", "工作表 sheetData 未正常闭合", false, false)
    })?;

    let mut out = Vec::with_capacity(xml.len() + 512);
    out.extend_from_slice(&xml[..open_end]);

    let mut patch_iter = row_patches.iter().peekable();
    let mut cursor = open_end;

    for rspan in &rows {
        // 先插入行号小于当前已有行的所有新增行
        while let Some(&(&patch_r0, col_map)) = patch_iter.peek() {
            if patch_r0 < rspan.row_0 {
                if cursor < rspan.start {
                    out.extend_from_slice(&xml[cursor..rspan.start]);
                    cursor = rspan.start;
                }
                emit_new_row(&mut out, patch_r0, col_map);
                patch_iter.next();
            } else {
                break;
            }
        }

        // 复制行间空白/文本
        if cursor < rspan.start {
            out.extend_from_slice(&xml[cursor..rspan.start]);
        }

        let row_bytes = &xml[rspan.start..rspan.end];
        let col_patches_opt = match patch_iter.peek() {
            Some(&(&patch_r0, col_map)) if patch_r0 == rspan.row_0 => {
                patch_iter.next();
                Some(col_map)
            }
            _ => None,
        };

        // 检查未修改行是否含带缓存的公式格（需要失效 `<v>`）
        let row_might_have_formula =
            row_bytes.windows(2).any(|w| w == b"<f") || row_bytes.windows(3).any(|w| w == b":f>") || row_bytes.windows(3).any(|w| w == b":f ");

        if col_patches_opt.is_none() && !row_might_have_formula {
            // 未触及且无公式缓存的行：100% 字节级原样拷贝
            out.extend_from_slice(row_bytes);
            cursor = rspan.end;
            continue;
        }

        let (row_open, row_close, existing_cells) = parse_row_cells(row_bytes, rspan.row_0)?;
        let empty_map = BTreeMap::new();
        let col_patches = col_patches_opt.unwrap_or(&empty_map);

        // 校验被改单元格是否是复杂共享/数组公式
        for ec in &existing_cells {
            if col_patches.contains_key(&ec.col) && ec.has_complex_formula {
                return Err(IpcError::new(
                    "DOC_XLSX_COMPLEX_FORMULA_UNSUPPORTED",
                    &format!(
                        "单元格 {} 包含共享/数组公式，W2 不支持直接覆写",
                        format_a1(rspan.row_0, ec.col)
                    ),
                    false,
                    false,
                ));
            }
        }

        // 若该行未被修改且不存在需要清理 `<v>` 的公式，仍可原样拷贝
        let needs_cache_strip = existing_cells
            .iter()
            .any(|ec| ec.has_formula && ec.has_cached_value && !col_patches.contains_key(&ec.col));
        if col_patches.is_empty() && !needs_cache_strip {
            out.extend_from_slice(row_bytes);
            cursor = rspan.end;
            continue;
        }

        out.extend_from_slice(&row_open);
        let mut cpatch_iter = col_patches.iter().peekable();
        for ec in existing_cells {
            while let Some(&(&pc, action)) = cpatch_iter.peek() {
                if pc < ec.col {
                    if let Some(cx) = serialize_cell_xml(&prefix, rspan.row_0, pc, None, action) {
                        out.extend_from_slice(cx.as_bytes());
                    }
                    cpatch_iter.next();
                } else {
                    break;
                }
            }
            if let Some(&(&pc, action)) = cpatch_iter.peek() {
                if pc == ec.col {
                    if let XlsxCellPatchOp::SetStyle { style_index } = action {
                        out.extend_from_slice(&replace_cell_style_attr(&ec.raw, *style_index));
                    } else if let Some(cx) = serialize_cell_xml(
                        &prefix,
                        rspan.row_0,
                        pc,
                        ec.style_attr.as_deref(),
                        action,
                    ) {
                        out.extend_from_slice(cx.as_bytes());
                    }
                    cpatch_iter.next();
                    continue;
                }
            }
            // 未改单元格：若有公式缓存则剥离 `<v>`，否则原样拷贝
            if ec.has_formula && ec.has_cached_value {
                if let Some(stripped) = strip_cached_value_from_formula_cell(&ec.raw) {
                    out.extend_from_slice(&stripped);
                    invalidated_caches += 1;
                } else {
                    out.extend_from_slice(&ec.raw);
                }
            } else {
                out.extend_from_slice(&ec.raw);
            }
        }
        // 追加该行尾部新增列
        for (&pc, action) in cpatch_iter {
            if let Some(cx) = serialize_cell_xml(&prefix, rspan.row_0, pc, None, action) {
                out.extend_from_slice(cx.as_bytes());
            }
        }
        out.extend_from_slice(&row_close);
        cursor = rspan.end;
    }

    // 复制尾部内容并插入行号大于所有已有行的新增行
    if cursor < close_start {
        out.extend_from_slice(&xml[cursor..close_start]);
    }
    for (&patch_r0, col_map) in patch_iter {
        emit_new_row(&mut out, patch_r0, col_map);
    }
    out.extend_from_slice(&xml[close_start..]);

    Ok((out, invalidated_caches))
}

/// 从 `[Content_Types].xml` 移除 `/xl/calcChain.xml` 的 Override 声明（避免 Excel 打开时报修复提示）。
fn remove_calc_chain_from_content_types(xml: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(xml);
    if !text.contains("calcChain.xml") {
        return xml.to_vec();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_ref();
    while let Some(idx) = rest.find("<Override") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx..];
        if let Some(end) = after.find("/>") {
            let elem = &after[..end + 2];
            if !elem.contains("calcChain.xml") {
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
    out.into_bytes()
}

/// 从 `xl/_rels/workbook.xml.rels` 移除指向 `calcChain.xml` 的 Relationship。
fn remove_calc_chain_from_rels(xml: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(xml);
    if !text.contains("calcChain.xml") {
        return xml.to_vec();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_ref();
    while let Some(idx) = rest.find("<Relationship") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx..];
        if let Some(end) = after.find("/>") {
            let elem = &after[..end + 2];
            if !elem.contains("calcChain.xml") {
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
    out.into_bytes()
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-304
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SourceXlsxBytesAndValidatedCellPatchBatch | out=PatchedXlsxBytesVerifiedByReadbackAndPatchReport | effect=none | does_not=modifyOriginalFileOrDropUnmodifiedParts
 */
/// 对标准 XLSX 原包应用类型化单元格补丁并执行写后回读校验（BR-DOC-DATA-004）。
/// 未触及 ZIP 部件逐字节 `raw_copy_file` 保留；写入后回读核验目标格，失败时返回明确错误。
pub fn apply_cell_patches_to_bytes(
    source_bytes: &[u8],
    patches: &[XlsxCellPatch],
) -> Result<(Vec<u8>, XlsxPatchReport), IpcError> {
    apply_workbook_edits_to_bytes(source_bytes, patches, &[], &HashMap::new(), &HashMap::new())
}

/// 对标准 XLSX 原包应用单元格补丁、新增样式（`xl/styles.xml` 增量追加）、合并区变更与布局覆写（列宽/行高/冻结窗格）并执行 ECMA-376 + 读回硬校验。
pub fn apply_workbook_edits_to_bytes(
    source_bytes: &[u8],
    patches: &[XlsxCellPatch],
    appended_styles: &[crate::doc::xlsx_styles::XlsxStyleDef],
    merge_overrides: &HashMap<String, Vec<XlsxMergeRange>>,
    layout_overrides: &HashMap<String, XlsxSheetLayoutOverride>,
) -> Result<(Vec<u8>, XlsxPatchReport), IpcError> {
    let has_layout_override = layout_overrides.values().any(|l| !l.is_empty());
    if patches.is_empty()
        && appended_styles.is_empty()
        && merge_overrides.is_empty()
        && !has_layout_override
    {
        return Err(IpcError::new(
            "DOC_XLSX_EMPTY_PATCH_BATCH",
            "补丁批次为空，无需写回",
            false,
            false,
        ));
    }

    let overview = inspect_workbook_bytes(source_bytes)?;
    let sheet_by_id: HashMap<&str, &XlsxSheetMeta> = overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.as_str(), s))
        .collect();

    // 按 part_path → row → col 分离内容补丁与纯样式补丁（避免同一次保存中 SetStyle 覆盖先前未落盘的 SetValue/SetFormula）
    let mut patches_by_part: HashMap<String, BTreeMap<u32, BTreeMap<u32, XlsxCellPatchOp>>> =
        HashMap::new();
    let mut style_patches_by_part: HashMap<String, BTreeMap<u32, BTreeMap<u32, XlsxCellPatchOp>>> =
        HashMap::new();
    let mut final_expected: HashMap<(String, u32, u32), XlsxCellPatchOp> = HashMap::new();

    for patch in patches {
        if patch.row >= MAX_XLSX_ROWS || patch.col >= MAX_XLSX_COLS {
            return Err(IpcError::new(
                "DOC_XLSX_COORD_OUT_OF_BOUNDS",
                &format!(
                    "单元格坐标越界: row={}, col={}",
                    patch.row, patch.col
                ),
                false,
                false,
            ));
        }
        if let XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(n),
        } = &patch.action
        {
            if !n.is_finite() {
                return Err(IpcError::new(
                    "DOC_XLSX_NON_FINITE_NUMBER",
                    "单元格数值必须为有限实数（禁止 NaN/Infinity）",
                    false,
                    false,
                ));
            }
        }
        if let XlsxCellPatchOp::SetFormula { formula } = &patch.action {
            let trimmed = formula.trim().strip_prefix('=').unwrap_or(formula.trim());
            if trimmed.is_empty() {
                return Err(IpcError::new(
                    "DOC_XLSX_EMPTY_FORMULA",
                    "公式内容不能为空",
                    false,
                    false,
                ));
            }
        }

        let meta = sheet_by_id.get(patch.sheet_id.as_str()).ok_or_else(|| {
            IpcError::new(
                "DOC_XLSX_SHEET_NOT_FOUND",
                &format!("未找到 sheetId={} 的工作表", patch.sheet_id),
                false,
                false,
            )
        })?;
        if meta.protected {
            return Err(IpcError::new(
                "DOC_XLSX_SHEET_PROTECTED",
                &format!("工作表「{}」处于保护状态，拒绝写入", meta.name),
                false,
                false,
            ));
        }
        if !matches!(patch.action, XlsxCellPatchOp::SetStyle { .. }) {
            let active_merges = merge_overrides
                .get(&meta.part_path)
                .map(|v| v.as_slice())
                .unwrap_or(meta.merges.as_slice());
            if let Some(m) = active_merges
                .iter()
                .find(|m| m.contains_non_anchor(patch.row, patch.col))
            {
                return Err(IpcError::new(
                    "DOC_XLSX_MERGE_NON_ANCHOR",
                    &format!(
                        "单元格 {} 位于合并区域 {} 的非锚格，不能直接写入",
                        format_a1(patch.row, patch.col),
                        m.ref_a1
                    ),
                    false,
                    false,
                ));
            }
        }

        if matches!(patch.action, XlsxCellPatchOp::SetStyle { .. }) {
            style_patches_by_part
                .entry(meta.part_path.clone())
                .or_default()
                .entry(patch.row)
                .or_default()
                .insert(patch.col, patch.action.clone());
            final_expected
                .entry((patch.sheet_id.clone(), patch.row, patch.col))
                .or_insert_with(|| patch.action.clone());
        } else {
            patches_by_part
                .entry(meta.part_path.clone())
                .or_default()
                .entry(patch.row)
                .or_default()
                .insert(patch.col, patch.action.clone());
            final_expected.insert(
                (patch.sheet_id.clone(), patch.row, patch.col),
                patch.action.clone(),
            );
        }
    }

    let mut archive = open_and_validate_zip(source_bytes)?;
    let has_calc_chain = archive.by_name("xl/calcChain.xml").is_ok();

    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len()));
    let mut touched_parts = Vec::new();
    let mut total_invalidated_caches = 0usize;

    // 预构建本次保存需要写入/替换的原生 OOXML 图表与绘图部件（xl/charts/*, xl/drawings/*, xl/worksheets/_rels/*）
    let mut extra_zip_parts: HashMap<String, Vec<u8>> = HashMap::new();
    let mut skip_zip_prefixes: Vec<String> = Vec::new();
    let mut skip_exact_parts: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut content_type_overrides: Vec<(String, &'static str)> = Vec::new();
    let mut sheet_drawing_rids: HashMap<String, Option<String>> = HashMap::new();

    for sheet_meta in &overview.sheets {
        if let Some(lo) = layout_overrides.get(&sheet_meta.part_path) {
            if let Some(ref charts) = lo.charts {
                let sheet_file = sheet_meta
                    .part_path
                    .rsplit('/')
                    .next()
                    .unwrap_or("sheet1.xml");
                let sheet_stem = sheet_file.strip_suffix(".xml").unwrap_or("sheet1");
                let drawing_path = format!("xl/drawings/drawing_{sheet_stem}.xml");
                let drawing_rels_path = format!("xl/drawings/_rels/drawing_{sheet_stem}.xml.rels");
                let sheet_rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");

                skip_exact_parts.insert(drawing_path.clone());
                skip_exact_parts.insert(drawing_rels_path.clone());
                skip_exact_parts.insert(sheet_rels_path.clone());
                skip_zip_prefixes.push(format!("xl/charts/chart_{sheet_stem}_"));

                if charts.is_empty() {
                    sheet_drawing_rids.insert(sheet_meta.part_path.clone(), None);
                    // 仅剥离 rIdBinderDrawing，保留同一工作表中原有的超链接/批注等其他关系
                    if let Ok(existing_bytes) = read_zip_part(&mut archive, &sheet_rels_path) {
                        let mut old = String::from_utf8_lossy(&existing_bytes).into_owned();
                        if let Some(pos) = old.find("<Relationship Id=\"rIdBinderDrawing\"") {
                            if let Some(end_rel) = old[pos..].find("/>") {
                                old.replace_range(pos..pos + end_rel + 2, "");
                            }
                        }
                        if old.contains("<Relationship ") {
                            extra_zip_parts.insert(sheet_rels_path, old.into_bytes());
                        }
                    }
                } else {
                    sheet_drawing_rids.insert(
                        sheet_meta.part_path.clone(),
                        Some("rIdBinderDrawing".to_string()),
                    );
                    let (drawing_xml, drawing_rels_xml) =
                        build_ooxml_drawing_and_rels(sheet_stem, charts);
                    extra_zip_parts.insert(drawing_path.clone(), drawing_xml);
                    extra_zip_parts.insert(drawing_rels_path.clone(), drawing_rels_xml);
                    content_type_overrides.push((
                        format!("/{drawing_path}"),
                        "application/vnd.openxmlformats-officedocument.drawing+xml",
                    ));
                    for (idx, ch) in charts.iter().enumerate() {
                        let chart_path = format!("xl/charts/chart_{sheet_stem}_{}.xml", idx + 1);
                        extra_zip_parts
                            .insert(chart_path.clone(), build_ooxml_chart_xml(ch, &sheet_meta.name));
                        content_type_overrides.push((
                            format!("/{chart_path}"),
                            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
                        ));
                    }
                    // 合并已有 sheetN.xml.rels 或新建，挂接 rIdBinderDrawing
                    let existing_rels = read_zip_part(&mut archive, &sheet_rels_path)
                        .ok()
                        .map(|b| String::from_utf8_lossy(&b).into_owned());
                    let rel_tag = format!(
                        "<Relationship Id=\"rIdBinderDrawing\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing\" Target=\"../drawings/drawing_{sheet_stem}.xml\"/>"
                    );
                    let merged_rels = if let Some(mut old) = existing_rels {
                        if let Some(pos) = old.find("<Relationship Id=\"rIdBinderDrawing\"") {
                            if let Some(end_rel) = old[pos..].find("/>") {
                                old.replace_range(pos..pos + end_rel + 2, "");
                            }
                        }
                        if let Some(end_pos) = old.rfind("</Relationships>") {
                            old.insert_str(end_pos, &rel_tag);
                            old
                        } else {
                            format!(
                                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rel_tag}</Relationships>"
                            )
                        }
                    } else {
                        format!(
                            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rel_tag}</Relationships>"
                        )
                    };
                    extra_zip_parts.insert(sheet_rels_path, merged_rels.into_bytes());
                }
            }
        }
    }

    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_INVALID_ARCHIVE",
                    &format!("读取原包条目失败: {e}"),
                    false,
                    false,
                )
            })?;
            let name = entry.name().to_string();

            if has_calc_chain && name == "xl/calcChain.xml" {
                touched_parts.push(name);
                continue;
            }
            if skip_exact_parts.contains(&name)
                || skip_zip_prefixes.iter().any(|p| name.starts_with(p))
            {
                touched_parts.push(name);
                continue;
            }

            let sheet_layout = layout_overrides.get(&name).filter(|l| !l.is_empty());
            if patches_by_part.contains_key(&name)
                || style_patches_by_part.contains_key(&name)
                || merge_overrides.contains_key(&name)
                || sheet_layout.is_some()
            {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = Vec::with_capacity(entry.size() as usize);
                entry.read_to_end(&mut xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取工作表 {name} 失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let mut patched_xml = if let Some(row_map) = patches_by_part.get(&name) {
                    let (px, inv) = patch_worksheet_xml(&xml, row_map)?;
                    total_invalidated_caches += inv;
                    px
                } else {
                    xml
                };
                if let Some(style_row_map) = style_patches_by_part.get(&name) {
                    let (px, inv) = patch_worksheet_xml(&patched_xml, style_row_map)?;
                    total_invalidated_caches += inv;
                    patched_xml = px;
                }
                if let Some(merges) = merge_overrides.get(&name) {
                    patched_xml = patch_worksheet_merge_cells(&patched_xml, merges);
                }
                if let Some(lo) = sheet_layout {
                    if !lo.col_widths.is_empty() || lo.hidden_cols.is_some() {
                        patched_xml = patch_worksheet_cols_with_hidden(
                            &patched_xml,
                            &lo.col_widths,
                            lo.hidden_cols.as_deref(),
                        );
                    }
                    if !lo.row_heights.is_empty() {
                        patched_xml = patch_worksheet_row_heights(&patched_xml, &lo.row_heights);
                    }
                    if let Some(ref hr) = lo.hidden_rows {
                        patched_xml = patch_worksheet_hidden_rows(&patched_xml, hr);
                    }
                    if lo.freeze_row.is_some() || lo.freeze_col.is_some() {
                        let (cur_fr, cur_fc) =
                            crate::doc::xlsx_styles::parse_sheet_freeze_panes(&patched_xml);
                        let fr = lo.freeze_row.unwrap_or(cur_fr);
                        let fc = lo.freeze_col.unwrap_or(cur_fc);
                        patched_xml = patch_worksheet_freeze_panes(&patched_xml, fr, fc);
                    }
                    if let Some(ref tc) = lo.tab_color {
                        patched_xml = patch_worksheet_tab_color(&patched_xml, tc.as_deref());
                    }
                    if let Some(ref af) = lo.auto_filter_ref {
                        patched_xml = patch_worksheet_auto_filter(&patched_xml, af.as_deref());
                    }
                    if let Some(ref dvs) = lo.data_validations {
                        patched_xml = patch_worksheet_data_validations(&patched_xml, dvs);
                    }
                    if let Some(ref cfs) = lo.conditional_formats {
                        patched_xml = patch_worksheet_conditional_formats(&patched_xml, cfs);
                    }
                    if let Some(rid_opt) = sheet_drawing_rids.get(&name) {
                        patched_xml = patch_worksheet_drawing_ref(&patched_xml, rid_opt.as_deref());
                    }
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入工作表 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&patched_xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入工作表 {name} 内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
                touched_parts.push(name);
            } else if !appended_styles.is_empty() && name == "xl/styles.xml" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = Vec::with_capacity(entry.size() as usize);
                entry.read_to_end(&mut xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取 {name} 失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let updated_styles = crate::doc::xlsx_styles::append_styles_to_styles_xml(
                    Some(&xml),
                    appended_styles,
                )?;
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&updated_styles).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
                touched_parts.push(name);
            } else if (has_calc_chain || !content_type_overrides.is_empty())
                && name == "[Content_Types].xml"
            {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = Vec::with_capacity(entry.size() as usize);
                entry.read_to_end(&mut xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取 {name} 失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let mut cleaned = if has_calc_chain {
                    remove_calc_chain_from_content_types(&xml)
                } else {
                    xml
                };
                if !content_type_overrides.is_empty() {
                    let mut ct_text = String::from_utf8_lossy(&cleaned).into_owned();
                    for (part_name, ctype) in &content_type_overrides {
                        let needle = format!("PartName=\"{part_name}\"");
                        if !ct_text.contains(&needle) {
                            if let Some(end_pos) = ct_text.rfind("</Types>") {
                                ct_text.insert_str(
                                    end_pos,
                                    &format!(
                                        "<Override PartName=\"{}\" ContentType=\"{}\"/>",
                                        xml_escape(part_name),
                                        ctype
                                    ),
                                );
                            }
                        }
                    }
                    cleaned = ct_text.into_bytes();
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&cleaned).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
                touched_parts.push(name);
            } else if has_calc_chain && name == "xl/_rels/workbook.xml.rels" {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = Vec::with_capacity(entry.size() as usize);
                entry.read_to_end(&mut xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取 {name} 失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let cleaned = remove_calc_chain_from_rels(&xml);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&cleaned).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
                touched_parts.push(name);
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("透传未修改部件 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
            }
        }
        // 写入新生成的原生 OOXML 图表、绘图与关系部件
        let extra_opts = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut extra_keys: Vec<String> = extra_zip_parts.keys().cloned().collect();
        extra_keys.sort();
        for part_name in extra_keys {
            if let Some(bytes) = extra_zip_parts.get(&part_name) {
                writer.start_file(&part_name, extra_opts).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入扩展部件 {part_name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(bytes).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入扩展部件 {part_name} 内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
                touched_parts.push(part_name);
            }
        }
        writer.finish().map_err(|e| {
            IpcError::new(
                "DOC_XLSX_WRITE_FAILED",
                &format!("封装输出工作簿 ZIP 失败: {e}"),
                true,
                false,
            )
        })?;
    }

    let out_bytes = out_buf.into_inner();

    // ECMA-376 包结构硬校验（BR-DOC-DATA-004：ZIP 完整性 + 核心部件 + XML 良构 + .rels 闭环）
    crate::doc::xlsx_validator::validate_xlsx_bytes(&out_bytes)?;

    // 写后回读校验（BR-DOC-DATA-004 硬门：校验结构与所有被改单元格）
    let verify_overview = inspect_workbook_bytes(&out_bytes)?;
    if verify_overview.sheets.len() != overview.sheets.len() {
        return Err(IpcError::new(
            "DOC_XLSX_READBACK_MISMATCH",
            "写后回读工作表数量与原包不一致",
            false,
            false,
        ));
    }
    // 校验合并区总数（若无显式 merge_overrides 则必须与原包一致）
    let expected_merges: usize = overview
        .sheets
        .iter()
        .map(|s| {
            merge_overrides
                .get(&s.part_path)
                .map(|m| m.len())
                .unwrap_or(s.merges.len())
        })
        .sum();
    let new_merges: usize = verify_overview.sheets.iter().map(|s| s.merges.len()).sum();
    if expected_merges != new_merges {
        return Err(IpcError::new(
            "DOC_XLSX_READBACK_MISMATCH",
            &format!("写后回读合并区数量变化: 预期 {expected_merges} → 现 {new_merges}"),
            false,
            false,
        ));
    }

    // 逐表抽检/核验全部被改单元格
    let touched_sheets: HashSet<&str> = final_expected
        .keys()
        .map(|(sid, _, _)| sid.as_str())
        .collect();
    for sid in touched_sheets {
        let mut min_r = u32::MAX;
        let mut max_r = 0u32;
        let mut min_c = u32::MAX;
        let mut max_c = 0u32;
        let mut count_in_sheet = 0usize;
        for ((s, r, c), _) in &final_expected {
            if s == sid {
                min_r = min_r.min(*r);
                max_r = max_r.max(*r);
                min_c = min_c.min(*c);
                max_c = max_c.max(*c);
                count_in_sheet += 1;
            }
        }
        let readback = read_range_from_bytes(
            &out_bytes,
            sid,
            min_r,
            max_r,
            min_c,
            max_c,
            count_in_sheet.max(10_000) * 4,
        )?;
        let cell_map: HashMap<(u32, u32), &XlsxCell> = readback
            .cells
            .iter()
            .map(|c| ((c.row, c.col), c))
            .collect();
        for ((s, r, c), expected_op) in &final_expected {
            if s != sid {
                continue;
            }
            let got = cell_map.get(&(*r, *c)).copied();
            match expected_op {
                XlsxCellPatchOp::Clear
                | XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Empty,
                } => {
                    if let Some(cell) = got {
                        if !matches!(cell.value, XlsxCellValue::Empty) || cell.formula.is_some() {
                            return Err(IpcError::new(
                                "DOC_XLSX_READBACK_MISMATCH",
                                &format!("单元格 {} 清空后回读非空", format_a1(*r, *c)),
                                false,
                                false,
                            ));
                        }
                    }
                }
                XlsxCellPatchOp::SetValue { value } => {
                    let ok = got.map(|cell| &cell.value == value && cell.formula.is_none()).unwrap_or(false);
                    if !ok {
                        return Err(IpcError::new(
                            "DOC_XLSX_READBACK_MISMATCH",
                            &format!("单元格 {} 写后回读值不匹配", format_a1(*r, *c)),
                            false,
                            false,
                        ));
                    }
                }
                XlsxCellPatchOp::SetFormula { formula } => {
                    let norm = formula.trim().strip_prefix('=').unwrap_or(formula.trim());
                    let ok = got
                        .and_then(|cell| cell.formula.as_deref())
                        .map(|f| f == norm)
                        .unwrap_or(false);
                    if !ok {
                        return Err(IpcError::new(
                            "DOC_XLSX_READBACK_MISMATCH",
                            &format!("单元格 {} 写后回读公式不匹配", format_a1(*r, *c)),
                            false,
                            false,
                        ));
                    }
                }
                XlsxCellPatchOp::SetStyle { style_index } => {
                    let ok = got
                        .and_then(|cell| cell.style_index)
                        .map(|s| s == *style_index)
                        .unwrap_or(false);
                    if !ok {
                        return Err(IpcError::new(
                            "DOC_XLSX_READBACK_MISMATCH",
                            &format!("单元格 {} 写后回读样式索引不匹配", format_a1(*r, *c)),
                            false,
                            false,
                        ));
                    }
                }
            }
        }
    }

    let report = XlsxPatchReport {
        patched_cells: final_expected.len(),
        invalidated_formula_caches: total_invalidated_caches,
        touched_parts,
        new_sha256: verify_overview.sha256,
    };

    Ok((out_bytes, report))
}

fn validate_sheet_name(raw: &str, existing: &[XlsxSheetMeta], ignore_id: Option<&str>) -> Result<String, IpcError> {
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

const BLANK_WORKSHEET_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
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

/// 复制指定 `source_sheet_id` 的工作表为新工作表 `new_name`（完整复制单元格、样式索引、合并区、冻结窗格与布局），并执行 ECMA-376 硬校验。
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
    let cleaned_xml = String::from_utf8_lossy(&src_xml)
        .replace(" tabSelected=\"1\"", "")
        .into_bytes();
    add_sheet_xml_to_bytes(source_bytes, new_name, &cleaned_xml)
}

fn add_sheet_xml_to_bytes(
    source_bytes: &[u8],
    sheet_name: &str,
    worksheet_xml: &[u8],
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
                let rel_tag = format!(
                    "<Relationship Id=\"{new_rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"{rel_target}\"/>"
                );
                if let Some(pos) = xml.rfind("</Relationships>") {
                    xml.insert_str(pos, &rel_tag);
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 失败: {e}"), true, false)
                })?;
                writer.write_all(xml.as_bytes()).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 workbook.xml.rels 内容失败: {e}"), true, false)
                })?;
            } else if name == "[Content_Types].xml" {
                let mut xml = String::new();
                entry.read_to_string(&mut xml).map_err(|e| {
                    IpcError::new("DOC_XLSX_INVALID_ARCHIVE", &format!("读取 [Content_Types].xml 失败: {e}"), false, false)
                })?;
                let ov_tag = format!(
                    "<Override PartName=\"/{new_part_path}\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
                );
                if let Some(pos) = xml.rfind("</Types>") {
                    xml.insert_str(pos, &ov_tag);
                }
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new("DOC_XLSX_WRITE_FAILED", &format!("写入 [Content_Types].xml 失败: {e}"), true, false)
                })?;
                writer.write_all(xml.as_bytes()).map_err(|e| {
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
    let target = overview
        .sheets
        .iter()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    let target_part = target.part_path.clone();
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
            if name == target_part {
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
                let mut out = String::with_capacity(xml.len());
                let mut rest = xml.as_str();
                while let Some(idx) = rest.find("<Relationship") {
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
                let mut out = String::with_capacity(xml.len());
                let mut rest = xml.as_str();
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixture_path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../GenOffice-工具栏与状态栏对照表-2026-11-10.xlsx")
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn blank_xlsx_roundtrip_typed_values_formulas_and_clear() {
        let blank = create_blank_xlsx_bytes(Some("报价单")).unwrap();
        let overview = inspect_workbook_bytes(&blank).unwrap();
        assert_eq!(overview.sheets.len(), 1);
        assert_eq!(overview.sheets[0].sheet_id, "1");
        assert_eq!(overview.sheets[0].name, "报价单");

        let patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("00123".into()),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(3.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 2,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.5),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=B1*C1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Bool(true),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("=NOT_A_FORMULA".into()),
                },
            },
        ];

        let (patched, report) = apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        assert_eq!(report.patched_cells, 6);

        let range = read_range_from_bytes(&patched, "1", 0, 5, 0, 5, 100).unwrap();
        let by_addr: HashMap<&str, &XlsxCell> = range
            .cells
            .iter()
            .map(|c| (c.address.as_str(), c))
            .collect();
        assert_eq!(by_addr["A1"].value, XlsxCellValue::Text("00123".into()));
        assert_eq!(by_addr["B1"].value, XlsxCellValue::Number(3.0));
        assert_eq!(by_addr["C1"].value, XlsxCellValue::Number(10.5));
        assert_eq!(by_addr["D1"].formula.as_deref(), Some("B1*C1"));
        assert_eq!(by_addr["D1"].cache_state, Some(FormulaCacheState::NeedsRecalc));
        assert_eq!(by_addr["A2"].value, XlsxCellValue::Bool(true));
        assert_eq!(
            by_addr["B2"].value,
            XlsxCellValue::Text("=NOT_A_FORMULA".into())
        );
        assert!(by_addr["B2"].formula.is_none());

        // 清空 A1 后应读取不到 A1
        let (cleared, _) = apply_cell_patches_to_bytes(
            &patched,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::Clear,
            }],
        )
        .unwrap();
        let range2 = read_range_from_bytes(&cleared, "1", 0, 5, 0, 5, 100).unwrap();
        assert!(!range2.cells.iter().any(|c| c.address == "A1"));

        // 也可被现有 calamine 只读预览路径重读
        let tmp = std::env::temp_dir().join(format!("binder-w2-blank-{}.xlsx", uuid::Uuid::new_v4()));
        std::fs::write(&tmp, &patched).unwrap();
        let (sheets, truncated) = crate::doc::table_preview::xlsx_to_sheets(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert!(!truncated);
        assert_eq!(sheets.len(), 1);
        assert_eq!(sheets[0].name, "报价单");
        assert_eq!(sheets[0].rows[0][0], "00123");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn real_three_sheet_fixture_preserves_266_merges_styles_and_unmodified_parts() {
        let path = fixture_path();
        if !path.exists() {
            panic!("对照样本不存在: {}", path.display());
        }
        let orig_bytes = std::fs::read(&path).unwrap();
        let orig_overview = inspect_workbook_bytes(&orig_bytes).unwrap();
        assert_eq!(orig_overview.sheets.len(), 3);
        let merge_counts: Vec<usize> = orig_overview.sheets.iter().map(|s| s.merges.len()).collect();
        assert_eq!(merge_counts, vec![55, 60, 151]);

        let first_sheet_id = orig_overview.sheets[0].sheet_id.clone();
        // 读取原 E3 的样式索引（0-based row=2, col=4）
        let before = read_range_from_bytes(&orig_bytes, &first_sheet_id, 2, 2, 4, 4, 10).unwrap();
        let orig_style = before.cells[0].style_index;
        assert!(orig_style.is_some(), "样本 E3 应带有样式索引");

        let (patched_bytes, report) = apply_cell_patches_to_bytes(
            &orig_bytes,
            &[XlsxCellPatch {
                sheet_id: first_sheet_id.clone(),
                row: 2,
                col: 4,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("W2 <单元格> & 保真校验".into()),
                },
            }],
        )
        .unwrap();
        assert_eq!(report.patched_cells, 1);

        // 验证 E3 值更新且样式索引保留
        let after = read_range_from_bytes(&patched_bytes, &first_sheet_id, 2, 2, 4, 4, 10).unwrap();
        assert_eq!(
            after.cells[0].value,
            XlsxCellValue::Text("W2 <单元格> & 保真校验".into())
        );
        assert_eq!(after.cells[0].style_index, orig_style);

        // 验证 15 个未触及部件逐字节一致
        let mut a1 = ZipArchive::new(Cursor::new(orig_bytes.as_slice())).unwrap();
        let mut a2 = ZipArchive::new(Cursor::new(patched_bytes.as_slice())).unwrap();
        assert_eq!(a1.len(), a2.len());
        let mut identical_parts = 0usize;
        for i in 0..a1.len() {
            let mut e1 = a1.by_index(i).unwrap();
            let mut e2 = a2.by_index(i).unwrap();
            assert_eq!(e1.name(), e2.name());
            if e1.name() != orig_overview.sheets[0].part_path {
                let mut b1 = Vec::new();
                let mut b2 = Vec::new();
                e1.read_to_end(&mut b1).unwrap();
                e2.read_to_end(&mut b2).unwrap();
                assert_eq!(b1, b2, "未触及部件 {} 必须逐字节相同", e1.name());
                identical_parts += 1;
            }
        }
        assert_eq!(identical_parts, a1.len() - 1);

        // 验证合并区非锚格写入被明确拒绝
        let first_merge = &orig_overview.sheets[0].merges[0];
        let (non_anchor_r, non_anchor_c) = if first_merge.end_col > first_merge.start_col {
            (first_merge.start_row, first_merge.start_col + 1)
        } else {
            (first_merge.start_row + 1, first_merge.start_col)
        };
        let err = apply_cell_patches_to_bytes(
            &orig_bytes,
            &[XlsxCellPatch {
                sheet_id: first_sheet_id,
                row: non_anchor_r,
                col: non_anchor_c,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("forbidden".into()),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(err.code, "DOC_XLSX_MERGE_NON_ANCHOR");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn invalidates_stale_formula_cache_and_rejects_protected_or_non_finite() {
        // 构造含公式缓存 `<v>20</v>` 的最小包
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let opts = FileOptions::default();
            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>
</Types>"#,
            )
            .unwrap();
            zip.start_file("_rels/.rels", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
            )
            .unwrap();
            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="销售" sheetId="1" r:id="rId1"/></sheets>
</workbook>"#
                    .as_bytes(),
            )
            .unwrap();
            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/>
</Relationships>"#,
            )
            .unwrap();
            zip.start_file("xl/calcChain.xml", opts).unwrap();
            zip.write_all(br#"<?xml version="1.0" encoding="UTF-8"?><calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="C1" i="1"/></calcChain>"#).unwrap();
            zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1"><v>2</v></c>
      <c r="B1"><v>10</v></c>
      <c r="C1"><f>A1*B1</f><v>20</v></c>
    </row>
  </sheetData>
</worksheet>"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        let src = buf.into_inner();

        // 修改 A1 = 3 后，C1 的陈旧缓存 `<v>20</v>` 必须失效且 calcChain 移除
        let (out, report) = apply_cell_patches_to_bytes(
            &src,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(3.0),
                },
            }],
        )
        .unwrap();
        assert_eq!(report.invalidated_formula_caches, 1);

        let rg = read_range_from_bytes(&out, "1", 0, 0, 0, 2, 10).unwrap();
        let c1 = rg.cells.iter().find(|c| c.address == "C1").unwrap();
        assert_eq!(c1.formula.as_deref(), Some("A1*B1"));
        assert_eq!(c1.value, XlsxCellValue::Empty);
        assert_eq!(c1.cache_state, Some(FormulaCacheState::NeedsRecalc));

        let mut out_zip = ZipArchive::new(Cursor::new(out.as_slice())).unwrap();
        assert!(out_zip.by_name("xl/calcChain.xml").is_err());

        // 非有限数值拒绝
        let err = apply_cell_patches_to_bytes(
            &src,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(f64::NAN),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(err.code, "DOC_XLSX_NON_FINITE_NUMBER");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn w6_benchmark_10k_cells_and_fault_injection() {
        use std::time::Instant;

        // 1. 故障注入：损坏 ZIP、OLE2 加密头、数字签名包、受保护表、共享公式
        let bad_zip = inspect_workbook_bytes(b"not-a-zip").unwrap_err();
        assert_eq!(bad_zip.code, "DOC_XLSX_INVALID_ARCHIVE");

        let ole2 = inspect_workbook_bytes(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0, 0]).unwrap_err();
        assert_eq!(ole2.code, "DOC_XLSX_ENCRYPTED_OR_LEGACY");

        // 构造带 _xmlsignatures/ 的签名包
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let mut signed_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut signed_buf);
            for i in 0..src.len() {
                zw.raw_copy_file(src.by_index(i).unwrap()).unwrap();
            }
            zw.start_file("_xmlsignatures/sig1.xml", FileOptions::default()).unwrap();
            zw.write_all(b"<Signature/>").unwrap();
            zw.finish().unwrap();
        }
        let signed_err = inspect_workbook_bytes(&signed_buf.into_inner()).unwrap_err();
        assert_eq!(signed_err.code, "DOC_XLSX_SIGNED_UNSUPPORTED");

        // 构造含 <sheetProtection/> 与共享公式的测试包
        let mut prot_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut prot_buf);
            for i in 0..src.len() {
                let e = src.by_index(i).unwrap();
                if e.name() == "xl/worksheets/sheet1.xml" {
                    zw.start_file("xl/worksheets/sheet1.xml", FileOptions::default()).unwrap();
                    zw.write_all(br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><sheetProtection sheet="1"/></worksheet>"#).unwrap();
                } else {
                    zw.raw_copy_file(e).unwrap();
                }
            }
            zw.finish().unwrap();
        }
        let prot_err = apply_cell_patches_to_bytes(
            &prot_buf.into_inner(),
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(2.0),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(prot_err.code, "DOC_XLSX_SHEET_PROTECTED");

        let mut shared_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut shared_buf);
            for i in 0..src.len() {
                let e = src.by_index(i).unwrap();
                if e.name() == "xl/worksheets/sheet1.xml" {
                    zw.start_file("xl/worksheets/sheet1.xml", FileOptions::default()).unwrap();
                    zw.write_all(br#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><f t="shared" ref="A1:A5" si="0">B1*2</f><v>4</v></c></row></sheetData></worksheet>"#).unwrap();
                } else {
                    zw.raw_copy_file(e).unwrap();
                }
            }
            zw.finish().unwrap();
        }
        let shared_err = apply_cell_patches_to_bytes(
            &shared_buf.into_inner(),
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(9.0),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(shared_err.code, "DOC_XLSX_COMPLEX_FORMULA_UNSUPPORTED");

        // 2. 10,000 单元格（500 行 × 20 列，含 500 个公式）性能基准
        let mut init_patches = Vec::with_capacity(10_000);
        for r in 0..500u32 {
            init_patches.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row: r,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("{:05}", r + 1)),
                },
            });
            init_patches.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row: r,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((r + 1) as f64),
                },
            });
            init_patches.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row: r,
                col: 2,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            });
            init_patches.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row: r,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: format!("=B{}*C{}", r + 1, r + 1),
                },
            });
            for c in 4..20u32 {
                init_patches.push(XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: r,
                    col: c,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number((r * 20 + c) as f64),
                    },
                });
            }
        }
        let t_build = Instant::now();
        let (big_bytes, _) = apply_cell_patches_to_bytes(&blank, &init_patches).unwrap();
        let build_ms = t_build.elapsed().as_millis();

        let t_open = Instant::now();
        let ov = inspect_workbook_bytes(&big_bytes).unwrap();
        let open_ms = t_open.elapsed().as_millis();
        assert_eq!(ov.sheets[0].row_count, 500);
        assert_eq!(ov.sheets[0].col_count, 20);

        let t_read = Instant::now();
        let rg = read_range_from_bytes(&big_bytes, "1", 0, 199, 0, 19, 10_000).unwrap();
        let read_ms = t_read.elapsed().as_millis();
        assert_eq!(rg.cells.len(), 4000);

        let t_eval = Instant::now();
        let mut cell_map: HashMap<(u32, u32), XlsxCell> =
            rg.cells.into_iter().map(|c| ((c.row, c.col), c)).collect();
        crate::doc::xlsx_formula::evaluate_sheet_cells(&mut cell_map);
        let eval_ms = t_eval.elapsed().as_millis();
        assert_eq!(cell_map[&(0, 3)].value, XlsxCellValue::Number(10.0));
        assert_eq!(cell_map[&(199, 3)].value, XlsxCellValue::Number(2000.0));

        let t_patch = Instant::now();
        let (_, rep) = apply_cell_patches_to_bytes(
            &big_bytes,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(99.0),
                },
            }],
        )
        .unwrap();
        let patch_ms = t_patch.elapsed().as_millis();
        assert_eq!(rep.patched_cells, 1);

        eprintln!(
            "[W6-BENCH-10K] bytes={} build={}ms open={}ms viewport_4k_read={}ms eval_200_formulas={}ms single_patch={}ms",
            big_bytes.len(),
            build_ms,
            open_ms,
            read_ms,
            eval_ms,
            patch_ms
        );
        // 合理性能断言（Debug 构建下仍须远低于 2s 候选阈值）
        assert!(open_ms < 2000, "10K 表打开耗时超标: {open_ms}ms");
        assert!(read_ms < 2000, "4K 视口读取耗时超标: {read_ms}ms");
    }
}
