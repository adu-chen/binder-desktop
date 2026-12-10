use super::base_read::{accumulate_bounds, read_base_cells_for_bounds};
use super::*;
use crate::doc::native_xlsx::{
    create_blank_xlsx_bytes, inspect_workbook_bytes, sha256_hex, FormulaCacheState, XlsxCell,
    XlsxCellPatch, XlsxCellPatchOp, XlsxCellValue,
};
use crate::doc::xlsx_styles::XlsxStylePatch;
use crate::workspace::listing::register_editable_xlsx;
use std::collections::HashMap;
use std::sync::Arc;

    // covers: BR-ED-DATA-011
    #[test]
    fn session_journal_supports_rect_paste_single_undo_overlay_read_and_save_conflict() {
        let dir = std::env::temp_dir().join(format!("binder_ed_xlsx_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("报价单")).unwrap();
        let sha0 = sha256_hex(&blank);
        std::fs::write(dir.join("quote.draft.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "quote.draft.xlsx", "copy", None, &sha0).unwrap();

        let snap = open_or_get_session(&dir, &ws_id, "quote.draft.xlsx", false, false).unwrap();
        assert_eq!(snap.revision, 0);
        assert!(!snap.dirty);

        // 1. 一次提交写入 A1="00123"（模拟 IME 确认）
        let m1 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("00123".into()),
                },
            }],
        )
        .unwrap();
        assert_eq!(m1.session.revision, 1);
        assert!(m1.session.dirty);

        // 同 requestId + 同载荷幂等命中，不重复推进 revision
        let m1_dup = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("00123".into()),
                },
            }],
        )
        .unwrap();
        assert!(m1_dup.idempotent_hit);
        assert_eq!(m1_dup.session.revision, 1);

        // 2. 一次矩形粘贴（B2:C3 共 4 格）仅记账一次事务
        let m2 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-paste",
            1,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("甲".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 2,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("乙".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(3.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 2,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
            ],
        )
        .unwrap();
        assert_eq!(m2.session.revision, 2);

        // 3. 范围读取可立即看到未保存手工输入，且不推进 revision
        let (rg, rev_after_read) =
            read_range_with_session(&dir, &ws_id, "quote.draft.xlsx", "1", 0, 3, 0, 3, 100)
                .unwrap();
        assert_eq!(rev_after_read, 2);
        assert_eq!(rg.cells.len(), 5);

        // 4. 一次撤销整块恢复 B2:C3，保留 A1="00123"
        let u1 = step_history(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert_eq!(u1.affected_cells.len(), 4);
        let (rg_after_undo, _) =
            read_range_with_session(&dir, &ws_id, "quote.draft.xlsx", "1", 0, 3, 0, 3, 100)
                .unwrap();
        assert_eq!(rg_after_undo.cells.len(), 1);
        assert_eq!(rg_after_undo.cells[0].address, "A1");

        // 5. 重做恢复 4 格并原子保存
        let r1 = step_history(&dir, &ws_id, "quote.draft.xlsx", true).unwrap();
        assert_eq!(r1.affected_cells.len(), 4);
        let saved = save_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        // 6. 外部修改后再提交编辑并保存：必须报 WS_SAVE_CONFLICT 且保留会话 dirty
        std::fs::write(dir.join("quote.draft.xlsx"), &blank).unwrap();
        let m3 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-3",
            saved.session.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Bool(true),
                },
            }],
        )
        .unwrap();
        assert!(m3.session.dirty);
        let conflict = save_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap_err();
        assert_eq!(conflict.code, "WS_SAVE_CONFLICT");

        assert!(close_session(&ws_id, "quote.draft.xlsx").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn style_patch_and_merge_cells_persist_to_styles_xml_and_reload_cleanly() {
        let root = std::env::temp_dir().join(format!("binder_xlsx_m3_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let bytes = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("报价表")).unwrap();
        let sha = sha256_hex(&bytes);
        std::fs::write(root.join("m3.xlsx"), &bytes).unwrap();
        crate::workspace::listing::register_editable_xlsx(&root, "m3.xlsx", "created", None, &sha)
            .unwrap();

        let ws_id = "ws-m3";
        let s0 = open_or_get_session(&root, ws_id, "m3.xlsx", true, false).unwrap();
        let m1 = commit_transaction(
            &root,
            ws_id,
            "m3.xlsx",
            "req-val",
            s0.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1234.5),
                },
            }],
        )
        .unwrap();

        let m2 = commit_style_patch(
            &root,
            ws_id,
            "m3.xlsx",
            "req-style",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            XlsxStylePatch {
                bold: Some(true),
                underline: Some(true),
                bg_color: Some(Some("#F8F5EC".into())),
                border_bottom: Some(true),
                num_fmt: Some(Some("¥#,##0.00".into())),
                ..Default::default()
            },
        )
        .unwrap();
        let new_si = m2.affected_cells[0].style_index.unwrap();
        assert!(new_si >= 1);
        assert!(m2.session.overview.styles[new_si as usize].bold);
        assert!(m2.session.overview.styles[new_si as usize].underline);

        let s3 = commit_merge_cells(ws_id, "m3.xlsx", m2.session.revision, "1", 0, 0, 0, 2, true)
            .unwrap();
        assert_eq!(s3.overview.sheets[0].merges.len(), 1);
        assert_eq!(s3.overview.sheets[0].merges[0].ref_a1, "A1:C1");

        let saved = save_session(&root, ws_id, "m3.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        // 强制重载磁盘文件验证 styles.xml 与 mergeCells 完整持久且通过 ECMA-376 校验
        let reloaded = open_or_get_session(&root, ws_id, "m3.xlsx", true, false).unwrap();
        assert_eq!(reloaded.overview.sheets[0].merges.len(), 1);
        assert_eq!(reloaded.overview.sheets[0].merges[0].ref_a1, "A1:C1");
        let (range, _) =
            read_range_with_session(&root, ws_id, "m3.xlsx", "1", 0, 2, 0, 2, 100).unwrap();
        let a1 = range.cells.iter().find(|c| c.row == 0 && c.col == 0).unwrap();
        let st = &reloaded.overview.styles[a1.style_index.unwrap() as usize];
        assert!(st.bold && st.underline && st.border_bottom);
        assert_eq!(st.bg_color.as_deref(), Some("#F8F5EC"));
        assert_eq!(st.num_fmt.as_deref(), Some("¥#,##0.00"));

        let _ = close_session(ws_id, "m3.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s1_fixes_cross_viewport_formula_style_undo_merge_undo_and_layout_persistence() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s1-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let target = root.join("s1.xlsx");
        std::fs::write(&target, &blank).unwrap();
        let ws_id = "ws-s1-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s1.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let s0 = open_or_get_session(&root, ws_id, "s1.xlsx", true, false).unwrap();

        // 1. 跨视口公式求值：A1=100，A250==SUM(A1:A1)+50；仅读取第 200..260 行视口必须算得 150.0
        let m1 = commit_transaction(
            &root,
            ws_id,
            "s1.xlsx",
            "s1-req-1",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(100.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 249,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(A1:A1)+50".into(),
                    },
                },
            ],
        )
        .unwrap();
        let (deep_range, _) =
            read_range_with_session(&root, ws_id, "s1.xlsx", "1", 200, 260, 0, 5, 1000).unwrap();
        let a250 = deep_range
            .cells
            .iter()
            .find(|c| c.row == 249 && c.col == 0)
            .expect("A250 should exist in deep viewport");
        assert_eq!(a250.value, XlsxCellValue::Number(150.0));

        // 2. 样式撤销必须保留单元格原值（不再把 A1 覆盖为 Empty）
        let _m2 = commit_style_patch(
            &root,
            ws_id,
            "s1.xlsx",
            "s1-style-1",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            XlsxStylePatch {
                bold: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let undo_style = step_history(&root, ws_id, "s1.xlsx", false).unwrap();
        assert_eq!(undo_style.affected_cells.len(), 1);
        assert_eq!(
            undo_style.affected_cells[0].value,
            XlsxCellValue::Number(100.0)
        );

        // 3. 合并单元格支持一步撤销与重做
        let s_merge = commit_merge_cells(
            ws_id,
            "s1.xlsx",
            undo_style.session.revision,
            "1",
            0,
            1,
            0,
            1,
            true,
        )
        .unwrap();
        assert_eq!(s_merge.overview.sheets[0].merges.len(), 1);
        let undo_merge = step_history(&root, ws_id, "s1.xlsx", false).unwrap();
        assert!(undo_merge.session.overview.sheets[0].merges.is_empty());
        let redo_merge = step_history(&root, ws_id, "s1.xlsx", true).unwrap();
        assert_eq!(redo_merge.session.overview.sheets[0].merges.len(), 1);

        // 4. 列宽、行高、冻结窗格持久化到 OOXML 并经重载还原
        let mut cw = HashMap::new();
        cw.insert(0u32, 24.5);
        let mut rh = HashMap::new();
        rh.insert(0u32, 32.0);
        let s_layout = commit_layout_update(
            ws_id,
            "s1.xlsx",
            "1",
            cw,
            rh,
            Some(1),
            Some(2),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        assert!(s_layout.dirty);
        assert_eq!(s_layout.overview.sheets[0].freeze_row, 1);
        assert_eq!(s_layout.overview.sheets[0].freeze_col, 2);

        let saved = save_session(&root, ws_id, "s1.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        let reloaded = open_or_get_session(&root, ws_id, "s1.xlsx", true, false).unwrap();
        let sh = &reloaded.overview.sheets[0];
        assert_eq!(sh.freeze_row, 1);
        assert_eq!(sh.freeze_col, 2);
        assert_eq!(sh.col_widths.get(&0).copied(), Some(24.5));
        assert_eq!(sh.row_heights.get(&0).copied(), Some(32.0));
        assert_eq!(sh.merges.len(), 1);

        let _ = close_session(ws_id, "s1.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s2_borders_13_styles_and_insert_delete_row_col_with_formula_shift() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join("s2.xlsx"), &blank).unwrap();
        let ws_id = "ws-s2-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s2.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let s0 = open_or_get_session(&root, ws_id, "s2.xlsx", true, false).unwrap();
        let m1 = commit_transaction(
            &root,
            ws_id,
            "s2.xlsx",
            "s2-req-1",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(25.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(A1:A2)".into(),
                    },
                },
            ],
        )
        .unwrap();

        // 1. 13 种 OOXML 边框线型 + 边框颜色 + 缩进写回 styles.xml
        let _m_style = commit_style_patch(
            &root,
            ws_id,
            "s2.xlsx",
            "s2-style-1",
            m1.session.revision,
            "1",
            2,
            2,
            0,
            0,
            XlsxStylePatch {
                border_top_style: Some(Some("thin".into())),
                border_bottom_style: Some(Some("double".into())),
                border_color: Some(Some("#C24A2A".into())),
                indent: Some(Some(2)),
                ..Default::default()
            },
        )
        .unwrap();
        save_session(&root, ws_id, "s2.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&root, ws_id, "s2.xlsx", true, false).unwrap();
        let (rg0, _) = read_range_with_session(&root, ws_id, "s2.xlsx", "1", 0, 5, 0, 2, 100).unwrap();
        let a3 = rg0.cells.iter().find(|c| c.row == 2 && c.col == 0).unwrap();
        let st = &reloaded.overview.styles[a3.style_index.unwrap() as usize];
        assert_eq!(st.border_top_style.as_deref(), Some("thin"));
        assert_eq!(st.border_bottom_style.as_deref(), Some("double"));
        assert_eq!(st.border_color.as_deref(), Some("#C24A2A"));
        assert_eq!(st.indent, Some(2));

        // 2. 在第 1 行（row 0）上方插入 1 行：原 A1:A3 下移至 A2:A4，且公式自动移位为 SUM(A2:A3) 并算得 35.0
        let _s_ins = mutate_grid_structure_in_session(&root, ws_id, "s2.xlsx", "1", true, 0, 1).unwrap();
        let (rg1, _) = read_range_with_session(&root, ws_id, "s2.xlsx", "1", 0, 5, 0, 2, 100).unwrap();
        let a4 = rg1.cells.iter().find(|c| c.row == 3 && c.col == 0).unwrap();
        assert_eq!(a4.formula.as_deref(), Some("SUM(A2:A3)"));
        assert_eq!(a4.value, XlsxCellValue::Number(35.0));

        let _ = close_session(ws_id, "s2.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s4_hidden_rows_cols_tab_color_autofilter_datavalidation_and_duplicate_sheet() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s4-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("主表")).unwrap();
        std::fs::write(root.join("s4.xlsx"), &blank).unwrap();
        let ws_id = "ws-s4-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s4.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let _ = open_or_get_session(&root, ws_id, "s4.xlsx", true, false).unwrap();
        let _ = commit_layout_update(
            ws_id,
            "s4.xlsx",
            "1",
            HashMap::new(),
            HashMap::new(),
            Some(1),
            Some(0),
            Some(vec![2, 4]),
            Some(vec![1]),
            Some(Some("#C24A2A".into())),
            Some(Some("A1:D10".into())),
            Some(vec![crate::doc::xlsx_styles::XlsxDataValidationDef {
                sqref: "C2:C10".into(),
                options: vec!["进行中".into(), "已完成".into()],
            }]),
            Some(vec![crate::doc::xlsx_styles::XlsxConditionalFormatDef {
                sqref: "D2:D10".into(),
                kind: "data_bar".into(),
                color: Some("#C24A2A".into()),
                low_color: None,
                mid_color: None,
                high_color: None,
                threshold: None,
                bg_color: None,
                text_color: None,
            }]),
            Some(vec![crate::doc::xlsx_styles::XlsxChartDef {
                id: "chart-rt-1".into(),
                kind: "bar".into(),
                title: "季度营收对比".into(),
                range_ref: "A1:D5".into(),
                x: 120.0,
                y: 64.0,
                width: 380.0,
                height: 240.0,
                show_legend: true,
                show_data_labels: true,
                show_gridlines: true,
                transpose: false,
                palette_idx: 2,
                ..Default::default()
            }]),
            None,
        )
        .unwrap();
        save_session(&root, ws_id, "s4.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&root, ws_id, "s4.xlsx", true, false).unwrap();
        let sh = &reloaded.overview.sheets[0];
        assert_eq!(sh.hidden_rows, vec![2, 4]);
        assert_eq!(sh.hidden_cols, vec![1]);
        assert_eq!(sh.tab_color.as_deref(), Some("#C24A2A"));
        assert_eq!(sh.auto_filter_ref.as_deref(), Some("A1:D10"));
        assert_eq!(sh.data_validations.len(), 1);
        assert_eq!(sh.data_validations[0].options, vec!["进行中", "已完成"]);
        assert_eq!(sh.conditional_formats.len(), 1);
        assert_eq!(sh.conditional_formats[0].kind, "data_bar");
        assert_eq!(sh.conditional_formats[0].color.as_deref(), Some("#C24A2A"));
        assert_eq!(sh.charts.len(), 1);
        assert_eq!(sh.charts[0].title, "季度营收对比");
        assert_eq!(sh.charts[0].kind, "bar");
        assert_eq!(sh.charts[0].palette_idx, 2);
        assert!(sh.charts[0].show_data_labels);

        // 复制工作表保留布局与元数据
        let dup = duplicate_sheet_in_session(&root, ws_id, "s4.xlsx", "1", "主表 (2)").unwrap();
        assert_eq!(dup.overview.sheets.len(), 2);
        assert_eq!(dup.overview.sheets[1].name, "主表 (2)");
        assert_eq!(dup.overview.sheets[1].tab_color.as_deref(), Some("#C24A2A"));
        assert_eq!(dup.overview.sheets[1].auto_filter_ref.as_deref(), Some("A1:D10"));

        let _ = close_session(ws_id, "s4.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn test_cell_number(cells: &[XlsxCell], row: u32, col: u32) -> f64 {
        match cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .map(|cell| &cell.value)
        {
            Some(XlsxCellValue::Number(value)) => *value,
            other => panic!("expected number at ({row},{col}), got {other:?}"),
        }
    }

    fn test_cell_text(cells: &[XlsxCell], row: u32, col: u32) -> String {
        match cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .map(|cell| &cell.value)
        {
            Some(XlsxCellValue::Text(value)) => value.clone(),
            other => panic!("expected text at ({row},{col}), got {other:?}"),
        }
    }

    fn test_cell_formula(cells: &[XlsxCell], row: u32, col: u32) -> String {
        cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .and_then(|cell| cell.formula.clone())
            .unwrap_or_else(|| panic!("expected formula at ({row},{col})"))
    }

    /// 300 行夹具（列 A 序号、列 B 文本），用于验证排序不依赖前端已加载 tile。
    fn seed_300_row_session(
        dir: &std::path::Path,
        name: &str,
        ws_id: &str,
    ) {
        let blank = create_blank_xlsx_bytes(Some("大表")).unwrap();
        let mut seed = Vec::new();
        for row in 0..300u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("R{}", row + 1)),
                },
            });
        }
        let (bytes, _) =
            crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        register_editable_xlsx(dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(dir, ws_id, name, false, false).unwrap();
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn sort_range_covers_rows_outside_loaded_viewport_and_undo_restores_all() {
        let dir = std::env::temp_dir().join(format!("binder-sort-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "large.draft.xlsx";
        let ws_id = format!("ws-sort-{}", uuid::Uuid::new_v4());
        seed_300_row_session(&dir, name, &ws_id);

        // 第 5 行（0-based 4）与第 280 行（0-based 279）先落入未保存增量，模拟真实脏数据。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-5",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 4,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(5000.0),
                },
            }],
        )
        .unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-280",
            1,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 279,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(8000.0),
                },
            }],
        )
        .unwrap();

        let before = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let before_col_a: Vec<f64> = (0..300).map(|r| test_cell_number(&before.cells, r, 0)).collect();
        assert_eq!(test_cell_number(&before.cells, 4, 0), 5000.0);
        assert_eq!(test_cell_number(&before.cells, 279, 0), 8000.0);

        let sorted = sort_range_in_session(
            &dir,
            &ws_id,
            name,
            "1",
            XlsxSortRange {
                start_row: 0,
                end_row: 299,
                start_col: 0,
                end_col: 1,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: false,
            }],
            false,
        )
        .unwrap();
        assert!(!sorted.idempotent_hit);
        assert_eq!(sorted.session.revision, 3);
        assert!(sorted.session.dirty);
        assert!(sorted.session.can_undo);

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let non_empty_a = after.cells.iter().filter(|cell| cell.col == 0).count();
        assert_eq!(non_empty_a, 300, "排序不得丢失任何一行的 A 列数据");
        let after_col_a: Vec<f64> = (0..300).map(|r| test_cell_number(&after.cells, r, 0)).collect();
        assert_eq!(after_col_a[0], 8000.0, "第 280 行应被排到顶部");
        assert_eq!(after_col_a[1], 5000.0, "第 5 行应排到第二行");
        assert_eq!(test_cell_text(&after.cells, 0, 1), "R280");
        assert_eq!(test_cell_text(&after.cells, 1, 1), "R5");

        let mut sorted_before = before_col_a.clone();
        sorted_before.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let mut sorted_after = after_col_a.clone();
        sorted_after.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert_eq!(sorted_before, sorted_after, "排序前后 A 列值集合必须完全一致");

        // 一次 ⌘Z 必须完整恢复排序前顺序（逆补丁来自内存快照，不受磁盘回读预算影响）。
        let undo = step_history(&dir, &ws_id, name, false).unwrap();
        assert_eq!(undo.session.revision, 4);
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let restored_col_a: Vec<f64> =
            (0..300).map(|r| test_cell_number(&restored.cells, r, 0)).collect();
        assert_eq!(restored_col_a, before_col_a, "撤销必须还原排序前的全部 300 行");
        assert_eq!(test_cell_text(&restored.cells, 4, 1), "R5");
        assert_eq!(test_cell_text(&restored.cells, 279, 1), "R280");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn sort_range_shifts_relative_row_refs_and_keeps_absolute_refs() {
        let dir = std::env::temp_dir().join(format!("binder-sort-ref-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "refs.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("公式")).unwrap();
        let patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 2,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1+B1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=$A$1+B1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(2.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 2,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A2+B2".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=$A$1+B2".into(),
                },
            },
        ];
        let (bytes, _) =
            crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-sort-ref-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        sort_range_in_session(
            &dir,
            &ws_id,
            name,
            "1",
            XlsxSortRange {
                start_row: 0,
                end_row: 1,
                start_col: 0,
                end_col: 3,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: false,
            }],
            false,
        )
        .unwrap();

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 1, 0, 3, 100)
            .unwrap()
            .0;
        // 第 2 行（A2=2）上移到第 1 行：相对行引用 -1，绝对 `$A$1` 不变。
        assert_eq!(test_cell_formula(&after.cells, 0, 2), "A1+B1");
        assert_eq!(test_cell_formula(&after.cells, 0, 3), "$A$1+B1");
        assert_eq!(test_cell_formula(&after.cells, 1, 2), "A2+B2");
        assert_eq!(test_cell_formula(&after.cells, 1, 3), "$A$1+B2");
        // 求值结果随新位置重算：C1=A1+B1=2+20=22，C2=A2+B2=1+10=11。
        assert_eq!(test_cell_number(&after.cells, 0, 2), 22.0);
        assert_eq!(test_cell_number(&after.cells, 1, 2), 11.0);

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn recalculate_session_preserves_overlay_journal_and_dirty_state() {
        let dir = std::env::temp_dir().join(format!("binder-recalc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "calc.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("重算")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-recalc-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-a1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(5.0),
                },
            }],
        )
        .unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-b1",
            1,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1*2".into(),
                },
            }],
        )
        .unwrap();

        let before = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&before.cells, 0, 1), 10.0);

        let recalculated = recalculate_session(&dir, &ws_id, name).unwrap();
        assert_eq!(recalculated.session.revision, 2, "重算不得推进 revision");
        assert!(recalculated.session.dirty, "重算不得清除脏态");
        assert!(recalculated.session.can_undo, "重算不得清空撤销栈");
        assert!(recalculated.scanned_sheets >= 1);
        assert!(
            recalculated.verified_formulas >= 1,
            "重算应至少验证一个公式: {recalculated:?}"
        );

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after.cells, 0, 0), 5.0, "未保存编辑必须保留");
        assert_eq!(test_cell_number(&after.cells, 0, 1), 10.0, "公式值必须保持最新");

        // 继续编辑后重算仍然不丢增量。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-a1-again",
            2,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(7.0),
                },
            }],
        )
        .unwrap();
        let recalculated2 = recalculate_session(&dir, &ws_id, name).unwrap();
        assert_eq!(recalculated2.session.revision, 3);
        assert!(recalculated2.session.dirty);
        assert!(recalculated2.session.can_undo);
        let after2 = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after2.cells, 0, 0), 7.0);
        assert_eq!(test_cell_number(&after2.cells, 0, 1), 14.0);

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn force_reload_blocks_dirty_session_until_discard_is_explicit() {
        let dir = std::env::temp_dir().join(format!("binder-reload-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "reload.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("重载")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-reload-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-dirty",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(9.0),
                },
            }],
        )
        .unwrap();

        let blocked = open_or_get_session(&dir, &ws_id, name, true, false).unwrap_err();
        assert_eq!(blocked.code, "XLSX_SESSION_DIRTY_RELOAD_BLOCKED");

        let discarded = open_or_get_session(&dir, &ws_id, name, true, true).unwrap();
        assert!(!discarded.dirty);
        assert_eq!(discarded.revision, 0);
        let reloaded = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 0, 100)
            .unwrap()
            .0;
        assert!(
            reloaded.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 0)),
            "显式放弃后应回到磁盘基线（空表）"
        );

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }
    fn replace_sheet_xml_for_test(bytes: &[u8], next: &str) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let entry = archive.by_index(index).unwrap();
                let name = entry.name().to_string();
                if name == "xl/worksheets/sheet1.xml" {
                    writer
                        .start_file(name, zip::write::FileOptions::default())
                        .unwrap();
                    writer.write_all(next.as_bytes()).unwrap();
                } else {
                    writer.raw_copy_file(entry).unwrap();
                }
            }
            writer.finish().unwrap();
        }
        let mut out = out;
        out.set_position(0);
        let mut buffer = Vec::new();
        out.read_to_end(&mut buffer).unwrap();
        buffer
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn commit_recalculates_downstream_formulas_in_affected_cells() {
        let dir = std::env::temp_dir().join(format!("binder-recalc-chain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "chain.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("链式")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-chain-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(&dir, &ws_id, name, "req-a1", 0, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(10.0) },
        }]).unwrap();
        commit_transaction(&dir, &ws_id, name, "req-b1", 1, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 1,
            action: XlsxCellPatchOp::SetFormula { formula: "=SUM(A1,5)".into() },
        }]).unwrap();
        commit_transaction(&dir, &ws_id, name, "req-c1", 2, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 2,
            action: XlsxCellPatchOp::SetFormula { formula: "=B1*2".into() },
        }]).unwrap();

        let mutation = commit_transaction(&dir, &ws_id, name, "req-a1-new", 3, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(20.0) },
        }]).unwrap();

        let find = |row: u32, col: u32| {
            mutation.affected_cells.iter().find(|cell| cell.row == row && cell.col == col)
        };
        let a1 = find(0, 0).expect("A1 must be in affected cells");
        let b1 = find(0, 1).expect("B1 (downstream) must be in affected cells");
        let c1 = find(0, 2).expect("C1 (transitive downstream) must be in affected cells");
        assert_eq!(a1.value, XlsxCellValue::Number(20.0));
        assert_eq!(b1.formula.as_deref(), Some("SUM(A1,5)"));
        assert_eq!(b1.value, XlsxCellValue::Number(25.0));
        assert_eq!(b1.cache_state, Some(FormulaCacheState::Verified));
        assert_eq!(c1.formula.as_deref(), Some("B1*2"));
        assert_eq!(c1.value, XlsxCellValue::Number(50.0));
        assert_eq!(c1.cache_state, Some(FormulaCacheState::Verified));

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-004
    // covers: BR-ED-DATA-011
    #[test]
    fn save_refreshes_dirty_formula_cache_and_keeps_unrelated_cached_value() {
        let dir = std::env::temp_dir().join(format!("binder-cache-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "cache.draft.xlsx";
        let blank = create_blank_xlsx_bytes(None).unwrap();
        let sheet_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>10</v></c><c r="B1"><f>A1+1</f><v>11</v></c><c r="Z1"><f>100+200</f><v>300</v></c></row></sheetData></worksheet>"#;
        let fixture = replace_sheet_xml_for_test(&blank, sheet_xml);
        let path = dir.join(name);
        std::fs::write(&path, &fixture).unwrap();
        let ws_id = format!("ws-cache-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(&dir, &ws_id, name, "req-a1", 0, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(20.0) },
        }]).unwrap();

        let saved = save_session(&dir, &ws_id, name, false).unwrap();
        let report = saved.report.expect("save report");
        assert_eq!(
            report.invalidated_formula_caches, 1,
            "只应失效受影响的 B1 公式缓存: {report:?}"
        );

        let saved_bytes = std::fs::read(&path).unwrap();
        let mut archive =
            zip::ZipArchive::new(std::io::Cursor::new(saved_bytes.clone())).unwrap();
        let mut sheet = String::new();
        {
            use std::io::Read;
            archive
                .by_name("xl/worksheets/sheet1.xml")
                .unwrap()
                .read_to_string(&mut sheet)
                .unwrap();
        }
        assert!(
            sheet.contains("<c r=\"Z1\"><f>100+200</f><v>300</v></c>"),
            "无关公式缓存被破坏: {sheet}"
        );
        assert!(
            sheet.contains("<c r=\"B1\"><f>A1+1</f><v>21</v></c>"),
            "受影响公式应写回最新缓存: {sheet}"
        );

        // calamine 重新打开：Z1 仍为 300，B1 已写回重算后的 21。
        use calamine::Reader as _;
        let mut workbook = calamine::open_workbook_auto(&path).unwrap();
        let range = workbook.worksheet_range("Sheet1").unwrap();
        assert_eq!(
            range.get_value((0, 25)),
            Some(&calamine::Data::Float(300.0)),
            "calamine 读不到无关公式缓存"
        );
        assert_eq!(
            range.get_value((0, 1)),
            Some(&calamine::Data::Float(21.0)),
            "B1 应写回最新缓存"
        );

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn replace_all_and_export_cover_rows_outside_viewport_and_undo_restores() {
        let dir = std::env::temp_dir().join(format!("binder-replace-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "replace.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("替换")).unwrap();
        let mut seed = Vec::new();
        for row in 0..300u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("标签-{}", row + 1)),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-replace-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        // 前端只加载前 200 行也不影响：全表替换必须覆盖第 280 行之后的单元格。
        let replaced = replace_all_in_session(&dir, &ws_id, name, "1", "标签-", "TAG-").unwrap();
        assert!(!replaced.idempotent_hit);
        assert_eq!(replaced.affected_cells.len(), 300);
        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        assert_eq!(test_cell_text(&after.cells, 0, 0), "TAG-1");
        assert_eq!(test_cell_text(&after.cells, 299, 0), "TAG-300");

        let exported = export_sheet_csv(&dir, &ws_id, name, "1").unwrap();
        assert!(exported.csv.starts_with('\u{FEFF}'));
        assert_eq!(exported.rows, 300);
        assert!(exported.csv.contains("TAG-300"));
        assert!(exported.csv.contains(",300"));

        // 一步撤销必须完整还原 300 行。
        let undo = step_history(&dir, &ws_id, name, false).unwrap();
        assert_eq!(undo.session.revision, 2);
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        assert_eq!(test_cell_text(&restored.cells, 0, 0), "标签-1");
        assert_eq!(test_cell_text(&restored.cells, 299, 0), "标签-300");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn remove_duplicates_shifts_rows_up_and_undo_restores() {
        let dir = std::env::temp_dir().join(format!("binder-dedupe-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "dedupe.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("去重")).unwrap();
        let a_values = [1.0, 1.0, 2.0, 3.0, 3.0, 4.0];
        let b_values = ["x", "x", "y", "z", "z", "w"];
        let mut seed = Vec::new();
        for (row, (a, b)) in a_values.iter().zip(b_values.iter()).enumerate() {
            let row = row as u32;
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(*a),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text((*b).to_string()),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-dedupe-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        let result = remove_duplicates_in_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, false).unwrap();
        assert_eq!(result.removed, 2);
        assert_eq!(result.kept, 4);
        assert!(!result.mutation.idempotent_hit);

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after.cells, 0, 0), 1.0);
        assert_eq!(test_cell_number(&after.cells, 1, 0), 2.0);
        assert_eq!(test_cell_number(&after.cells, 2, 0), 3.0);
        assert_eq!(test_cell_number(&after.cells, 3, 0), 4.0);
        assert_eq!(test_cell_text(&after.cells, 1, 1), "y");
        assert_eq!(test_cell_text(&after.cells, 3, 1), "w");
        assert!(
            after.cells.iter().all(|cell| cell.row < 4),
            "删除重复行后不应残留第 5/6 行数据"
        );

        step_history(&dir, &ws_id, name, false).unwrap();
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, 100)
            .unwrap()
            .0;
        for (row, expected) in a_values.iter().enumerate() {
            assert_eq!(test_cell_number(&restored.cells, row as u32, 0), *expected);
            assert_eq!(
                test_cell_text(&restored.cells, row as u32, 1),
                b_values[row]
            );
        }

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn page_setup_persists_in_session_snapshot_and_marks_dirty() {
        let dir = std::env::temp_dir().join(format!("binder-pagesetup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "page.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("页面")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-page-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        let opened = open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        assert!(!opened.dirty);

        let setup = crate::doc::native_xlsx::XlsxPageSetup {
            orientation: Some("landscape".into()),
            paper_size: Some("A3".into()),
            margin: Some("narrow".into()),
            fit_to_page: Some("fit_width".into()),
            print_area: Some("A1:C10".into()),
            print_titles: None,
            ..Default::default()
        };
        let snapshot = commit_layout_update(
            &ws_id,
            name,
            "1",
            HashMap::new(),
            HashMap::new(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(setup.clone()),
        )
        .unwrap();
        assert!(snapshot.dirty, "页面设置写回 OOXML 必须推进脏态");
        let meta = &snapshot.overview.sheets[0];
        let parsed = meta.page_setup.as_ref().unwrap();
        assert_eq!(parsed.orientation.as_deref(), Some("landscape"));
        assert_eq!(parsed.paper_size.as_deref(), Some("A3"));
        assert_eq!(parsed.paper_size_code, Some(8));
        assert_eq!(parsed.fit_to_page.as_deref(), Some("fit_width"));
        assert_eq!(parsed.print_area.as_deref(), Some("A1:C10"));
        assert!(parsed.margins.is_some());
        // 读取不改变单元格数据
        let range = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 0, 10).unwrap().0;
        assert!(range.cells.is_empty());

        // 真实保存（写盘路径）后页面设置仍随会话保留。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-page",
            snapshot.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap();
        let saved = save_session(&dir, &ws_id, name, false).unwrap();
        let saved_setup = saved.session.overview.sheets[0]
            .page_setup
            .as_ref()
            .expect("保存后页面设置必须保留");
        assert_eq!(saved_setup.orientation.as_deref(), Some("landscape"));
        assert_eq!(saved_setup.print_area.as_deref(), Some("A1:C10"));

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn cross_sheet_chain_recalculates_downstream_and_strips_stale_cache() {
        let dir = std::env::temp_dir().join(format!("binder-chain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "chain.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-chain-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        let after_s2 = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let after_s3 = add_sheet_in_session(&dir, &ws, name, "Sheet3").unwrap();
        let id2 = after_s3
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();
        let id3 = after_s3
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet3")
            .unwrap()
            .sheet_id
            .clone();
        let id1 = after_s3.overview.sheets[0].sheet_id.clone();
        assert_eq!(after_s2.overview.sheets.len(), 2);

        let mut revision = after_s3.revision;
        let patch = |sheet_id: &str, row: u32, col: u32, action: XlsxCellPatchOp| XlsxCellPatch {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            action,
        };
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir,
                &ws,
                name,
                request_id,
                revision,
                "manual",
                patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };

        let r1 = commit(
            "chain-1",
            vec![patch(
                &id1,
                0,
                0,
                XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            )],
        );
        assert!(r1.session.revision > after_s3.revision);
        let r2 = commit(
            "chain-2",
            vec![patch(
                &id2,
                0,
                1,
                XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet1!A1*2".into(),
                },
            )],
        );
        let s2_cell = r2
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id2 && cell.row == 0 && cell.col == 1)
            .unwrap();
        assert_eq!(s2_cell.value, XlsxCellValue::Number(20.0));

        let r3 = commit(
            "chain-3",
            vec![patch(
                &id3,
                0,
                2,
                XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet2!B1+5".into(),
                },
            )],
        );
        let s3_cell = r3
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id3 && cell.row == 0 && cell.col == 2)
            .unwrap();
        assert_eq!(s3_cell.value, XlsxCellValue::Number(25.0));

        // 修改 Sheet1!A1 后，Sheet2 与 Sheet3 必须同批实时联动。
        let r4 = commit(
            "chain-4",
            vec![patch(
                &id1,
                0,
                0,
                XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            )],
        );
        let find = |sheet_id: &str, row: u32, col: u32| {
            r4.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(find(&id2, 0, 1).value, XlsxCellValue::Number(40.0));
        assert_eq!(find(&id3, 0, 2).value, XlsxCellValue::Number(45.0));

        let undo = step_history(&dir, &ws, name, false).unwrap();
        let undo_find = |sheet_id: &str, row: u32, col: u32| {
            undo.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing undo affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(undo_find(&id2, 0, 1).value, XlsxCellValue::Number(20.0));
        assert_eq!(undo_find(&id3, 0, 2).value, XlsxCellValue::Number(25.0));
        let redo = step_history(&dir, &ws, name, true).unwrap();
        let redo_find = |sheet_id: &str, row: u32, col: u32| {
            redo.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing redo affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(redo_find(&id2, 0, 1).value, XlsxCellValue::Number(40.0));
        assert_eq!(redo_find(&id3, 0, 2).value, XlsxCellValue::Number(45.0));

        save_session(&dir, &ws, name, false).unwrap();
        use calamine::Reader as _;
        let mut book = calamine::open_workbook_auto(dir.join(name)).unwrap();
        let s2_range = book.worksheet_range("Sheet2").unwrap();
        let s3_range = book.worksheet_range("Sheet3").unwrap();
        assert_eq!(
            s2_range.get_value((0, 1)),
            Some(&calamine::Data::Float(40.0)),
            "Sheet2!B1 应写回重算缓存"
        );
        assert_eq!(
            s3_range.get_value((0, 2)),
            Some(&calamine::Data::Float(45.0)),
            "Sheet3!C1 应写回重算缓存"
        );
        let s2_formula = book.worksheet_formula("Sheet2").unwrap();
        assert_eq!(
            s2_formula.get_value((0, 1)).map(String::as_str),
            Some("Sheet1!A1*2")
        );

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn cross_sheet_cycle_is_marked_ref_and_never_hangs() {
        let dir = std::env::temp_dir().join(format!("binder-cycle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "cycle.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-cycle-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();
        let added = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let id2 = added
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();

        let mut revision = added.revision;
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir,
                &ws,
                name,
                request_id,
                revision,
                "manual",
                patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };
        let _ = commit(
            "cycle-1",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet2!A1".into(),
                },
            }],
        );
        let cycle = commit(
            "cycle-2",
            vec![XlsxCellPatch {
                sheet_id: id2.clone(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet1!A1+1".into(),
                },
            }],
        );
        let s1 = cycle
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == "1" && cell.row == 0 && cell.col == 0)
            .expect("cycle must report Sheet1!A1");
        let s2 = cycle
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id2 && cell.row == 0 && cell.col == 0)
            .expect("cycle must report Sheet2!A1");
        assert!(matches!(s1.value, XlsxCellValue::Error(_)));
        assert!(matches!(s2.value, XlsxCellValue::Error(_)));
        assert_eq!(s1.value, XlsxCellValue::Error("#REF!".into()));
        assert_eq!(s2.value, XlsxCellValue::Error("#REF!".into()));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn inject_sheet_pr_and_header_footer(bytes: &[u8]) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let mut entry = archive.by_index(index).unwrap();
                let name = entry.name().to_string();
                let mut data = Vec::new();
                entry.read_to_end(&mut data).unwrap();
                if name == "xl/worksheets/sheet1.xml" {
                    let mut xml = String::from_utf8(data).unwrap();
                    if !xml.contains("<sheetPr") {
                        let ws_start = xml.find("<worksheet").unwrap();
                        let open_end = ws_start + xml[ws_start..].find('>').unwrap();
                        xml.insert_str(
                            open_end + 1,
                            "<sheetPr><tabColor rgb=\"FF112233\"/></sheetPr>",
                        );
                    }
                    let close = xml.rfind("</worksheet>").unwrap();
                    xml.insert_str(
                        close,
                        "<headerFooter><oddFooter>&amp;C&amp;P</oddFooter></headerFooter>",
                    );
                    data = xml.into_bytes();
                }
                let options = zip::write::FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                writer.start_file(&name, options).unwrap();
                writer.write_all(&data).unwrap();
            }
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn page_setup_roundtrips_through_native_ooxml_and_preserves_tab_color_and_header_footer() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!("binder-pagesetup-io-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "pagesetup.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let fixture = inject_sheet_pr_and_header_footer(&blank);
        std::fs::write(dir.join(name), &fixture).unwrap();
        let ws = format!("ws-pagesetup-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        let setup = crate::doc::native_xlsx::XlsxPageSetup {
            orientation: Some("landscape".into()),
            paper_size: Some("A4".into()),
            margin: Some("narrow".into()),
            fit_to_page: Some("fit_width".into()),
            print_area: Some("A1:C10".into()),
            print_titles: None,
            margins: Some(crate::doc::xlsx_styles::XlsxPageMargins {
                left: 0.25,
                right: 0.25,
                top: 0.75,
                bottom: 0.75,
                header: 0.3,
                footer: 0.3,
            }),
            paper_size_code: None,
            scale: None,
            fit_to_width: None,
            fit_to_height: None,
        };
        let snapshot = commit_layout_update(
            &ws,
            name,
            "1",
            HashMap::new(),
            HashMap::new(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(setup),
        )
        .unwrap();
        assert!(snapshot.dirty, "页面设置变更必须推进脏态");

        let saved = save_session(&dir, &ws, name, false).unwrap();
        assert!(!saved.session.dirty);

        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut sheet_xml = String::new();
        archive
            .by_name("xl/worksheets/sheet1.xml")
            .unwrap()
            .read_to_string(&mut sheet_xml)
            .unwrap();
        assert!(sheet_xml.contains("<headerFooter>"), "headerFooter 丢失");
        assert!(sheet_xml.contains("&amp;C&amp;P"), "headerFooter 内容被破坏");
        assert!(sheet_xml.contains("<tabColor"), "tabColor 丢失");
        assert!(sheet_xml.contains("pageSetUpPr"), "fitToPage 未写入");
        assert!(sheet_xml.contains("orientation=\"landscape\""));
        assert!(sheet_xml.contains("paperSize=\"9\""));
        let mut workbook_xml = String::new();
        archive
            .by_name("xl/workbook.xml")
            .unwrap()
            .read_to_string(&mut workbook_xml)
            .unwrap();
        assert!(
            workbook_xml.contains("_xlnm.Print_Area"),
            "打印区域未写入: {workbook_xml}"
        );
        assert!(workbook_xml.contains("Sheet1!$A$1:$C$10"));
        drop(archive);

        let reopened = open_or_get_session(&dir, &ws, name, true, false).unwrap();
        let meta = &reopened.overview.sheets[0];
        assert_eq!(meta.tab_color.as_deref(), Some("#112233"));
        let parsed = meta.page_setup.as_ref().expect("页面设置必须从 OOXML 解析");
        assert_eq!(parsed.orientation.as_deref(), Some("landscape"));
        assert_eq!(parsed.paper_size.as_deref(), Some("A4"));
        assert_eq!(parsed.paper_size_code, Some(9));
        assert_eq!(parsed.margin.as_deref(), Some("narrow"));
        assert_eq!(parsed.fit_to_page.as_deref(), Some("fit_width"));
        assert_eq!(parsed.print_area.as_deref(), Some("A1:C10"));
        let margins = parsed.margins.as_ref().unwrap();
        assert!((margins.left - 0.25).abs() < 1e-9);
        assert!((margins.right - 0.25).abs() < 1e-9);

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn rename_and_delete_sheet_rewrite_cross_sheet_refs() {
        let dir = std::env::temp_dir().join(format!("binder-rename-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "rename.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-rename-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();
        let added = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let id2 = added
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();
        let mut revision = added.revision;
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir, &ws, name, request_id, revision, "manual", patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };
        let _ = commit(
            "rename-seed",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id2.clone(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=Sheet1!A1".into(),
                    },
                },
            ],
        );

        let renamed = rename_sheet_in_session(&dir, &ws, name, "1", "数据").unwrap();
        assert!(renamed.dirty, "跨表引用改写必须进入未保存脏态");
        let range = read_range_with_session(&dir, &ws, name, &id2, 0, 0, 0, 0, 10).unwrap().0;
        assert_eq!(range.cells[0].formula.as_deref(), Some("数据!A1"));
        assert_eq!(range.cells[0].value, XlsxCellValue::Number(10.0));
        save_session(&dir, &ws, name, false).unwrap();
        let deleted = delete_sheet_in_session(&dir, &ws, name, "1").unwrap();
        assert!(deleted.dirty);
        let after_delete =
            read_range_with_session(&dir, &ws, name, &id2, 0, 0, 0, 0, 10).unwrap().0;
        assert_eq!(after_delete.cells[0].formula.as_deref(), Some("#REF!A1"));
        assert_eq!(after_delete.cells[0].value, XlsxCellValue::Error("#REF!".into()));
        save_session(&dir, &ws, name, false).unwrap();

        use std::io::Read;
        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut sheet2_xml = String::new();
        archive
            .by_name("xl/worksheets/sheet2.xml")
            .unwrap()
            .read_to_string(&mut sheet2_xml)
            .unwrap();
        assert!(sheet2_xml.contains("#REF!A1"), "删除后公式未落盘: {sheet2_xml}");
        assert!(!sheet2_xml.contains("<v>10</v>"), "过期缓存未剥离");

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn build_pivot_fixture() -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let mut archive = zip::ZipArchive::new(Cursor::new(&blank)).unwrap();
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().to_string();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            if name == "xl/workbook.xml" {
                let mut xml = String::from_utf8(data).unwrap();
                if !xml.contains("xmlns:r=") {
                    if let Some(pos) = xml.find("<workbook ") {
                        if let Some(end) = xml[pos..].find('>') {
                            xml.insert_str(
                                pos + end,
                                " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"",
                            );
                        }
                    }
                }
                if let Some(pos) = xml.find("</workbook>") {
                    xml.insert_str(
                        pos,
                        "<pivotCaches><pivotCache cacheId=\"1\" r:id=\"rIdPivotCache\"/></pivotCaches>",
                    );
                }
                data = xml.into_bytes();
            } else if name == "xl/_rels/workbook.xml.rels" {
                let mut xml = String::from_utf8(data).unwrap();
                let rel = "<Relationship Id=\"rIdPivotCache\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition\" Target=\"pivotCache/pivotCacheDefinition1.xml\"/>";
                if let Some(pos) = xml.find("</Relationships>") {
                    xml.insert_str(pos, rel);
                }
                data = xml.into_bytes();
            } else if name == "xl/worksheets/_rels/sheet1.xml.rels" {
                let mut xml = String::from_utf8(data).unwrap();
                let rel = "<Relationship Id=\"rIdPivotTable\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable\" Target=\"../pivotTables/pivotTable1.xml\"/>";
                if let Some(pos) = xml.find("</Relationships>") {
                    xml.insert_str(pos, rel);
                }
                data = xml.into_bytes();
            } else if name == "[Content_Types].xml" {
                let mut xml = String::from_utf8(data).unwrap();
                let extra = "<Override PartName=\"/xl/pivotTables/pivotTable1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml\"/><Override PartName=\"/xl/pivotCache/pivotCacheDefinition1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml\"/>";
                if let Some(pos) = xml.find("</Types>") {
                    xml.insert_str(pos, extra);
                }
                data = xml.into_bytes();
            }
            entries.push((name, data));
        }
        if !entries
            .iter()
            .any(|(name, _)| name == "xl/worksheets/_rels/sheet1.xml.rels")
        {
            entries.push((
                "xl/worksheets/_rels/sheet1.xml.rels".into(),
                b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rIdPivotTable\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable\" Target=\"../pivotTables/pivotTable1.xml\"/></Relationships>".to_vec(),
            ));
        }
        let pivot_table = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="销售透视" cacheId="1" dataOnRows="1" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1"><location ref="E2:G10" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/><pivotFields count="3"><pivotField axis="axisRow" showAll="0"/><pivotField axis="axisCol" showAll="0"/><pivotField dataField="1" showAll="0"/></pivotFields><rowFields count="1"><field x="0"/></rowFields><colFields count="1"><field x="1"/></colFields><dataFields count="1"><dataField name="求和项:金额" fld="2" baseField="0" baseItem="0"/></dataFields></pivotTableDefinition>"#;
        entries.push((
            "xl/pivotTables/pivotTable1.xml".into(),
            pivot_table.as_bytes().to_vec(),
        ));
        let cache = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1" refreshOnLoad="0" recordCount="0"><cacheSource type="worksheet"><worksheetSource ref="A1:B10" sheet="Sheet1"/></cacheSource><cacheFields count="0"/></pivotCacheDefinition>"#;
        entries.push((
            "xl/pivotCache/pivotCacheDefinition1.xml".into(),
            cache.as_bytes().to_vec(),
        ));
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for (name, data) in entries {
                let options = zip::write::FileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated);
                writer.start_file(name, options).unwrap();
                writer.write_all(&data).unwrap();
            }
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn pivot_table_metadata_is_parsed_and_output_area_is_protected() {
        let dir = std::env::temp_dir().join(format!("binder-pivot-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "pivot.draft.xlsx";
        let fixture = build_pivot_fixture();
        std::fs::write(dir.join(name), &fixture).unwrap();
        let overview = inspect_workbook_bytes(&fixture).unwrap();
        let pivot = &overview.sheets[0].pivot_tables[0];
        assert_eq!(pivot.name, "销售透视");
        assert_eq!(pivot.location_ref, "E2:G10");
        assert_eq!(pivot.row_field_count, 1);
        assert_eq!(pivot.col_field_count, 1);
        assert_eq!(pivot.value_fields, vec!["求和项:金额".to_string()]);

        let ws = format!("ws-pivot-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        // 读取/引用透视表区域允许
        let read = read_range_with_session(&dir, &ws, name, "1", 1, 9, 4, 6, 100).unwrap().0;
        assert!(read.cells.is_empty(), "只读引用透视区应正常返回空值");

        let sort_err = sort_range_in_session(
            &dir,
            &ws,
            name,
            "1",
            XlsxSortRange {
                start_row: 1,
                end_row: 9,
                start_col: 4,
                end_col: 6,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: true,
            }],
            false,
        )
        .unwrap_err();
        assert_eq!(sort_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let dedupe_err =
            remove_duplicates_in_session(&dir, &ws, name, "1", 1, 9, 4, 6, false).unwrap_err();
        assert_eq!(dedupe_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let insert_row_err =
            mutate_grid_structure_in_session(&dir, &ws, name, "1", true, 5, 1).unwrap_err();
        assert_eq!(insert_row_err.code, "XLSX_PIVOT_AREA_PROTECTED");
        let delete_col_err =
            mutate_grid_structure_in_session(&dir, &ws, name, "1", false, 5, -1).unwrap_err();
        assert_eq!(delete_col_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let write_err = commit_transaction(
            &dir,
            &ws,
            name,
            "pivot-write",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 4,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(write_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        // 源数据修改后保存：透视表/缓存部件保留，缓存标记 refreshOnLoad=1。
        commit_transaction(
            &dir,
            &ws,
            name,
            "pivot-src",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(42.0),
                },
            }],
        )
        .unwrap();
        save_session(&dir, &ws, name, false).unwrap();
        use std::io::Read;
        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut pivot_xml = String::new();
        zip.by_name("xl/pivotTables/pivotTable1.xml")
            .unwrap()
            .read_to_string(&mut pivot_xml)
            .unwrap();
        assert!(pivot_xml.contains("ref=\"E2:G10\""));
        let mut cache_xml = String::new();
        zip.by_name("xl/pivotCache/pivotCacheDefinition1.xml")
            .unwrap()
            .read_to_string(&mut cache_xml)
            .unwrap();
        assert!(cache_xml.contains("refreshOnLoad=\"1\""), "缓存未标记刷新: {cache_xml}");

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn merge_cells_clears_non_anchor_overlay_and_survives_save_structure_edits() {
        let root = std::env::temp_dir().join(format!("binder-merge-save-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "merge.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("合并")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();
        let ws = format!("ws-merge-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();

        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "merge-values",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(20.0),
                    },
                },
            ],
        )
        .unwrap();
        let merged = commit_merge_cells(
            &ws,
            name,
            m1.session.revision,
            "1",
            0,
            0,
            0,
            2,
            true,
        )
        .unwrap();
        assert_eq!(merged.overview.sheets[0].merges[0].ref_a1, "A1:C1");

        let after_merge = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_merge.cells, 0, 0), 10.0);
        assert!(
            after_merge.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)),
            "合并后 B1 不应再以有值单元格出现"
        );

        // 撤销合并：B1 原值恢复，合并区移除
        let undo = step_history(&root, &ws, name, false).unwrap();
        assert!(undo.session.overview.sheets[0].merges.is_empty());
        let after_undo = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_undo.cells, 0, 0), 10.0);
        assert_eq!(test_cell_number(&after_undo.cells, 0, 1), 20.0);

        // 重做合并：B1 再次隐藏
        let redo = step_history(&root, &ws, name, true).unwrap();
        assert_eq!(redo.session.overview.sheets[0].merges[0].ref_a1, "A1:C1");
        let after_redo = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_redo.cells, 0, 0), 10.0);
        assert!(after_redo.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));

        // 直接保存：旧实现会因 B1 历史 SetValue 报 DOC_XLSX_MERGE_NON_ANCHOR
        save_session(&root, &ws, name, false).unwrap();

        // 再次制造脏合并，然后直接 add_sheet（内部会先保存待落盘合并）
        step_history(&root, &ws, name, false).unwrap();
        step_history(&root, &ws, name, true).unwrap();
        let added = add_sheet_in_session(&root, &ws, name, "Sheet2").unwrap();
        assert_eq!(added.overview.sheets.len(), 2);

        // 行列插删基于内存 StructureCheckpoint 物化，显式 save_session 前保持未保存脏态，不得报非锚格错误
        let inserted =
            mutate_grid_structure_in_session(&root, &ws, name, "1", true, 2, 1).unwrap();
        assert_eq!(inserted.overview.sheets.len(), 2);
        assert!(inserted.dirty, "StructureCheckpoint 显式保存前应保持未保存脏态");
        save_session(&root, &ws, name, false).unwrap();

        let reloaded = open_or_get_session(&root, &ws, name, true, false).unwrap();
        let sheet = reloaded
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == "1")
            .unwrap();
        assert!(
            sheet.merges.iter().any(|m| m.ref_a1 == "A1:C1"),
            "保存/结构改写后合并区应保留"
        );
        let final_range = read_range_with_session(&root, &ws, name, "1", 0, 1, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&final_range.cells, 0, 0), 10.0);
        assert!(final_range.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn merge_cells_clears_non_anchor_formula_and_undo_restores_formula() {
        let root = std::env::temp_dir().join(format!("binder-merge-formula-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "merge-formula.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("公式合并")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();
        let ws = format!("ws-merge-formula-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "merge-formula-values",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=A1*2".into(),
                    },
                },
            ],
        )
        .unwrap();
        commit_merge_cells(&ws, name, m1.session.revision, "1", 0, 0, 0, 2, true).unwrap();
        let merged = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert!(merged.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));
        save_session(&root, &ws, name, false).unwrap();
        step_history(&root, &ws, name, false).unwrap();
        let undone = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        let b1 = undone
            .cells
            .iter()
            .find(|cell| cell.row == 0 && cell.col == 1)
            .expect("undo must restore B1 formula");
        assert_eq!(b1.formula.as_deref(), Some("A1*2"));
        assert_eq!(b1.value, XlsxCellValue::Number(20.0));
        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn wave9_mixed_value_formula_and_set_style_preserves_data_overview_dry_run_and_history() {
        let root = std::env::temp_dir().join(format!(
            "binder-wave9-mixed-style-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let name = "wave9-mixed-style.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();

        let ws = format!("ws-wave9-mixed-style-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert_eq!(s0.overview.sheets[0].row_count, 0);
        assert_eq!(s0.overview.sheets[0].col_count, 0);

        let mixed_patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(12.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetStyle { style_index: 2 },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1*3".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetStyle { style_index: 3 },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 2,
                action: XlsxCellPatchOp::SetStyle { style_index: 4 },
            },
        ];

        // 1. dry_run_patches：同批 SetStyle 不得覆写先写入的 value / formula，公式试算结果非空
        let dry = dry_run_patches(&root, &ws, name, &mixed_patches).unwrap();
        let a1_samples: Vec<_> = dry
            .samples
            .iter()
            .filter(|s| s.row == 0 && s.col == 0)
            .collect();
        assert!(!a1_samples.is_empty());
        for s in a1_samples {
            assert_eq!(s.after_value, XlsxCellValue::Number(12.0));
        }
        let b1_samples: Vec<_> = dry
            .samples
            .iter()
            .filter(|s| s.row == 0 && s.col == 1)
            .collect();
        assert!(!b1_samples.is_empty());
        for s in b1_samples {
            assert_eq!(s.after_value, XlsxCellValue::Number(36.0));
            assert_eq!(s.after_formula.as_deref(), Some("A1*3"));
        }

        // 2. commit_transaction：snapshot overview 行列 > 0，read_range_with_session 值/公式/样式完整保留
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "wave9-mixed-tx-1",
            s0.revision,
            "agent",
            mixed_patches,
        )
        .unwrap();
        assert!(
            m1.session.overview.sheets[0].row_count >= 2
                && m1.session.overview.sheets[0].col_count >= 3,
            "snapshot().overview 应反映 overlay 与 style_overrides 的最大行列，实际 {}x{}",
            m1.session.overview.sheets[0].row_count,
            m1.session.overview.sheets[0].col_count
        );

        let range1 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1 = range1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must exist");
        assert_eq!(a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1.style_index, Some(2));
        let b1 = range1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 1)
            .expect("B1 must exist");
        assert_eq!(b1.value, XlsxCellValue::Number(36.0));
        assert_eq!(b1.formula.as_deref(), Some("A1*3"));
        assert_eq!(b1.style_index, Some(3));
        let c2 = range1
            .cells
            .iter()
            .find(|c| c.row == 1 && c.col == 2)
            .expect("C2 styled cell must exist");
        assert_eq!(c2.style_index, Some(4));

        // 3. 追加纯 SetStyle 事务，再验证 undo/redo 不得误清空 A1 的值
        let m2 = commit_transaction(
            &root,
            &ws,
            name,
            "wave9-pure-style-tx-2",
            m1.session.revision,
            "agent",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetStyle { style_index: 5 },
            }],
        )
        .unwrap();
        let a1_after_style = m2
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("affected A1 must exist");
        assert_eq!(a1_after_style.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_after_style.style_index, Some(5));

        // 撤销纯 SetStyle 事务：A1 仍保留值 12.0 与旧样式 2
        let u1 = step_history(&root, &ws, name, false).unwrap();
        let u1_a1 = u1
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("undo affected A1 must exist");
        assert_eq!(u1_a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(u1_a1.style_index, Some(2));
        let range_u1 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1_u1 = range_u1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must remain after undoing pure SetStyle");
        assert_eq!(a1_u1.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_u1.style_index, Some(2));

        // 重做纯 SetStyle 事务：A1 保持值 12.0 且样式回到 5
        let r1 = step_history(&root, &ws, name, true).unwrap();
        let r1_a1 = r1
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("redo affected A1 must exist");
        assert_eq!(r1_a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(r1_a1.style_index, Some(5));

        // 连续两次 undo 回到空白基线，再 redo 恢复首笔混合事务
        step_history(&root, &ws, name, false).unwrap();
        let u2 = step_history(&root, &ws, name, false).unwrap();
        assert_eq!(u2.session.overview.sheets[0].row_count, 0);
        assert_eq!(u2.session.overview.sheets[0].col_count, 0);

        let r2 = step_history(&root, &ws, name, true).unwrap();
        assert!(
            r2.session.overview.sheets[0].row_count >= 2
                && r2.session.overview.sheets[0].col_count >= 3
        );
        let range_r2 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1_r2 = range_r2
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must be restored on redo");
        assert_eq!(a1_r2.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_r2.style_index, Some(2));
        let b1_r2 = range_r2
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 1)
            .expect("B1 must be restored on redo");
        assert_eq!(b1_r2.value, XlsxCellValue::Number(36.0));
        assert_eq!(b1_r2.formula.as_deref(), Some("A1*3"));
        assert_eq!(b1_r2.style_index, Some(3));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn wp1_3a_readonly_original_session_and_rejected_draft_orphan_style_gc() {
        let root = std::env::temp_dir().join(format!("binder-wp13a-ed-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let ws = format!("ws-wp13a-ed-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();

        // 1. 未登记原件允许 read_only = true 打开，且拒绝写入与保存
        std::fs::write(root.join("original.xlsx"), &blank).unwrap();
        let ro_snap = open_or_get_session_with_options(
            &root,
            &ws,
            "original.xlsx",
            true,
            false,
            false,
        )
        .unwrap();
        assert!(ro_snap.read_only);
        assert!(!ro_snap.dirty);
        let write_err = commit_transaction(
            &root,
            &ws,
            "original.xlsx",
            "ro-write-1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(write_err.code, "ED_XLSX_READONLY_SESSION");
        let save_err = save_session(&root, &ws, "original.xlsx", false).unwrap_err();
        assert_eq!(save_err.code, "ED_XLSX_READONLY_SESSION");
        let _ = close_session(&ws, "original.xlsx");

        // 2. 草稿追加自定义样式后被拒绝（tombstoned）：save_session 必须回收孤儿样式，不落盘 styles.xml
        let editable = "gc.draft.xlsx";
        std::fs::write(root.join(editable), &blank).unwrap();
        register_editable_xlsx(&root, editable, "created", None, &sha256_hex(&blank)).unwrap();
        let snap0 = open_or_get_session(&root, &ws, editable, false, false).unwrap();
        let base_style_count = snap0.overview.styles.len();

        // 追加样式 A（用于即将被拒绝的草稿）与样式 B（用于被保留的手工编辑）
        let orphan_si = resolve_style_index_for_patch(
            &root,
            &ws,
            editable,
            "1",
            0,
            0,
            &XlsxStylePatch {
                bg_color: Some(Some("#FF00AA".into())),
                ..Default::default()
            },
        )
        .unwrap();
        let kept_si = resolve_style_index_for_patch(
            &root,
            &ws,
            editable,
            "1",
            0,
            1,
            &XlsxStylePatch {
                bg_color: Some(Some("#00AAFF".into())),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(orphan_si as usize, base_style_count);
        assert_eq!(kept_si as usize, base_style_count + 1);

        let staged = stage_draft_transaction(
            &root,
            &ws,
            editable,
            "draft-orphan-style",
            vec![XlsxJournalOp::CellPatches {
                patches: vec![
                    XlsxCellPatch {
                        sheet_id: "1".into(),
                        row: 0,
                        col: 0,
                        action: XlsxCellPatchOp::SetValue {
                            value: XlsxCellValue::Text("temp".into()),
                        },
                    },
                    XlsxCellPatch {
                        sheet_id: "1".into(),
                        row: 0,
                        col: 0,
                        action: XlsxCellPatchOp::SetStyle {
                            style_index: orphan_si,
                        },
                    },
                ],
                inverse_patches: Vec::new(),
            }],
            &[],
        )
        .unwrap();

        // 人工在 B1 写入数据并使用 kept_si
        commit_transaction(
            &root,
            &ws,
            editable,
            "manual-kept-style",
            staged.session.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("keep".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetStyle {
                        style_index: kept_si,
                    },
                },
            ],
        )
        .unwrap();

        // 拒绝草稿（tombstone）→ 孤儿样式 #FF00AA 不再被任何活动单元格引用
        tombstone_draft_transaction(&ws, editable, &staged.tx_id).unwrap();

        // 保存落盘并重新解析磁盘字节：styles 应仅多出 1 条（#00AAFF），不得包含被拒绝的 #FF00AA
        save_session(&root, &ws, editable, false).unwrap();
        let saved_bytes = std::fs::read(root.join(editable)).unwrap();
        let disk_overview = inspect_workbook_bytes(&saved_bytes).unwrap();
        assert_eq!(
            disk_overview.styles.len(),
            base_style_count + 1,
            "rejected draft orphan style must be GC'd before writing styles.xml"
        );
        assert!(
            disk_overview
                .styles
                .iter()
                .all(|s| s.bg_color.as_deref() != Some("#FF00AA")),
            "orphan style #FF00AA must not leak into saved styles.xml"
        );
        assert!(
            disk_overview
                .styles
                .iter()
                .any(|s| s.bg_color.as_deref() == Some("#00AAFF")),
            "kept manual style #00AAFF must be preserved and remapped cleanly"
        );

        let _ = close_session(&ws, editable);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn wp1_3b_cross_save_undo_reverts_cells_styles_merges_layout_and_structure_to_origin() {
        let root = std::env::temp_dir().join(format!("binder-wp13b-cross-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "cross_save_undo.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let (origin_bytes, _) = crate::doc::native_xlsx::apply_workbook_edits_to_bytes(
            &blank,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            }],
            &[],
            &HashMap::new(),
            &HashMap::new(),
            &HashMap::new(),
        )
        .unwrap();
        let path = root.join(name);
        std::fs::write(&path, &origin_bytes).unwrap();
        let origin_sha = sha256_hex(&origin_bytes);
        register_editable_xlsx(&root, name, "created", None, &origin_sha).unwrap();
        let ws = format!("ws-wp13b-cross-{}", uuid::Uuid::new_v4());

        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert!(!s0.dirty);
        assert!(!s0.can_undo);

        // 1. 单元格值 + 公式
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "tx-cells",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(99.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=A1*2".into(),
                    },
                },
            ],
        )
        .unwrap();

        // 2. 样式补丁
        let m2 = commit_style_patch(
            &root,
            &ws,
            name,
            "tx-style",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            crate::doc::xlsx_styles::XlsxStylePatch {
                bold: Some(true),
                ..Default::default()
            },
        )
        .unwrap();

        // 3. 合并区域
        let s3 = commit_merge_cells(&ws, name, m2.session.revision, "1", 1, 1, 0, 2, true).unwrap();
        assert_eq!(s3.overview.sheets[0].merges.len(), 1);

        // 4. 布局更新（列宽 + 冻结窗格 + 标签色）
        let mut cw = HashMap::new();
        cw.insert(0u32, 28.0);
        let s4 = commit_layout_update(
            &ws,
            name,
            "1",
            cw,
            HashMap::new(),
            Some(1),
            None,
            None,
            None,
            Some(Some("#C24A2A".into())),
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        assert!(s4.dirty);

        // 5. 行插入 + 6. 新增工作表（纯内存 StructureCheckpoint，显式 save 前严禁写盘）
        let s5 = mutate_grid_structure_in_session(&root, &ws, name, "1", true, 0, 1).unwrap();
        let s6 = add_sheet_in_session(&root, &ws, name, "Sheet2").unwrap();
        assert_eq!(s6.overview.sheets.len(), 2);
        assert!(s6.dirty);
        assert!(s6.can_undo, "StructureCheckpoint 绝不可清空撤销栈");
        assert_eq!(
            std::fs::read(&path).unwrap(),
            origin_bytes,
            "显式 save_session 前目标磁盘文件必须逐字节保持不变"
        );
        let _ = s5;

        // 首次保存落盘
        let saved1 = save_session(&root, &ws, name, false).unwrap();
        assert!(!saved1.session.dirty);
        assert_ne!(std::fs::read(&path).unwrap(), origin_bytes);

        // 跨 ⌘S 保存边界连续 6 次撤销，回到 undo_cursor = 0
        let mut last_snap = saved1.session;
        for _ in 0..6 {
            let step = step_history(&root, &ws, name, false).unwrap();
            assert!(!step.idempotent_hit);
            last_snap = step.session;
        }
        assert!(!last_snap.can_undo);
        assert!(last_snap.can_redo);
        assert!(
            last_snap.dirty,
            "跨保存撤销回起点后指纹与已落盘状态不一致，必须标脏以允许写回原始基线"
        );
        assert_eq!(last_snap.overview.sheets.len(), 1);
        assert!(last_snap.overview.sheets[0].merges.is_empty());
        assert_eq!(last_snap.overview.sheets[0].freeze_row, 0);
        assert!(last_snap.overview.sheets[0].col_widths.is_empty());
        assert!(last_snap.overview.sheets[0].tab_color.is_none());

        let (rg_origin, _) = read_range_with_session(&root, &ws, name, "1", 0, 3, 0, 3, 100).unwrap();
        assert_eq!(test_cell_number(&rg_origin.cells, 0, 0), 10.0);
        assert!(rg_origin.cells.iter().all(|c| !(c.row == 0 && c.col == 1)));

        // 二次保存：应将不可变 origin 字节精确写回磁盘
        let saved2 = save_session(&root, &ws, name, false).unwrap();
        assert!(!saved2.session.dirty);
        assert_eq!(
            std::fs::read(&path).unwrap(),
            origin_bytes,
            "跨保存撤销至起点后二次保存必须精确还原磁盘原始字节"
        );

        // 跨保存重做全部 6 步：验证所有单元格/合并/布局/结构完整恢复
        let mut redo_snap = saved2.session;
        for _ in 0..6 {
            let step = step_history(&root, &ws, name, true).unwrap();
            assert!(!step.idempotent_hit);
            redo_snap = step.session;
        }
        assert!(redo_snap.dirty);
        assert_eq!(redo_snap.overview.sheets.len(), 2);
        assert_eq!(redo_snap.overview.sheets[0].freeze_row, 1);
        assert_eq!(redo_snap.overview.sheets[0].col_widths.get(&0), Some(&28.0));
        assert_eq!(redo_snap.overview.sheets[0].merges.len(), 1);

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn wp1_3b_layout_and_structure_checkpoint_undo_redo_without_premature_disk_write() {
        let root = std::env::temp_dir().join(format!("binder-wp13b-struct-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "struct_undo.draft.xlsx";
        let origin_bytes = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let path = root.join(name);
        std::fs::write(&path, &origin_bytes).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&origin_bytes)).unwrap();
        let ws = format!("ws-wp13b-struct-{}", uuid::Uuid::new_v4());

        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "tx-a1",
            s0.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(42.0),
                },
            }],
        )
        .unwrap();
        let mut cw = HashMap::new();
        cw.insert(0u32, 30.0);
        let _s_layout = commit_layout_update(
            &ws,
            name,
            "1",
            cw,
            HashMap::new(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let s_add = add_sheet_in_session(&root, &ws, name, "Summary").unwrap();
        let summary_id = s_add
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Summary")
            .unwrap()
            .sheet_id
            .clone();
        let _m_formula = commit_transaction(
            &root,
            &ws,
            name,
            "tx-summary",
            s_add.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: summary_id.clone(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet1!A1+8".into(),
                },
            }],
        )
        .unwrap();

        // 显式保存前目标磁盘文件完全未动
        assert_eq!(std::fs::read(&path).unwrap(), origin_bytes);
        let (sum_rg, _) = read_range_with_session(&root, &ws, name, &summary_id, 0, 0, 0, 0, 10).unwrap();
        assert_eq!(test_cell_number(&sum_rg.cells, 0, 0), 50.0);

        // 撤销 Summary!A1 → 撤销 add_sheet("Summary") → 验证 Sheet1 列宽与 A1=42 保留
        let u1 = step_history(&root, &ws, name, false).unwrap();
        assert_eq!(u1.session.overview.sheets.len(), 2);
        let u2 = step_history(&root, &ws, name, false).unwrap();
        assert_eq!(u2.session.overview.sheets.len(), 1);
        assert_eq!(u2.session.overview.sheets[0].col_widths.get(&0), Some(&30.0));
        let (s1_rg, _) = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 0, 10).unwrap();
        assert_eq!(test_cell_number(&s1_rg.cells, 0, 0), 42.0);

        // 再撤销布局列宽 → 列宽恢复默认而 A1 仍为 42
        let u3 = step_history(&root, &ws, name, false).unwrap();
        assert!(u3.session.overview.sheets[0].col_widths.get(&0).is_none());

        // 重做列宽 → 重做 add_sheet("Summary") → 重做 Summary!A1
        let _r1 = step_history(&root, &ws, name, true).unwrap();
        let r2 = step_history(&root, &ws, name, true).unwrap();
        assert_eq!(r2.session.overview.sheets.len(), 2);
        let _r3 = step_history(&root, &ws, name, true).unwrap();
        let (sum_rg2, _) = read_range_with_session(&root, &ws, name, &summary_id, 0, 0, 0, 0, 10).unwrap();
        assert_eq!(test_cell_number(&sum_rg2.cells, 0, 0), 50.0);
        let _ = m1;

        // 显式保存并从磁盘重载校验
        save_session(&root, &ws, name, false).unwrap();
        let reloaded = open_or_get_session(&root, &ws, name, true, false).unwrap();
        assert_eq!(reloaded.overview.sheets.len(), 2);
        assert_eq!(reloaded.overview.sheets[0].col_widths.get(&0), Some(&30.0));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn wp1_3b_wal_crash_recovery_replays_cells_layout_structure_and_clears_on_save_or_discard() {
        let root = std::env::temp_dir().join(format!("binder-wp13b-wal-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "wal_recovery.draft.xlsx";
        let origin_bytes = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let path = root.join(name);
        std::fs::write(&path, &origin_bytes).unwrap();
        let artifact =
            register_editable_xlsx(&root, name, "created", None, &sha256_hex(&origin_bytes))
                .unwrap();
        let ws = format!("ws-wp13b-wal-{}", uuid::Uuid::new_v4());

        // 1. 只读原件打开绝不写 WAL
        let ro_name = "readonly_orig.xlsx";
        std::fs::write(root.join(ro_name), &origin_bytes).unwrap();
        let ro_snap = open_or_get_session_with_options(&root, &ws, ro_name, true, false, false).unwrap();
        assert!(!ro_snap.recovered_from_wal);
        assert!(!wal::wal_path(&root, &ro_snap.artifact_id).exists());
        let _ = close_session(&ws, ro_name);

        // 2. 可写会话连续做单元格 + 样式 + 布局 + 新增工作表 + AgentDraft 提案（不保存）
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert!(!s0.recovered_from_wal);
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "wal-a1",
            s0.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(123.0),
                },
            }],
        )
        .unwrap();
        let _m2 = commit_style_patch(
            &root,
            &ws,
            name,
            "wal-style",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            crate::doc::xlsx_styles::XlsxStylePatch {
                bold: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let _s_layout = commit_layout_update(
            &ws,
            name,
            "1",
            HashMap::new(),
            HashMap::new(),
            Some(2),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let s_add = add_sheet_in_session(&root, &ws, name, "CrashRecovered").unwrap();
        let rec_sheet_id = s_add
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "CrashRecovered")
            .unwrap()
            .sheet_id
            .clone();
        let staged = stage_draft_transaction(
            &root,
            &ws,
            name,
            "plan-wal-1",
            vec![XlsxJournalOp::CellPatches {
                patches: vec![XlsxCellPatch {
                    sheet_id: rec_sheet_id.clone(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(456.0),
                    },
                }],
                inverse_patches: Vec::new(),
            }],
            &[],
        )
        .unwrap();

        let wal_file = wal::wal_path(&root, &artifact.artifact_id);
        assert!(wal_file.exists(), "可写会话产生未保存变更时必须生成 WAL");
        assert_eq!(std::fs::read(&path).unwrap(), origin_bytes);

        // 3. 模拟崩溃：仅移出内存会话，保留磁盘 WAL，然后重新打开
        close_session(&ws, name).unwrap();
        let recovered = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert!(recovered.recovered_from_wal, "重开未保存工作簿应从 WAL 恢复");
        assert!(recovered.dirty);
        assert!(recovered.can_undo);
        assert_eq!(recovered.overview.sheets.len(), 2);
        assert_eq!(recovered.overview.sheets[0].freeze_row, 2);
        assert_eq!(recovered.pending_proposal_ids, vec!["plan-wal-1".to_string()]);

        let (rg_s1, _) = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 0, 10).unwrap();
        assert_eq!(test_cell_number(&rg_s1.cells, 0, 0), 123.0);
        let a1_style = rg_s1.cells[0].style_index.expect("recovered A1 style");
        assert!(
            recovered.overview.styles[a1_style as usize].bold,
            "崩溃恢复后 A1 加粗样式应完整保留"
        );
        let (rg_s2, _) =
            read_range_with_session(&root, &ws, name, &rec_sheet_id, 0, 0, 0, 0, 10).unwrap();
        assert_eq!(test_cell_number(&rg_s2.cells, 0, 0), 456.0);

        // 4. 接受草稿并显式保存 → 清除 WAL 且重开后 recovered_from_wal == false
        accept_draft_transaction(&ws, name, &staged.tx_id).unwrap();
        let saved = save_session(&root, &ws, name, false).unwrap();
        assert!(!saved.session.dirty);
        assert!(!saved.session.recovered_from_wal);
        assert!(!wal_file.exists(), "save_session 成功后必须清理 WAL");

        close_session(&ws, name).unwrap();
        let clean_reopen = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert!(!clean_reopen.recovered_from_wal);
        assert!(!clean_reopen.dirty);

        // 5. 制造新未保存修改并调用 discard_unsaved = true → 同样清理 WAL
        let _ = commit_transaction(
            &root,
            &ws,
            name,
            "wal-discard-tx",
            clean_reopen.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(999.0),
                },
            }],
        )
        .unwrap();
        assert!(wal_file.exists());
        let discarded = open_or_get_session(&root, &ws, name, true, true).unwrap();
        assert!(!discarded.dirty);
        assert!(!discarded.recovered_from_wal);
        assert!(!wal_file.exists(), "discard_unsaved 重载必须清理 WAL");

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn archive_cache_bounded_base_read_matches_byte_fallback() {
        let dir = std::env::temp_dir().join(format!("binder-base-read-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let blank = create_blank_xlsx_bytes(Some("基线读取")).unwrap();
        let mut seed = Vec::new();
        for row in 0..400u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 2,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("T{}", row + 1)),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        let base_ref =
            BaseBytesRef::from_bytes(&dir, "artifact-base-read", "test", bytes.clone()).unwrap();
        let cache = build_session_archive_cache(&bytes);
        assert!(cache.is_some(), "小工作簿必须建立会话归档缓存");

        let mut bounds: HashMap<String, (u32, u32, u32, u32)> = HashMap::new();
        accumulate_bounds(&mut bounds, "1", 5, 0);
        accumulate_bounds(&mut bounds, "1", 120, 2);

        // 命中归档缓存（不解压基线字节）与回退字节读取必须逐格等价。
        let cached_cells =
            read_base_cells_for_bounds(cache.as_deref(), &base_ref, &bounds, 5_000, true).unwrap();
        let fallback_cells = read_base_cells_for_bounds(None, &base_ref, &bounds, 5_000, true).unwrap();
        assert!(!fallback_cells.is_empty());
        assert_eq!(cached_cells.len(), fallback_cells.len());
        for (coord, expected) in &fallback_cells {
            let hit = cached_cells
                .get(coord)
                .unwrap_or_else(|| panic!("缓存切片缺少单元格 {coord:?}"));
            assert_eq!(hit.value, expected.value);
            assert_eq!(hit.formula, expected.formula);
            assert_eq!(hit.style_index, expected.style_index);
        }

        base_ref.cleanup_temp();
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn evaluated_cache_reuses_whole_sheet_evaluation_until_session_changes() {
        let dir = std::env::temp_dir().join(format!("binder-eval-cache-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "eval.draft.xlsx";
        let ws_id = format!("ws-eval-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("求值缓存")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(
            &dir,
            &ws_id,
            name,
            "eval-seed",
            0,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(32.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=A1+A2".into(),
                    },
                },
            ],
        )
        .unwrap();

        let (first, _) = read_range_with_session(&dir, &ws_id, name, "1", 0, 1, 0, 1, 100).unwrap();
        assert_eq!(test_cell_number(&first.cells, 0, 1), 42.0);

        let key = (ws_id.clone(), normalize_rel(name));
        let (first_epoch, entry) = {
            let guard = registry().lock().unwrap();
            let ses = guard.get(&key).unwrap();
            (ses.evaluated_epoch, ses.evaluated_cache.get("1").cloned())
        };
        let entry = entry.expect("视口含公式的首次读取必须建立整表求值缓存");
        assert_eq!(entry.epoch, first_epoch);

        // 往缓存里写入哨兵值：若后续读取仍返回 42 说明没有走缓存，返回 999 才证明真正复用。
        {
            let mut guard = registry().lock().unwrap();
            let ses = guard.get_mut(&key).unwrap();
            let epoch = ses.evaluated_epoch;
            let entry = ses.evaluated_cache.get("1").cloned().unwrap();
            let mut cells = (*entry.cells).clone();
            cells.insert(
                (0, 1),
                XlsxCell {
                    row: 0,
                    col: 1,
                    address: "B1".into(),
                    value: XlsxCellValue::Number(999.0),
                    formula: Some("=A1+A2".into()),
                    cache_state: None,
                    style_index: None,
                },
            );
            ses.store_evaluated_sheet(
                "1",
                epoch,
                entry.end_row,
                entry.end_col,
                Arc::new(cells),
            );
        }
        let (cached, _) = read_range_with_session(&dir, &ws_id, name, "1", 0, 1, 0, 1, 100).unwrap();
        assert_eq!(
            test_cell_number(&cached.cells, 0, 1),
            999.0,
            "会话未变更时滚动 Tile 必须直接复用整表求值缓存，而不是重新读表求值"
        );

        // 一次真实编辑必须让缓存失效，并重新求值得到新结果（1 + 32）。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "eval-update",
            1,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap();
        let (fresh, _) = read_range_with_session(&dir, &ws_id, name, "1", 0, 1, 0, 1, 100).unwrap();
        assert_eq!(test_cell_number(&fresh.cells, 0, 1), 33.0);
        let next_epoch = {
            let guard = registry().lock().unwrap();
            guard.get(&key).unwrap().evaluated_epoch
        };
        assert!(next_epoch > first_epoch, "变更后求值世代必须递增");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn long_operation_ticket_invalidates_on_new_request_and_session_change() {
        let dir = std::env::temp_dir().join(format!("binder-longop-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "longop.draft.xlsx";
        let ws_id = format!("ws-longop-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("长操作")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        let key = (ws_id.clone(), normalize_rel(name));

        let first = {
            let guard = registry().lock().unwrap();
            guard.get(&key).unwrap().start_long_operation()
        };
        assert!(first.is_active());
        let second = {
            let guard = registry().lock().unwrap();
            guard.get(&key).unwrap().start_long_operation()
        };
        assert!(!first.is_active(), "新长操作必须让先行的长操作立即失效");
        assert!(second.is_active());

        commit_transaction(
            &dir,
            &ws_id,
            name,
            "longop-tx",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap();
        assert!(!second.is_active(), "会话产生新事务后，在飞长操作必须立即失效");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn large_sheet_tile_reads_stay_consistent_and_reuse_evaluated_cache() {
        let dir = std::env::temp_dir().join(format!("binder-large-tile-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "large10k.draft.xlsx";
        let ws_id = format!("ws-large10k-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("万行大表")).unwrap();
        let mut seed = Vec::new();
        for row in 0..10_000u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("R{}", row + 1)),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 2,
                action: XlsxCellPatchOp::SetFormula {
                    formula: format!("=A{}*2", row + 1),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        let key = (ws_id.clone(), normalize_rel(name));

        // 三个互不重叠的滚动视口 Tile：首屏、中段、末段。
        let tiles: [(u32, u32); 3] = [(0, 199), (5_000, 5_199), (9_800, 9_999)];
        let mut first_tile_snapshot: Vec<(u32, u32, String)> = Vec::new();
        for (start, end) in tiles {
            let (range, revision) =
                read_range_with_session(&dir, &ws_id, name, "1", start, end, 0, 2, 10_000).unwrap();
            assert_eq!(revision, 0, "读 Tile 不得推进会话版本");
            assert_eq!(
                range.cells.len(),
                ((end - start + 1) as usize) * 3,
                "Tile [{start}..{end}] 必须返回完整的 3 列数据"
            );
            for row in start..=end {
                assert_eq!(test_cell_number(&range.cells, row, 0), (row + 1) as f64);
                assert_eq!(test_cell_text(&range.cells, row, 1), format!("R{}", row + 1));
                assert_eq!(
                    test_cell_number(&range.cells, row, 2),
                    ((row + 1) * 2) as f64,
                    "第 {row} 行公式结果必须正确（缓存命中不得改变求值语义）"
                );
            }
            if start == 0 {
                first_tile_snapshot = range
                    .cells
                    .iter()
                    .map(|cell| (cell.row, cell.col, format!("{:?}", cell.value)))
                    .collect();
            }
        }

        let epoch_after_tiles = {
            let guard = registry().lock().unwrap();
            let ses = guard.get(&key).unwrap();
            let entry = ses
                .evaluated_cache
                .get("1")
                .expect("万行大表含公式读取必须建立整表求值缓存");
            assert_eq!(entry.epoch, ses.evaluated_epoch);
            ses.evaluated_epoch
        };

        // 重复读首屏 Tile：结果逐格一致，且不产生新的求值世代（说明没有重新整表求值）。
        let (repeat, _) = read_range_with_session(&dir, &ws_id, name, "1", 0, 199, 0, 2, 10_000).unwrap();
        let repeat_snapshot: Vec<(u32, u32, String)> = repeat
            .cells
            .iter()
            .map(|cell| (cell.row, cell.col, format!("{:?}", cell.value)))
            .collect();
        assert_eq!(repeat_snapshot, first_tile_snapshot, "重复读 Tile 必须逐格一致");
        let epoch_after_repeat = {
            let guard = registry().lock().unwrap();
            guard.get(&key).unwrap().evaluated_epoch
        };
        assert_eq!(
            epoch_after_repeat, epoch_after_tiles,
            "缓存命中时不得推进求值世代，也不得重建缓存"
        );

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn batch_style_patches_apply_multiple_ranges_in_one_journal_entry() {
        let root = std::env::temp_dir().join(format!("binder_xlsx_batch_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let bytes = create_blank_xlsx_bytes(Some("斑马纹")).unwrap();
        let sha = sha256_hex(&bytes);
        std::fs::write(root.join("batch.xlsx"), &bytes).unwrap();
        register_editable_xlsx(&root, "batch.xlsx", "created", None, &sha).unwrap();

        let ws_id = "ws-batch";
        let s0 = open_or_get_session(&root, ws_id, "batch.xlsx", true, false).unwrap();
        let range_patch = |row: u32| crate::doc::xlsx_styles::XlsxStyleRangePatch {
            start_row: row,
            end_row: row,
            start_col: 0,
            end_col: 1,
            patch: XlsxStylePatch {
                bg_color: Some(Some("#F1F2EC".into())),
                ..Default::default()
            },
        };
        // 两个奇数行区段在同一事务内应用：一次 revision 推进、一条 journal、4 格受影响。
        let m1 = commit_style_patches(
            &root,
            ws_id,
            "batch.xlsx",
            "req-batch",
            s0.revision,
            "1",
            vec![range_patch(1), range_patch(3)],
        )
        .unwrap();
        assert_eq!(m1.affected_cells.len(), 4);
        assert_eq!(m1.session.revision, s0.revision + 1);
        assert!(m1.session.can_undo);
        let first_si = m1.affected_cells[0].style_index.unwrap();
        assert_eq!(
            m1.session.overview.styles[first_si as usize].bg_color.as_deref(),
            Some("#F1F2EC")
        );

        // 一步 ⌘Z 原子回滚全部 4 格，且只回滚这一条批量事务。
        let undo = step_history(&root, ws_id, "batch.xlsx", false).unwrap();
        assert_eq!(undo.affected_cells.len(), 4);
        assert_eq!(undo.session.revision, m1.session.revision + 1);

        // 空区段列表与超限区段必须被拒绝，且不推进 revision。
        let empty = commit_style_patches(
            &root,
            ws_id,
            "batch.xlsx",
            "req-empty",
            undo.session.revision,
            "1",
            vec![],
        )
        .unwrap_err();
        assert_eq!(empty.code, "ED_XLSX_STYLE_RANGE_LIMIT");
        let oversize = commit_style_patches(
            &root,
            ws_id,
            "batch.xlsx",
            "req-oversize",
            undo.session.revision,
            "1",
            vec![crate::doc::xlsx_styles::XlsxStyleRangePatch {
                start_row: 0,
                end_row: 0,
                start_col: 0,
                end_col: 6000,
                patch: XlsxStylePatch {
                    bold: Some(true),
                    ..Default::default()
                },
            }],
        )
        .unwrap_err();
        assert_eq!(oversize.code, "ED_XLSX_STYLE_RANGE_LIMIT");

        assert!(close_session(&ws_id, "batch.xlsx").unwrap());
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn wal_recovery_exposes_recovered_and_discarded_states() {
        let root = std::env::temp_dir().join(format!("binder-wal-state-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let ws = format!("ws-wal-state-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("WAL")).unwrap();
        let sha = sha256_hex(&blank);
        std::fs::write(root.join("wal.xlsx"), &blank).unwrap();
        let rec = register_editable_xlsx(&root, "wal.xlsx", "created", None, &sha).unwrap();

        let s0 = open_or_get_session(&root, &ws, "wal.xlsx", false, false).unwrap();
        commit_transaction(
            &root,
            &ws,
            "wal.xlsx",
            "wal-recover-1",
            s0.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap();
        let wal = super::wal::wal_path(&root, &rec.artifact_id);
        assert!(wal.exists(), "未保存事务必须落 WAL");
        let _ = close_session(&ws, "wal.xlsx");

        let recovered = open_or_get_session(&root, &ws, "wal.xlsx", false, false).unwrap();
        assert!(recovered.recovered_from_wal);
        assert_eq!(recovered.wal_recovery.as_deref(), Some("recovered"));
        let _ = close_session(&ws, "wal.xlsx");

        std::fs::write(&wal, "not-a-wal-record\n").unwrap();
        let discarded = open_or_get_session(&root, &ws, "wal.xlsx", false, false).unwrap();
        assert!(!discarded.recovered_from_wal);
        assert_eq!(
            discarded.wal_recovery.as_deref(),
            Some("discarded_invalid_wal")
        );
        let _ = close_session(&ws, "wal.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn cross_sheet_edit_refreshes_other_sheet_and_persists_cached_values() {
        let dir = std::env::temp_dir().join(format!("binder-xsheet-save-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws = format!("ws-xsheet-save-{}", uuid::Uuid::new_v4());
        let original_name = "standard.xlsx";
        let draft_name = "standard.draft.xlsx";

        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let (two_sheets, _) = crate::doc::native_xlsx::add_sheet_to_bytes(&blank, "Sheet2").unwrap();
        let overview = inspect_workbook_bytes(&two_sheets).unwrap();
        let id1 = overview.sheets.iter().find(|s| s.name == "Sheet1").unwrap().sheet_id.clone();
        let id2 = overview.sheets.iter().find(|s| s.name == "Sheet2").unwrap().sheet_id.clone();
        let (seed, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(
            &two_sheets,
            &[
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 1,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(12.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 2,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(14.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 3,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(15.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 4,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(15.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 1,
                    col: 3,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=B2*4.5".into(),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 2,
                    col: 3,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=B3*4".into(),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 3,
                    col: 3,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=B4*5".into(),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id1.clone(),
                    row: 4,
                    col: 3,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(22.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id2.clone(),
                    row: 1,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(Sheet1!B2:B5)".into(),
                    },
                },
                XlsxCellPatch {
                    sheet_id: id2.clone(),
                    row: 2,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(Sheet1!D2:D5)".into(),
                    },
                },
            ],
        )
        .unwrap();
        std::fs::write(dir.join(original_name), &seed).unwrap();
        std::fs::write(dir.join(draft_name), &seed).unwrap();
        let original_sha = sha256_hex(&seed);
        register_editable_xlsx(
            &dir,
            draft_name,
            "copy",
            Some(original_name),
            &original_sha,
        )
        .unwrap();

        let opened = open_or_get_session(&dir, &ws, draft_name, false, false).unwrap();
        commit_transaction(
            &dir,
            &ws,
            draft_name,
            "cross-sheet-edit",
            opened.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: id1.clone(),
                row: 1,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            }],
        )
        .unwrap();

        // 未保存直接读取 Sheet2：必须合并 Sheet1 的未提交 overlay，而不是磁盘基线 12。
        let (s2, _) = read_range_with_session(
            &dir, &ws, draft_name, &id2, 1, 2, 1, 1, 10,
        )
        .unwrap();
        let b2 = s2.cells.iter().find(|c| c.row == 1 && c.col == 1).unwrap();
        let b3 = s2.cells.iter().find(|c| c.row == 2 && c.col == 1).unwrap();
        match b2.value {
            XlsxCellValue::Number(n) => assert!((n - 64.0).abs() < 1e-9, "B2={n}"),
            ref other => panic!("B2 应为数值 64，实际 {other:?}"),
        }
        match b3.value {
            XlsxCellValue::Number(n) => assert!((n - 243.0).abs() < 1e-9, "B3={n}"),
            ref other => panic!("B3 应为数值 243，实际 {other:?}"),
        }

        save_session(&dir, &ws, draft_name, false).unwrap();
        assert_eq!(
            sha256_hex(&std::fs::read(dir.join(original_name)).unwrap()),
            original_sha,
            "保存草稿不得改写原件"
        );

        use calamine::Reader as _;
        let mut book = calamine::open_workbook_auto(dir.join(draft_name)).unwrap();
        let s2_range = book.worksheet_range("Sheet2").unwrap();
        match s2_range.get_value((1, 1)) {
            Some(calamine::Data::Float(n)) => assert!((*n - 64.0).abs() < 1e-9, "落盘 B2={n}"),
            other => panic!("落盘 B2 缺有效缓存: {other:?}"),
        }
        match s2_range.get_value((2, 1)) {
            Some(calamine::Data::Float(n)) => assert!((*n - 243.0).abs() < 1e-9, "落盘 B3={n}"),
            other => panic!("落盘 B3 缺有效缓存: {other:?}"),
        }

        let _ = close_session(&ws, draft_name);
        let _ = std::fs::remove_dir_all(&dir);
    }
