//! G5 真机验收样本生成器（VAL-XLSX-G5-FIXTURES-01）。
//!
//! 仅使用 Binder 自身 XLSX 写入器生成 `/tmp` 样本，不提交任何二进制；
//! 生成后立即用 `validate_xlsx_bytes_strict` + `inspect_workbook_bytes` 自检，
//! 任一断言失败以非零码退出。
//!
//! 运行：
//! `cargo run --manifest-path src-tauri/Cargo.toml --example generate_xlsx_g5_fixtures -- /tmp/binder-xlsx-g5-fixtures`

use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

use binder_lib::doc::native_xlsx::{
    add_sheet_to_bytes, apply_workbook_edits_to_bytes, create_blank_xlsx_bytes,
    inspect_workbook_bytes, read_range_from_bytes, XlsxCellPatch, XlsxCellPatchOp, XlsxCellValue,
    XlsxMergeRange, XlsxPageSetup, XlsxSheetLayoutOverride,
};
use binder_lib::doc::xlsx_styles::{
    XlsxChartDef, XlsxConditionalFormatDef, XlsxDataValidationDef, XlsxPageMargins, XlsxStyleDef,
};
use zip::write::FileOptions;
use zip::{ZipArchive, ZipWriter};

const PERF_ROWS: u32 = 10_000;
const PERF_COLS: u32 = 20;
const PERF_HEADERS: [&str; 20] = [
    "序号", "商品名称", "单价", "数量", "折扣", "金额", "税额", "合计", "状态", "等级",
    "指标1", "指标2", "指标3", "指标4", "指标5", "指标6", "指标7", "指标8", "指标9", "指标10",
];

fn main() {
    if let Err(err) = run() {
        eprintln!("G5_FIXTURE_FAILED: {}", err.message);
        std::process::exit(1);
    }
}

fn run() -> Result<(), binder_lib::ipc::IpcError> {
    let out_dir = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp/binder-xlsx-g5-fixtures"));
    std::fs::create_dir_all(&out_dir).map_err(|e| {
        binder_lib::ipc::IpcError::new("G5_FIXTURE_IO", &format!("创建输出目录失败: {e}"), false, false)
    })?;

    let perf_bytes = build_perf_sample()?;
    let perf_path = out_dir.join("g5_perf_10k_20c.xlsx");
    write_validated(&perf_path, &perf_bytes, validate_perf)?;

    let full_bytes = build_full_features_sample()?;
    let full_path = out_dir.join("g5_full_features.xlsx");
    write_validated(&full_path, &full_bytes, validate_full)?;

    println!("G5_FIXTURES_OK dir={}", out_dir.display());
    println!("  perf={} bytes={}", perf_path.display(), perf_bytes.len());
    println!("  full={} bytes={}", full_path.display(), full_bytes.len());
    Ok(())
}

fn write_validated(
    path: &Path,
    bytes: &[u8],
    check: fn(&[u8]) -> Result<(), binder_lib::ipc::IpcError>,
) -> Result<(), binder_lib::ipc::IpcError> {
    check(bytes)?;
    std::fs::write(path, bytes).map_err(|e| {
        binder_lib::ipc::IpcError::new("G5_FIXTURE_IO", &format!("写入样本失败: {e}"), false, false)
    })?;
    Ok(())
}

fn style_def() -> XlsxStyleDef {
    XlsxStyleDef {
        font_family: Some("Arial".into()),
        font_size: Some(11.0),
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        text_color: None,
        bg_color: None,
        border_top: false,
        border_right: false,
        border_bottom: false,
        border_left: false,
        border_top_style: None,
        border_right_style: None,
        border_bottom_style: None,
        border_left_style: None,
        border_color: None,
        h_align: None,
        v_align: None,
        wrap_text: false,
        indent: None,
        text_rotation: None,
        num_fmt_id: None,
        num_fmt: None,
    }
}

fn header_style() -> XlsxStyleDef {
    XlsxStyleDef {
        bold: true,
        bg_color: Some("#1F4E79".into()),
        text_color: Some("#FFFFFF".into()),
        h_align: Some("center".into()),
        v_align: Some("center".into()),
        ..style_def()
    }
}

fn num_style(num_fmt: &str) -> XlsxStyleDef {
    XlsxStyleDef {
        num_fmt: Some(num_fmt.into()),
        ..style_def()
    }
}

/// 基础样式数量；追加样式后的绝对 styleIndex = base + 追加序号。
fn base_style_count(bytes: &[u8]) -> Result<u32, binder_lib::ipc::IpcError> {
    Ok(inspect_workbook_bytes(bytes)?.styles.len() as u32)
}

fn build_perf_sample() -> Result<Vec<u8>, binder_lib::ipc::IpcError> {
    let blank = create_blank_xlsx_bytes(Some("性能"))?;
    let (with_ref, _ref_meta) = add_sheet_to_bytes(&blank, "参考")?;
    let overview = inspect_workbook_bytes(&with_ref)?;
    let main_id = overview
        .sheets
        .iter()
        .find(|s| s.name == "性能")
        .map(|s| s.sheet_id.clone())
        .ok_or_else(|| err("性能表缺失"))?;
    let ref_id = overview
        .sheets
        .iter()
        .find(|s| s.name == "参考")
        .map(|s| s.sheet_id.clone())
        .ok_or_else(|| err("参考表缺失"))?;

    let base = base_style_count(&with_ref)?;
    let styles = vec![
        header_style(),
        num_style("#,##0.00"),
        num_style("0.00%"),
        num_style("#,##0"),
    ];
    let style_header = base;
    let style_currency = base + 1;
    let style_percent = base + 2;
    let style_thousands = base + 3;

    let mut patches: Vec<XlsxCellPatch> = Vec::with_capacity((PERF_ROWS as usize + 1) * PERF_COLS as usize);
    for col in 0..PERF_COLS {
        patches.push(patch(&main_id, 0, col, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(PERF_HEADERS[col as usize].to_string()),
        }));
        patches.push(patch(&main_id, 0, col, XlsxCellPatchOp::SetStyle { style_index: style_header }));
    }

    for id in 1..=50u32 {
        patches.push(patch(&ref_id, id, 0, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(id as f64),
        }));
        patches.push(patch(&ref_id, id, 1, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(format!("等级{}", (id - 1) % 5 + 1)),
        }));
    }

    for id in 1..=PERF_ROWS {
        let r = id; // 0-based row 1..=10000，Excel 行号 r+1
        let excel_row = r + 1;
        patches.push(patch(&main_id, r, 0, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(id as f64),
        }));
        patches.push(patch(&main_id, r, 1, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(format!("商品{}/{}", id % 500, id % 97)),
        }));
        patches.push(patch(&main_id, r, 2, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(((id % 900) as f64 + 10.0) / 3.0),
        }));
        patches.push(patch(&main_id, r, 2, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&main_id, r, 3, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number((id % 17 + 1) as f64),
        }));
        patches.push(patch(&main_id, r, 4, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(((id % 30) as f64) / 100.0),
        }));
        patches.push(patch(&main_id, r, 4, XlsxCellPatchOp::SetStyle { style_index: style_percent }));
        patches.push(patch(&main_id, r, 5, XlsxCellPatchOp::SetFormula {
            formula: format!("=C{excel_row}*D{excel_row}*(1-E{excel_row})"),
        }));
        patches.push(patch(&main_id, r, 5, XlsxCellPatchOp::SetStyle { style_index: style_thousands }));
        patches.push(patch(&main_id, r, 6, XlsxCellPatchOp::SetFormula {
            formula: format!("=F{excel_row}*0.13"),
        }));
        patches.push(patch(&main_id, r, 6, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&main_id, r, 7, XlsxCellPatchOp::SetFormula {
            formula: format!("=SUM(C{excel_row}:G{excel_row})"),
        }));
        patches.push(patch(&main_id, r, 7, XlsxCellPatchOp::SetStyle { style_index: style_thousands }));
        patches.push(patch(&main_id, r, 8, XlsxCellPatchOp::SetFormula {
            formula: format!("=IF(H{excel_row}>=1000,\"重点\",\"普通\")"),
        }));
        patches.push(patch(&main_id, r, 9, XlsxCellPatchOp::SetFormula {
            formula: format!("=VLOOKUP(A{excel_row},参考!$A$2:$B$51,2,FALSE)"),
        }));
        for col in 10..PERF_COLS {
            patches.push(patch(&main_id, r, col, XlsxCellPatchOp::SetValue {
                value: XlsxCellValue::Number(((id as u64 * (col as u64 + 3)) % 10_000) as f64),
            }));
            patches.push(patch(&main_id, r, col, XlsxCellPatchOp::SetStyle {
                style_index: if col % 2 == 0 { style_thousands } else { style_percent },
            }));
        }
    }

    let mut layout = XlsxSheetLayoutOverride::default();
    layout.freeze_row = Some(1);
    layout.freeze_col = Some(1);
    layout.row_heights.insert(0, 26.0);
    for col in 0..PERF_COLS {
        layout.col_widths.insert(col, if col == 1 { 20.0 } else { 14.0 });
    }
    layout.auto_filter_ref = Some(Some("A1:T10001".into()));
    let mut layouts = HashMap::new();
    layouts.insert(overview.sheets.iter().find(|s| s.sheet_id == main_id).unwrap().part_path.clone(), layout);

    let (bytes, _) = apply_workbook_edits_to_bytes(&with_ref, &patches, &styles, &HashMap::new(), &layouts, &HashMap::new())?;
    Ok(bytes)
}

fn build_full_features_sample() -> Result<Vec<u8>, binder_lib::ipc::IpcError> {
    let blank = create_blank_xlsx_bytes(Some("汇总"))?;
    let (with_detail, _detail_meta) = add_sheet_to_bytes(&blank, "明细")?;
    let overview = inspect_workbook_bytes(&with_detail)?;
    let summary = overview
        .sheets
        .iter()
        .find(|s| s.name == "汇总")
        .ok_or_else(|| err("汇总表缺失"))?
        .clone();
    let detail = overview
        .sheets
        .iter()
        .find(|s| s.name == "明细")
        .ok_or_else(|| err("明细表缺失"))?
        .clone();

    let base = base_style_count(&with_detail)?;
    let styles = vec![header_style(), num_style("#,##0.00"), num_style("0.00%")];
    let style_header = base;
    let style_currency = base + 1;
    let style_percent = base + 2;

    let mut patches = Vec::new();
    for col in 0..8u32 {
        let title = ["编号", "名称", "类别", "金额", "含税", "明细合计", "评级", "备注"][col as usize];
        patches.push(patch(&summary.sheet_id, 2, col, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(title.into()),
        }));
        patches.push(patch(&summary.sheet_id, 2, col, XlsxCellPatchOp::SetStyle { style_index: style_header }));
    }
    patches.push(patch(&summary.sheet_id, 0, 0, XlsxCellPatchOp::SetValue {
        value: XlsxCellValue::Text("G5 全特性样本（多表/合并/CF/DV/图表/筛选/打印）".into()),
    }));
    patches.push(patch(&summary.sheet_id, 0, 0, XlsxCellPatchOp::SetStyle { style_index: style_header }));

    for id in 1..=100u32 {
        let r = id;
        patches.push(patch(&detail.sheet_id, r, 0, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(id as f64),
        }));
        patches.push(patch(&detail.sheet_id, r, 1, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(format!("明细商品{id}")),
        }));
        patches.push(patch(&detail.sheet_id, r, 2, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(((id % 50) as f64 + 1.0) * 12.5),
        }));
        patches.push(patch(&detail.sheet_id, r, 2, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&detail.sheet_id, r, 3, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number((id % 9 + 1) as f64),
        }));
    }

    for id in 1..=27u32 {
        let r = id + 3; // 数据从第 4 行（0-based 3）开始
        let excel_row = r + 1;
        patches.push(patch(&summary.sheet_id, r, 0, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(id as f64),
        }));
        patches.push(patch(&summary.sheet_id, r, 1, XlsxCellPatchOp::SetFormula {
            formula: format!("=VLOOKUP(A{excel_row},明细!$A$2:$B$101,2,FALSE)"),
        }));
        patches.push(patch(&summary.sheet_id, r, 2, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(["高", "中", "低"][(id as usize - 1) % 3].into()),
        }));
        patches.push(patch(&summary.sheet_id, r, 3, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(((id * 137) % 9000) as f64 + 500.0),
        }));
        patches.push(patch(&summary.sheet_id, r, 3, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&summary.sheet_id, r, 4, XlsxCellPatchOp::SetFormula {
            formula: format!("=D{excel_row}*1.13"),
        }));
        patches.push(patch(&summary.sheet_id, r, 4, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&summary.sheet_id, r, 5, XlsxCellPatchOp::SetFormula {
            formula: format!("=SUM(明细!$C$2:$C${})", (excel_row % 100) + 2),
        }));
        patches.push(patch(&summary.sheet_id, r, 5, XlsxCellPatchOp::SetStyle { style_index: style_currency }));
        patches.push(patch(&summary.sheet_id, r, 6, XlsxCellPatchOp::SetFormula {
            formula: format!("=IF(E{excel_row}>6000,\"高\",\"低\")"),
        }));
        patches.push(patch(&summary.sheet_id, r, 7, XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text("跨表公式/条件格式/数据验证".into()),
        }));
        patches.push(patch(&summary.sheet_id, r, 4, XlsxCellPatchOp::SetStyle { style_index: style_percent }));
    }

    let mut layout = XlsxSheetLayoutOverride::default();
    layout.freeze_row = Some(3);
    layout.hidden_rows = Some(vec![1]);
    layout.row_heights.insert(0, 32.0);
    layout.row_heights.insert(1, 8.0);
    layout.row_heights.insert(2, 26.0);
    for col in 0..8u32 {
        layout.col_widths.insert(col, if col == 1 { 26.0 } else { 14.0 });
    }
    layout.auto_filter_ref = Some(Some("A3:H30".into()));
    layout.conditional_formats = Some(vec![
        XlsxConditionalFormatDef {
            sqref: "D4:D30".into(),
            kind: "data_bar".into(),
            color: Some("#2563EB".into()),
            low_color: None,
            mid_color: None,
            high_color: None,
            threshold: None,
            bg_color: None,
            text_color: None,
        },
        XlsxConditionalFormatDef {
            sqref: "E4:E30".into(),
            kind: "color_scale".into(),
            color: None,
            low_color: Some("#F8696B".into()),
            mid_color: Some("#FFEB84".into()),
            high_color: Some("#63BE7B".into()),
            threshold: None,
            bg_color: None,
            text_color: None,
        },
        XlsxConditionalFormatDef {
            sqref: "G4:G30".into(),
            kind: "highlight_gt".into(),
            color: None,
            low_color: None,
            mid_color: None,
            high_color: None,
            threshold: Some(1.0),
            bg_color: Some("#FDE68A".into()),
            text_color: Some("#92400E".into()),
        },
    ]);
    layout.data_validations = Some(vec![XlsxDataValidationDef {
        sqref: "C4:C30".into(),
        options: vec!["高".into(), "中".into(), "低".into()],
    }]);
    layout.charts = Some(vec![
        XlsxChartDef {
            id: "g5-line-1".into(),
            kind: "line".into(),
            title: "金额趋势".into(),
            range_ref: "A3:B30".into(),
            x: 620.0,
            y: 20.0,
            width: 420.0,
            height: 240.0,
            ..Default::default()
        },
        XlsxChartDef {
            id: "g5-bar-1".into(),
            kind: "bar".into(),
            title: "金额对比".into(),
            range_ref: "A3:C30".into(),
            x: 620.0,
            y: 280.0,
            width: 420.0,
            height: 240.0,
            ..Default::default()
        },
    ]);
    layout.page_setup = Some(XlsxPageSetup {
        orientation: Some("landscape".into()),
        paper_size: Some("A4".into()),
        margin: Some("custom".into()),
        print_area: Some("A1:H30".into()),
        margins: Some(XlsxPageMargins {
            left: 0.7,
            right: 0.7,
            top: 0.9,
            bottom: 0.9,
            header: 0.4,
            footer: 0.4,
        }),
        ..Default::default()
    });

    let mut merges = HashMap::new();
    merges.insert(summary.part_path.clone(), vec![XlsxMergeRange {
        start_row: 0,
        start_col: 0,
        end_row: 0,
        end_col: 7,
        ref_a1: "A1:H1".into(),
    }]);
    let mut layouts = HashMap::new();
    layouts.insert(summary.part_path.clone(), layout);

    let (bytes, _) = apply_workbook_edits_to_bytes(&with_detail, &patches, &styles, &merges, &layouts, &HashMap::new())?;
    let bytes = inject_header_footer(&bytes, &summary.part_path)?;
    Ok(bytes)
}

fn inject_header_footer(bytes: &[u8], part_path: &str) -> Result<Vec<u8>, binder_lib::ipc::IpcError> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        err(&format!("打开样本 ZIP 失败: {e}"))
    })?;
    let mut out = Cursor::new(Vec::with_capacity(bytes.len() + 512));
    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| err(&format!("遍历 ZIP 失败: {e}")))?;
            let name = entry.name().to_string();
            let options = FileOptions::default()
                .compression_method(entry.compression())
                .last_modified_time(entry.last_modified());
            let mut data = Vec::new();
            entry.read_to_end(&mut data).map_err(|e| err(&format!("读取 {name} 失败: {e}")))?;
            if name == part_path {
                let mut xml = String::from_utf8(data).map_err(|e| err(&format!("工作表非 UTF-8: {e}")))?;
                let block = "<headerFooter><oddHeader>&amp;C&amp;\"Arial,Bold\"G5 全特性样本</oddHeader><oddFooter>&amp;L第 &amp;P 页 &amp;R&amp;D</oddFooter></headerFooter>";
                let insert_at = xml
                    .find("<pageSetup")
                    .and_then(|pos| xml[pos..].find('>').map(|rel| pos + rel + 1))
                    .or_else(|| {
                        xml.find("<pageMargins")
                            .and_then(|pos| xml[pos..].find('>').map(|rel| pos + rel + 1))
                    });
                if let Some(pos) = insert_at {
                    xml.insert_str(pos, block);
                } else if let Some(pos) = xml.find("</worksheet>") {
                    xml.insert_str(pos, block);
                } else {
                    return Err(err("找不到 pageSetup/worksheet 结束标签"));
                }
                data = xml.into_bytes();
            }
            writer.start_file(&name, options).map_err(|e| err(&format!("写回 {name} 失败: {e}")))?;
            writer.write_all(&data).map_err(|e| err(&format!("写回 {name} 内容失败: {e}")))?;
        }
        writer.finish().map_err(|e| err(&format!("完成 ZIP 失败: {e}")))?;
    }
    Ok(out.into_inner())
}

fn validate_perf(bytes: &[u8]) -> Result<(), binder_lib::ipc::IpcError> {
    binder_lib::doc::xlsx_validator::validate_xlsx_bytes_strict(bytes)?;
    let overview = inspect_workbook_bytes(bytes)?;
    let sheet = overview.sheets.iter().find(|s| s.name == "性能").ok_or_else(|| err("性能表缺失"))?;
    assert!(sheet.row_count >= PERF_ROWS + 1, "性能行数不足");
    assert!(sheet.col_count >= PERF_COLS, "性能列数不足");
    assert!(sheet.freeze_row == 1 && sheet.freeze_col == 1, "冻结窗格缺失");
    let range = read_range_from_bytes(bytes, &sheet.sheet_id, 0, 2, 0, 20, 100)?;
    assert!(range.cells.iter().any(|c| c.row == 1 && c.formula.as_deref() == Some("SUM(C2:G2)")));
    assert!(range.cells.iter().any(|c| c.row == 1 && c.formula.as_deref().is_some_and(|f| f.starts_with("VLOOKUP("))));
    Ok(())
}

fn validate_full(bytes: &[u8]) -> Result<(), binder_lib::ipc::IpcError> {
    binder_lib::doc::xlsx_validator::validate_xlsx_bytes_strict(bytes)?;
    let overview = inspect_workbook_bytes(bytes)?;
    assert!(overview.sheets.len() == 2, "全特性样本应为双表");
    let sheet = overview.sheets.iter().find(|s| s.name == "汇总").ok_or_else(|| err("汇总表缺失"))?;
    assert!(!sheet.merges.is_empty(), "合并区缺失");
    assert_eq!(sheet.conditional_formats.len(), 3, "条件格式数量不符");
    assert_eq!(sheet.data_validations.len(), 1, "数据验证缺失");
    assert_eq!(sheet.charts.len(), 2, "图表数量不符");
    assert_eq!(sheet.auto_filter_ref.as_deref(), Some("A3:H30"));
    assert_eq!(
        sheet.page_setup.as_ref().and_then(|p| p.print_area.as_deref()),
        Some("A1:H30")
    );
    Ok(())
}

fn patch(sheet_id: &str, row: u32, col: u32, action: XlsxCellPatchOp) -> XlsxCellPatch {
    XlsxCellPatch {
        sheet_id: sheet_id.to_string(),
        row,
        col,
        action,
    }
}

fn err(message: &str) -> binder_lib::ipc::IpcError {
    binder_lib::ipc::IpcError::new("G5_FIXTURE_INVALID", message, false, false)
}
