use super::*;
use std::collections::{BTreeSet, HashMap};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use zip::write::FileOptions;
use zip::{ZipArchive, ZipWriter};

    fn fixture_path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/three_sheet_merges_sample.xlsx")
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

        // 修改 A1 = 3，并显式声明下游 C1 属于本次受污染公式格：
        // 仅 C1 的陈旧缓存 `<v>20</v>` 失效，且 calcChain 移除。
        let a1_patch = XlsxCellPatch {
            sheet_id: "1".into(),
            row: 0,
            col: 0,
            action: XlsxCellPatchOp::SetValue {
                value: XlsxCellValue::Number(3.0),
            },
        };
        let mut dirty: HashMap<String, BTreeSet<(u32, u32)>> = HashMap::new();
        let mut c1_coords = BTreeSet::new();
        c1_coords.insert((0u32, 2u32));
        dirty.insert("1".to_string(), c1_coords);
        let (out, report) = apply_workbook_edits_to_bytes(
            &src,
            &[a1_patch.clone()],
            &[],
            &HashMap::new(),
            &HashMap::new(),
            &dirty,
        )
        .unwrap();
        assert_eq!(report.invalidated_formula_caches, 1);

        let rg = read_range_from_bytes(&out, "1", 0, 0, 0, 2, 10).unwrap();
        let c1 = rg.cells.iter().find(|c| c.address == "C1").unwrap();
        assert_eq!(c1.formula.as_deref(), Some("A1*B1"));
        assert_eq!(c1.value, XlsxCellValue::Empty);
        assert_eq!(c1.cache_state, Some(FormulaCacheState::NeedsRecalc));

        // 未声明下游污染时，同一 A1 修改不得无差别清空无关公式缓存（局部失效语义）。
        let (untouched, untouched_report) =
            apply_cell_patches_to_bytes(&src, &[a1_patch]).unwrap();
        assert_eq!(untouched_report.invalidated_formula_caches, 0);
        let rg_untouched = read_range_from_bytes(&untouched, "1", 0, 0, 0, 2, 10).unwrap();
        let c1_untouched = rg_untouched
            .cells
            .iter()
            .find(|c| c.address == "C1")
            .unwrap();
        assert_eq!(c1_untouched.value, XlsxCellValue::Number(20.0));
        assert_eq!(
            c1_untouched.cache_state,
            Some(FormulaCacheState::OriginalCache)
        );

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
    fn replace_zip_part(bytes: &[u8], target: &str, next: &str) -> Vec<u8> {
        let mut archive = ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let entry = archive.by_index(index).unwrap();
                let name = entry.name().to_string();
                if name == target {
                    writer.start_file(name, FileOptions::default()).unwrap();
                    writer.write_all(next.as_bytes()).unwrap();
                } else {
                    writer.raw_copy_file(entry).unwrap();
                }
            }
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    fn add_zip_part(bytes: &[u8], target: &str, content: &str) -> Vec<u8> {
        let mut archive = ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let entry = archive.by_index(index).unwrap();
                writer.raw_copy_file(entry).unwrap();
            }
            writer
                .start_file(target.to_string(), FileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    fn read_zip_part(bytes: &[u8], name: &str) -> String {
        let mut archive = ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
        let mut file = archive.by_name(name).unwrap();
        let mut out = String::new();
        file.read_to_string(&mut out).unwrap();
        out
    }

    /// 构造含「列级样式 / sheetPr 兄弟节点 / iconSet 条件格式 / 既有 drawing / filterColumn / 非 list 验证」的夹具。
    fn build_xml_lossless_fixture() -> Vec<u8> {
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let sheet_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/><tabColor rgb="FF112233"/><outlinePr summaryBelow="1"/></sheetPr><cols><col min="1" max="1" width="12.5" style="3" bestFit="1"/><col min="2" max="2" width="20" customWidth="1"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row></sheetData><autoFilter ref="A1:C10"><filterColumn colId="0"><filters><filter val="x"/></filters></filterColumn><filterColumn colId="1"><filters><filter val="y"/></filters></filterColumn><filterColumn colId="2"><filters><filter val="z"/></filters></filterColumn></autoFilter><conditionalFormatting sqref="A1:A5"><cfRule type="iconSet" priority="9"><iconSet iconSet="3TrafficLights1"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting><dataValidations count="2"><dataValidation type="whole" sqref="D1:D5"/><dataValidation type="list" sqref="E1:E5"><formula1>"甲,乙"</formula1></dataValidation></dataValidations><drawing r:id="rId1"/></worksheet>"#;
        let with_sheet = replace_zip_part(&blank, "xl/worksheets/sheet1.xml", sheet_xml);
        let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>"#;
        let drawing = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>"#;
        let with_rels = add_zip_part(&with_sheet, "xl/worksheets/_rels/sheet1.xml.rels", rels);
        add_zip_part(&with_rels, "xl/drawings/drawing1.xml", drawing)
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn xml_sub_block_patches_preserve_unknown_attributes_and_unmodeled_rules() {
        let fixture = build_xml_lossless_fixture();
        let overview = inspect_workbook_bytes(&fixture).unwrap();
        let sheet = &overview.sheets[0];

        let mut layout = XlsxSheetLayoutOverride::default();
        layout.col_widths.insert(1, 30.0); // 改 B 列宽
        layout.hidden_cols = Some(vec![2]); // 隐藏 C 列
        layout.tab_color = Some(Some("#C24A2A".into()));
        layout.auto_filter_ref = Some(Some("A1:B10".into())); // 由 A1:C10 收窄
        layout.data_validations = Some(vec![crate::doc::xlsx_styles::XlsxDataValidationDef {
            sqref: "F1:F5".into(),
            options: vec!["是".into(), "否".into()],
        }]);
        layout.conditional_formats = Some(vec![crate::doc::xlsx_styles::XlsxConditionalFormatDef {
            sqref: "B1:B5".into(),
            kind: "data_bar".into(),
            color: Some("#C24A2A".into()),
            low_color: None,
            mid_color: None,
            high_color: None,
            threshold: None,
            bg_color: None,
            text_color: None,
        }]);
        let mut layouts = HashMap::new();
        layouts.insert(sheet.part_path.clone(), layout);

        let patches = vec![XlsxCellPatch {
            sheet_id: sheet.sheet_id.clone(),
            row: 0,
            col: 0,
            action: XlsxCellPatchOp::SetValue {
                value: XlsxCellValue::Number(42.0),
            },
        }];
        let (out, _report) = apply_workbook_edits_to_bytes(
            &fixture,
            &patches,
            &[],
            &HashMap::new(),
            &layouts,
            &HashMap::new(),
        )
        .unwrap();
        let xml_preview = read_zip_part(&out, "xl/worksheets/sheet1.xml");
        if let Err(error) = crate::doc::xlsx_validator::validate_xlsx_bytes(&out) {
            panic!("校验失败: {error:?}\n输出工作表 XML: {xml_preview}");
        }
        let xml = xml_preview;

        // 列级样式与未知属性保留；B 列宽度更新；C 列隐藏。
        assert!(xml.contains("style=\"3\""), "列级 style 丢失: {xml}");
        assert!(xml.contains("bestFit=\"1\""), "列级 bestFit 丢失: {xml}");
        assert!(xml.contains("width=\"30.00\""), "B 列宽度未更新: {xml}");
        assert!(xml.contains("hidden=\"1\""), "C 列隐藏未写入: {xml}");

        // sheetPr 兄弟节点保留，tabColor 原地替换。
        assert!(xml.contains("pageSetUpPr fitToPage=\"1\""), "pageSetUpPr 丢失: {xml}");
        assert!(xml.contains("outlinePr summaryBelow=\"1\""), "outlinePr 丢失: {xml}");
        assert!(xml.contains("FFC24A2A"), "tabColor 未更新: {xml}");
        assert!(!xml.contains("FF112233"), "旧 tabColor 未移除: {xml}");

        // 未建模条件格式保留：iconSet 原样 + 新增 dataBar。
        assert!(xml.contains("type=\"iconSet\""), "iconSet 规则丢失: {xml}");
        assert_eq!(xml.matches("type=\"iconSet\"").count(), 1);
        assert!(xml.contains("type=\"dataBar\""), "新增 dataBar 未写入: {xml}");

        // 非 list 验证保留；旧 list 规则移除；新 list 规则写入。
        assert!(xml.contains("type=\"whole\""), "非 list 验证丢失: {xml}");
        assert!(xml.contains("sqref=\"F1:F5\""), "新 list 验证未写入: {xml}");
        assert!(!xml.contains("sqref=\"E1:E5\""), "旧 list 验证未移除: {xml}");

        // 筛选范围收窄后保留范围内 filterColumn，移除范围外 colId=2。
        assert!(xml.contains("filterColumn colId=\"0\""));
        assert!(xml.contains("filterColumn colId=\"1\""));
        assert!(!xml.contains("filterColumn colId=\"2\""), "越界 filterColumn 未移除: {xml}");

        // ECMA-376 单 <drawing> 约束：原绘图保留且未被追加第二个。
        assert!(xml.contains("<drawing r:id=\"rId1\"/>"), "原绘图引用丢失: {xml}");
        assert_eq!(xml.matches("<drawing").count(), 1, "出现多个 drawing: {xml}");
    }

    fn build_external_chart_fixture() -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let mut archive = zip::ZipArchive::new(Cursor::new(&blank)).unwrap();
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().to_string();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            if name == "xl/worksheets/sheet1.xml" {
                let mut xml = String::from_utf8(data).unwrap();
                if !xml.contains("xmlns:r=") {
                    if let Some(pos) = xml.find("<worksheet ") {
                        if let Some(end) = xml[pos..].find('>') {
                            xml.insert_str(
                                pos + end,
                                " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"",
                            );
                        }
                    }
                }
                let close = xml.rfind("</worksheet>").unwrap();
                xml.insert_str(close, "<drawing r:id=\"rId1\"/>");
                data = xml.into_bytes();
            } else if name == "[Content_Types].xml" {
                let mut xml = String::from_utf8(data).unwrap();
                let extra = "<Override PartName=\"/xl/drawings/drawing1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawing+xml\"/>\
<Override PartName=\"/xl/charts/chart1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawingml.chart+xml\"/>";
                if let Some(pos) = xml.find("</Types>") {
                    xml.insert_str(pos, extra);
                }
                data = xml.into_bytes();
            }
            entries.push((name, data));
        }
        let drawing = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Picture 1"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rIdPic"/></xdr:blipFill><xdr:spPr/></xdr:pic><xdr:clientData/></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>10</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>10</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="外部柱状图"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdChart"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>"#;
        let drawing_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdPic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rIdChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>"#;
        let chart = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>外部销售</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:pt idx="0"><c:v>销售额</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>Sheet1!$A$2:$A$4</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$B$2:$B$4</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>"#;
        entries.push((
            "xl/worksheets/_rels/sheet1.xml.rels".into(),
            b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing\" Target=\"../drawings/drawing1.xml\"/></Relationships>".to_vec(),
        ));
        entries.push(("xl/drawings/drawing1.xml".into(), drawing.as_bytes().to_vec()));
        entries.push((
            "xl/drawings/_rels/drawing1.xml.rels".into(),
            drawing_rels.as_bytes().to_vec(),
        ));
        entries.push(("xl/charts/chart1.xml".into(), chart.as_bytes().to_vec()));
        entries.push(("xl/media/image1.png".into(), b"PNG".to_vec()));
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

    // covers: BR-DOC-DATA-004
    #[test]
    fn external_drawing_chart_is_parsed_and_binder_chart_merges_without_losing_pic() {
        let fixture = build_external_chart_fixture();
        let overview = inspect_workbook_bytes(&fixture).unwrap();
        let external = overview.sheets[0]
            .charts
            .iter()
            .find(|chart| chart.id.contains("chart-ooxml"))
            .expect("external chart must be parsed");
        assert_eq!(external.title, "外部销售");
        assert_eq!(external.range_ref, "A2:B4");
        assert_eq!(external.kind, "bar");
        assert_eq!(external.series_names, vec!["销售额".to_string()]);
        assert!(!external.read_only);
        assert!(external.external);

        let mut layout = XlsxSheetLayoutOverride::default();
        layout.charts = Some(vec![crate::doc::xlsx_styles::XlsxChartDef {
            id: "chart-new".into(),
            kind: "line".into(),
            title: "新增折线".into(),
            range_ref: "A2:B4".into(),
            x: 520.0,
            y: 40.0,
            width: 320.0,
            height: 220.0,
            show_legend: true,
            show_data_labels: false,
            show_gridlines: true,
            transpose: false,
            palette_idx: 1,
            ..Default::default()
        }]);
        let mut layouts = HashMap::new();
        layouts.insert(overview.sheets[0].part_path.clone(), layout);
        let (out, _) = apply_workbook_edits_to_bytes(
            &fixture,
            &[],
            &[],
            &HashMap::new(),
            &layouts,
            &HashMap::new(),
        )
        .unwrap();
        let mut zip = ZipArchive::new(Cursor::new(out.as_slice())).unwrap();
        let mut sheet_xml = Vec::new();
        zip.by_name("xl/worksheets/sheet1.xml")
            .unwrap()
            .read_to_end(&mut sheet_xml)
            .unwrap();
        let sheet_xml = String::from_utf8(sheet_xml).unwrap();
        assert_eq!(
            sheet_xml.matches("<drawing").count(),
            1,
            "worksheet 必须只有一个 drawing: {sheet_xml}"
        );
        let mut drawing_xml = Vec::new();
        zip.by_name("xl/drawings/drawing1.xml")
            .unwrap()
            .read_to_end(&mut drawing_xml)
            .unwrap();
        let drawing_xml = String::from_utf8(drawing_xml).unwrap();
        assert!(drawing_xml.contains("r:embed=\"rIdPic\""), "原图片锚点丢失");
        assert!(drawing_xml.contains("r:id=\"rIdChart\""), "原图表锚点丢失");
        assert!(
            drawing_xml.contains("rIdBinderChart1"),
            "新增 Binder 图表锚点缺失: {drawing_xml}"
        );
        let mut original_chart = Vec::new();
        zip.by_name("xl/charts/chart1.xml")
            .unwrap()
            .read_to_end(&mut original_chart)
            .unwrap();
        assert!(
            String::from_utf8_lossy(&original_chart).contains("外部销售"),
            "原图表 XML 必须原样保留"
        );
        drop(zip);

        let reopened = inspect_workbook_bytes(&out).unwrap();
        let charts = &reopened.sheets[0].charts;
        assert_eq!(charts.len(), 2, "外部图表 + 新图表都应可见: {charts:?}");
        assert!(charts.iter().any(|chart| chart.title == "外部销售"));
        let binder = charts
            .iter()
            .find(|chart| chart.title == "新增折线")
            .expect("new Binder chart");
        assert!(!binder.external);
        assert!(charts
            .iter()
            .find(|chart| chart.title == "外部销售")
            .map(|chart| chart.external)
            .unwrap_or(false));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn unsupported_chart_types_are_marked_read_only() {
        let (_, read_only) = chart_kind_and_read_only(
            "<c:chartSpace><c:plotArea><c:radarChart/></c:plotArea></c:chartSpace>",
        );
        assert!(read_only);
        let (kind, combo_read_only) = chart_kind_and_read_only(
            "<c:barChart/><c:lineChart/>",
        );
        assert!(combo_read_only, "组合图必须只读: {kind}");
        let (kind, editable) = chart_kind_and_read_only("<c:lineChart/>");
        assert_eq!(kind, "line");
        assert!(!editable);
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn adding_chart_to_sheet_without_drawing_writes_single_drawing_node() {
        let blank = create_blank_xlsx_bytes(Some("图表")).unwrap();
        let overview = inspect_workbook_bytes(&blank).unwrap();
        let mut layout = XlsxSheetLayoutOverride::default();
        layout.charts = Some(vec![crate::doc::xlsx_styles::XlsxChartDef {
            id: "chart-1".into(),
            kind: "bar".into(),
            title: "销售".into(),
            range_ref: "A1:B2".into(),
            x: 10.0,
            y: 10.0,
            width: 240.0,
            height: 160.0,
            show_legend: true,
            show_data_labels: false,
            show_gridlines: true,
            transpose: false,
            palette_idx: 0,
            ..Default::default()
        }]);
        let mut layouts = HashMap::new();
        layouts.insert(overview.sheets[0].part_path.clone(), layout);
        let (out, _) = apply_workbook_edits_to_bytes(
            &blank,
            &[],
            &[],
            &HashMap::new(),
            &layouts,
            &HashMap::new(),
        )
        .unwrap();
        let xml = read_zip_part(&out, "xl/worksheets/sheet1.xml");
        assert_eq!(xml.matches("<drawing").count(), 1, "图表应只写一个 drawing: {xml}");
    }



    // covers: BR-DOC-DATA-004
    #[test]
    fn sparse_row_index_read_matches_full_scan_for_2000_rows() {
        let blank = create_blank_xlsx_bytes(Some("大表")).unwrap();
        let patches: Vec<XlsxCellPatch> = (0..2000u32)
            .flat_map(|row| {
                (0..3u32).map(move |col| XlsxCellPatch {
                    sheet_id: "1".into(),
                    row,
                    col,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number((row * 10 + col) as f64),
                    },
                })
            })
            .collect();
        let (bytes, _) = apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        let parts = read_archive_parts(&bytes).unwrap();
        let sheet = &parts.sheets[0];
        let index = build_sheet_row_index(&sheet.xml).unwrap();
        assert_eq!(index.total_rows, 2000);
        assert!(
            index.anchors.len() >= 8,
            "2000 行应产生多个稀疏锚点: {:?}",
            index.anchors.len()
        );

        let indexed = read_range_from_sheet_cache(
            &sheet.xml,
            &index.anchors,
            &parts.shared_strings,
            &sheet.sheet_id,
            &sheet.name,
            index.total_rows,
            index.total_cols,
            1500,
            1550,
            0,
            2,
            10_000,
        )
        .unwrap();
        let full = read_range_from_bytes(&bytes, "1", 1500, 1550, 0, 2, 10_000).unwrap();

        assert_eq!(indexed.cells.len(), 51 * 3);
        assert_eq!(indexed.total_rows, full.total_rows);
        assert_eq!(indexed.total_cols, full.total_cols);
        assert_eq!(indexed.cells, full.cells, "索引切片读取必须与全表扫描逐格一致");
        assert_eq!(indexed.cells.first().map(|c| c.address.as_str()), Some("A1501"));
        assert_eq!(indexed.cells.last().map(|c| c.address.as_str()), Some("C1551"));

        // 越界/空范围也必须与全表扫描一致
        let indexed_empty = read_range_from_sheet_cache(
            &sheet.xml,
            &index.anchors,
            &parts.shared_strings,
            &sheet.sheet_id,
            &sheet.name,
            index.total_rows,
            index.total_cols,
            1999,
            2100,
            0,
            2,
            10_000,
        )
        .unwrap();
        let full_empty = read_range_from_bytes(&bytes, "1", 1999, 2100, 0, 2, 10_000).unwrap();
        assert_eq!(indexed_empty.cells, full_empty.cells);
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn wp1_1_t_ooxml_01_drawing_single_root_scatter_dual_valax_and_dxfs_style_bounds() {
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        // 注入外部 <xdr:pic> + 外部折线图 + 含 <dxfs> 的 styles.xml
        let mut seed_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut seed_buf);
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                let name = e.name().to_string();
                let mut raw = Vec::new();
                e.read_to_end(&mut raw).unwrap();
                zw.start_file(&name, FileOptions::default()).unwrap();
                if name == "[Content_Types].xml" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "</Types>",
                        "<Override PartName=\"/xl/drawings/drawing1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawing+xml\"/><Override PartName=\"/xl/charts/chart1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawingml.chart+xml\"/><Default Extension=\"png\" ContentType=\"image/png\"/></Types>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else if name == "xl/worksheets/sheet1.xml" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">",
                        "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">",
                    ).replace(
                        "</worksheet>",
                        "<drawing r:id=\"rId1\"/></worksheet>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else if name == "xl/styles.xml" {
                    // 含 2 条 <dxfs>（含 <font>/<fill>/<border>），历史上曾误计导致 fontId/fillId/borderId 越界
                    let styles_with_dxfs = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><dxfs count="2"><dxf><font><b/></font><fill><patternFill patternType="solid"><bgColor rgb="FFFFEB9C"/></patternFill></fill><border><left style="thin"/></border></dxf><dxf><font><i/></font><fill><patternFill patternType="solid"><bgColor rgb="FFC6EFCE"/></patternFill></fill></dxf></dxfs></styleSheet>"#;
                    zw.write_all(styles_with_dxfs).unwrap();
                } else {
                    zw.write_all(&raw).unwrap();
                }
            }
            zw.start_file("xl/worksheets/_rels/sheet1.xml.rels", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>"#).unwrap();
            zw.start_file("xl/drawings/drawing1.xml", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rIdImg1"/></xdr:blipFill><xdr:spPr/></xdr:pic><xdr:clientData/></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="ExtLine"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdExtChart1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>"#).unwrap();
            zw.start_file("xl/drawings/_rels/drawing1.xml.rels", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rIdExtChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>"#).unwrap();
            zw.start_file("xl/media/image1.png", FileOptions::default()).unwrap();
            zw.write_all(b"\x89PNG\r\n\x1a\n").unwrap();
            zw.start_file("xl/charts/chart1.xml", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:lineChart><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef><c:f>Sheet1!$A$1:$A$3</c:f></c:numRef></c:val></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>"#).unwrap();
            zw.finish().unwrap();
        }
        let seed_bytes = seed_buf.into_inner();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&seed_bytes).unwrap();

        // 追加 2 张 Binder 图表（柱状图 + 散点图）与 1 条含字体/填充/边框的新样式
        let mut custom_style = crate::doc::xlsx_styles::XlsxStyleDef::default();
        custom_style.bold = true;
        custom_style.bg_color = Some("#DBEAFE".into());
        custom_style.border_top = true;
        custom_style.border_top_style = Some("thin".into());

        let mut layout = XlsxSheetLayoutOverride::default();
        layout.charts = Some(vec![
            crate::doc::xlsx_styles::XlsxChartDef {
                id: "ch-bar".into(),
                kind: "bar".into(),
                title: "收入柱图".into(),
                range_ref: "A1:B3".into(),
                x: 100.0,
                y: 100.0,
                width: 320.0,
                height: 220.0,
                ..Default::default()
            },
            crate::doc::xlsx_styles::XlsxChartDef {
                id: "ch-scatter".into(),
                kind: "scatter".into(),
                title: "散点分布".into(),
                range_ref: "A1:B3".into(),
                x: 440.0,
                y: 100.0,
                width: 320.0,
                height: 220.0,
                ..Default::default()
            },
        ]);
        let mut layouts = HashMap::new();
        layouts.insert("xl/worksheets/sheet1.xml".to_string(), layout);

        let (out_bytes, _) = apply_workbook_edits_to_bytes(
            &seed_bytes,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(42.0),
                },
            }, XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetStyle { style_index: 1 },
            }],
            &[custom_style],
            &HashMap::new(),
            &layouts,
            &HashMap::new(),
        )
        .unwrap();

        // 严格 8 项校验必须通过（含单根 <xdr:wsDr> 与 styles.xml 边界检查）
        let report = crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&out_bytes).unwrap();
        assert!(report.styles_refs_checked >= 2);
        assert!(report.xml_single_root_checked >= 6);

        let drawing_xml = read_zip_part(&out_bytes, "xl/drawings/drawing1.xml");
        assert!(drawing_xml.contains("<xdr:pic>"), "external <xdr:pic> must be preserved");
        assert!(drawing_xml.contains("rIdExtChart1"), "external chart anchor must be preserved");
        assert!(drawing_xml.trim_end().ends_with("</xdr:wsDr>"), "drawing1.xml must end cleanly with </xdr:wsDr>");

        // 验证散点图采用双 <c:valAx> 而非 <c:catAx>
        let mut out_zip = ZipArchive::new(Cursor::new(out_bytes.as_slice())).unwrap();
        let mut scatter_checked = false;
        for i in 0..out_zip.len() {
            let name = out_zip.by_index(i).unwrap().name().to_string();
            if name.starts_with("xl/charts/chart_binder_") {
                let raw = read_zip_part(&out_bytes, &name);
                if raw.contains("<c:scatterChart>") {
                    assert_eq!(raw.matches("<c:valAx>").count(), 2, "scatterChart must emit dual <c:valAx>");
                    assert!(!raw.contains("<c:catAx>"), "scatterChart must not emit <c:catAx>");
                    scatter_checked = true;
                }
            }
        }
        assert!(scatter_checked, "Binder scatter chart XML must be written");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn wp1_1_t_ooxml_02_row_order_sheet_slot_order_duplicate_delete_and_calc_chain() {
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let (two_sheets, s2) = add_sheet_to_bytes(&blank, "Sheet2").unwrap();

        // 注入第 1/5 行数据、既有 <pageMargins>、activeTab="1"、localSheetId="1"、外部超链接 _rels 与 calcChain.xml
        let mut seed_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(two_sheets.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut seed_buf);
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                let name = e.name().to_string();
                let mut raw = Vec::new();
                e.read_to_end(&mut raw).unwrap();
                zw.start_file(&name, FileOptions::default()).unwrap();
                if name == "[Content_Types].xml" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "</Types>",
                        "<Override PartName=\"/xl/calcChain.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml\"/></Types>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else if name == "xl/_rels/workbook.xml.rels" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "</Relationships>",
                        "<Relationship Id=\"rIdCalc\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain\" Target=\"calcChain.xml\"/></Relationships>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else if name == "xl/workbook.xml" {
                    let s = String::from_utf8_lossy(&raw).replace(
                        "<sheets>",
                        "<bookViews><workbookView activeTab=\"1\"/></bookViews><sheets>",
                    ).replace(
                        "</sheets>",
                        "</sheets><definedNames><definedName name=\"S2Area\" localSheetId=\"1\">Sheet2!$A$1:$B$2</definedName></definedNames>",
                    );
                    zw.write_all(s.as_bytes()).unwrap();
                } else if name == "xl/worksheets/sheet1.xml" {
                    let s = String::from_utf8_lossy(&raw)
                        .replace(
                            "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">",
                            "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">",
                        )
                        .replace(
                            "<sheetData/>",
                            "<sheetData><row r=\"1\"><c r=\"A1\"><v>10</v></c></row><row r=\"5\"><c r=\"A5\"><f>A1*2</f><v>20</v></c></row></sheetData><hyperlinks><hyperlink ref=\"A1\" r:id=\"rIdLink1\"/></hyperlinks><pageMargins left=\"0.7\" right=\"0.7\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\"/>",
                        );
                    zw.write_all(s.as_bytes()).unwrap();
                } else {
                    zw.write_all(&raw).unwrap();
                }
            }
            zw.start_file("xl/calcChain.xml", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="A5" i="1"/></calcChain>"#).unwrap();
            zw.start_file("xl/worksheets/_rels/sheet1.xml.rels", FileOptions::default()).unwrap();
            zw.write_all(br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLink1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>"#).unwrap();
            zw.finish().unwrap();
        }
        let seed_bytes = seed_buf.into_inner();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&seed_bytes).unwrap();

        // 1. 对空白第 2 行设行高 + 隐藏第 3 行 + 加 autoFilter / mergeCells / conditionalFormatting / dataValidations
        let mut layout = XlsxSheetLayoutOverride::default();
        layout.row_heights.insert(1, 30.0); // row r="2"（位于 r=1 与 r=5 之间）
        layout.hidden_rows = Some(vec![2]); // row r="3"（位于 r=2 与 r=5 之间）
        layout.auto_filter_ref = Some(Some("A1:B5".into()));
        layout.conditional_formats = Some(vec![crate::doc::xlsx_styles::XlsxConditionalFormatDef {
            sqref: "A1:A5".into(),
            kind: "data_bar".into(),
            color: Some("#2563EB".into()),
            low_color: None,
            mid_color: None,
            high_color: None,
            threshold: None,
            bg_color: None,
            text_color: None,
        }]);
        layout.data_validations = Some(vec![crate::doc::xlsx_styles::XlsxDataValidationDef {
            sqref: "B1:B5".into(),
            options: vec!["是".into(), "否".into()],
        }]);
        let mut layouts = HashMap::new();
        layouts.insert("xl/worksheets/sheet1.xml".to_string(), layout);
        let mut merges = HashMap::new();
        merges.insert(
            "xl/worksheets/sheet1.xml".to_string(),
            vec![XlsxMergeRange {
                start_row: 0,
                start_col: 2,
                end_row: 0,
                end_col: 3,
                ref_a1: "C1:D1".into(),
            }],
        );
        let (step1, _) = apply_workbook_edits_to_bytes(&seed_bytes, &[], &[], &merges, &layouts, &HashMap::new()).unwrap();
        // 严检验证：<row r="2"> < <row r="3"> < <row r="5"> 严格升序 + 顶层子元素槽位严格有序
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step1).unwrap();

        // 2. 插入第 4 行（row index 3）并校验 calcChain 清理 + 严检通过
        let step2 = mutate_rows_or_cols_in_bytes(&step1, "1", true, 3, 1).unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step2).unwrap();
        {
            let mut z = ZipArchive::new(Cursor::new(step2.as_slice())).unwrap();
            assert!(z.by_name("xl/calcChain.xml").is_err(), "calcChain.xml must be removed after row insert");
        }

        // 3. 复制 Sheet1 → 验证复制表保留外部超链接 _rels 且严检通过
        let (step3, dup_meta) = duplicate_sheet_in_bytes(&step2, "1", "Sheet1副本").unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step3).unwrap();
        let dup_file = dup_meta.part_path.rsplit('/').next().unwrap();
        let dup_rels = read_zip_part(&step3, &format!("xl/worksheets/_rels/{dup_file}.rels"));
        assert!(dup_rels.contains("https://example.com"));

        // 4. 删除 Sheet2（activeTab=1 & localSheetId=1）→ 验证索引修正与严检通过
        let step4 = delete_sheet_from_bytes(&step3, &s2.sheet_id).unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step4).unwrap();
        // 再删复制表只剩 1 张表，此时原 activeTab 必被钳制回 0
        let step5 = delete_sheet_from_bytes(&step4, &dup_meta.sheet_id).unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step5).unwrap();
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn wp1_1_t_ooxml_03_zip_bomb_entry_limit_and_vba_macro_preflight() {
        // 1. 构造高压缩比 ZIP 炸弹（2 MB 零字节压成 ~2 KB，压缩比 > 500x）
        let mut bomb_buf = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut bomb_buf);
            zw.start_file(
                "xl/worksheets/sheet1.xml",
                FileOptions::default().compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            let zeros = vec![b'0'; 2 * 1024 * 1024];
            zw.write_all(&zeros).unwrap();
            zw.finish().unwrap();
        }
        let bomb_bytes = bomb_buf.into_inner();
        let bomb_err = inspect_workbook_bytes(&bomb_bytes).unwrap_err();
        assert_eq!(bomb_err.code, "DOC_XLSX_ZIP_LIMIT_EXCEEDED");

        // 2. 校验条目数超限拦截（默认上限 10_000；以自定义 limits.max_entries = 5 毫秒级实测）
        let mut many_buf = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut many_buf);
            for i in 0..8 {
                zw.start_file(format!("p{i}.txt"), FileOptions::default()).unwrap();
                zw.write_all(b"x").unwrap();
            }
            zw.finish().unwrap();
        }
        let mut tight_limits = ZipSafetyLimits::default();
        assert_eq!(tight_limits.max_entries, 10_000);
        tight_limits.max_entries = 5;
        let many_kind = preflight_validate_zip(&many_buf.into_inner(), &tight_limits).unwrap();
        assert!(matches!(many_kind, PackageSecurityKind::ZipBombExceeded(_)));

        // 3. 受限流读取防御伪造/超限部件体积
        let mut small_buf = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut small_buf);
            zw.start_file("payload.bin", FileOptions::default()).unwrap();
            zw.write_all(&vec![b'A'; 1024]).unwrap();
            zw.finish().unwrap();
        }
        let small_bytes = small_buf.into_inner();
        let mut z = ZipArchive::new(Cursor::new(small_bytes.as_slice())).unwrap();
        let bounded_err = read_zip_part_bounded(&mut z, "payload.bin", 128).unwrap_err();
        assert_eq!(bounded_err.code, "DOC_XLSX_ZIP_LIMIT_EXCEEDED");

        // 4. 伪装为 .xlsx 的含 VBA 宏工程包（xl/vbaProject.bin）必须在预检即被拦截
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let mut macro_buf = Cursor::new(Vec::new());
        {
            let mut src = ZipArchive::new(Cursor::new(blank.as_slice())).unwrap();
            let mut zw = ZipWriter::new(&mut macro_buf);
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                let mut raw = Vec::new();
                e.read_to_end(&mut raw).unwrap();
                zw.start_file(e.name(), FileOptions::default()).unwrap();
                zw.write_all(&raw).unwrap();
            }
            zw.start_file("xl/vbaProject.bin", FileOptions::default()).unwrap();
            zw.write_all(b"FAKE_VBA").unwrap();
            zw.finish().unwrap();
        }
        let macro_err = inspect_workbook_bytes(&macro_buf.into_inner()).unwrap_err();
        assert_eq!(macro_err.code, "DOC_XLSX_MACRO_UNSUPPORTED");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn print_titles_defined_names_parse_rows_and_columns() {
        let workbook_xml = br#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets>
  <definedNames>
    <definedName name="_xlnm.Print_Titles" localSheetId="0">'Budget'!$1:$2</definedName>
    <definedName name="_xlnm.Print_Area" localSheetId="0">'Budget'!$A$1:$F$40</definedName>
  </definedNames>
</workbook>"#;
        let sheet_ids = vec!["1".to_string()];
        let titles = parse_workbook_print_titles(workbook_xml, &sheet_ids);
        assert_eq!(titles.get("1").map(String::as_str), Some("1:2"));
        let areas = parse_workbook_print_areas(workbook_xml, &sheet_ids);
        assert_eq!(areas.get("1").map(String::as_str), Some("A1:F40"));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn structure_mutation_fails_closed_when_read_budget_truncated() {
        let blank = create_blank_xlsx_bytes(Some("截断")).unwrap();
        let patches: Vec<XlsxCellPatch> = (0..3)
            .flat_map(|row| {
                (0..2).map(move |col| XlsxCellPatch {
                    sheet_id: "1".into(),
                    row,
                    col,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number((row * 10 + col) as f64),
                    },
                })
            })
            .collect();
        let (seed, _) = apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        let before = seed.clone();
        let err = mutate_rows_or_cols_in_bytes_with_budget(&seed, "1", true, 0, 1, 2)
            .unwrap_err();
        assert_eq!(err.code, "ED_XLSX_OPERATION_TOO_LARGE");
        assert_eq!(seed, before, "fail-closed 不得改写源字节");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn row_insert_preserves_row_attrs_and_shifts_all_layout_refs() {
        let blank = create_blank_xlsx_bytes(Some("位移")).unwrap();
        let patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("标题".into()),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            },
        ];
        let (seed, _) = apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        let part = "xl/worksheets/sheet1.xml".to_string();
        let mut layout = XlsxSheetLayoutOverride::default();
        layout.row_heights.insert(1, 30.0);
        layout.hidden_rows = Some(vec![2]);
        layout.col_widths.insert(0, 18.0);
        layout.auto_filter_ref = Some(Some("A1:B5".into()));
        layout.conditional_formats = Some(vec![serde_json::from_value(serde_json::json!({
            "sqref": "A1:A5", "kind": "data_bar", "color": "#2563EB"
        })).unwrap()]);
        layout.data_validations = Some(vec![serde_json::from_value(serde_json::json!({
            "sqref": "B1:B5", "options": ["是", "否"]
        })).unwrap()]);
        layout.page_setup = Some(crate::doc::native_xlsx::XlsxPageSetup {
            print_area: Some("A1:B10".into()),
            ..Default::default()
        });
        layout.charts = Some(vec![serde_json::from_value(serde_json::json!({
            "id": "chart-shift-1", "kind": "bar", "title": "对比",
            "rangeRef": "A1:B5", "x": 20.0, "y": 20.0, "width": 300.0, "height": 200.0
        })).unwrap()]);
        let mut layouts = HashMap::new();
        layouts.insert(part.clone(), layout);
        let mut merges = HashMap::new();
        merges.insert(
            part,
            vec![XlsxMergeRange {
                start_row: 1,
                start_col: 0,
                end_row: 1,
                end_col: 1,
                ref_a1: "A2:B2".into(),
            }],
        );
        let (step1, _) =
            apply_workbook_edits_to_bytes(&seed, &[], &[], &merges, &layouts, &HashMap::new())
                .unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step1).unwrap();

        let step2 = mutate_rows_or_cols_in_bytes(&step1, "1", true, 1, 1).unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step2).unwrap();
        let overview = inspect_workbook_bytes(&step2).unwrap();
        let sheet = &overview.sheets[0];
        assert_eq!(sheet.row_heights.get(&2), Some(&30.0), "行高应随插入行下移");
        assert_eq!(sheet.hidden_rows, vec![3], "隐藏行属性应随插入行下移");
        assert_eq!(sheet.col_widths.get(&0), Some(&18.0), "行操作不应改列宽");
        assert_eq!(sheet.auto_filter_ref.as_deref(), Some("A1:B6"));
        assert_eq!(sheet.conditional_formats[0].sqref, "A1:A6");
        assert_eq!(sheet.data_validations[0].sqref, "B1:B6");
        assert_eq!(sheet.merges[0].ref_a1, "A3:B3");
        assert_eq!(sheet.page_setup.as_ref().and_then(|p| p.print_area.as_deref()), Some("A1:B11"));
        assert_eq!(sheet.charts[0].range_ref, "A1:B6");
        let range = crate::doc::native_xlsx::read_range_from_bytes(&step2, "1", 0, 3, 0, 1, 100)
            .unwrap();
        let cell = range.cells.iter().find(|c| c.row == 2 && c.col == 0).unwrap();
        assert_eq!(cell.formula.as_deref(), Some("A1"));
        let value_cell = range.cells.iter().find(|c| c.row == 2 && c.col == 1).unwrap();
        assert_eq!(value_cell.value, XlsxCellValue::Number(10.0));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn column_insert_shifts_cols_and_layout_references() {
        let blank = create_blank_xlsx_bytes(Some("列位移")).unwrap();
        let (seed, _) = apply_cell_patches_to_bytes(
            &blank,
            &[XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("A".into()),
                },
            }],
        )
        .unwrap();
        let part = "xl/worksheets/sheet1.xml".to_string();
        let mut layout = XlsxSheetLayoutOverride::default();
        layout.col_widths.insert(0, 18.0);
        layout.col_widths.insert(1, 12.0);
        layout.hidden_cols = Some(vec![2]);
        layout.auto_filter_ref = Some(Some("A1:B5".into()));
        layout.conditional_formats = Some(vec![serde_json::from_value(serde_json::json!({
            "sqref": "A1:B5", "kind": "data_bar", "color": "#2563EB"
        })).unwrap()]);
        layout.data_validations = Some(vec![serde_json::from_value(serde_json::json!({
            "sqref": "A1:B5", "options": ["是"]
        })).unwrap()]);
        layout.page_setup = Some(crate::doc::native_xlsx::XlsxPageSetup {
            print_area: Some("A1:B10".into()),
            ..Default::default()
        });
        let mut layouts = HashMap::new();
        layouts.insert(part, layout);
        let (step1, _) =
            apply_workbook_edits_to_bytes(&seed, &[], &[], &HashMap::new(), &layouts, &HashMap::new())
                .unwrap();
        let step2 = mutate_rows_or_cols_in_bytes(&step1, "1", false, 0, 1).unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&step2).unwrap();
        let overview = inspect_workbook_bytes(&step2).unwrap();
        let sheet = &overview.sheets[0];
        assert_eq!(sheet.col_widths.get(&1), Some(&18.0));
        assert_eq!(sheet.col_widths.get(&2), Some(&12.0));
        assert_eq!(sheet.hidden_cols, vec![3]);
        assert_eq!(sheet.auto_filter_ref.as_deref(), Some("B1:C5"));
        assert_eq!(sheet.conditional_formats[0].sqref, "B1:C5");
        assert_eq!(sheet.data_validations[0].sqref, "B1:C5");
        assert_eq!(sheet.page_setup.as_ref().and_then(|p| p.print_area.as_deref()), Some("B1:C10"));
    }
