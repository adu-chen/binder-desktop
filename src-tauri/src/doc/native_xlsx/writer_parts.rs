use super::*;
use crate::ipc::IpcError;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use zip::write::FileOptions;
use zip::ZipWriter;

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


/// 从 `[Content_Types].xml` 移除 `/xl/calcChain.xml` 的 Override 声明（避免 Excel 打开时报修复提示）。
pub(super) fn remove_calc_chain_from_content_types(xml: &[u8]) -> Vec<u8> {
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
pub(super) fn remove_calc_chain_from_rels(xml: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(xml);
    if !text.contains("calcChain.xml") {
        return xml.to_vec();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_ref();
    while let Some(idx) = rest.find("<Relationship ") {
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
    // 批量播种/测试路径无法得知下游依赖，保守地把全部补丁坐标视为受污染公式格；
    // 实际命中与否由 `patch_worksheet_xml` 按单元格是否含公式二次判定。
    let mut dirty: HashMap<String, BTreeSet<(u32, u32)>> = HashMap::new();
    for patch in patches {
        dirty
            .entry(patch.sheet_id.clone())
            .or_default()
            .insert((patch.row, patch.col));
    }
    apply_workbook_edits_to_bytes(
        source_bytes,
        patches,
        &[],
        &HashMap::new(),
        &HashMap::new(),
        &dirty,
    )
}

/// 对标准 XLSX 原包应用单元格补丁、新增样式（`xl/styles.xml` 增量追加）、合并区变更与布局覆写（列宽/行高/冻结窗格）并执行 ECMA-376 + 读回硬校验。
pub fn apply_workbook_edits_to_bytes(
    source_bytes: &[u8],
    patches: &[XlsxCellPatch],
    appended_styles: &[crate::doc::xlsx_styles::XlsxStyleDef],
    merge_overrides: &HashMap<String, Vec<XlsxMergeRange>>,
    layout_overrides: &HashMap<String, XlsxSheetLayoutOverride>,
    dirty_formula_coords: &HashMap<String, BTreeSet<(u32, u32)>>,
) -> Result<(Vec<u8>, XlsxPatchReport), IpcError> {
    let has_layout_override = layout_overrides.values().any(|l| !l.is_empty());
    let has_dirty_formulas = dirty_formula_coords.values().any(|coords| !coords.is_empty());
    if patches.is_empty()
        && appended_styles.is_empty()
        && merge_overrides.is_empty()
        && !has_layout_override
        && !has_dirty_formulas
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

    // 把会话的「受污染公式坐标」映射到工作表 part path，供 `patch_worksheet_xml` 精准剥离 `<v>`。
    let mut dirty_by_part: HashMap<String, BTreeMap<u32, BTreeSet<u32>>> = HashMap::new();
    for sheet_meta in &overview.sheets {
        let Some(coords) = dirty_formula_coords.get(&sheet_meta.sheet_id) else {
            continue;
        };
        if coords.is_empty() {
            continue;
        }
        let rows = dirty_by_part
            .entry(sheet_meta.part_path.clone())
            .or_default();
        for (row, col) in coords {
            rows.entry(*row).or_default().insert(*col);
        }
    }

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
        if !matches!(
            patch.action,
            XlsxCellPatchOp::SetStyle { .. } | XlsxCellPatchOp::Clear
        ) {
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
                // 只把「可编辑且非外部只读」图表交给 Binder 托管；外部图表原样保留在 drawing 中。
                let managed: Vec<crate::doc::xlsx_styles::XlsxChartDef> = charts
                    .iter()
                    .filter(|chart| {
                        !chart.read_only
                            && !chart.external
                            && !chart.id.starts_with("chart-ooxml-")
                    })
                    .cloned()
                    .collect();
                let sheet_file = sheet_meta
                    .part_path
                    .rsplit('/')
                    .next()
                    .unwrap_or("sheet1.xml");
                let sheet_stem = sheet_file.strip_suffix(".xml").unwrap_or("sheet1");
                let sheet_rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");
                let chart_content_type =
                    "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

                if let Some((drawing_rid, drawing_path, drawing_rels_path)) =
                    find_sheet_existing_drawing(&mut archive, sheet_meta)
                {
                    // 既有 drawing：保留 pic/sp/外部图表锚点，仅替换 Binder 托管锚点与关系。
                    let drawing_xml = read_zip_part(&mut archive, &drawing_path).unwrap_or_default();
                    let drawing_rels_xml =
                        read_zip_part_optional(&mut archive, &drawing_rels_path)
                            .ok()
                            .flatten()
                            .unwrap_or_else(|| {
                                b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"></Relationships>".to_vec()
                            });
                    let (next_drawing, next_rels, new_chart_parts) =
                        merge_binder_charts_into_drawing(
                            &drawing_xml,
                            &drawing_rels_xml,
                            sheet_stem,
                            &sheet_meta.name,
                            &managed,
                        );
                    skip_exact_parts.insert(drawing_path.clone());
                    skip_exact_parts.insert(drawing_rels_path.clone());
                    skip_zip_prefixes.push(format!("xl/charts/chart_{sheet_stem}_"));
                    skip_zip_prefixes.push(format!("xl/charts/chart_binder_{sheet_stem}_"));
                    extra_zip_parts.insert(drawing_path, next_drawing);
                    extra_zip_parts.insert(drawing_rels_path, next_rels);
                    for (chart_path, chart_bytes) in new_chart_parts {
                        content_type_overrides
                            .push((format!("/{chart_path}"), chart_content_type));
                        extra_zip_parts.insert(chart_path, chart_bytes);
                    }
                    // 保持 worksheet 中原有且唯一的 <drawing r:id>，绝不追加第二个。
                    sheet_drawing_rids
                        .insert(sheet_meta.part_path.clone(), Some(drawing_rid));
                } else if managed.is_empty() {
                    sheet_drawing_rids.insert(sheet_meta.part_path.clone(), None);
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
                    let drawing_path = format!("xl/drawings/drawing_{sheet_stem}.xml");
                    let drawing_rels_path =
                        format!("xl/drawings/_rels/drawing_{sheet_stem}.xml.rels");
                    skip_exact_parts.insert(drawing_path.clone());
                    skip_exact_parts.insert(drawing_rels_path.clone());
                    skip_exact_parts.insert(sheet_rels_path.clone());
                    skip_zip_prefixes.push(format!("xl/charts/chart_binder_{sheet_stem}_"));
                    sheet_drawing_rids.insert(
                        sheet_meta.part_path.clone(),
                        Some("rIdBinderDrawing".to_string()),
                    );
                    let (drawing_xml, drawing_rels_xml) =
                        build_ooxml_drawing_and_rels(sheet_stem, &managed);
                    extra_zip_parts.insert(drawing_path.clone(), drawing_xml);
                    extra_zip_parts.insert(drawing_rels_path.clone(), drawing_rels_xml);
                    content_type_overrides.push((
                        format!("/{drawing_path}"),
                        "application/vnd.openxmlformats-officedocument.drawing+xml",
                    ));
                    for (idx, chart) in managed.iter().enumerate() {
                        let chart_path =
                            format!("xl/charts/chart_binder_{sheet_stem}_{}.xml", idx + 1);
                        extra_zip_parts.insert(
                            chart_path.clone(),
                            build_ooxml_chart_xml(chart, &sheet_meta.name),
                        );
                        content_type_overrides
                            .push((format!("/{chart_path}"), chart_content_type));
                    }
                    let existing_rels = read_zip_part(&mut archive, &sheet_rels_path)
                        .ok()
                        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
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

    let print_area_updates: Vec<(usize, String, Option<String>)> = overview
        .sheets
        .iter()
        .enumerate()
        .filter_map(|(index, meta)| {
            let layout = layout_overrides.get(&meta.part_path)?;
            let setup = layout.page_setup.as_ref()?;
            Some((index, meta.name.clone(), setup.print_area.clone()))
        })
        .collect();
    let workbook_xml_override = if print_area_updates.is_empty() {
        None
    } else {
        match read_zip_part_optional(&mut archive, "xl/workbook.xml")? {
            Some(workbook_xml) => {
                Some(patch_workbook_print_areas(&workbook_xml, &print_area_updates)?)
            }
            None => None,
        }
    };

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
            if name == "xl/workbook.xml" {
                if let Some(patched) = workbook_xml_override.as_ref() {
                    let options = FileOptions::default()
                        .compression_method(entry.compression())
                        .last_modified_time(entry.last_modified());
                    writer.start_file(&name, options).map_err(|e| {
                        IpcError::new(
                            "DOC_XLSX_WRITE_FAILED",
                            &format!("写入 workbook.xml 失败: {e}"),
                            true,
                            false,
                        )
                    })?;
                    writer.write_all(patched).map_err(|e| {
                        IpcError::new(
                            "DOC_XLSX_WRITE_FAILED",
                            &format!("写入 workbook.xml 内容失败: {e}"),
                            true,
                            false,
                        )
                    })?;
                    touched_parts.push(name);
                    continue;
                }
            }

            let sheet_layout = layout_overrides.get(&name).filter(|l| !l.is_empty());
            let dirty_for_part = dirty_by_part.get(&name);
            if patches_by_part.contains_key(&name)
                || style_patches_by_part.contains_key(&name)
                || merge_overrides.contains_key(&name)
                || sheet_layout.is_some()
                || dirty_for_part.is_some()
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
                let empty_patch_map = BTreeMap::new();
                let empty_dirty_map = BTreeMap::new();
                let content_map = patches_by_part.get(&name).unwrap_or(&empty_patch_map);
                let needs_content_pass =
                    patches_by_part.contains_key(&name) || dirty_for_part.is_some();
                let mut patched_xml = if needs_content_pass {
                    let (px, inv) = patch_worksheet_xml(
                        &xml,
                        content_map,
                        dirty_for_part.unwrap_or(&empty_dirty_map),
                    )?;
                    total_invalidated_caches += inv;
                    px
                } else {
                    xml
                };
                if let Some(style_row_map) = style_patches_by_part.get(&name) {
                    let (px, inv) =
                        patch_worksheet_xml(&patched_xml, style_row_map, &empty_dirty_map)?;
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
                    if let Some(ref setup) = lo.page_setup {
                        patched_xml = patch_worksheet_page_setup(&patched_xml, setup)?;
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
            } else if name.starts_with("xl/pivotCache/pivotCacheDefinition") {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut xml = Vec::new();
                entry.read_to_end(&mut xml).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取 {name} 失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let patched = mark_pivot_cache_refresh_on_load(&xml);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&patched).map_err(|e| {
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

/// WP-1.2：将已验证的公式求值结果写回目标工作表 `<f>...</f><v>...</v>` 缓存（文本严格使用 `t="str"`，严禁 `t="inlineStr"`），并通过 8 项严检门禁。
pub fn write_verified_formula_caches_to_bytes(
    source_bytes: &[u8],
    cached_values: &HashMap<(String, u32, u32), XlsxCellValue>,
) -> Result<Vec<u8>, IpcError> {
    if cached_values.is_empty() {
        return Ok(source_bytes.to_vec());
    }
    let overview = inspect_workbook_bytes(source_bytes)?;
    let mut by_part: HashMap<String, HashMap<(u32, u32), XlsxCellValue>> = HashMap::new();
    for ((sheet_key, row, col), val) in cached_values {
        if let Some(sheet) = overview
            .sheets
            .iter()
            .find(|s| s.sheet_id == *sheet_key || s.name.eq_ignore_ascii_case(sheet_key))
        {
            by_part
                .entry(sheet.part_path.clone())
                .or_default()
                .insert((*row, *col), val.clone());
        }
    }
    if by_part.is_empty() {
        return Ok(source_bytes.to_vec());
    }

    let mut archive = open_and_validate_zip(source_bytes)?;
    let mut out_buf = Cursor::new(Vec::with_capacity(source_bytes.len() + 1024));
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_INVALID_ARCHIVE",
                    &format!("遍历 ZIP 失败: {e}"),
                    false,
                    false,
                )
            })?;
            let name = entry.name().to_string();
            if let Some(sheet_caches) = by_part.get(&name) {
                let options = FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                let mut raw = Vec::new();
                entry.read_to_end(&mut raw).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_INVALID_ARCHIVE",
                        &format!("读取工作表失败: {e}"),
                        false,
                        false,
                    )
                })?;
                let patched = patch_worksheet_formula_caches(&raw, sheet_caches);
                writer.start_file(&name, options).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入工作表失败: {e}"),
                        true,
                        false,
                    )
                })?;
                writer.write_all(&patched).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("写入工作表内容失败: {e}"),
                        true,
                        false,
                    )
                })?;
            } else {
                writer.raw_copy_file(entry).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_WRITE_FAILED",
                        &format!("透传部件 {name} 失败: {e}"),
                        true,
                        false,
                    )
                })?;
            }
        }
        writer.finish().map_err(|e| {
            IpcError::new(
                "DOC_XLSX_WRITE_FAILED",
                &format!("封装 ZIP 失败: {e}"),
                true,
                false,
            )
        })?;
    }
    let out_bytes = out_buf.into_inner();
    crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&out_bytes)?;
    Ok(out_bytes)
}

