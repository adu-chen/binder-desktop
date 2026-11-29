//! DOC-CONVERT · 纯 Rust 标准 XLSX OOXML 包级硬校验器（BR-DOC-DATA-004 / R-ED-X-R-14 不变式 6）
//!
//! 参照 `native_docx/ooxml_validator.rs` 范式，在任何 `.xlsx` 落盘前执行四道硬校验，
//! 把坏包彻底拦截在磁盘之外，杜绝 Excel 打开出现“发现部分内容有问题”修复弹窗：
//! 1. 合法 ZIP 归档且无重复条目名；
//! 2. 必备核心部件存在（`[Content_Types].xml`、`_rels/.rels`、`xl/workbook.xml`、`xl/_rels/workbook.xml.rels`）；
//! 3. 全部 `.xml` / `.rels` 部件均通过 `quick_xml` 良构性校验；
//! 4. 关系闭环：`xl/workbook.xml` 的全部 `<sheet r:id="..."/>` 均指向存在的 worksheet 部件，
//!    且 `xl/_rels/workbook.xml.rels` 中所有内部关系目标（含 `calcChain.xml` 等）均实际存在于 ZIP 内。

use crate::ipc::IpcError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use zip::ZipArchive;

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

fn check_xml_well_formed(part_name: &str, bytes: &[u8]) -> Result<(), IpcError> {
    let mut reader = Reader::from_reader(bytes);
    reader.trim_text(false);
    let mut depth: i32 = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(_)) => depth += 1,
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
    if depth != 0 {
        return Err(IpcError::new(
            "DOC_XLSX_VALIDATOR_XML_MALFORMED",
            &format!("XLSX 校验失败：{part_name} XML 存在未闭合节点"),
            false,
            false,
        ));
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-309
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=CandidateXlsxZipBytes | out=OkOrValidationIpcErrorBeforeDiskWrite | effect=none | does_not=modifyBytesOrAllowBrokenPackageToDisk
 */
/// 校验候选 `.xlsx` 字节流的 ZIP、核心部件、XML 良构性与关系闭环（落盘前硬门禁）。
pub fn validate_xlsx_bytes(bytes: &[u8]) -> Result<(), IpcError> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_VALIDATOR_INVALID_ZIP",
            &format!("XLSX 校验失败：非合法 ZIP 归档: {e}"),
            false,
            false,
        )
    })?;

    let mut names = HashSet::with_capacity(archive.len());
    let mut parts: HashMap<String, Vec<u8>> = HashMap::new();

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| {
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
            let mut buf = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut buf).map_err(|e| {
                IpcError::new(
                    "DOC_XLSX_VALIDATOR_INVALID_ZIP",
                    &format!("XLSX 校验失败：读取部件 {name} 失败: {e}"),
                    false,
                    false,
                )
            })?;
            check_xml_well_formed(&name, &buf)?;
            if matches!(
                name.as_str(),
                "[Content_Types].xml"
                    | "_rels/.rels"
                    | "xl/workbook.xml"
                    | "xl/_rels/workbook.xml.rels"
            ) {
                parts.insert(name, buf);
            }
        }
    }

    for required in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
    ] {
        if !parts.contains_key(required) {
            return Err(IpcError::new(
                "DOC_XLSX_VALIDATOR_MISSING_PART",
                &format!("XLSX 校验失败：缺少必需核心部件 {required}"),
                false,
                false,
            ));
        }
    }

    // 校验 xl/_rels/workbook.xml.rels：无重复 Id 且内部关系目标均存在于 ZIP
    let wb_rels_xml = &parts["xl/_rels/workbook.xml.rels"];
    let mut wb_rels: HashMap<String, String> = HashMap::new();
    {
        let mut reader = Reader::from_reader(wb_rels_xml.as_slice());
        reader.trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e))
                    if local_name(e.name().as_ref()) == b"Relationship" =>
                {
                    let mut id = None;
                    let mut target = None;
                    let mut external = false;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"Id" => id = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"Target" => {
                                target = attr.unescape_value().ok().map(|v| v.into_owned())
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
                        if !external {
                            let resolved = resolve_rel_target("xl", &target);
                            if !names.contains(&resolved) {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_DANGLING_REL",
                                    &format!("XLSX 校验失败：workbook 关系 {id} 指向不存在的部件 {resolved}"),
                                    false,
                                    false,
                                ));
                            }
                            if wb_rels.insert(id.clone(), resolved).is_some() {
                                return Err(IpcError::new(
                                    "DOC_XLSX_VALIDATOR_DUPLICATE_REL_ID",
                                    &format!("XLSX 校验失败：workbook.xml.rels 存在重复关系 Id={id}"),
                                    false,
                                    false,
                                ));
                            }
                        }
                    }
                }
                Ok(Event::Eof) => break,
                _ => {}
            }
        }
    }

    // 校验 xl/workbook.xml 中每个 <sheet r:id="..."/> 都能解析到实际存在的部件
    let wb_xml = &parts["xl/workbook.xml"];
    let mut sheet_count = 0usize;
    {
        let mut reader = Reader::from_reader(wb_xml.as_slice());
        reader.trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e))
                    if local_name(e.name().as_ref()) == b"sheet" =>
                {
                    sheet_count += 1;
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
                    if !wb_rels.contains_key(&rid) {
                        return Err(IpcError::new(
                            "DOC_XLSX_VALIDATOR_DANGLING_REL",
                            &format!("XLSX 校验失败：工作表 r:id={rid} 未在 workbook.xml.rels 中声明"),
                            false,
                            false,
                        ));
                    }
                }
                Ok(Event::Eof) => break,
                _ => {}
            }
        }
    }

    if sheet_count == 0 {
        return Err(IpcError::new(
            "DOC_XLSX_VALIDATOR_EMPTY_WORKBOOK",
            "XLSX 校验失败：工作簿不含任何工作表",
            false,
            false,
        ));
    }

    // 6. S3 · styles.xml 索引边界硬校验：若存在 xl/styles.xml，核验所有工作表 <c s="N"> 不越界 cellXfs
    let xf_count: usize = {
        let mut st_xml = Vec::new();
        if let Ok(mut st_entry) = archive.by_name("xl/styles.xml") {
            let _ = st_entry.read_to_end(&mut st_xml);
        }
        if st_xml.is_empty() {
            0
        } else {
            crate::doc::xlsx_styles::parse_styles_xml(&st_xml).len()
        }
    };
    if xf_count > 0 {
        let sheet_parts: Vec<String> = wb_rels
            .values()
            .filter(|t| t.starts_with("xl/worksheets/") && t.ends_with(".xml"))
            .cloned()
            .collect();
        for part in sheet_parts {
            let mut sh_xml = Vec::new();
            if let Ok(mut sh_entry) = archive.by_name(&part) {
                let _ = sh_entry.read_to_end(&mut sh_xml);
            }
            if sh_xml.is_empty() {
                continue;
            }
            let mut reader = Reader::from_reader(sh_xml.as_slice());
            reader.trim_text(false);
            loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) | Ok(Event::Empty(e))
                        if local_name(e.name().as_ref()) == b"c" =>
                    {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"s" {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Ok(idx) = v.parse::<usize>() {
                                        if idx >= xf_count {
                                            return Err(IpcError::new(
                                                "DOC_XLSX_VALIDATOR_STYLE_INDEX_OOB",
                                                &format!(
                                                    "XLSX 校验失败：{part} 单元格样式索引 s={idx} 超出 styles.xml cellXfs 上界 ({xf_count})"
                                                ),
                                                false,
                                                false,
                                            ));
                                        }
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
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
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
}
