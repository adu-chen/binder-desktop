use super::*;
use crate::ipc::IpcError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// ECMA-376 Part 1 §18.3.1.99 `<worksheet>` 严格顶层子元素顺序槽位。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum WorksheetChildSlot {
    SheetPr = 0,
    Dimension = 1,
    SheetViews = 2,
    SheetFormatPr = 3,
    Cols = 4,
    SheetData = 5,
    SheetProtection = 6,
    AutoFilter = 7,
    MergeCells = 8,
    ConditionalFormatting = 9,
    DataValidations = 10,
    Hyperlinks = 11,
    PrintOptions = 12,
    PageMargins = 13,
    PageSetup = 14,
    HeaderFooter = 15,
    RowBreaks = 16,
    ColBreaks = 17,
    Drawing = 18,
    LegacyDrawing = 19,
    TableParts = 20,
    ExtLst = 21,
}

impl WorksheetChildSlot {
    /// 将 ECMA-376 `<worksheet>` 顶层子元素本地名映射为单调槽位（含辅助元素映射，供写回与严检共用）。
    pub fn from_local_name(name: &[u8]) -> Option<Self> {
        match name {
            b"sheetPr" => Some(Self::SheetPr),
            b"dimension" => Some(Self::Dimension),
            b"sheetViews" => Some(Self::SheetViews),
            b"sheetFormatPr" => Some(Self::SheetFormatPr),
            b"cols" => Some(Self::Cols),
            b"sheetData" | b"sheetCalcPr" => Some(Self::SheetData),
            b"sheetProtection" | b"protectedRanges" | b"scenarios" => Some(Self::SheetProtection),
            b"autoFilter" | b"sortState" | b"dataConsolidate" | b"customSheetViews" => {
                Some(Self::AutoFilter)
            }
            b"mergeCells" | b"phoneticPr" => Some(Self::MergeCells),
            b"conditionalFormatting" => Some(Self::ConditionalFormatting),
            b"dataValidations" => Some(Self::DataValidations),
            b"hyperlinks" => Some(Self::Hyperlinks),
            b"printOptions" => Some(Self::PrintOptions),
            b"pageMargins" => Some(Self::PageMargins),
            b"pageSetup" => Some(Self::PageSetup),
            b"headerFooter" => Some(Self::HeaderFooter),
            b"rowBreaks" => Some(Self::RowBreaks),
            b"colBreaks"
            | b"customProperties"
            | b"cellWatches"
            | b"ignoredErrors"
            | b"smartTags" => Some(Self::ColBreaks),
            b"drawing" => Some(Self::Drawing),
            b"legacyDrawing"
            | b"legacyDrawingHF"
            | b"drawingHF"
            | b"picture"
            | b"oleObjects"
            | b"controls"
            | b"webPublishItems" => Some(Self::LegacyDrawing),
            b"tableParts" => Some(Self::TableParts),
            b"extLst" => Some(Self::ExtLst),
            _ => None,
        }
    }

    pub fn canonical_local_name(self) -> &'static [u8] {
        match self {
            Self::SheetPr => b"sheetPr",
            Self::Dimension => b"dimension",
            Self::SheetViews => b"sheetViews",
            Self::SheetFormatPr => b"sheetFormatPr",
            Self::Cols => b"cols",
            Self::SheetData => b"sheetData",
            Self::SheetProtection => b"sheetProtection",
            Self::AutoFilter => b"autoFilter",
            Self::MergeCells => b"mergeCells",
            Self::ConditionalFormatting => b"conditionalFormatting",
            Self::DataValidations => b"dataValidations",
            Self::Hyperlinks => b"hyperlinks",
            Self::PrintOptions => b"printOptions",
            Self::PageMargins => b"pageMargins",
            Self::PageSetup => b"pageSetup",
            Self::HeaderFooter => b"headerFooter",
            Self::RowBreaks => b"rowBreaks",
            Self::ColBreaks => b"colBreaks",
            Self::Drawing => b"drawing",
            Self::LegacyDrawing => b"legacyDrawing",
            Self::TableParts => b"tableParts",
            Self::ExtLst => b"extLst",
        }
    }
}

#[derive(Debug, Clone)]
struct TopLevelChildSpan {
    local_name: Vec<u8>,
    slot: Option<WorksheetChildSlot>,
    start: usize,
    end: usize,
}

/// 统一 `<worksheet>` 顶层直接子节点扫描与有序替换/插入器（同时兼容无前缀与带命名空间前缀如 `<x:worksheet>`）。
pub struct WorksheetOrderedPatcher {
    xml: String,
    ns_prefix: Option<String>,
}

impl WorksheetOrderedPatcher {
    pub fn new(raw_xml: &[u8]) -> Result<Self, IpcError> {
        let xml = String::from_utf8(raw_xml.to_vec()).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_XML_INVALID",
                &format!("工作表 XML 非合法 UTF-8: {e}"),
                false,
                false,
            )
        })?;
        let mut ns_prefix = None;
        let mut reader = Reader::from_str(&xml);
        reader.trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                    let qn = e.name();
                    let raw = qn.as_ref();
                    if local_name(raw) == b"worksheet" {
                        if let Some(colon) = raw.iter().rposition(|&b| b == b':') {
                            ns_prefix = String::from_utf8(raw[..colon].to_vec()).ok();
                        }
                        break;
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        Ok(Self { xml, ns_prefix })
    }

    pub fn ns_prefix(&self) -> Option<&str> {
        self.ns_prefix.as_deref()
    }

    /// 扫描 `<worksheet>` 全部顶层直接子节点与闭合标签起点。
    fn scan_children(&self) -> (Vec<TopLevelChildSpan>, Option<usize>) {
        let mut children = Vec::new();
        let mut ws_close_start = None;
        let mut reader = Reader::from_str(&self.xml);
        reader.trim_text(false);
        let mut depth: i32 = 0;
        let mut cur_child: Option<(Vec<u8>, Option<WorksheetChildSlot>, usize)> = None;

        loop {
            let before = reader.buffer_position();
            match reader.read_event() {
                Ok(Event::Start(e)) => {
                    let after = reader.buffer_position();
                    let qn = e.name();
                    let ln = local_name(qn.as_ref()).to_vec();
                    if depth == 0 && ln == b"worksheet" {
                        depth = 1;
                    } else if depth == 1 {
                        let start = self.xml[before..after]
                            .find('<')
                            .map(|off| before + off)
                            .unwrap_or(before);
                        let slot = WorksheetChildSlot::from_local_name(&ln);
                        cur_child = Some((ln, slot, start));
                        depth = 2;
                    } else if depth >= 2 {
                        depth += 1;
                    }
                }
                Ok(Event::Empty(e)) => {
                    let after = reader.buffer_position();
                    if depth == 1 {
                        let qn = e.name();
                        let ln = local_name(qn.as_ref()).to_vec();
                        let start = self.xml[before..after]
                            .find('<')
                            .map(|off| before + off)
                            .unwrap_or(before);
                        let slot = WorksheetChildSlot::from_local_name(&ln);
                        children.push(TopLevelChildSpan {
                            local_name: ln,
                            slot,
                            start,
                            end: after,
                        });
                    }
                }
                Ok(Event::End(e)) => {
                    let after = reader.buffer_position();
                    let qn = e.name();
                    let ln = local_name(qn.as_ref());
                    if depth == 2 {
                        if let Some((cln, cslot, cstart)) = cur_child.take() {
                            children.push(TopLevelChildSpan {
                                local_name: cln,
                                slot: cslot,
                                start: cstart,
                                end: after,
                            });
                        }
                        depth = 1;
                    } else if depth == 1 && ln == b"worksheet" {
                        ws_close_start = self.xml[before..after]
                            .find('<')
                            .map(|off| before + off)
                            .or(Some(before));
                        depth = 0;
                    } else if depth > 2 {
                        depth -= 1;
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        (children, ws_close_start)
    }

    /// 移除指定槽位对应的规范顶层元素（如 `mergeCells` / `autoFilter` / `conditionalFormatting` / `drawing`）。
    pub fn remove_slot(&mut self, slot: WorksheetChildSlot) {
        let target_ln = slot.canonical_local_name();
        let (children, _) = self.scan_children();
        let mut to_remove: Vec<(usize, usize)> = children
            .into_iter()
            .filter(|c| c.local_name.as_slice() == target_ln)
            .map(|c| (c.start, c.end))
            .collect();
        to_remove.sort_unstable();
        for (start, end) in to_remove.into_iter().rev() {
            self.xml.replace_range(start..end, "");
        }
    }

    /// 替换已有槽位元素；若不存在则自动定位到「第一个 `slot > target` 的既有顶层子元素之前」（或 `</worksheet>` 前）。
    /// 当 `fragment` 为空字符串时等价于 `remove_slot(slot)`。
    pub fn upsert_slot(
        &mut self,
        slot: WorksheetChildSlot,
        fragment: &str,
    ) -> Result<(), IpcError> {
        self.remove_slot(slot);
        if fragment.is_empty() {
            return Ok(());
        }
        self.insert_at_slot(slot, fragment)
    }

    /// 按严格槽位序插入片段（不删除既有同槽位元素，用于追加如不破坏外图时的 `<drawing>` 等）。
    pub fn insert_at_slot(
        &mut self,
        slot: WorksheetChildSlot,
        fragment: &str,
    ) -> Result<(), IpcError> {
        if fragment.is_empty() {
            return Ok(());
        }
        let (children, ws_close_start) = self.scan_children();
        let insert_at = children
            .iter()
            .find(|c| c.slot.map(|s| s > slot).unwrap_or(false))
            .map(|c| c.start)
            .or(ws_close_start)
            .ok_or_else(|| {
                IpcError::new(
                    "DOC_XLSX_XML_INVALID",
                    "工作表 XML 缺少 </worksheet> 闭合标签",
                    false,
                    false,
                )
            })?;
        self.xml.insert_str(insert_at, fragment);
        Ok(())
    }

    /// 按 `<row r>` 严格升序更新或补插缺失行高/隐藏行（绝不追加到 `</sheetData>` 末尾破坏行序）。
    pub fn patch_row_attrs_sorted(
        &mut self,
        row_heights: &HashMap<u32, f64>,
        hidden_rows: Option<&[u32]>,
    ) -> Result<(), IpcError> {
        if row_heights.is_empty() && hidden_rows.is_none() {
            return Ok(());
        }
        let mut valid_heights: BTreeMap<u32, f64> = BTreeMap::new();
        for (&r0, &ht) in row_heights {
            if r0 < MAX_XLSX_ROWS && ht > 0.0 && ht.is_finite() {
                valid_heights.insert(r0 + 1, ht);
            }
        }
        let hidden_set: Option<BTreeSet<u32>> = hidden_rows.map(|rows| {
            rows.iter()
                .copied()
                .filter(|&r0| r0 < MAX_XLSX_ROWS)
                .map(|r0| r0 + 1)
                .collect()
        });

        // 定位 <sheetData ...>...</sheetData> 或 <sheetData/>
        let (children, _) = self.scan_children();
        let Some(sd) = children
            .into_iter()
            .find(|c| c.local_name.as_slice() == b"sheetData")
        else {
            return Ok(());
        };
        let sd_slice = &self.xml[sd.start..sd.end];
        let Some(open_end_rel) = find_tag_end(sd_slice, 0) else {
            return Ok(());
        };
        let open_tag = &sd_slice[..=open_end_rel];
        let sd_self_closing = open_tag.trim_end().ends_with("/>");

        // 解析现有 <row ...> 字节跨度
        struct ExistingRow {
            row1: u32,
            start: usize,       // 相对于 inner
            open_end: usize,    // 相对于 inner，含 '>'
            end: usize,         // 相对于 inner
            self_closing: bool,
        }

        let (sd_open_prefix, sd_inner, sd_close_suffix) = if sd_self_closing {
            let trimmed = open_tag
                .trim_end_matches('>')
                .trim_end()
                .trim_end_matches('/')
                .trim_end();
            let close = match self.ns_prefix.as_deref() {
                Some(p) => format!("</{p}:sheetData>"),
                None => "</sheetData>".to_string(),
            };
            (format!("{trimmed}>"), "", close)
        } else {
            let close_pos = sd_slice.rfind("</").unwrap_or(sd_slice.len());
            (
                open_tag.to_string(),
                &sd_slice[open_end_rel + 1..close_pos],
                sd_slice[close_pos..].to_string(),
            )
        };

        let mut existing_rows: Vec<ExistingRow> = Vec::new();
        if !sd_inner.is_empty() {
            let mut reader = Reader::from_str(sd_inner);
            reader.trim_text(false);
            let mut depth: i32 = 0;
            let mut cur: Option<(u32, usize, usize)> = None;
            let mut next_auto_row = 1u32;
            loop {
                let before = reader.buffer_position();
                match reader.read_event() {
                    Ok(Event::Start(e)) => {
                        let after = reader.buffer_position();
                        if depth == 0 && local_name(e.name().as_ref()) == b"row" {
                            let start = sd_inner[before..after]
                                .find('<')
                                .map(|off| before + off)
                                .unwrap_or(before);
                            let mut r1 = None;
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"r" {
                                    r1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok());
                                }
                            }
                            let row1 = r1.unwrap_or(next_auto_row);
                            next_auto_row = row1.saturating_add(1);
                            cur = Some((row1, start, after));
                        }
                        depth += 1;
                    }
                    Ok(Event::Empty(e)) => {
                        let after = reader.buffer_position();
                        if depth == 0 && local_name(e.name().as_ref()) == b"row" {
                            let start = sd_inner[before..after]
                                .find('<')
                                .map(|off| before + off)
                                .unwrap_or(before);
                            let mut r1 = None;
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"r" {
                                    r1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok());
                                }
                            }
                            let row1 = r1.unwrap_or(next_auto_row);
                            next_auto_row = row1.saturating_add(1);
                            existing_rows.push(ExistingRow {
                                row1,
                                start,
                                open_end: after,
                                end: after,
                                self_closing: true,
                            });
                        }
                    }
                    Ok(Event::End(_)) => {
                        let after = reader.buffer_position();
                        depth -= 1;
                        if depth == 0 {
                            if let Some((row1, start, open_end)) = cur.take() {
                                existing_rows.push(ExistingRow {
                                    row1,
                                    start,
                                    open_end,
                                    end: after,
                                    self_closing: false,
                                });
                            }
                        }
                    }
                    Ok(Event::Eof) | Err(_) => break,
                    _ => {}
                }
            }
        }

        let existing_set: HashSet<u32> = existing_rows.iter().map(|r| r.row1).collect();
        let mut missing_row_nums: BTreeSet<u32> = BTreeSet::new();
        for &r1 in valid_heights.keys() {
            if !existing_set.contains(&r1) {
                missing_row_nums.insert(r1);
            }
        }
        if let Some(ref hset) = hidden_set {
            for &r1 in hset {
                if !existing_set.contains(&r1) {
                    missing_row_nums.insert(r1);
                }
            }
        }

        let row_tag_name = match self.ns_prefix.as_deref() {
            Some(p) => format!("{p}:row"),
            None => "row".to_string(),
        };
        let build_missing_row = |r1: u32| -> String {
            let mut s = format!("<{row_tag_name} r=\"{r1}\"");
            if let Some(&ht) = valid_heights.get(&r1) {
                s.push_str(&format!(" ht=\"{ht:.2}\" customHeight=\"1\""));
            }
            if hidden_set.as_ref().map(|h| h.contains(&r1)).unwrap_or(false) {
                s.push_str(" hidden=\"1\"");
            }
            s.push_str("/>");
            s
        };

        let mut missing_iter = missing_row_nums.into_iter().peekable();
        let mut new_inner = String::with_capacity(sd_inner.len() + 256);
        let mut cursor = 0usize;

        for row in &existing_rows {
            // 先按严格升序把所有 row1 < row.row1 的缺失行插入到当前行之前
            new_inner.push_str(&sd_inner[cursor..row.start]);
            while let Some(&mr) = missing_iter.peek() {
                if mr < row.row1 {
                    new_inner.push_str(&build_missing_row(mr));
                    missing_iter.next();
                } else {
                    break;
                }
            }

            let want_ht = valid_heights.get(&row.row1).copied();
            let update_hidden = hidden_set.is_some();
            if want_ht.is_none() && !update_hidden {
                new_inner.push_str(&sd_inner[row.start..row.end]);
            } else {
                let open_raw = &sd_inner[row.start..row.open_end];
                let mut attrs = parse_raw_attributes(open_raw);
                if let Some(ht) = want_ht {
                    set_attr(&mut attrs, "ht", format!("{ht:.2}"));
                    set_attr(&mut attrs, "customHeight", "1".to_string());
                }
                if let Some(ref hset) = hidden_set {
                    if hset.contains(&row.row1) {
                        set_attr(&mut attrs, "hidden", "1".to_string());
                    } else {
                        remove_attr(&mut attrs, "hidden");
                    }
                }
                let rendered_attrs = render_other_attributes(&attrs, &[]);
                // 保留原 <row> 标签名（兼容带前缀如 <x:row>）
                let tag_name = open_raw[1..]
                    .split(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
                    .next()
                    .unwrap_or("row");
                if row.self_closing {
                    new_inner.push_str(&format!("<{tag_name}{rendered_attrs}/>"));
                } else {
                    new_inner.push_str(&format!("<{tag_name}{rendered_attrs}>"));
                    new_inner.push_str(&sd_inner[row.open_end..row.end]);
                }
            }
            cursor = row.end;
        }

        if cursor < sd_inner.len() {
            new_inner.push_str(&sd_inner[cursor..]);
        }
        for mr in missing_iter {
            new_inner.push_str(&build_missing_row(mr));
        }

        let replacement = if new_inner.is_empty() && sd_self_closing {
            sd_slice.to_string()
        } else {
            format!("{sd_open_prefix}{new_inner}{sd_close_suffix}")
        };
        self.xml.replace_range(sd.start..sd.end, &replacement);
        Ok(())
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.xml.into_bytes()
    }
}

/// 保存含透视表的工作簿时，在 `pivotCacheDefinition` 根节点标记 `refreshOnLoad="1"`，
/// 让外部 Excel 打开时自动刷新缓存；其余属性与子节点原样保留。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-334
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=PivotCacheDefinitionXml | out=PivotCacheDefinitionXmlWithRefreshOnLoadOne | effect=none | does_not=dropCacheFieldsOrWorksheetSource
 */
pub(super) fn mark_pivot_cache_refresh_on_load(xml: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(xml);
    let Some(start) = text.find("<pivotCacheDefinition") else {
        return xml.to_vec();
    };
    let Some(tag_end) = find_tag_end(&text, start) else {
        return xml.to_vec();
    };
    let mut attrs = parse_raw_attributes(&text[start..=tag_end]);
    if attr_value(&attrs, "refreshOnLoad") == Some("1") {
        return xml.to_vec();
    }
    set_attr(&mut attrs, "refreshOnLoad", "1".into());
    let rendered = render_other_attributes(&attrs, &[]);
    format!(
        "{}<pivotCacheDefinition{}>{}",
        &text[..start],
        rendered,
        &text[tag_end + 1..]
    )
    .into_bytes()
}

/// 更新/插入一个自闭合或带子元素的顶层元素，保留未知属性与既有子元素。
pub(super) fn upsert_xml_element(
    xml: &str,
    name: &str,
    updates: &[(&str, String)],
    insert_before: &[&str],
) -> String {
    if let Some((start, end, self_closing)) = find_element_span(xml, name, 0) {
        let tag_end = find_tag_end(xml, start).unwrap_or(start);
        let mut attrs = parse_raw_attributes(&xml[start..=tag_end]);
        for (key, value) in updates {
            if value.is_empty() {
                remove_attr(&mut attrs, key);
            } else {
                set_attr(&mut attrs, key, value.clone());
            }
        }
        let rendered = render_other_attributes(&attrs, &[]);
        if self_closing {
            return format!("{}<{name}{rendered}/>{}", &xml[..start], &xml[end..]);
        }
        let inner_end = end.saturating_sub(name.len() + 3);
        return format!(
            "{}<{name}{rendered}>{}</{name}>{}",
            &xml[..start],
            &xml[tag_end + 1..inner_end],
            &xml[end..]
        );
    }
    let mut attrs: Vec<(String, String)> = Vec::new();
    for (key, value) in updates {
        if !value.is_empty() {
            set_attr(&mut attrs, key, value.clone());
        }
    }
    let element = format!("<{name}{}/>", render_other_attributes(&attrs, &[]));
    if let Some(slot) = WorksheetChildSlot::from_local_name(name.as_bytes()) {
        if let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml.as_bytes()) {
            if patcher.insert_at_slot(slot, &element).is_ok() {
                return String::from_utf8(patcher.into_bytes()).unwrap_or_else(|_| xml.to_string());
            }
        }
    }
    if let Some(position) = insert_before
        .iter()
        .find_map(|anchor| find_element_span(xml, anchor, 0).map(|(start, _, _)| start))
    {
        return format!("{}{}{}", &xml[..position], element, &xml[position..]);
    }
    let position = xml.rfind("</worksheet>").unwrap_or(xml.len());
    format!("{}{}{}", &xml[..position], element, &xml[position..])
}

/// 设置/移除 `<sheetPr><pageSetUpPr fitToPage="..."/></sheetPr>`，保留 `<tabColor>` 与未知属性。
pub(super) fn patch_workbook_page_setup_pr(xml: &str, enabled: bool) -> String {
    let Some((sheet_pr_start, sheet_pr_end, sheet_pr_self)) = find_element_span(xml, "sheetPr", 0)
    else {
        if !enabled {
            return xml.to_string();
        }
        if let Some((worksheet_start, _, _)) = find_element_span(xml, "worksheet", 0) {
            if let Some(tag_end) = find_tag_end(xml, worksheet_start) {
                return format!(
                    "{}<sheetPr><pageSetUpPr fitToPage=\"1\"/></sheetPr>{}",
                    &xml[..tag_end + 1],
                    &xml[tag_end + 1..]
                );
            }
        }
        return xml.to_string();
    };
    let tag_end = find_tag_end(xml, sheet_pr_start).unwrap_or(sheet_pr_start);
    let sheet_pr_attrs = parse_raw_attributes(&xml[sheet_pr_start..=tag_end]);
    if sheet_pr_self {
        if !enabled {
            return xml.to_string();
        }
        return format!(
            "{}<sheetPr{}><pageSetUpPr fitToPage=\"1\"/></sheetPr>{}",
            &xml[..sheet_pr_start],
            render_other_attributes(&sheet_pr_attrs, &[]),
            &xml[sheet_pr_end..]
        );
    }
    let sheet_pr_close = sheet_pr_end.saturating_sub("</sheetPr>".len());
    if let Some((inner_start, inner_end, inner_self)) =
        find_element_span(&xml[..sheet_pr_close], "pageSetUpPr", 0)
    {
        let absolute_start = inner_start;
        let inner_tag_end = find_tag_end(xml, absolute_start).unwrap_or(absolute_start);
        let mut attrs = parse_raw_attributes(&xml[absolute_start..=inner_tag_end]);
        if enabled {
            set_attr(&mut attrs, "fitToPage", "1".into());
        } else {
            remove_attr(&mut attrs, "fitToPage");
        }
        let rendered = render_other_attributes(&attrs, &[]);
        let replacement = if inner_self {
            format!("<pageSetUpPr{rendered}/>")
        } else {
            let close_start = inner_end.saturating_sub("</pageSetUpPr>".len());
            format!(
                "<pageSetUpPr{rendered}>{}</pageSetUpPr>",
                &xml[inner_tag_end + 1..close_start]
            )
        };
        return format!(
            "{}{}{}",
            &xml[..absolute_start],
            replacement,
            &xml[inner_end..]
        );
    }
    if enabled {
        return format!(
            "{}<pageSetUpPr fitToPage=\"1\"/>{}",
            &xml[..sheet_pr_close],
            &xml[sheet_pr_close..]
        );
    }
    xml.to_string()
}

pub(super) fn page_margin_text(value: f64) -> String {
    if (value.fract()).abs() < f64::EPSILON {
        format!("{value:.0}")
    } else {
        format!("{value}")
    }
}

/// 页面设置 XML 增量补丁：更新/插入 `<pageMargins>`、`<pageSetup>` 与 `<sheetPr><pageSetUpPr>`。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-323
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=WorksheetXmlAndPageMarginsPageSetup | out=WorksheetXmlWithSchemaOrderedPageSetup | effect=none | does_not=dropHeaderFooterTabColorOrUnknownPageSetupAttributes
 */
pub(super) fn patch_worksheet_page_setup(
    xml: &[u8],
    setup: &XlsxPageSetup,
) -> Result<Vec<u8>, IpcError> {
    let text = std::str::from_utf8(xml)
        .map_err(|e| IpcError::new("DOC_XLSX_XML_INVALID", &format!("页面设置 XML 非 UTF-8: {e}"), false, false))?;
    let margins = setup.margins.clone().unwrap_or_else(|| {
        crate::doc::xlsx_styles::default_page_margins(setup.margin.as_deref())
    });
    let mut out = upsert_xml_element(
        text,
        "pageMargins",
        &[
            ("left", page_margin_text(margins.left)),
            ("right", page_margin_text(margins.right)),
            ("top", page_margin_text(margins.top)),
            ("bottom", page_margin_text(margins.bottom)),
            ("header", page_margin_text(margins.header)),
            ("footer", page_margin_text(margins.footer)),
        ],
        &[
            "pageSetup",
            "headerFooter",
            "drawing",
            "legacyDrawing",
            "rowBreaks",
            "colBreaks",
        ],
    );

    let fit_mode = setup.fit_to_page.as_deref().unwrap_or("auto");
    let fit_dims = match fit_mode {
        "fit_width" => Some((1, 0)),
        "fit_height" => Some((0, 1)),
        "fit_one" => Some((1, 1)),
        _ => None,
    };
    let mut page_setup_updates: Vec<(&str, String)> = Vec::new();
    if let Some(orientation) = setup.orientation.as_deref() {
        page_setup_updates.push(("orientation", orientation.to_string()));
    }
    let paper_code = setup
        .paper_size_code
        .or_else(|| setup.paper_size.as_deref().map(crate::doc::xlsx_styles::page_setup_paper_code));
    if let Some(code) = paper_code {
        page_setup_updates.push(("paperSize", code.to_string()));
    }
    if let Some(scale) = setup.scale {
        page_setup_updates.push(("scale", scale.to_string()));
    }
    match fit_dims {
        Some((width, height)) => {
            page_setup_updates.push(("fitToWidth", width.to_string()));
            page_setup_updates.push(("fitToHeight", height.to_string()));
        }
        None => {
            page_setup_updates.push(("fitToWidth", String::new()));
            page_setup_updates.push(("fitToHeight", String::new()));
        }
    }
    if !page_setup_updates.is_empty() {
        out = upsert_xml_element(
            &out,
            "pageSetup",
            &page_setup_updates,
            &[
                "headerFooter",
                "drawing",
                "legacyDrawing",
                "rowBreaks",
                "colBreaks",
            ],
        );
    }
    out = patch_workbook_page_setup_pr(&out, fit_dims.is_some());
    Ok(out.into_bytes())
}

pub(super) fn absolute_cell_ref(row: u32, col: u32) -> String {
    let a1 = format_a1(row, col);
    let split = a1
        .find(|ch: char| ch.is_ascii_digit())
        .unwrap_or(a1.len());
    format!("${}${}", &a1[..split], &a1[split..])
}

pub(super) fn quote_sheet_name_for_formula(name: &str) -> String {
    if name
        .chars()
        .all(|ch| ch.is_alphanumeric() || ch == '_' || ch == '.')
        && !name.chars().next().map(|ch| ch.is_ascii_digit()).unwrap_or(false)
    {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

pub(super) fn print_area_ref_text(sheet_name: &str, area: &str) -> Option<String> {
    let raw = area.rsplit('!').next().unwrap_or(area).replace('$', "");
    let (lhs, rhs) = match raw.split_once(':') {
        Some((lhs, rhs)) => (lhs, Some(rhs)),
        None => (raw.as_str(), None),
    };
    let (r0, c0) = parse_a1(lhs)?;
    let first = absolute_cell_ref(r0, c0);
    let sheet = quote_sheet_name_for_formula(sheet_name);
    if let Some(rhs) = rhs {
        let (r1, c1) = parse_a1(rhs)?;
        Some(format!("{sheet}!{first}:{}", absolute_cell_ref(r1, c1)))
    } else {
        Some(format!("{sheet}!{first}"))
    }
}

/// 在 `xl/workbook.xml` 中增量维护 `_xlnm.Print_Area`，保留用户自定义命名区域。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-324
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=WorkbookXmlAndPerSheetPrintAreas | out=WorkbookXmlWithIncrementalPrintAreaDefinedNames | effect=none | does_not=removeUserDefinedNamedRanges
 */
pub(super) fn patch_workbook_print_areas(
    xml: &[u8],
    updates: &[(usize, String, Option<String>)],
) -> Result<Vec<u8>, IpcError> {
    let mut out = std::str::from_utf8(xml)
        .map_err(|e| IpcError::new("DOC_XLSX_XML_INVALID", &format!("workbook.xml 非 UTF-8: {e}"), false, false))?
        .to_string();
    if updates.iter().all(|(_, _, area)| area.is_none())
        && find_element_span(&out, "definedNames", 0).is_none()
    {
        return Ok(out.into_bytes());
    }
    if let Some((start, end, self_closing)) = find_element_span(&out, "definedNames", 0) {
        if self_closing {
            out = format!(
                "{}<definedNames></definedNames>{}",
                &out[..start],
                &out[end..]
            );
        }
    } else if updates.iter().any(|(_, _, area)| area.is_some()) {
        let mut inner = String::new();
        for (local_sheet_id, sheet_name, area) in updates {
            let Some(area) = area else { continue };
            let Some(reference) = print_area_ref_text(sheet_name, area) else {
                continue;
            };
            inner.push_str(&format!(
                "<definedName name=\"_xlnm.Print_Area\" localSheetId=\"{local_sheet_id}\">{}</definedName>",
                xml_escape(&reference)
            ));
        }
        let position = out
            .find("</sheets>")
            .map(|index| index + "</sheets>".len())
            .or_else(|| out.find("</workbook>"))
            .unwrap_or(out.len());
        out.insert_str(position, &format!("<definedNames>{inner}</definedNames>"));
    }

    for (local_sheet_id, sheet_name, area) in updates {
        let existing = {
            let mut cursor = 0usize;
            let mut found = None;
            while let Some((start, end, _)) = find_element_span(&out, "definedName", cursor) {
                let tag_end = find_tag_end(&out, start).unwrap_or(start);
                let attrs = parse_raw_attributes(&out[start..=tag_end]);
                let is_print_area = attr_value(&attrs, "name") == Some("_xlnm.Print_Area");
                let matches_sheet = attr_value(&attrs, "localSheetId")
                    .and_then(|value| value.parse::<usize>().ok())
                    == Some(*local_sheet_id);
                if is_print_area && matches_sheet {
                    found = Some((start, end, tag_end, attrs));
                    break;
                }
                cursor = end;
            }
            found
        };
        match (existing, area) {
            (Some((start, end, tag_end, mut attrs)), Some(area)) => {
                let Some(reference) = print_area_ref_text(sheet_name, area) else {
                    continue;
                };
                set_attr(&mut attrs, "name", "_xlnm.Print_Area".into());
                set_attr(&mut attrs, "localSheetId", local_sheet_id.to_string());
                let replacement = format!(
                    "<definedName{}>{}</definedName>",
                    render_other_attributes(&attrs, &[]),
                    xml_escape(&reference)
                );
                out = format!("{}{}{}", &out[..start], replacement, &out[end..]);
                let _ = tag_end;
            }
            (Some((start, end, _, _)), None) => {
                out = format!("{}{}", &out[..start], &out[end..]);
            }
            (None, Some(area)) => {
                let Some(reference) = print_area_ref_text(sheet_name, area) else {
                    continue;
                };
                let block = format!(
                    "<definedName name=\"_xlnm.Print_Area\" localSheetId=\"{local_sheet_id}\">{}</definedName>",
                    xml_escape(&reference)
                );
                if let Some(close) = out.rfind("</definedNames>") {
                    out.insert_str(close, &block);
                }
            }
            (None, None) => {}
        }
    }
    Ok(out.into_bytes())
}

/// 构造单个 `<c>` 元素的 OOXML 字节串（带可选命名空间前缀与保留的 `s="..."` 样式属性）。
pub(super) fn serialize_cell_xml(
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

/// WP-1.2：为工作表 XML 中指定的公式单元格写回验证态 `<v>` 缓存值（字符串公式结果严格使用 `t="str"`，严禁 `t="inlineStr"`）。
pub(super) fn patch_worksheet_formula_caches(
    xml: &[u8],
    cached_for_sheet: &HashMap<(u32, u32), XlsxCellValue>,
) -> Vec<u8> {
    if cached_for_sheet.is_empty() {
        return xml.to_vec();
    }
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let mut out = text.to_string();
    let cell_spans = collect_element_spans(&out, "c");
    for (start, end) in cell_spans.into_iter().rev() {
        let block = &out[start..end];
        let Some(open_end_rel) = find_tag_end(block, 0) else {
            continue;
        };
        let open_tag = &block[..=open_end_rel];
        if open_tag.trim_end().ends_with("/>") {
            continue;
        }
        let mut attrs = parse_raw_attributes(open_tag);
        let Some(coord) = attr_value(&attrs, "r").and_then(parse_a1) else {
            continue;
        };
        let Some(val) = cached_for_sheet.get(&coord) else {
            continue;
        };
        // 仅改写确实包含 <f>...</f> 的公式格
        let inner_end = block.rfind("</").unwrap_or(block.len());
        let inner = &block[open_end_rel + 1..inner_end];
        let Some((f_start, f_end, _)) = find_element_span(inner, "f", 0) else {
            continue;
        };
        let f_fragment = &inner[f_start..f_end];
        let close_tag = &block[inner_end..];
        let c_tag_name = open_tag[1..]
            .split(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
            .next()
            .unwrap_or("c");
        let prefix = c_tag_name
            .rfind(':')
            .map(|idx| &c_tag_name[..idx])
            .unwrap_or("");
        let v_tag = if prefix.is_empty() {
            "v".to_string()
        } else {
            format!("{prefix}:v")
        };

        let v_fragment = match val {
            XlsxCellValue::Number(n) if n.is_finite() => {
                remove_attr(&mut attrs, "t");
                let num_str = if n.fract() == 0.0 && n.abs() < 1e15 {
                    format!("{}", *n as i64)
                } else {
                    n.to_string()
                };
                format!("<{v_tag}>{num_str}</{v_tag}>")
            }
            XlsxCellValue::Text(s) => {
                // ECMA-376 强约束：公式格字符串缓存必须使用 t="str"，严禁 t="inlineStr"
                set_attr(&mut attrs, "t", "str".to_string());
                format!("<{v_tag}>{}</{v_tag}>", xml_escape(s))
            }
            XlsxCellValue::Bool(b) => {
                set_attr(&mut attrs, "t", "b".to_string());
                format!("<{v_tag}>{}</{v_tag}>", if *b { "1" } else { "0" })
            }
            XlsxCellValue::Error(e) => {
                set_attr(&mut attrs, "t", "e".to_string());
                format!("<{v_tag}>{}</{v_tag}>", xml_escape(e))
            }
            _ => {
                remove_attr(&mut attrs, "t");
                String::new()
            }
        };
        let rendered_attrs = render_other_attributes(&attrs, &[]);
        let rebuilt = format!("<{c_tag_name}{rendered_attrs}>{f_fragment}{v_fragment}{close_tag}");
        out.replace_range(start..end, &rebuilt);
    }
    out.into_bytes()
}

/// 仅更新已有 `<c ...>` 节点的 `s="..."` 样式属性，完整保留其值/公式/富文本子节点。
pub(super) fn replace_cell_style_attr(raw: &[u8], style_index: u32) -> Vec<u8> {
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

/// 更新工作表 XML 的 `<mergeCells>` 节点（通过 `WorksheetOrderedPatcher` 严格遵循 ECMA-376 子元素序）。
pub(super) fn patch_worksheet_merge_cells(xml: &[u8], merges: &[XlsxMergeRange]) -> Vec<u8> {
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
    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher
        .upsert_slot(WorksheetChildSlot::MergeCells, &new_block)
        .is_ok()
    {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}

/// 更新工作表 XML 的 `<cols>`（列宽覆写与既有列宽合并，按列号升序写出）。
#[allow(dead_code)]
pub(super) fn patch_worksheet_cols(xml: &[u8], col_widths: &HashMap<u32, f64>) -> Vec<u8> {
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

/// 更新工作表 XML 中各 `<row r="N">` 的 `ht` 与 `customHeight="1"` 属性（缺失行严格按 `<row r>` 升序补插）。
pub(super) fn patch_worksheet_row_heights(xml: &[u8], row_heights: &HashMap<u32, f64>) -> Vec<u8> {
    if row_heights.is_empty() {
        return xml.to_vec();
    }
    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher.patch_row_attrs_sorted(row_heights, None).is_ok() {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}

/// 更新工作表 XML 的 `<sheetViews><sheetView><pane .../></sheetView></sheetViews>` 冻结窗格定义。
pub(super) fn patch_worksheet_freeze_panes(xml: &[u8], freeze_row: u32, freeze_col: u32) -> Vec<u8> {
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
    if let Ok(mut patcher) = WorksheetOrderedPatcher::new(text.as_bytes()) {
        if patcher
            .upsert_slot(WorksheetChildSlot::SheetViews, &views_xml)
            .is_ok()
        {
            return patcher.into_bytes();
        }
    }
    text.into_bytes()
}

/// 更新工作表 XML 的 `<cols>` 以写入列宽与隐藏列标记 `hidden="1"`。
pub(super) fn patch_worksheet_cols_with_hidden(
    xml: &[u8],
    col_widths: &HashMap<u32, f64>,
    hidden_cols: Option<&[u32]>,
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let cols_span = find_element_span(text, "cols", 0);

    // 逐列展开原有 <col> 的完整属性（保留 style / bestFit / outlineLevel / collapsed 等未知属性）。
    let mut columns: BTreeMap<u32, Vec<(String, String)>> = BTreeMap::new();
    if let Some((start, end, _)) = cols_span {
        let inner = &text[start..end];
        for (cs, ce) in collect_element_spans(inner, "col") {
            let tag = &inner[cs..ce];
            let attrs = parse_raw_attributes(tag);
            let min_1 = attr_value(&attrs, "min")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(1)
                .max(1);
            let max_1 = attr_value(&attrs, "max")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(min_1)
                .max(min_1);
            let min = min_1 - 1;
            let max = (max_1 - 1).min(MAX_XLSX_COLS - 1);
            if min > max {
                continue;
            }
            let mut base: Vec<(String, String)> = attrs
                .into_iter()
                .filter(|(name, _)| name != "min" && name != "max")
                .collect();
            for col in min..=max {
                columns.insert(col, base.clone());
            }
            let _ = &mut base;
        }
    }

    let mut modified = false;
    for (&col, &width) in col_widths {
        if col >= MAX_XLSX_COLS || !width.is_finite() || width <= 0.0 {
            continue;
        }
        let attrs = columns.entry(col).or_default();
        set_attr(attrs, "width", format!("{width:.2}"));
        set_attr(attrs, "customWidth", "1".to_string());
        modified = true;
    }
    if let Some(hidden) = hidden_cols {
        let hidden_set: BTreeSet<u32> = hidden
            .iter()
            .copied()
            .filter(|col| *col < MAX_XLSX_COLS)
            .collect();
        for &col in &hidden_set {
            let attrs = columns.entry(col).or_default();
            set_attr(attrs, "hidden", "1".to_string());
        }
        for (col, attrs) in columns.iter_mut() {
            if !hidden_set.contains(col) {
                remove_attr(attrs, "hidden");
            }
        }
        modified = true;
    }
    if !modified {
        return xml.to_vec();
    }

    // 合并连续且属性完全一致的列，避免逐列膨胀。
    let mut groups: Vec<(u32, u32, Vec<(String, String)>)> = Vec::new();
    for (&col, attrs) in &columns {
        if attrs.is_empty() {
            continue;
        }
        if let Some(last) = groups.last_mut() {
            if last.1 + 1 == col && &last.2 == attrs {
                last.1 = col;
                continue;
            }
        }
        groups.push((col, col, attrs.clone()));
    }

    let mut replacement = String::new();
    if !groups.is_empty() {
        replacement.push_str("<cols>");
        for (min, max, attrs) in &groups {
            replacement.push_str(&format!(
                "<col min=\"{}\" max=\"{}\"",
                min + 1,
                max + 1
            ));
            for (name, value) in attrs {
                replacement.push(' ');
                replacement.push_str(name);
                replacement.push_str("=\"");
                replacement.push_str(value);
                replacement.push('"');
            }
            replacement.push_str("/>");
        }
        replacement.push_str("</cols>");
    }

    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher
        .upsert_slot(WorksheetChildSlot::Cols, &replacement)
        .is_ok()
    {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}

/// 更新工作表 `<row>` 的 `hidden="1"` 属性（仅操作 `<sheetData>` 内部，缺失行严格按 `<row r>` 升序补插）。
pub(super) fn patch_worksheet_hidden_rows(xml: &[u8], hidden_rows: &[u32]) -> Vec<u8> {
    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher
        .patch_row_attrs_sorted(&HashMap::new(), Some(hidden_rows))
        .is_ok()
    {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}

/// 更新工作表 `<sheetPr><tabColor rgb="..."/></sheetPr>` 标签颜色。
pub(super) fn patch_worksheet_tab_color(xml: &[u8], tab_color: Option<&str>) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let color_xml = tab_color.and_then(|hex| {
        let clean = hex.trim().trim_start_matches('#').to_ascii_uppercase();
        if clean.len() == 6 && clean.bytes().all(|b| b.is_ascii_hexdigit()) {
            Some(format!("<tabColor rgb=\"FF{clean}\"/>"))
        } else {
            None
        }
    });

    if let Some((start, end, self_closing)) = find_element_span(text, "sheetPr", 0) {
        let tag_end = find_tag_end(text, start).map(|i| i + 1).unwrap_or(end);
        if self_closing {
            let Some(color) = color_xml else {
                return xml.to_vec();
            };
            let tag = &text[start..tag_end];
            let open = tag
                .trim_end_matches('>')
                .trim_end()
                .trim_end_matches('/')
                .trim_end();
            let mut out = String::with_capacity(text.len() + color.len() + 16);
            out.push_str(&text[..start]);
            out.push_str(open);
            out.push('>');
            out.push_str(&color);
            out.push_str("</sheetPr>");
            out.push_str(&text[end..]);
            return out.into_bytes();
        }

        let inner_start = tag_end;
        let inner_end = end.saturating_sub("</sheetPr>".len());
        let tab = if inner_start <= inner_end {
            find_element_span(&text[..inner_end], "tabColor", inner_start)
        } else {
            None
        };
        let (replace_start, replace_end, replacement) = match (color_xml, tab) {
            (Some(color), Some((ts, te, _))) => (ts, te, color),
            (Some(color), None) => (inner_start, inner_start, color),
            (None, Some((ts, te, _))) => (ts, te, String::new()),
            (None, None) => return xml.to_vec(),
        };
        let mut out = String::with_capacity(text.len() + replacement.len());
        out.push_str(&text[..replace_start]);
        out.push_str(&replacement);
        out.push_str(&text[replace_end..]);
        return out.into_bytes();
    }

    // 原表没有 <sheetPr>：仅在需要设置标签色时新建，并放在 <worksheet> 之后（schema 首子节点）。
    let Some(color) = color_xml else {
        return xml.to_vec();
    };
    let Some(ws_start) = text.find("<worksheet") else {
        return xml.to_vec();
    };
    let Some(ws_tag_end) = find_tag_end(text, ws_start) else {
        return xml.to_vec();
    };
    let insert_at = ws_tag_end + 1;
    let mut out = String::with_capacity(text.len() + color.len() + 24);
    out.push_str(&text[..insert_at]);
    out.push_str("<sheetPr>");
    out.push_str(&color);
    out.push_str("</sheetPr>");
    out.push_str(&text[insert_at..]);
    out.into_bytes()
}

/// 更新工作表 `<autoFilter ref="..."/>`。
pub(super) fn patch_worksheet_auto_filter(xml: &[u8], filter_ref: Option<&str>) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let span = find_element_span(text, "autoFilter", 0);
    let new_ref = filter_ref.map(str::trim).filter(|value| !value.is_empty());

    match (span, new_ref) {
        (None, None) => xml.to_vec(),
        (None, Some(reference)) => {
            let block = format!("<autoFilter ref=\"{}\"/>", xml_escape(reference));
            let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
                return xml.to_vec();
            };
            if patcher
                .upsert_slot(WorksheetChildSlot::AutoFilter, &block)
                .is_ok()
            {
                patcher.into_bytes()
            } else {
                xml.to_vec()
            }
        }
        (Some((start, end, _)), None) => {
            let mut out = String::with_capacity(text.len());
            out.push_str(&text[..start]);
            out.push_str(&text[end..]);
            out.into_bytes()
        }
        (Some((start, end, self_closing)), Some(reference)) => {
            if self_closing {
                let block = format!("<autoFilter ref=\"{}\"/>", xml_escape(reference));
                let mut out = String::with_capacity(text.len() + block.len());
                out.push_str(&text[..start]);
                out.push_str(&block);
                out.push_str(&text[end..]);
                return out.into_bytes();
            }
            let tag_end_incl = find_tag_end(text, start).map(|i| i + 1).unwrap_or(end);
            let tag = &text[start..tag_end_incl];
            let attrs = parse_raw_attributes(tag);
            let old_ref = attr_value(&attrs, "ref").map(str::to_string);
            let inner_end = end.saturating_sub("</autoFilter>".len());
            let inner = &text[tag_end_incl..inner_end];
            let merged_inner = if let Some(old) = old_ref.as_deref() {
                merge_filter_columns(inner, old, reference)
            } else {
                String::new()
            };
            let mut open = String::from("<autoFilter");
            open.push_str(&format!(" ref=\"{}\"", xml_escape(reference)));
            open.push_str(&render_other_attributes(&attrs, &["ref", "min", "max"]));
            let block = if merged_inner.trim().is_empty() {
                format!("{open}/>")
            } else {
                format!("{open}>{merged_inner}</autoFilter>")
            };
            let mut out = String::with_capacity(text.len() + block.len());
            out.push_str(&text[..start]);
            out.push_str(&block);
            out.push_str(&text[end..]);
            out.into_bytes()
        }
    }
}

/// 自动筛选范围变化时保留仍在范围内的 `<filterColumn>`（按新起始列重写 colId），范围外规则移除。
pub(super) fn merge_filter_columns(inner: &str, old_ref: &str, new_ref: &str) -> String {
    let old_range = parse_a1_range(old_ref);
    let new_range = parse_a1_range(new_ref);
    let (Some(old_range), Some(new_range)) = (old_range, new_range) else {
        return inner.to_string();
    };
    if old_range.start_col == new_range.start_col && old_range.end_col == new_range.end_col {
        return inner.to_string();
    }
    let mut out = String::with_capacity(inner.len());
    let mut cursor = 0usize;
    for (start, end) in collect_element_spans(inner, "filterColumn") {
        out.push_str(&inner[cursor..start]);
        cursor = end;
        let tag_end = find_tag_end(inner, start).map(|i| i + 1).unwrap_or(end);
        let tag = &inner[start..tag_end];
        let attrs = parse_raw_attributes(tag);
        let Some(col_id) = attr_value(&attrs, "colId").and_then(|v| v.parse::<u32>().ok()) else {
            continue;
        };
        let absolute = old_range.start_col + col_id;
        if absolute < new_range.start_col || absolute > new_range.end_col {
            continue;
        }
        let new_col_id = absolute - new_range.start_col;
        let mut new_tag = String::from("<filterColumn");
        new_tag.push_str(&format!(" colId=\"{new_col_id}\""));
        new_tag.push_str(&render_other_attributes(&attrs, &["colId", "min", "max"]));
        new_tag.push('>');
        out.push_str(&new_tag);
        out.push_str(&inner[tag_end..end]);
    }
    out.push_str(&inner[cursor..]);
    out
}

/// 更新工作表 `<dataValidations>` 下拉列表定义。
pub(super) fn patch_worksheet_data_validations(
    xml: &[u8],
    dvs: &[crate::doc::xlsx_styles::XlsxDataValidationDef],
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let span = find_element_span(text, "dataValidations", 0);
    let mut container_attrs: Vec<(String, String)> = Vec::new();

    // 1. 保留原表中未建模（非 list 类型）的验证规则原始 XML，逐字节透传。
    let mut kept: Vec<String> = Vec::new();
    if let Some((start, end, _)) = span {
        if let Some(tag_end) = find_tag_end(text, start) {
            container_attrs = parse_raw_attributes(&text[start..tag_end]);
        }
        let inner = &text[start..end];
        for (cs, ce) in collect_element_spans(inner, "dataValidation") {
            let raw = &inner[cs..ce];
            let attrs = parse_raw_attributes(raw);
            if attr_value(&attrs, "type").unwrap_or("") != "list" {
                kept.push(raw.to_string());
            }
        }
    }

    // 2. 生成 app 管理的 list 规则。
    let mut generated: Vec<String> = Vec::with_capacity(dvs.len());
    for dv in dvs {
        let joined = dv.options.join(",");
        generated.push(format!(
            "<dataValidation type=\"list\" allowBlank=\"1\" sqref=\"{}\"><formula1>&quot;{}&quot;</formula1></dataValidation>",
            xml_escape(&dv.sqref),
            xml_escape(&joined)
        ));
    }

    let merged = if kept.is_empty() && generated.is_empty() {
        String::new()
    } else {
        format!(
            "<dataValidations count=\"{}\"{}>{}{}</dataValidations>",
            kept.len() + generated.len(),
            render_other_attributes(&container_attrs, &["count"]),
            kept.join(""),
            generated.join("")
        )
    };

    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher
        .upsert_slot(WorksheetChildSlot::DataValidations, &merged)
        .is_ok()
    {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}

/// 判断一条 `<cfRule>` 是否属于 app 建模的 4 类规则（dataBar / colorScale / cellIs gt-lt）。
pub(super) fn cf_rule_is_modeled(raw: &str) -> bool {
    let attrs = parse_raw_attributes(raw);
    match attr_value(&attrs, "type").unwrap_or("") {
        "dataBar" | "colorScale" => true,
        "cellIs" => matches!(
            attr_value(&attrs, "operator"),
            Some("greaterThan") | Some("lessThan")
        ),
        _ => false,
    }
}

/// 更新工作表 `<conditionalFormatting>` 规则（dataBar / colorScale / cellIs 大于·小于），
/// 未建模规则（iconSet / expression / 其他 cellIs 运算符等）按原始 XML 保留并合并。
pub(super) fn patch_worksheet_conditional_formats(
    xml: &[u8],
    cfs: &[crate::doc::xlsx_styles::XlsxConditionalFormatDef],
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let blocks = collect_element_spans(text, "conditionalFormatting");

    let mut kept_blocks: Vec<String> = Vec::new();
    for (bs, be) in &blocks {
        let block = &text[*bs..*be];
        let open_end = find_tag_end(block, 0).map(|i| i + 1).unwrap_or(block.len());
        let sqref = attr_value(&parse_raw_attributes(&block[..open_end]), "sqref")
            .unwrap_or("")
            .to_string();
        let mut kept_rules: Vec<String> = Vec::new();
        for (rs, re) in collect_element_spans(block, "cfRule") {
            let raw = &block[rs..re];
            if !cf_rule_is_modeled(raw) {
                kept_rules.push(raw.to_string());
            }
        }
        if !kept_rules.is_empty() {
            kept_blocks.push(format!(
                "<conditionalFormatting sqref=\"{}\">{}</conditionalFormatting>",
                xml_escape(&sqref),
                kept_rules.join("")
            ));
        }
    }

    let mut generated = String::new();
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
        generated.push_str(&format!(
            "<conditionalFormatting sqref=\"{}\">",
            xml_escape(&cf.sqref)
        ));
        match cf.kind.as_str() {
            "data_bar" => {
                let argb = to_argb(cf.color.as_deref().unwrap_or("#C24A2A"));
                generated.push_str(&format!(
                    "<cfRule type=\"dataBar\" priority=\"{prio}\"><dataBar><cfvo type=\"min\"/><cfvo type=\"max\"/><color rgb=\"{argb}\"/></dataBar></cfRule>"
                ));
            }
            "color_scale" => {
                let c0 = to_argb(cf.low_color.as_deref().unwrap_or("#FEE2E2"));
                let c1 = to_argb(cf.mid_color.as_deref().unwrap_or("#FEF3C7"));
                let c2 = to_argb(cf.high_color.as_deref().unwrap_or("#DCFCE7"));
                generated.push_str(&format!(
                    "<cfRule type=\"colorScale\" priority=\"{prio}\"><colorScale><cfvo type=\"min\"/><cfvo type=\"percentile\" val=\"50\"/><cfvo type=\"max\"/><color rgb=\"{c0}\"/><color rgb=\"{c1}\"/><color rgb=\"{c2}\"/></colorScale></cfRule>"
                ));
            }
            "highlight_gt" => {
                let thr = cf.threshold.unwrap_or(0.0);
                generated.push_str(&format!(
                    "<cfRule type=\"cellIs\" operator=\"greaterThan\" priority=\"{prio}\"><formula>{thr}</formula></cfRule>"
                ));
            }
            _ => {
                let thr = cf.threshold.unwrap_or(0.0);
                generated.push_str(&format!(
                    "<cfRule type=\"cellIs\" operator=\"lessThan\" priority=\"{prio}\"><formula>{thr}</formula></cfRule>"
                ));
            }
        }
        generated.push_str("</conditionalFormatting>");
    }

    let merged = format!("{}{}", kept_blocks.join(""), generated);
    let Ok(mut patcher) = WorksheetOrderedPatcher::new(xml) else {
        return xml.to_vec();
    };
    if patcher
        .upsert_slot(WorksheetChildSlot::ConditionalFormatting, &merged)
        .is_ok()
    {
        patcher.into_bytes()
    } else {
        xml.to_vec()
    }
}


pub(super) fn patch_worksheet_drawing_ref(xml: &[u8], rid: Option<&str>) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(xml) else {
        return xml.to_vec();
    };
    let drawings = drawing_elements(text);
    let has_external = drawings
        .iter()
        .any(|(_, _, id)| id.as_deref() != Some("rIdBinderDrawing"));

    let mut out = text.to_string();
    // 移除 Binder 自己写入的 drawing 引用（兼容空白与自闭合写法），绝不触碰原生绘图。
    for (start, end, id) in drawings.iter().rev() {
        if id.as_deref() == Some("rIdBinderDrawing") {
            out.replace_range(*start..*end, "");
        }
    }

    let Some(rid) = rid else {
        return out.into_bytes();
    };
    if has_external {
        // 保护性兜底：调用方应已在写入前返回明确错误，这里禁止追加第二个 <drawing>。
        return out.into_bytes();
    }

    if !out.contains("xmlns:r=") {
        if let Some(ws_pos) = out.find("<worksheet ") {
            out.insert_str(
                ws_pos + "<worksheet ".len(),
                "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" ",
            );
        }
    }
    if let Ok(mut patcher) = WorksheetOrderedPatcher::new(out.as_bytes()) {
        if patcher
            .insert_at_slot(WorksheetChildSlot::Drawing, &format!("<drawing r:id=\"{rid}\"/>"))
            .is_ok()
        {
            return patcher.into_bytes();
        }
    }
    if let Some(pos) = out.rfind("</worksheet>") {
        out.insert_str(pos, &format!("<drawing r:id=\"{rid}\"/>"));
    }
    out.into_bytes()
}

/// 提取 `<c ...>` 起始标签内的 `r`、`s` 属性及是否包含复杂公式（shared/array）。
pub(super) struct ParsedCellSpan {
    col: u32,
    style_attr: Option<String>,
    has_formula: bool,
    has_complex_formula: bool,
    has_cached_value: bool,
    raw: Vec<u8>,
}

/// 剥离单个公式单元格 `<c>...</c>` 中的 `<v>...</v>` 缓存，保留 `<f>` 与其余子节点。
pub(super) fn strip_cached_value_from_formula_cell(cell_bytes: &[u8]) -> Option<Vec<u8>> {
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
pub(super) fn parse_row_cells(row_bytes: &[u8], row_0: u32) -> Result<(Vec<u8>, Vec<u8>, Vec<ParsedCellSpan>), IpcError> {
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
pub(super) fn patch_worksheet_xml(
    xml: &[u8],
    row_patches: &BTreeMap<u32, BTreeMap<u32, XlsxCellPatchOp>>,
    dirty_formula_cells: &BTreeMap<u32, BTreeSet<u32>>,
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

        // 仅当该行既无单元格补丁、也不含本次被污染公式格时，整行字节级原样拷贝。
        let dirty_row = dirty_formula_cells.get(&rspan.row_0);
        if col_patches_opt.is_none() && dirty_row.is_none() {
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

        if col_patches.is_empty() && dirty_row.is_none() {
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
            // 未改单元格：仅当该坐标属于本次污染的公式格时才剥离 `<v>`，其余逐字节保留。
            let is_dirty_formula = dirty_row
                .map(|cols| cols.contains(&ec.col))
                .unwrap_or(false);
            if is_dirty_formula && ec.has_formula && ec.has_cached_value {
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

