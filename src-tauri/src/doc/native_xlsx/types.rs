use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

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

/// 工作表页面设置（打印区域/纸张/方向/边距/缩放），随会话快照持久化。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxPageSetup {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orientation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paper_size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit_to_page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub print_area: Option<String>,
    /// `_xlnm.Print_Titles` 归一化后的行/列区间（如 `1:2` 或 `A:B`），供打印预览逐页重复表头。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub print_titles: Option<String>,
    /// 精确页边距（英寸）；前端只提交标签时由后端补标准值。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margins: Option<crate::doc::xlsx_styles::XlsxPageMargins>,
    /// 原始 OOXML paperSize 代码（未知纸张时保留，避免往返丢失）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paper_size_code: Option<u32>,
    /// 原始 scale（百分比）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit_to_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit_to_height: Option<u32>,
}

impl XlsxPageSetup {
    /// WP-3.1c · 以既有页面设置为基线补全缺省字段（页边距 / 纸张代码 / scale / fit 宽高），
    /// 供会话布局提交与代理 `xlsx_edit` 共用，保证两条写路径的 OOXML 归一化语义一致。
    pub fn normalized_with_base(mut self, previous: Option<&XlsxPageSetup>) -> XlsxPageSetup {
        if self.margins.is_none() {
            if previous.and_then(|old| old.margin.as_deref()) == self.margin.as_deref() {
                self.margins = previous.and_then(|old| old.margins.clone());
            }
            if self.margins.is_none() {
                self.margins = Some(crate::doc::xlsx_styles::default_page_margins(
                    self.margin.as_deref(),
                ));
            }
        }
        if self.paper_size_code.is_none() {
            let same_paper = previous
                .map(|old| old.paper_size == self.paper_size)
                .unwrap_or(false);
            if same_paper {
                self.paper_size_code = previous.and_then(|old| old.paper_size_code);
            }
            if self.paper_size_code.is_none() {
                if let Some(name) = self.paper_size.as_deref() {
                    self.paper_size_code =
                        Some(crate::doc::xlsx_styles::page_setup_paper_code(name));
                }
            }
        }
        if self.scale.is_none() {
            self.scale = previous.and_then(|old| old.scale);
        }
        if self.fit_to_width.is_none() {
            self.fit_to_width = previous.and_then(|old| old.fit_to_width);
        }
        if self.fit_to_height.is_none() {
            self.fit_to_height = previous.and_then(|old| old.fit_to_height);
        }
        self
    }
}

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
    /// 页面设置（会话级持久化；不写入 OOXML 的打印区域/纸张等，避免跨实现破坏）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_setup: Option<XlsxPageSetup>,
    /// 数据透视表只读元数据（输出区受保护）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pivot_tables: Vec<crate::doc::xlsx_styles::XlsxPivotTableMeta>,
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
    /// 页面设置（会话级，不参与 OOXML 字节补丁）。
    #[serde(default)]
    pub page_setup: Option<XlsxPageSetup>,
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
            && self.page_setup.is_none()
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

pub(super) fn local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

pub(super) fn xml_escape(s: &str) -> String {
    quick_xml::escape::escape(s).into_owned()
}

/// 找到 `>` 的位置（跳过属性值内的引号包裹内容）。
pub(super) fn find_tag_end(text: &str, from: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut quote: Option<u8> = None;
    let mut i = from;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
            }
            None => {
                if b == b'"' || b == b'\'' {
                    quote = Some(b);
                } else if b == b'>' {
                    return Some(i);
                }
            }
        }
        i += 1;
    }
    None
}

/// 定位 `<name ...>` / `<name .../>` / `<name ...>...</name>` 的完整字节跨度。
/// 返回 `(start, end_exclusive, self_closing)`；仅匹配无命名空间前缀的本地名（与既有补丁函数一致）。
pub(super) fn find_element_span(text: &str, name: &str, from: usize) -> Option<(usize, usize, bool)> {
    let bytes = text.as_bytes();
    let needle = format!("<{name}");
    let mut search = from.min(bytes.len());
    while search < bytes.len() {
        let rel = text[search..].find(&needle)?;
        let start = search + rel;
        let after = start + needle.len();
        let next = text[after..].chars().next()?;
        if !(next.is_whitespace() || next == '>' || next == '/') {
            search = after;
            continue;
        }
        let tag_end = find_tag_end(text, after)?;
        let mut k = tag_end;
        while k > start && bytes[k - 1].is_ascii_whitespace() {
            k -= 1;
        }
        let self_closing = k > start && bytes[k - 1] == b'/';
        if self_closing {
            return Some((start, tag_end + 1, true));
        }
        let close = format!("</{name}>");
        let close_rel = text[tag_end + 1..].find(&close)?;
        let close_start = tag_end + 1 + close_rel;
        return Some((start, close_start + close.len(), false));
    }
    None
}

/// 收集文档中全部同名元素的跨度（按出现顺序）。
pub(super) fn collect_element_spans(text: &str, name: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut cursor = 0usize;
    while let Some((start, end, _)) = find_element_span(text, name, cursor) {
        if start < end {
            out.push((start, end));
        }
        cursor = end.max(cursor + 1);
    }
    out
}

/// 解析起始标签的属性，保留原始属性名与未反转义的原始值（避免双重转义；未知属性原样透传）。
pub(super) fn parse_raw_attributes(tag: &str) -> Vec<(String, String)> {
    let bytes = tag.as_bytes();
    let mut i = 1usize; // skip '<'
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/' {
        i += 1;
    }
    let mut out: Vec<(String, String)> = Vec::new();
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            break;
        }
        let name_start = i;
        while i < bytes.len() && bytes[i] != b'=' && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/' {
            i += 1;
        }
        if name_start == i {
            i += 1;
            continue;
        }
        let name = tag[name_start..i].to_string();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let quote = bytes[i];
        if quote != b'"' && quote != b'\'' {
            let value_start = i;
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                i += 1;
            }
            out.push((name, tag[value_start..i].to_string()));
            continue;
        }
        i += 1;
        let value_start = i;
        while i < bytes.len() && bytes[i] != quote {
            i += 1;
        }
        out.push((name, tag[value_start..i.min(bytes.len())].to_string()));
        if i < bytes.len() {
            i += 1;
        }
    }
    out
}

pub(super) fn attr_value<'a>(attrs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.as_str())
}

pub(super) fn set_attr(attrs: &mut Vec<(String, String)>, key: &str, value: String) {
    if let Some(slot) = attrs.iter_mut().find(|(name, _)| name == key) {
        slot.1 = value;
    } else {
        attrs.push((key.to_string(), value));
    }
}

pub(super) fn remove_attr(attrs: &mut Vec<(String, String)>, key: &str) {
    attrs.retain(|(name, _)| name != key);
}

/// 渲染属性串（跳过 `min` / `max` / `ref` 由调用方显式写出）。
pub(super) fn render_other_attributes(attrs: &[(String, String)], skip: &[&str]) -> String {
    let mut out = String::new();
    for (name, value) in attrs {
        if skip.contains(&name.as_str()) {
            continue;
        }
        out.push(' ');
        out.push_str(name);
        out.push_str("=\"");
        out.push_str(value);
        out.push('"');
    }
    out
}

/// 工作表内全部 `<drawing>` 引用：`(start, end, r:id)`。
pub(super) fn drawing_elements(text: &str) -> Vec<(usize, usize, Option<String>)> {
    collect_element_spans(text, "drawing")
        .into_iter()
        .map(|(start, end)| {
            let attrs = parse_raw_attributes(&text[start..end]);
            (start, end, attr_value(&attrs, "r:id").map(str::to_string))
        })
        .collect()
}

pub(super) fn sanitize_sheet_name(raw: &str) -> String {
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

