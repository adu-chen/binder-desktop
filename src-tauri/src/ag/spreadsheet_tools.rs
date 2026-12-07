//! Phase 2 标准 XLSX 代理只读工具（承接 REQ-AG-018 / BR-AG-DATA-014 / X-SEQ-004）：
//! 复用 `crate::doc::table_preview::xlsx_to_sheets`（二进制解析归 DOC），提供：
//! 1. `read_spreadsheet_overview` — 工作表清单、行列规模与首行表头预览
//! 2. `read_spreadsheet_range` — 按 sheet 与 1-based 矩形范围分页读取单元格值

use crate::ag::blocks::AgentReadContext;
use crate::doc::table_preview::SheetData;
use crate::ipc::IpcError;
use std::path::PathBuf;

const MAX_RANGE_ROWS: usize = 100;
const MAX_RANGE_COLS: usize = 30;
const MAX_HEADER_PREVIEW_COLS: usize = 20;

pub(super) fn resolve_spreadsheet_path(
    ctx: &AgentReadContext,
    raw_path: &str,
) -> Result<(String, PathBuf), IpcError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "缺少电子表格路径 path",
            false,
            false,
        ));
    }
    let abs = crate::workspace::resolve_in_workspace(ctx.root(), trimmed)?;
    let rel = abs
        .strip_prefix(ctx.root())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .map_err(|_| IpcError::new("WS_PATH_OUT_OF_BOUNDS", "路径越出工作区边界", false, false))?;
    let ext = rel
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "xlsx" | "xls") {
        return Err(IpcError::new(
            "AG_SPREADSHEET_UNSUPPORTED_EXT",
            "仅支持读取 .xlsx / .xls 电子表格文件",
            false,
            false,
        ));
    }
    Ok((rel, abs))
}

fn project_overview(rel_path: &str, sheets: &[SheetData], wb_truncated: bool) -> serde_json::Value {
    let projected: Vec<serde_json::Value> = sheets
        .iter()
        .enumerate()
        .map(|(idx, s)| {
            let row_count = s.rows.len();
            let col_count = s.rows.iter().map(Vec::len).max().unwrap_or(0);
            let header_preview: Vec<String> = s
                .rows
                .first()
                .map(|r| r.iter().take(MAX_HEADER_PREVIEW_COLS).cloned().collect())
                .unwrap_or_default();
            serde_json::json!({
                "sheet_index": idx,
                "name": s.name,
                "row_count": row_count,
                "col_count": col_count,
                "header_preview": header_preview,
            })
        })
        .collect();
    serde_json::json!({
        "rel_path": rel_path,
        "source": "spreadsheet_readonly",
        "data_only": true,
        "sheet_count": projected.len(),
        "truncated": wb_truncated,
        "sheets": projected,
    })
}

fn project_range(
    rel_path: &str,
    sheet: &SheetData,
    start_row: usize,
    end_row: usize,
    start_col: usize,
    end_col: usize,
) -> serde_json::Value {
    let total_rows = sheet.rows.len();
    let total_cols = sheet.rows.iter().map(Vec::len).max().unwrap_or(0);
    let r0 = start_row.saturating_sub(1).min(total_rows);
    let r1 = end_row.min(total_rows).min(r0.saturating_add(MAX_RANGE_ROWS));
    let c0 = start_col.saturating_sub(1).min(total_cols);
    let c1 = end_col.min(total_cols).min(c0.saturating_add(MAX_RANGE_COLS));

    let rows: Vec<Vec<String>> = sheet.rows[r0..r1]
        .iter()
        .map(|row| {
            let mut slice = Vec::with_capacity(c1.saturating_sub(c0));
            for col in c0..c1 {
                slice.push(row.get(col).cloned().unwrap_or_default());
            }
            slice
        })
        .collect();

    serde_json::json!({
        "rel_path": rel_path,
        "source": "spreadsheet_readonly",
        "data_only": true,
        "sheet": sheet.name,
        "total_rows": total_rows,
        "total_cols": total_cols,
        "range": {
            "start_row": r0 + 1,
            "end_row": r1,
            "start_col": c0 + 1,
            "end_col": c1,
        },
        "rows": rows,
        "has_more_rows": r1 < total_rows,
        "has_more_cols": c1 < total_cols,
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-108
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * term_ref: TERM-AG-002
 * boundary: in=AgentReadContextAndSpreadsheetPath | out=SpreadsheetOverviewJsonDataOnly | effect=fs | does_not=modifyWorkbookOrReadOutsideWorkspace | consumer=BR-AG-DATA-014,BR-PRV-DATA-002
 */
pub(super) fn exec_read_spreadsheet_overview(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
    let (rel_path, abs_path) = resolve_spreadsheet_path(ctx, raw_path)?;
    let (sheets, truncated) = crate::doc::table_preview::xlsx_to_sheets(&abs_path)?;
    Ok(project_overview(&rel_path, &sheets, truncated).to_string())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-109
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * term_ref: TERM-AG-002
 * boundary: in=AgentReadContextAndSpreadsheetRangeArgs | out=BoundedSpreadsheetCellMatrixJson | effect=fs | does_not=modifyWorkbookOrExceedRangeCaps | consumer=BR-AG-DATA-014,BR-PRV-DATA-002
 */
pub(super) fn exec_read_spreadsheet_range(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
    let (rel_path, abs_path) = resolve_spreadsheet_path(ctx, raw_path)?;
    let sheet_selector = args
        .get("sheet")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            IpcError::new(
                "AG_TOOL_ARG",
                "read_spreadsheet_range 缺少 sheet 参数（请先调用 read_spreadsheet_overview 获取工作表名）",
                false,
                false,
            )
        })?;

    let start_row = args
        .get("start_row")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .max(1) as usize;
    let end_row = args
        .get("end_row")
        .and_then(|v| v.as_u64())
        .map(|v| v.max(start_row as u64) as usize)
        .unwrap_or(start_row.saturating_add(MAX_RANGE_ROWS - 1));
    let start_col = args
        .get("start_col")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .max(1) as usize;
    let end_col = args
        .get("end_col")
        .and_then(|v| v.as_u64())
        .map(|v| v.max(start_col as u64) as usize)
        .unwrap_or(start_col.saturating_add(MAX_RANGE_COLS - 1));

    let (sheets, _) = crate::doc::table_preview::xlsx_to_sheets(&abs_path)?;
    let sheet = sheets
        .iter()
        .find(|s| s.name == sheet_selector)
        .or_else(|| {
            sheet_selector
                .parse::<usize>()
                .ok()
                .and_then(|idx| sheets.get(idx))
        })
        .ok_or_else(|| {
            IpcError::new(
                "AG_SPREADSHEET_SHEET_NOT_FOUND",
                &format!("未找到工作表 `{sheet_selector}`"),
                false,
                false,
            )
        })?;

    Ok(project_range(&rel_path, sheet, start_row, end_row, start_col, end_col).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_minimal_xlsx(path: &std::path::Path) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::FileOptions::default();

        zip.start_file("[Content_Types].xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("_rels/.rels", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/workbook.xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Q1预算" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>科目</t></is></c>
      <c r="B1" t="inlineStr"><is><t>金额</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>研发</t></is></c>
      <c r="B2"><v>120000</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>市场</t></is></c>
      <c r="B3"><v>85000</v></c>
    </row>
  </sheetData>
</worksheet>"#
                .as_bytes(),
        )
        .unwrap();
        zip.finish().unwrap();
    }

    // covers: BR-AG-DATA-014
    #[test]
    fn spreadsheet_overview_and_range_read_real_xlsx_via_doc_pipeline() {
        let dir = std::env::temp_dir().join(format!("ag-xlsx-tool-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        write_minimal_xlsx(&dir.join("budget.xlsx"));
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let ov = exec_read_spreadsheet_overview(&ctx, &serde_json::json!({ "path": "budget.xlsx" }))
            .unwrap();
        let ov_val: serde_json::Value = serde_json::from_str(&ov).unwrap();
        assert_eq!(ov_val["sheet_count"], 1);
        assert_eq!(ov_val["sheets"][0]["name"], "Q1预算");
        assert_eq!(ov_val["sheets"][0]["row_count"], 3);
        assert_eq!(ov_val["sheets"][0]["header_preview"], serde_json::json!(["科目", "金额"]));

        let rg = exec_read_spreadsheet_range(
            &ctx,
            &serde_json::json!({
                "path": "budget.xlsx",
                "sheet": "Q1预算",
                "start_row": 2,
                "end_row": 3,
                "start_col": 1,
                "end_col": 2
            }),
        )
        .unwrap();
        let rg_val: serde_json::Value = serde_json::from_str(&rg).unwrap();
        assert_eq!(
            rg_val["rows"],
            serde_json::json!([["研发", "120000"], ["市场", "85000"]])
        );
        assert_eq!(rg_val["has_more_rows"], false);

        let bad_ext =
            exec_read_spreadsheet_overview(&ctx, &serde_json::json!({ "path": "notes.md" }))
                .expect_err("非电子表格后缀必须拒绝");
        assert_eq!(bad_ext.code, "AG_SPREADSHEET_UNSUPPORTED_EXT");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
