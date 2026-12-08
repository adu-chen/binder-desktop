//! Phase 3 WP-3.1a · XLSX UDE 只读原语：
//! - `xlsx_op_catalog`（S0 本地确定性）：按域/关键词查询 XLSX UDE 算子目录与可用性；
//! - `xlsx_inspect`（S0 只读）：0-based 坐标 + 稳定 `sheetId` 的工作簿/工作表/范围观测，
//!   会话优先（含未保存草稿），无会话时回退磁盘只读解析；含 L1 基础诊断与只读原件派生草稿引导。
//!
//! 两者均不写盘、不推进会话 revision；写能力由 WP-3.1b `xlsx_edit` 承接。

use crate::ag::blocks::AgentReadContext;
use crate::doc::native_xlsx::{XlsxCell, XlsxCellValue, XlsxSheetMeta, XlsxWorkbookOverview};
use crate::ipc::IpcError;
use serde_json::{json, Value};

const DEFAULT_ROWS: u32 = 50;
const DEFAULT_COLS: u32 = 20;
const DEFAULT_MAX_CELLS: usize = 2_000;
const MAX_INSPECT_CELLS: usize = 5_000;

/// OpenAI function-calling schema for `xlsx_op_catalog`。
pub fn xlsx_op_catalog_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "xlsx_op_catalog",
            "description": "查询 XLSX UDE 算子目录（按域/关键词按需展开）。返回每个算子的参数、示例与可用性：ready 的可立即调用（xlsx_inspect / xlsx_lint / xlsx_edit），planned 表示当前不可执行（sheet.* 请用 invoke_action workbook.manage_sheet，layout.auto_fit 属前端 Ribbon）。坐标统一 0-based、sheetId 稳定。",
            "parameters": {
                "type": "object",
                "properties": {
                    "domain": {
                        "type": "string",
                        "description": "限定域 id：inspect / cell / style / merge / layout / filter / chart / cf / dv / page / data"
                    },
                    "query": {
                        "type": "string",
                        "description": "按算子名或描述关键词过滤（不区分大小写）"
                    }
                }
            }
        }
    })
}

/// OpenAI function-calling schema for `xlsx_inspect`。
pub fn xlsx_inspect_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "xlsx_inspect",
            "description": "只读观测 XLSX 工作簿/工作表/矩形范围：0-based 坐标 + 稳定 sheetId，返回单元格值/公式/样式摘要、合并区、图表、条件格式、数据验证、页面设置与 L1 基础诊断。若工作簿存在可编辑会话则读取权威草稿（含未保存修改），否则读取磁盘原件；原件只读时返回 draft_guidance 引导创建可编辑副本。本工具绝不写盘。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": { "type": "string", "description": "工作区内的 .xlsx 相对路径" },
                    "sheetId": { "type": "string", "description": "稳定工作表 id（省略时取第一张表；可传名称）" },
                    "startRow": { "type": "integer", "description": "起始行（0-based，默认 0）" },
                    "startCol": { "type": "integer", "description": "起始列（0-based，默认 0）" },
                    "endRow": { "type": "integer", "description": "结束行（含，默认 startRow+49）" },
                    "endCol": { "type": "integer", "description": "结束列（含，默认 startCol+19）" },
                    "maxCells": { "type": "integer", "description": "单次返回单元格上限（默认 2000，最高 5000）" },
                    "include": {
                        "type": "array",
                        "items": { "type": "string", "enum": ["overview", "cells", "diagnostics"] },
                        "description": "按需返回的投影，默认全部"
                    }
                },
                "required": ["relPath"]
            }
        }
    })
}

fn catalog_json() -> Value {
    let planned = |op: &str, domain: &str, args: Value, example: Value| {
        json!({
            "op": op,
            "domain": domain,
            "status": "planned",
            "available": false,
            "implementedBy": "xlsx_edit (WP-3.1b)",
            "args": args,
            "example": example,
        })
    };
    json!({
        "coordinateBase": "zero_based",
        "sheetIdStable": true,
        "queryHint": "本目录只读；ready 算子可直接调用，planned 表示当前不可执行（sheet.* 走 workbook.manage_sheet，layout.auto_fit 属前端）",
        "domains": [
            {
                "id": "inspect",
                "label": "读取与诊断",
                "status": "ready",
                "ops": [
                    {
                        "op": "xlsx_inspect",
                        "domain": "inspect",
                        "status": "ready",
                        "available": true,
                        "description": "工作簿/工作表/范围只读观测：值、公式、样式摘要、合并、图表、条件格式、数据验证、页面设置、L1 诊断",
                        "args": {
                            "relPath": "string",
                            "sheetId": "string?",
                            "startRow": "u32?",
                            "startCol": "u32?",
                            "endRow": "u32?",
                            "endCol": "u32?",
                            "maxCells": "u32?",
                            "include": "array<overview|cells|diagnostics>?"
                        },
                        "example": { "relPath": "budget.draft.xlsx", "sheetId": "1", "startRow": 0, "endRow": 19, "startCol": 0, "endCol": 7 }
                    },
                    {
                        "op": "xlsx_op_catalog",
                        "domain": "inspect",
                        "status": "ready",
                        "available": true,
                        "description": "查询本目录（domain/query 过滤）",
                        "args": { "domain": "string?", "query": "string?" },
                        "example": { "domain": "cell" }
                    },
                    {
                        "op": "xlsx_lint",
                        "domain": "inspect",
                        "status": "ready",
                        "available": true,
                        "description": "全表只读体检：公式错误值/错误文本/公式内 #REF!、合并区重叠、图表源空或越界、条件格式/数据验证 sqref 非法；超预算显式 truncated",
                        "args": {
                            "relPath": "string",
                            "sheetIds": "array<string>?",
                            "maxCells": "u32?"
                        },
                        "example": { "relPath": "budget.draft.xlsx", "maxCells": 200000 }
                    }
                ]
            },
            {
                "id": "cell",
                "label": "单元格与公式",
                "status": "ready",
                "ops": [
                    {
                        "op": "cell.set_values",
                        "domain": "cell",
                        "status": "ready",
                        "available": true,
                        "implementedBy": "xlsx_edit",
                        "args": { "sheetId": "string", "startRow": "u32", "startCol": "u32", "values": "array<array<value>>" },
                        "example": { "op": "cell.set_values", "sheetId": "1", "startRow": 1, "startCol": 0, "values": [["收入", 1200]] }
                    },
                    {
                        "op": "cell.set_formulas",
                        "domain": "cell",
                        "status": "ready",
                        "available": true,
                        "implementedBy": "xlsx_edit",
                        "args": { "sheetId": "string", "startRow": "u32", "startCol": "u32", "formulas": "array<array<string>>" },
                        "example": { "op": "cell.set_formulas", "sheetId": "1", "startRow": 1, "startCol": 2, "formulas": [["=B2*C2"]] }
                    },
                    {
                        "op": "cell.clear",
                        "domain": "cell",
                        "status": "ready",
                        "available": true,
                        "implementedBy": "xlsx_edit",
                        "args": { "sheetId": "string", "range": "range" },
                        "example": { "op": "cell.clear", "sheetId": "1", "range": { "startRow": 5, "endRow": 5, "startCol": 0, "endCol": 3 } }
                    }
                ]
            },
            {
                "id": "style",
                "label": "样式与数字格式",
                "status": "ready",
                "ops": [
                    {
                        "op": "style.apply_range",
                        "domain": "style",
                        "status": "ready",
                        "available": true,
                        "implementedBy": "xlsx_edit",
                        "args": { "sheetId": "string", "range": "range", "patch": "XlsxStylePatch" },
                        "example": { "op": "style.apply_range", "sheetId": "1", "range": { "startRow": 0, "endRow": 0, "startCol": 0, "endCol": 3 }, "patch": { "bold": true, "bgColor": "#F8F5EC" } }
                    },
                    planned("style.apply_ranges", "style", json!({ "sheetId": "string", "targets": "array<{range,patch}>" }), json!({ "sheetId": "1", "targets": [{ "range": { "startRow": 1, "endRow": 1, "startCol": 0, "endCol": 3 }, "patch": { "bgColor": "#F1F2EC" } }] }))
                ]
            },
            {
                "id": "merge",
                "label": "合并与表结构",
                "status": "ready",
                "ops": [
                    {"op":"merge.set","domain":"merge","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","range":"range","merge":"bool"},"example":{"op":"merge.set","sheetId":"1","range":{"startRow":0,"endRow":0,"startCol":0,"endCol":3},"merge":true}},
                    {"op":"sheet.add","domain":"merge","status":"ready","available":true,"implementedBy":"invoke_action:workbook.manage_sheet","args":{"name":"string"},"example":{"op":"sheet.add","name":"汇总"}},
                    {"op":"sheet.rename","domain":"merge","status":"ready","available":true,"implementedBy":"invoke_action:workbook.manage_sheet","args":{"sheetId":"string","name":"string"},"example":{"op":"sheet.rename","sheetId":"2","name":"月度汇总"}},
                    {"op":"sheet.duplicate","domain":"merge","status":"ready","available":true,"implementedBy":"invoke_action:workbook.manage_sheet","args":{"sheetId":"string"},"example":{"op":"sheet.duplicate","sheetId":"2"}},
                    {"op":"sheet.delete","domain":"merge","status":"ready","available":true,"implementedBy":"invoke_action:workbook.manage_sheet","args":{"sheetId":"string"},"example":{"op":"sheet.delete","sheetId":"3"}}
                ]
            },
            {
                "id": "layout",
                "label": "布局与自动列宽",
                "status": "ready",
                "ops": [
                    {"op":"layout.set_dimensions","domain":"layout","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","colWidths":"map<col,width>?","rowHeights":"map<row,height>?"},"example":{"op":"layout.set_dimensions","sheetId":"1","colWidths":{"0":18}}},
                    {"op":"layout.freeze","domain":"layout","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","rows":"u32","cols":"u32"},"example":{"op":"layout.freeze","sheetId":"1","rows":1,"cols":0}},
                    {"op":"layout.hide","domain":"layout","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","rows":"array<u32>?","cols":"array<u32>?"},"example":{"op":"layout.hide","sheetId":"1","rows":[3]}},
                    {"op":"layout.auto_fit","domain":"layout","status":"planned","available":false,"implementedBy":"ED Ribbon（前端文本测量，代理侧不提供）","args":{"sheetId":"string","cols":"array<u32>"},"example":{"op":"layout.auto_fit","sheetId":"1","cols":[0,1,2]}}
                ]
            },
            {
                "id": "filter",
                "label": "筛选",
                "status": "ready",
                "ops": [
                    {"op":"filter.set_range","domain":"filter","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","range":"range"},"example":{"op":"filter.set_range","sheetId":"1","range":{"startRow":0,"endRow":99,"startCol":0,"endCol":5}}}
                ]
            },
            {
                "id": "chart",
                "label": "图表",
                "status": "ready",
                "ops": [
                    {"op":"chart.upsert","domain":"chart","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","chart":"XlsxChartDef"},"example":{"op":"chart.upsert","sheetId":"1","chart":{"id":"chart-1","kind":"bar","title":"月度对比","rangeRef":"A1:B6"}}},
                    {"op":"chart.delete","domain":"chart","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","chartId":"string"},"example":{"op":"chart.delete","sheetId":"1","chartId":"chart-1"}}
                ]
            },
            {
                "id": "cf",
                "label": "条件格式",
                "status": "ready",
                "ops": [
                    {"op":"cf.upsert","domain":"cf","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","rule":"XlsxConditionalFormatDef"},"example":{"op":"cf.upsert","sheetId":"1","rule":{"sqref":"B2:B20","kind":"data_bar","color":"#C24A2A"}}},
                    {"op":"cf.delete","domain":"cf","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","sqref":"string"},"example":{"op":"cf.delete","sheetId":"1","sqref":"B2:B20"}}
                ]
            },
            {
                "id": "dv",
                "label": "数据验证",
                "status": "ready",
                "ops": [
                    {"op":"validation.upsert","domain":"dv","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","sqref":"string","options":"array<string>"},"example":{"op":"validation.upsert","sheetId":"1","sqref":"C2:C50","options":["进行中","已完成"]}},
                    {"op":"validation.delete","domain":"dv","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","sqref":"string"},"example":{"op":"validation.delete","sheetId":"1","sqref":"C2:C50"}}
                ]
            },
            {
                "id": "page",
                "label": "打印设置",
                "status": "ready",
                "ops": [
                    {"op":"page.set_setup","domain":"page","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","setup":"XlsxPageSetup"},"example":{"op":"page.set_setup","sheetId":"1","setup":{"orientation":"landscape","paperSize":"A4","margin":"narrow","fitToPage":"fit_width"}}}
                ]
            },
            {
                "id": "data",
                "label": "数据操作",
                "status": "ready",
                "ops": [
                    {"op":"data.replace","domain":"data","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","query":"string","replacement":"string"},"example":{"op":"data.replace","sheetId":"1","query":"待定","replacement":"已完成"}},
                    {"op":"data.sort","domain":"data","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","range":"range","keys":"array<{colOffset,ascending}>","hasHeader":"bool"},"example":{"sheetId":"1","range":{"startRow":0,"endRow":99,"startCol":0,"endCol":5},"keys":[{"colOffset":1,"ascending":false}],"hasHeader":true}},
                    {"op":"data.dedupe","domain":"data","status":"ready","available":true,"implementedBy":"xlsx_edit","args":{"sheetId":"string","range":"range","hasHeader":"bool"},"example":{"sheetId":"1","range":{"startRow":0,"endRow":99,"startCol":0,"endCol":5},"hasHeader":true}}
                ]
            }
        ]
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-322
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=XlsxUdeCatalogQuery | out=XlsxUdeDomainAndOperatorCatalogJson | effect=none | does_not=writeWorkbookOrResolveAgentPaths
 */
/// 执行 `xlsx_op_catalog`：按 domain / query 过滤目录。
pub(super) fn exec_xlsx_op_catalog(
    _ctx: &AgentReadContext,
    args: &Value,
) -> Result<String, IpcError> {
    let catalog = catalog_json();
    let domain = args.get("domain").and_then(Value::as_str).map(str::trim).filter(|v| !v.is_empty());
    let query = args.get("query").and_then(Value::as_str).map(str::trim).filter(|v| !v.is_empty());
    if let Some(domain) = domain {
        if !catalog["domains"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|row| row["id"] == domain))
        {
            return Err(IpcError::new(
                "AG_XLSX_DOMAIN_UNKNOWN",
                &format!("未知的 XLSX UDE 域 `{domain}`（可用：inspect/cell/style/merge/layout/filter/chart/cf/dv/page/data）"),
                false,
                false,
            ));
        }
    }
    let query_lower = query.map(|value| value.to_lowercase());
    let matches_query = |value: &Value| -> bool {
        let Some(query) = query_lower.as_ref() else {
            return true;
        };
        ["op", "description", "label", "id"]
            .iter()
            .filter_map(|key| value.get(*key).and_then(Value::as_str))
            .any(|text| text.to_lowercase().contains(query))
    };
    let domains: Vec<Value> = catalog["domains"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|row| domain.is_none_or(|domain| row["id"] == domain))
        .filter_map(|row| {
            let ops: Vec<Value> = row["ops"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|op| matches_query(op))
                .collect();
            let domain_matches = matches_query(&row);
            if ops.is_empty() && !domain_matches {
                return None;
            }
            let mut row = row;
            if let Some(object) = row.as_object_mut() {
                object.insert("ops".to_string(), Value::Array(ops));
            }
            Some(row)
        })
        .collect();
    let ready_ops = domains
        .iter()
        .flat_map(|domain| domain["ops"].as_array().cloned().unwrap_or_default())
        .filter(|op| op["status"] == "ready")
        .count();
    Ok(json!({
        "coordinateBase": catalog["coordinateBase"],
        "sheetIdStable": catalog["sheetIdStable"],
        "queryHint": catalog["queryHint"],
        "domain": domain,
        "query": query,
        "matchedReadyOps": ready_ops,
        "domains": domains,
    })
    .to_string())
}

fn arg_u32(args: &Value, key: &str, default: u32) -> u32 {
    args.get(key)
        .and_then(Value::as_u64)
        .map(|value| value.min(u32::MAX as u64) as u32)
        .unwrap_or(default)
}

fn project_sheet_summary(sheet: &XlsxSheetMeta) -> Value {
    json!({
        "sheetId": sheet.sheet_id,
        "name": sheet.name,
        "rowCount": sheet.row_count,
        "colCount": sheet.col_count,
        "protected": sheet.protected,
        "freezeRow": sheet.freeze_row,
        "freezeCol": sheet.freeze_col,
        "mergeCount": sheet.merges.len(),
        "chartCount": sheet.charts.len(),
        "conditionalFormatCount": sheet.conditional_formats.len(),
        "dataValidationCount": sheet.data_validations.len(),
        "autoFilterRef": sheet.auto_filter_ref,
        "hiddenRowCount": sheet.hidden_rows.len(),
        "hiddenColCount": sheet.hidden_cols.len(),
    })
}

fn project_cell(cell: &XlsxCell, overview: &XlsxWorkbookOverview) -> Value {
    let style = cell
        .style_index
        .and_then(|index| overview.styles.get(index as usize))
        .and_then(|style| serde_json::to_value(style).ok())
        .unwrap_or(Value::Null);
    json!({
        "row": cell.row,
        "col": cell.col,
        "address": cell.address,
        "value": serde_json::to_value(&cell.value).unwrap_or(Value::Null),
        "formula": cell.formula,
        "cacheState": cell.cache_state,
        "styleIndex": cell.style_index,
        "style": style,
    })
}

fn merge_overlap_count(merges: &[crate::doc::native_xlsx::XlsxMergeRange]) -> usize {
    let mut count = 0;
    for (index, a) in merges.iter().enumerate() {
        for b in merges.iter().skip(index + 1) {
            let disjoint = a.end_row < b.start_row
                || a.start_row > b.end_row
                || a.end_col < b.start_col
                || a.start_col > b.end_col;
            if !disjoint {
                count += 1;
            }
        }
    }
    count
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-323
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=AgentReadContextAndXlsxInspectTarget | out=ZeroBasedSheetSnapshotWithDiagnosticsJson | effect=fs | does_not=advanceSessionRevisionOrWriteWorkbook
 */
/// 执行 `xlsx_inspect`：会话优先、磁盘回退的只读观测。
pub(super) fn exec_xlsx_inspect(
    ctx: &AgentReadContext,
    args: &Value,
) -> Result<String, IpcError> {
    let raw_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let (rel_path, abs_path) = super::spreadsheet_tools::resolve_spreadsheet_path(ctx, raw_path)?;

    let include: Vec<String> = args
        .get("include")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(|value| value.trim().to_lowercase())
                .collect()
        })
        .unwrap_or_else(|| vec!["overview".into(), "cells".into(), "diagnostics".into()]);
    let wants = |key: &str| include.is_empty() || include.iter().any(|value| value == key);

    let session = crate::ed::xlsx_session::inspect_open_session_snapshot(ctx.root(), &rel_path)?;
    let (overview, source, session_meta) = match &session {
        Some(snapshot) => (
            snapshot.overview.clone(),
            "session",
            json!({
                "open": true,
                "revision": snapshot.revision,
                "persistedRevision": snapshot.persisted_revision,
                "dirty": snapshot.dirty,
                "canUndo": snapshot.can_undo,
                "canRedo": snapshot.can_redo,
            }),
        ),
        None => {
            let bytes = std::fs::read(&abs_path).map_err(|error| {
                IpcError::new(
                    "AG_XLSX_READ_FAILED",
                    &format!("读取工作簿失败：{error}"),
                    false,
                    false,
                )
            })?;
            let overview = crate::doc::native_xlsx::inspect_workbook_bytes(&bytes)?;
            (overview, "readonly_disk", json!({ "open": false }))
        }
    };

    let sheet_selector = args
        .get("sheetId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let sheet = match sheet_selector {
        Some(selector) => overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == selector || sheet.name == selector)
            .ok_or_else(|| {
                IpcError::new(
                    "AG_XLSX_SHEET_NOT_FOUND",
                    &format!("未找到工作表 `{selector}`（请传稳定 sheetId 或表名）"),
                    false,
                    false,
                )
            })?,
        None => overview.sheets.first().ok_or_else(|| {
            IpcError::new("AG_XLSX_NO_SHEET", "工作簿没有任何工作表", false, false)
        })?,
    };

    let mut payload = json!({
        "relPath": rel_path,
        "source": source,
        "coordinateBase": "zero_based",
        "sheetIdStable": true,
        "session": session_meta,
        "workbook": {
            "date1904": overview.date1904,
            "workbookProtected": overview.workbook_protected,
            "sheetCount": overview.sheets.len(),
            "styleCount": overview.styles.len(),
            "sheets": overview.sheets.iter().map(project_sheet_summary).collect::<Vec<_>>(),
        },
        "sheet": {
            "sheetId": sheet.sheet_id,
            "name": sheet.name,
            "rowCount": sheet.row_count,
            "colCount": sheet.col_count,
            "merges": serde_json::to_value(&sheet.merges).unwrap_or(Value::Null),
            "charts": serde_json::to_value(&sheet.charts).unwrap_or(Value::Null),
            "conditionalFormats": serde_json::to_value(&sheet.conditional_formats).unwrap_or(Value::Null),
            "dataValidations": serde_json::to_value(&sheet.data_validations).unwrap_or(Value::Null),
            "pivotTables": serde_json::to_value(&sheet.pivot_tables).unwrap_or(Value::Null),
            "pageSetup": serde_json::to_value(&sheet.page_setup).unwrap_or(Value::Null),
        },
    });

    let wants_cells = wants("cells") || wants("diagnostics");
    if wants_cells {
        let start_row = arg_u32(args, "startRow", 0);
        let start_col = arg_u32(args, "startCol", 0);
        let end_row = args
            .get("endRow")
            .and_then(Value::as_u64)
            .map(|value| value.min(u32::MAX as u64) as u32)
            .unwrap_or_else(|| start_row.saturating_add(DEFAULT_ROWS - 1))
            .max(start_row);
        let end_col = args
            .get("endCol")
            .and_then(Value::as_u64)
            .map(|value| value.min(u32::MAX as u64) as u32)
            .unwrap_or_else(|| start_col.saturating_add(DEFAULT_COLS - 1))
            .max(start_col);
        let max_cells = args
            .get("maxCells")
            .and_then(Value::as_u64)
            .map(|value| (value as usize).clamp(1, MAX_INSPECT_CELLS))
            .unwrap_or(DEFAULT_MAX_CELLS);
        let read_disk_range = |row0: u32,
                               row1: u32,
                               col0: u32,
                               col1: u32|
         -> Result<crate::doc::native_xlsx::XlsxRangeReadResult, IpcError> {
            let bytes = std::fs::read(&abs_path).map_err(|error| {
                IpcError::new(
                    "AG_XLSX_READ_FAILED",
                    &format!("读取工作簿失败：{error}"),
                    false,
                    false,
                )
            })?;
            crate::doc::native_xlsx::read_range_from_bytes(
                &bytes,
                &sheet.sheet_id,
                row0,
                row1,
                col0,
                col1,
                max_cells,
            )
        };
        let range = if session.is_some() {
            match crate::ed::xlsx_session::inspect_session_for_agent(
                ctx.root(),
                &rel_path,
                &sheet.sheet_id,
                start_row,
                end_row,
                start_col,
                end_col,
                max_cells,
            )? {
                Some((range, _)) => range,
                None => read_disk_range(start_row, end_row, start_col, end_col)?,
            }
        } else {
            read_disk_range(start_row, end_row, start_col, end_col)?
        };

        let cells: Vec<Value> = range
            .cells
            .iter()
            .map(|cell| project_cell(cell, &overview))
            .collect();
        if wants("cells") {
            payload["sheet"]["range"] = json!({
                "startRow": range.start_row,
                "endRow": range.end_row,
                "startCol": range.start_col,
                "endCol": range.end_col,
                "totalRows": range.total_rows,
                "totalCols": range.total_cols,
                "truncated": range.truncated,
                "cellCount": range.cells.len(),
            });
            payload["sheet"]["cells"] = Value::Array(cells.clone());
        }
        if wants("diagnostics") {
            let formula_errors: Vec<Value> = range
                .cells
                .iter()
                .filter_map(|cell| match &cell.value {
                    XlsxCellValue::Error(code) => Some(json!({
                        "sheetId": range.sheet_id,
                        "address": cell.address,
                        "error": code,
                        "formula": cell.formula,
                    })),
                    _ => None,
                })
                .collect();
            let invalid_chart_sources: Vec<Value> = sheet
                .charts
                .iter()
                .filter(|chart| {
                    chart.range_ref.trim().is_empty()
                        || crate::doc::native_xlsx::parse_a1_range(&chart.range_ref).is_none()
                })
                .map(|chart| {
                    json!({
                        "sheetId": sheet.sheet_id,
                        "chartId": chart.id,
                        "title": chart.title,
                        "rangeRef": chart.range_ref,
                    })
                })
                .collect();
            payload["diagnostics"] = json!({
                "rangeChecked": {
                    "startRow": range.start_row,
                    "endRow": range.end_row,
                    "startCol": range.start_col,
                    "endCol": range.end_col,
                },
                "formulaErrorCount": formula_errors.len(),
                "formulaErrors": formula_errors,
                "invalidChartSourceCount": invalid_chart_sources.len(),
                "invalidChartSources": invalid_chart_sources,
                "mergeOverlapCount": merge_overlap_count(&sheet.merges),
                "notes": [
                    "诊断基于当前可见范围与工作表元数据；未求值公式不在此列。"
                ],
            });
        }
    }

    let draft_guidance = if session.is_none()
        && !crate::workspace::listing::is_editable_xlsx(ctx.root(), &rel_path)
    {
        json!({
            "reason": "readonly_original",
            "message": "标准 XLSX 原件只读：本工具仅做只读观测。如需修改，请先创建可编辑副本（*.draft.xlsx）再编辑。",
            "suggestedAction": "discover_actions",
            "suggestedQuery": "创建 XLSX 可编辑副本",
        })
    } else {
        Value::Null
    };
    payload["draftGuidance"] = draft_guidance;

    Ok(payload.to_string())
}

const DEFAULT_LINT_CELLS: usize = 200_000;
const MAX_LINT_CELLS: usize = 500_000;
const MAX_LINT_DIAGNOSTICS: usize = 500;
const XLSX_ERROR_TEXT_TOKENS: &[&str] = &[
    "#REF!", "#NAME?", "#DIV/0!", "#VALUE!", "#N/A", "#NUM!", "#NULL!", "#CALC!", "#SPILL!",
];

/// OpenAI function-calling schema for `xlsx_lint`。
pub fn xlsx_lint_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "xlsx_lint",
            "description": "只读全表体检 XLSX 工作簿（0-based + 稳定 sheetId）：扫描各工作表已用区域与元数据，报告公式错误值/错误文本/公式内 #REF!、合并区重叠、图表源无效或越界、条件格式/数据验证 sqref 非法。会话优先（含未保存草稿），无会话回退磁盘；绝不写盘。默认全部工作表，可用 sheetIds 限定；单次扫描总格数默认 200000、上限 500000，超出时 truncated=true 并只报告已扫描部分。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": { "type": "string", "description": "工作区内的 .xlsx 相对路径" },
                    "sheetIds": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "限定工作表（稳定 sheetId 或表名）；省略时扫描全部工作表"
                    },
                    "maxCells": { "type": "integer", "description": "单次扫描总格数上限（默认 200000，最高 500000）" }
                },
                "required": ["relPath"],
                "additionalProperties": true
            }
        }
    })
}

fn push_lint_diagnostic(
    diagnostics: &mut Vec<Value>,
    code: &str,
    severity: &str,
    sheet: &XlsxSheetMeta,
    address: Option<&str>,
    detail: String,
    suggestion: &str,
) {
    if diagnostics.len() >= MAX_LINT_DIAGNOSTICS {
        return;
    }
    diagnostics.push(json!({
        "code": code,
        "severity": severity,
        "sheetId": sheet.sheet_id,
        "sheetName": sheet.name,
        "address": address,
        "detail": detail,
        "suggestion": suggestion,
    }));
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-325
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=AgentReadContextAndXlsxLintTarget | out=WorkbookWideLintDiagnosticsJson | effect=fs | does_not=advanceSessionRevisionOrWriteWorkbook
 */
/// 执行 `xlsx_lint`：会话优先、磁盘回退的全表只读体检。
pub(super) fn exec_xlsx_lint(
    ctx: &AgentReadContext,
    args: &Value,
) -> Result<String, IpcError> {
    let raw_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let (rel_path, abs_path) = super::spreadsheet_tools::resolve_spreadsheet_path(ctx, raw_path)?;

    let session = crate::ed::xlsx_session::inspect_open_session_snapshot(ctx.root(), &rel_path)?;
    let (overview, source) = match &session {
        Some(snapshot) => (snapshot.overview.clone(), "session"),
        None => {
            let bytes = std::fs::read(&abs_path).map_err(|error| {
                IpcError::new(
                    "AG_XLSX_READ_FAILED",
                    &format!("读取工作簿失败：{error}"),
                    false,
                    false,
                )
            })?;
            (
                crate::doc::native_xlsx::inspect_workbook_bytes(&bytes)?,
                "readonly_disk",
            )
        }
    };
    let max_cells = args
        .get("maxCells")
        .and_then(Value::as_u64)
        .map(|value| (value as usize).clamp(1, MAX_LINT_CELLS))
        .unwrap_or(DEFAULT_LINT_CELLS);

    let requested: Vec<String> = args
        .get("sheetIds")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let mut targets: Vec<&XlsxSheetMeta> = Vec::new();
    if requested.is_empty() {
        targets.extend(overview.sheets.iter());
    } else {
        for selector in &requested {
            let sheet = overview
                .sheets
                .iter()
                .find(|sheet| &sheet.sheet_id == selector || &sheet.name == selector)
                .ok_or_else(|| {
                    IpcError::new(
                        "AG_XLSX_SHEET_NOT_FOUND",
                        &format!("未找到工作表 `{selector}`（请传稳定 sheetId 或表名）"),
                        false,
                        false,
                    )
                })?;
            targets.push(sheet);
        }
    }

    let mut diagnostics: Vec<Value> = Vec::new();
    let mut scanned_cells: usize = 0;
    let mut truncated = false;
    let mut sheet_count = 0usize;

    for sheet in &targets {
        sheet_count += 1;
        let remaining = max_cells.saturating_sub(scanned_cells);
        let range = if let Some(snapshot) = &session {
            let _ = snapshot;
            match crate::ed::xlsx_session::inspect_session_for_agent(
                ctx.root(),
                &rel_path,
                &sheet.sheet_id,
                0,
                sheet.row_count.saturating_sub(1),
                0,
                sheet.col_count.saturating_sub(1),
                remaining.max(1),
            )? {
                Some((range, _)) => range,
                None => {
                    truncated = true;
                    break;
                }
            }
        } else {
            if remaining == 0 {
                truncated = true;
                break;
            }
            let bytes = std::fs::read(&abs_path).map_err(|error| {
                IpcError::new(
                    "AG_XLSX_READ_FAILED",
                    &format!("读取工作簿失败：{error}"),
                    false,
                    false,
                )
            })?;
            crate::doc::native_xlsx::read_range_from_bytes(
                &bytes,
                &sheet.sheet_id,
                0,
                sheet.row_count.saturating_sub(1),
                0,
                sheet.col_count.saturating_sub(1),
                remaining,
            )?
        };
        scanned_cells += range.cells.len();

        for cell in &range.cells {
            match &cell.value {
                XlsxCellValue::Error(code) => push_lint_diagnostic(
                    &mut diagnostics,
                    "FORMULA_ERROR_VALUE",
                    "error",
                    sheet,
                    Some(cell.address.as_str()),
                    format!(
                        "单元格值为错误 `{code}`{}",
                        cell.formula
                            .as_deref()
                            .map(|formula| format!("（公式 {formula}）"))
                            .unwrap_or_default()
                    ),
                    "检查公式引用/除零/名称与参数，修正后重新计算。",
                ),
                XlsxCellValue::Text(text) => {
                    let trimmed = text.trim();
                    if XLSX_ERROR_TEXT_TOKENS
                        .iter()
                        .any(|token| trimmed.eq_ignore_ascii_case(token))
                    {
                        push_lint_diagnostic(
                            &mut diagnostics,
                            "FORMULA_ERROR_TEXT",
                            "error",
                            sheet,
                            Some(cell.address.as_str()),
                            format!("单元格显示错误文本 `{trimmed}`"),
                            "确认公式是否错误或被硬编码为错误文本，修正为有效值。",
                        );
                    }
                }
                _ => {}
            }
            if let Some(formula) = &cell.formula {
                if formula.to_ascii_uppercase().contains("#REF!") {
                    push_lint_diagnostic(
                        &mut diagnostics,
                        "FORMULA_BROKEN_REF",
                        "error",
                        sheet,
                        Some(cell.address.as_str()),
                        format!("公式包含失效引用：`{formula}`"),
                        "修复被删除行列或工作表导致的 #REF! 引用。",
                    );
                }
            }
        }

        for (index, left) in sheet.merges.iter().enumerate() {
            for right in sheet.merges.iter().skip(index + 1) {
                let disjoint = left.end_row < right.start_row
                    || left.start_row > right.end_row
                    || left.end_col < right.start_col
                    || left.start_col > right.end_col;
                if !disjoint {
                    push_lint_diagnostic(
                        &mut diagnostics,
                        "MERGE_OVERLAP",
                        "error",
                        sheet,
                        Some(left.ref_a1.as_str()),
                        format!("合并区 {} 与 {} 重叠", left.ref_a1, right.ref_a1),
                        "取消其中一个合并区或调整范围，避免 OOXML 非法重叠。",
                    );
                }
            }
        }

        for chart in &sheet.charts {
            let parsed = crate::doc::native_xlsx::parse_a1_range(&chart.range_ref);
            match parsed {
                None => push_lint_diagnostic(
                    &mut diagnostics,
                    "CHART_INVALID_SOURCE",
                    "warning",
                    sheet,
                    Some(chart.range_ref.as_str()),
                    format!("图表 `{}` 的数据源 `{}` 为空或无法解析", chart.id, chart.range_ref),
                    "将图表数据源设置为有效的 A1 区域（如 A1:B10）。",
                ),
                Some(range_ref) => {
                    if range_ref.end_row >= sheet.row_count || range_ref.end_col >= sheet.col_count {
                        push_lint_diagnostic(
                            &mut diagnostics,
                            "CHART_RANGE_OUT_OF_BOUNDS",
                            "warning",
                            sheet,
                            Some(chart.range_ref.as_str()),
                            format!(
                                "图表 `{}` 的数据源 `{}` 超出工作表已用范围 {}×{}",
                                chart.id, chart.range_ref, sheet.row_count, sheet.col_count
                            ),
                            "缩小图表数据源范围或先补齐数据。",
                        );
                    }
                }
            }
        }

        for rule in &sheet.conditional_formats {
            if crate::doc::native_xlsx::parse_a1_range(&rule.sqref).is_none() {
                push_lint_diagnostic(
                    &mut diagnostics,
                    "CONDITIONAL_FORMAT_INVALID_SQREF",
                    "warning",
                    sheet,
                    Some(rule.sqref.as_str()),
                    format!("条件格式 sqref `{}` 无法解析", rule.sqref),
                    "将条件格式应用到有效区域。",
                );
            }
        }
        for dv in &sheet.data_validations {
            if crate::doc::native_xlsx::parse_a1_range(&dv.sqref).is_none() {
                push_lint_diagnostic(
                    &mut diagnostics,
                    "DATA_VALIDATION_INVALID_SQREF",
                    "warning",
                    sheet,
                    Some(dv.sqref.as_str()),
                    format!("数据验证 sqref `{}` 无法解析", dv.sqref),
                    "将数据验证应用到有效区域。",
                );
            }
        }

        if range.truncated {
            truncated = true;
            break;
        }
        if scanned_cells >= max_cells {
            truncated = true;
            break;
        }
    }

    let error_count = diagnostics
        .iter()
        .filter(|item| item["severity"] == "error")
        .count();
    let warning_count = diagnostics
        .iter()
        .filter(|item| item["severity"] == "warning")
        .count();
    let mut by_code: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for item in &diagnostics {
        if let Some(code) = item["code"].as_str() {
            *by_code.entry(code.to_string()).or_insert(0) += 1;
        }
    }

    Ok(json!({
        "relPath": rel_path,
        "source": source,
        "coordinateBase": "zero_based",
        "sheetIdStable": true,
        "scanned": {
            "sheetCount": sheet_count,
            "cells": scanned_cells,
            "maxCells": max_cells,
            "truncated": truncated,
        },
        "summary": {
            "diagnosticCount": diagnostics.len(),
            "diagnosticsTruncated": diagnostics.len() >= MAX_LINT_DIAGNOSTICS,
            "errorCount": error_count,
            "warningCount": warning_count,
            "byCode": by_code,
        },
        "diagnostics": diagnostics,
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::blocks::AgentReadContext;

    fn blank_workbook(dir: &std::path::Path) -> std::path::PathBuf {
        let bytes = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("预算表")).unwrap();
        let path = dir.join("budget.xlsx");
        std::fs::write(&path, &bytes).unwrap();
        path
    }

    // covers: BR-AG-DATA-014
    #[test]
    fn catalog_filters_by_domain_and_query_and_marks_planned_ops_unavailable() {
        let dir = std::env::temp_dir().join(format!("ag-xlsx-cat-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let all = exec_xlsx_op_catalog(&ctx, &json!({})).unwrap();
        let all: Value = serde_json::from_str(&all).unwrap();
        assert_eq!(all["coordinateBase"], "zero_based");
        assert_eq!(all["sheetIdStable"], true);
        assert!(all["matchedReadyOps"].as_u64().unwrap() >= 2);

        let cell_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "cell" })).unwrap();
        let cell_only: Value = serde_json::from_str(&cell_only).unwrap();
        assert_eq!(cell_only["domains"].as_array().unwrap().len(), 1);
        let ops = cell_only["domains"][0]["ops"].as_array().unwrap();
        // WP-3.1b：cell 域算子已由 xlsx_edit 承接（ready），其余域仍为 planned。
        assert!(ops
            .iter()
            .all(|op| op["status"] == "ready"
                && op["available"] == true
                && op["implementedBy"] == "xlsx_edit"));
        let merge_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "merge" })).unwrap();
        let merge_only: Value = serde_json::from_str(&merge_only).unwrap();
        let merge_ops = merge_only["domains"][0]["ops"].as_array().unwrap();
        assert!(merge_ops.iter().any(|op| op["op"] == "sheet.add"
            && op["status"] == "ready"
            && op["implementedBy"] == "invoke_action:workbook.manage_sheet"));
        let layout_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "layout" })).unwrap();
        let layout_only: Value = serde_json::from_str(&layout_only).unwrap();
        assert!(layout_only["domains"][0]["ops"]
            .as_array()
            .unwrap()
            .iter()
            .any(|op| op["op"] == "layout.auto_fit"
                && op["status"] == "planned"
                && op["implementedBy"].as_str().unwrap_or("").contains("ED Ribbon")));

        let page_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "page" })).unwrap();
        let page_only: Value = serde_json::from_str(&page_only).unwrap();
        assert!(page_only["domains"][0]["ops"]
            .as_array()
            .unwrap()
            .iter()
            .all(|op| op["status"] == "ready" && op["implementedBy"] == "xlsx_edit"));
        let data_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "data" })).unwrap();
        let data_only: Value = serde_json::from_str(&data_only).unwrap();
        let data_ops = data_only["domains"][0]["ops"].as_array().unwrap();
        assert!(data_ops
            .iter()
            .any(|op| op["op"] == "data.replace" && op["status"] == "ready"));
        assert!(data_ops
            .iter()
            .any(|op| op["op"] == "data.sort" && op["status"] == "ready"));
        let chart_only = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "chart" })).unwrap();
        let chart_only: Value = serde_json::from_str(&chart_only).unwrap();
        assert!(chart_only["domains"][0]["ops"]
            .as_array()
            .unwrap()
            .iter()
            .all(|op| op["status"] == "ready" && op["implementedBy"] == "xlsx_edit"));

        let lint_query = exec_xlsx_op_catalog(&ctx, &json!({ "query": "lint" })).unwrap();
        let lint_query: Value = serde_json::from_str(&lint_query).unwrap();
        let lint_ops = lint_query["domains"][0]["ops"].as_array().unwrap();
        assert!(lint_ops.iter().any(|op| op["op"] == "xlsx_lint"
            && op["status"] == "ready"
            && op["args"]["sheetIds"].as_str().unwrap_or("").contains("array")));
        let style_domain = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "style" })).unwrap();
        let style_domain: Value = serde_json::from_str(&style_domain).unwrap();
        assert_eq!(style_domain["domains"][0]["status"], "ready");

        let query = exec_xlsx_op_catalog(&ctx, &json!({ "query": "subtotal" })).unwrap();
        let query: Value = serde_json::from_str(&query).unwrap();
        assert_eq!(query["domains"], json!([]));

        let bad = exec_xlsx_op_catalog(&ctx, &json!({ "domain": "nope" })).unwrap_err();
        assert_eq!(bad.code, "AG_XLSX_DOMAIN_UNKNOWN");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-014
    #[test]
    fn inspect_reads_blank_workbook_with_zero_based_coords_and_draft_guidance() {
        let dir = std::env::temp_dir().join(format!("ag-xlsx-inspect-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        blank_workbook(&dir);
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let out = exec_xlsx_inspect(&ctx, &json!({ "relPath": "budget.xlsx" })).unwrap();
        let out: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["source"], "readonly_disk");
        assert_eq!(out["coordinateBase"], "zero_based");
        assert_eq!(out["session"]["open"], false);
        assert_eq!(out["workbook"]["sheetCount"], 1);
        assert_eq!(out["sheet"]["name"], "预算表");
        assert_eq!(out["draftGuidance"]["reason"], "readonly_original");
        // 空表：范围读取无错误、诊断计数为 0
        assert_eq!(out["diagnostics"]["formulaErrorCount"], 0);
        assert_eq!(out["diagnostics"]["mergeOverlapCount"], 0);
        assert!(out["sheet"]["range"]["endRow"].as_u64().is_some());

        let bad_ext = exec_xlsx_inspect(&ctx, &json!({ "relPath": "notes.md" }))
            .expect_err("非表格后缀必须拒绝");
        assert_eq!(bad_ext.code, "AG_SPREADSHEET_UNSUPPORTED_EXT");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-014
    #[test]
    fn lint_reports_formula_errors_chart_source_and_sqref_problems() {
        let dir = std::env::temp_dir().join(format!("ag-xlsx-lint-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("体检")).unwrap();
        let (seed, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(
            &blank,
            &[
                crate::doc::native_xlsx::XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: crate::doc::native_xlsx::XlsxCellPatchOp::SetFormula {
                        formula: "=1/0".into(),
                    },
                },
                crate::doc::native_xlsx::XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: crate::doc::native_xlsx::XlsxCellPatchOp::SetFormula {
                        formula: "=#REF!A1".into(),
                    },
                },
                crate::doc::native_xlsx::XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 2,
                    action: crate::doc::native_xlsx::XlsxCellPatchOp::SetValue {
                        value: crate::doc::native_xlsx::XlsxCellValue::Text("#DIV/0!".into()),
                    },
                },
            ],
        )
        .unwrap();
        let sha = crate::doc::native_xlsx::sha256_hex(&seed);
        std::fs::write(dir.join("lint.xlsx"), &seed).unwrap();
        crate::workspace::listing::register_editable_xlsx(&dir, "lint.xlsx", "copy", None, &sha)
            .unwrap();

        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let _ = crate::ed::xlsx_session::open_or_get_session(&dir, &ws_id, "lint.xlsx", false, false)
            .unwrap();
        let chart: crate::doc::xlsx_styles::XlsxChartDef =
            serde_json::from_value(json!({
                "id": "chart-bad", "kind": "bar", "title": "坏图",
                "rangeRef": "not-a-range", "x": 0.0, "y": 0.0, "width": 320.0, "height": 200.0
            }))
            .unwrap();
        let cf: crate::doc::xlsx_styles::XlsxConditionalFormatDef =
            serde_json::from_value(json!({ "sqref": "bad!!", "kind": "data_bar" })).unwrap();
        let dv: crate::doc::xlsx_styles::XlsxDataValidationDef =
            serde_json::from_value(json!({ "sqref": "bad!!", "options": ["A"] })).unwrap();
        crate::ed::xlsx_session::commit_layout_update(
            &ws_id,
            "lint.xlsx",
            "1",
            Default::default(),
            Default::default(),
            None,
            None,
            None,
            None,
            None,
            None,
            Some(vec![dv]),
            Some(vec![cf]),
            Some(vec![chart]),
            None,
        )
        .unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let out = exec_xlsx_lint(&ctx, &json!({ "relPath": "lint.xlsx" })).unwrap();
        let out: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["source"], "session");
        assert_eq!(out["scanned"]["truncated"], false);
        let codes: Vec<&str> = out["diagnostics"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["code"].as_str())
            .collect();
        assert!(codes.contains(&"FORMULA_ERROR_VALUE"), "codes={codes:?}");
        assert!(codes.contains(&"FORMULA_BROKEN_REF"), "codes={codes:?}");
        assert!(codes.contains(&"FORMULA_ERROR_TEXT"), "codes={codes:?}");
        assert!(codes.contains(&"CHART_INVALID_SOURCE"), "codes={codes:?}");
        assert!(
            codes.contains(&"CONDITIONAL_FORMAT_INVALID_SQREF"),
            "codes={codes:?}"
        );
        assert!(
            codes.contains(&"DATA_VALIDATION_INVALID_SQREF"),
            "codes={codes:?}"
        );
        assert!(out["summary"]["errorCount"].as_u64().unwrap() >= 3);

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "lint.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
