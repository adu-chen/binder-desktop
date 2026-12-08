//! DOC-CONVERT · 纯 Rust PPTX OOXML 包结构与关系闭环硬校验器（Phase 0 · ED-X-R-13 §3 不变式 6）。
//!
//! 任何 BPptx 在落盘前必须通过以下 6 项硬门禁，任一失败即拒绝写盘：
//! 1. 合法 ZIP 归档、无重复条目名、无路径穿越、符合体积与条目上限；
//! 2. 必备核心部件存在（`[Content_Types].xml`、`_rels/.rels`、`ppt/presentation.xml`、`ppt/_rels/presentation.xml.rels`）；
//! 3. 全部 `.xml` / `.rels` 部件均通过 `quick_xml` 良构性校验；
//! 4. `ppt/presentation.xml` 的 `p:sldIdLst` 至少包含 1 页，且每个 `r:id` 均指向存在的 slide 部件；
//! 5. 每个 slide 部件引用的内部 `r:embed` / `r:id` 均在其对应 `.rels` 中无重复 `Id` 且目标部件真实存在（无悬空媒体/图表/版式）；
//! 6. `[Content_Types].xml` 覆盖所有 slide 部件与媒体扩展名。

use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read};
use std::path::{Component, Path};
use zip::ZipArchive;

const MAX_ENTRIES: usize = 10_000;
const MAX_PART_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
const MAX_GROUP_DEPTH: usize = 64;
const MAX_SLIDE_SHAPES: usize = 10_000;

fn check_slide_structure_limits(name: &str, bytes: &[u8]) -> Result<(), String> {
    let mut reader = Reader::from_reader(bytes);
    reader.trim_text(false);
    let mut grp_depth = 0usize;
    let mut shape_count = 0usize;
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                match e.local_name().as_ref() {
                    b"grpSp" => {
                        grp_depth += 1;
                        if grp_depth > MAX_GROUP_DEPTH {
                            return Err(format!(
                                "{name}: 组合形状嵌套超过 {MAX_GROUP_DEPTH} 层安全上限"
                            ));
                        }
                    }
                    b"sp" | b"pic" | b"cxnSp" | b"graphicFrame" => {
                        shape_count += 1;
                        if shape_count > MAX_SLIDE_SHAPES {
                            return Err(format!(
                                "{name}: 单页对象数超过 {MAX_SLIDE_SHAPES} 个安全上限"
                            ));
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                if matches!(
                    e.local_name().as_ref(),
                    b"sp" | b"pic" | b"cxnSp" | b"graphicFrame"
                ) {
                    shape_count += 1;
                    if shape_count > MAX_SLIDE_SHAPES {
                        return Err(format!(
                            "{name}: 单页对象数超过 {MAX_SLIDE_SHAPES} 个安全上限"
                        ));
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"grpSp" && grp_depth > 0 {
                    grp_depth -= 1;
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("{name}: XML 解析失败: {e}")),
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}


/// Collect `p:sldId/@id` values in document order (for uniqueness/range validation).
fn extract_sld_ids(xml: &[u8]) -> Vec<u32> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"sldId" {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"id" {
                            if let Ok(v) = std::str::from_utf8(&attr.value).unwrap_or("").parse::<u32>() {
                                out.push(v);
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PptxValidationReport {
    pub ok: bool,
    pub errors: Vec<String>,
    pub slide_count: usize,
}

impl PptxValidationReport {
    pub fn into_result(self) -> Result<usize, String> {
        if self.ok {
            Ok(self.slide_count)
        } else {
            Err(self.errors.join("; "))
        }
    }
}

fn check_xml_well_formed(name: &str, bytes: &[u8]) -> Result<(), String> {
    let mut reader = Reader::from_reader(bytes);
    reader.trim_text(false);
    let mut depth = 0usize;
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(_)) => {
                depth += 1;
                if depth > 256 {
                    return Err(format!("{name}: XML 嵌套超过 256 层上限"));
                }
            }
            Ok(Event::End(_)) => {
                if depth == 0 {
                    return Err(format!("{name}: 出现多余闭合标签"));
                }
                depth -= 1;
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("{name}: XML 语法错误 ({e})")),
            _ => {}
        }
        buf.clear();
    }
    if depth != 0 {
        return Err(format!("{name}: 存在未闭合 XML 标签"));
    }
    Ok(())
}

fn resolve_rel_target(owner: &str, rel_target: &str) -> Result<String, String> {
    let dir = Path::new(owner)
        .parent()
        .ok_or_else(|| format!("{owner}: 无效父目录"))?;
    let mut normalized = if rel_target.starts_with('/') {
        std::path::PathBuf::new()
    } else {
        dir.to_path_buf()
    };
    for comp in Path::new(rel_target.trim_start_matches('/')).components() {
        match comp {
            Component::Normal(p) => normalized.push(p),
            Component::ParentDir => {
                if !normalized.pop() {
                    return Err(format!("{owner}: 关系目标越界 ({rel_target})"));
                }
            }
            _ => return Err(format!("{owner}: 非法关系目标 ({rel_target})")),
        }
    }
    normalized
        .to_str()
        .map(ToOwned::to_owned)
        .ok_or_else(|| format!("{owner}: 非 UTF-8 路径"))
}

fn parse_rels(name: &str, bytes: &[u8]) -> Result<BTreeMap<String, (String, bool)>, String> {
    let mut reader = Reader::from_reader(bytes);
    let mut buf = Vec::new();
    let mut map = BTreeMap::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Empty(e)) | Ok(Event::Start(e))
                if e.local_name().as_ref() == b"Relationship" =>
            {
                let mut id = None;
                let mut target = None;
                let mut external = false;
                for attr in e.attributes().flatten() {
                    let key = attr.key.local_name();
                    let val = attr.unescape_value().unwrap_or_default().into_owned();
                    match key.as_ref() {
                        b"Id" => id = Some(val),
                        b"Target" => target = Some(val),
                        b"TargetMode" if val.eq_ignore_ascii_case("External") => external = true,
                        _ => {}
                    }
                }
                let (Some(id), Some(target)) = (id, target) else {
                    return Err(format!("{name}: Relationship 缺少 Id 或 Target"));
                };
                if map.insert(id.clone(), (target, external)).is_some() {
                    return Err(format!("{name}: 存在重复关系 Id ({id})"));
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("{name}: 解析 .rels 失败 ({e})")),
            _ => {}
        }
        buf.clear();
    }
    Ok(map)
}

fn extract_r_ids(bytes: &[u8], tag_filter: Option<&[u8]>) -> Vec<String> {
    let mut reader = Reader::from_reader(bytes);
    let mut buf = Vec::new();
    let mut ids = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if let Some(expected) = tag_filter {
                    if e.local_name().as_ref() != expected {
                        buf.clear();
                        continue;
                    }
                }
                for attr in e.attributes().flatten() {
                    let raw_key = attr.key.as_ref();
                    if raw_key == b"r:id" || raw_key == b"r:embed" {
                        if let Ok(val) = attr.unescape_value() {
                            if !val.is_empty() {
                                ids.push(val.into_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    ids
}

fn rels_path_for(owner: &str) -> String {
    let p = Path::new(owner);
    let dir = p.parent().unwrap_or_else(|| Path::new(""));
    let file = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    dir.join("_rels")
        .join(format!("{file}.rels"))
        .to_string_lossy()
        .replace('\\', "/")
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-GUARD-DOC-DOC-CONVERT-230
 * type:     GUARD
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * term_ref: TERM-DOC-006
 * boundary: in=pptxPackageBytes | out=PptxValidationReport(zipXmlRelsContentTypesClosed) | does_not=mutate_disk
 */
/// 校验 PPTX 二进制包结构、XML 良构性、关系闭环与 Content_Types 完整性。
pub fn validate_pptx_bytes(bytes: &[u8]) -> PptxValidationReport {
    let mut errors = Vec::new();
    let mut archive = match ZipArchive::new(Cursor::new(bytes)) {
        Ok(a) => a,
        Err(e) => {
            return PptxValidationReport {
                ok: false,
                errors: vec![format!("非法 ZIP 归档: {e}")],
                slide_count: 0,
            };
        }
    };
    if archive.len() > MAX_ENTRIES {
        return PptxValidationReport {
            ok: false,
            errors: vec![format!("ZIP 条目数超限 ({} > {MAX_ENTRIES})", archive.len())],
            slide_count: 0,
        };
    }

    let mut entries: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut total_bytes = 0u64;
    for i in 0..archive.len() {
        let f = match archive.by_index(i) {
            Ok(f) => f,
            Err(e) => {
                errors.push(format!("读取 ZIP 条目 #{i} 失败: {e}"));
                continue;
            }
        };
        let name = f.name().to_owned();
        if f.enclosed_name().is_none() {
            errors.push(format!("非法 ZIP 路径穿越条目: {name}"));
            continue;
        }
        if f.size() > MAX_PART_BYTES {
            errors.push(format!("{name}: 单部件体积超限"));
            continue;
        }
        total_bytes = total_bytes.saturating_add(f.size());
        if total_bytes > MAX_TOTAL_BYTES {
            errors.push("PPTX 解压总体积超限".to_owned());
            break;
        }
        if entries.contains_key(&name) {
            errors.push(format!("存在重复 ZIP 条目: {name}"));
            continue;
        }
        let mut data = Vec::with_capacity(f.size().min(1024 * 1024) as usize);
        if let Err(e) = f.take(MAX_PART_BYTES + 1).read_to_end(&mut data) {
            errors.push(format!("解压 {name} 失败: {e}"));
            continue;
        }
        if name.ends_with(".xml") || name.ends_with(".rels") {
            if let Err(e) = check_xml_well_formed(&name, &data) {
                errors.push(e);
            }
        }
        entries.insert(name, data);
    }

    for required in [
        "[Content_Types].xml",
        "_rels/.rels",
        "ppt/presentation.xml",
        "ppt/_rels/presentation.xml.rels",
    ] {
        if !entries.contains_key(required) {
            errors.push(format!("缺少必备核心部件: {required}"));
        }
    }

    if !errors.is_empty() {
        return PptxValidationReport {
            ok: false,
            errors,
            slide_count: 0,
        };
    }

    // 校验 presentation.xml 的 sldIdLst 与 presentation.xml.rels 闭环
    let pres_rels = match parse_rels(
        "ppt/_rels/presentation.xml.rels",
        &entries["ppt/_rels/presentation.xml.rels"],
    ) {
        Ok(m) => m,
        Err(e) => {
            return PptxValidationReport {
                ok: false,
                errors: vec![e],
                slide_count: 0,
            };
        }
    };
    let sld_rids = extract_r_ids(&entries["ppt/presentation.xml"], Some(b"sldId"));
    if sld_rids.is_empty() {
        errors.push("ppt/presentation.xml 中 p:sldIdLst 为空（至少需 1 页）".to_owned());
    }
    {
        let mut seen = BTreeSet::new();
        for id in extract_sld_ids(&entries["ppt/presentation.xml"]) {
            if !seen.insert(id) {
                errors.push(format!("ppt/presentation.xml 中 p:sldId/@id 重复: {id}"));
            }
        }
    }

    // presentation.xml.rels 的每个内部关系都必须指向真实部件：
    // 删除页后若只摘掉 p:sldId 而保留关系，会留下悬空目标（B2）。
    for (rid, (target, is_external)) in &pres_rels {
        if *is_external {
            continue;
        }
        match resolve_rel_target("ppt/presentation.xml", target) {
            Ok(part) => {
                if !entries.contains_key(&part) {
                    errors.push(format!(
                        "presentation.xml.rels 悬空关系 {rid} -> {part}"
                    ));
                }
            }
            Err(e) => errors.push(format!("presentation.xml.rels {rid} 目标非法: {e}")),
        }
    }

    let mut slide_parts = Vec::new();
    for rid in &sld_rids {
        match pres_rels.get(rid) {
            Some((target, false)) => match resolve_rel_target("ppt/presentation.xml", target) {
                Ok(part) => {
                    if !entries.contains_key(&part) {
                        errors.push(format!("sldId {rid} 指向的页部件不存在: {part}"));
                    } else {
                        slide_parts.push(part);
                    }
                }
                Err(e) => errors.push(e),
            },
            _ => errors.push(format!("presentation.xml.rels 缺少有效内部关系: {rid}")),
        }
    }

    // 校验每页的 r:id / r:embed 关系闭环（防悬空媒体/图表/版式）
    for slide_part in &slide_parts {
        let rp = rels_path_for(slide_part);
        let Some(rel_bytes) = entries.get(&rp) else {
            errors.push(format!("{slide_part} 缺少关系文件: {rp}"));
            continue;
        };
        let rel_map = match parse_rels(&rp, rel_bytes) {
            Ok(m) => m,
            Err(e) => {
                errors.push(e);
                continue;
            }
        };
        if let Err(e) = check_slide_structure_limits(slide_part, &entries[slide_part]) {
            errors.push(e);
        }
        for rid in extract_r_ids(&entries[slide_part], None) {
            match rel_map.get(&rid) {
                Some((_, true)) => {} // External hyperlink allowed
                Some((target, false)) => match resolve_rel_target(slide_part, target) {
                    Ok(dst) => {
                        if !entries.contains_key(&dst) {
                            errors.push(format!("{slide_part} 悬空关系 {rid} -> {dst}"));
                        }
                    }
                    Err(e) => errors.push(e),
                },
                None => errors.push(format!("{slide_part} 引用了未定义关系 {rid}")),
            }
        }
    }

    // 关系闭包：slide → slideLayout → slideMaster → theme，以及 notesSlide → notesMaster。
    // 只校验已存在部件的内部关系目标，防止复制/导入后留下悬空版式或主题。
    {
        let mut queue: Vec<(String, usize)> = slide_parts
            .iter()
            .cloned()
            .map(|part| (part, 3usize))
            .collect();
        for (target, is_external) in pres_rels.values() {
            if *is_external {
                continue;
            }
            if let Ok(part) = resolve_rel_target("ppt/presentation.xml", target) {
                if !entries.contains_key(&part) {
                    errors.push(format!("presentation.xml.rels 关系闭包目标缺失: {part}"));
                } else {
                    queue.push((part, 3));
                }
            }
        }
        while let Some((part, depth)) = queue.pop() {
            if depth == 0 || !entries.contains_key(&part) {
                continue;
            }
            let rp = rels_path_for(&part);
            let Some(rel_bytes) = entries.get(&rp) else {
                continue;
            };
            let rel_map = match parse_rels(&rp, rel_bytes) {
                Ok(m) => m,
                Err(e) => {
                    errors.push(e);
                    continue;
                }
            };
            for (rid, (target, is_external)) in rel_map {
                if is_external {
                    continue;
                }
                match resolve_rel_target(&part, &target) {
                    Ok(dst) => {
                        if !entries.contains_key(&dst) {
                            errors.push(format!("{part} 关系闭包悬空 {rid} -> {dst}"));
                        } else if depth > 1 {
                            queue.push((dst, depth - 1));
                        }
                    }
                    Err(e) => errors.push(format!("{part} 关系闭包 {rid} 目标非法: {e}")),
                }
            }
        }
    }

    // 校验 [Content_Types].xml 覆盖 slide 与 media 扩展名
    let ct_text = String::from_utf8_lossy(&entries["[Content_Types].xml"]);
    for slide_part in &slide_parts {
        let needle = format!("PartName=\"/{slide_part}\"");
        if !ct_text.contains(&needle) {
            errors.push(format!("[Content_Types].xml 缺少 Override: /{slide_part}"));
        }
    }
    let mut media_exts = BTreeSet::new();
    for name in entries.keys() {
        if name.starts_with("ppt/media/") {
            if let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str()) {
                media_exts.insert(ext.to_ascii_lowercase());
            }
        }
    }
    for ext in media_exts {
        let lower_ct = ct_text.to_ascii_lowercase();
        if !lower_ct.contains(&format!("extension=\"{ext}\"")) {
            errors.push(format!("[Content_Types].xml 缺少媒体扩展名 Default: {ext}"));
        }
    }

    PptxValidationReport {
        ok: errors.is_empty(),
        errors,
        slide_count: slide_parts.len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::pptx_session::create_blank_pptx_bytes;
    use std::io::Write;
    use zip::{write::FileOptions, ZipWriter};

    #[test]
    fn valid_blank_pptx_passes_hard_validator() {
        let bytes = create_blank_pptx_bytes().expect("blank pptx");
        let report = validate_pptx_bytes(&bytes);
        assert!(report.ok, "unexpected errors: {:?}", report.errors);
        assert_eq!(report.slide_count, 1);
    }

    #[test]
    fn rejects_non_zip_and_missing_core_parts() {
        assert!(!validate_pptx_bytes(b"not-a-zip").ok);

        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        out.start_file("[Content_Types].xml", FileOptions::default())
            .unwrap();
        out.write_all(b"<Types/>").unwrap();
        let bytes = out.finish().unwrap().into_inner();
        let report = validate_pptx_bytes(&bytes);
        assert!(!report.ok);
        assert!(report
            .errors
            .iter()
            .any(|e| e.contains("ppt/presentation.xml")));
    }

    #[test]
    fn rejects_dangling_media_embed_relationship() {
        let orig = create_blank_pptx_bytes().unwrap();
        let mut archive = ZipArchive::new(Cursor::new(orig)).unwrap();
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..archive.len() {
            let mut f = archive.by_index(i).unwrap();
            let name = f.name().to_owned();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            if name == "ppt/slides/slide1.xml" {
                let s = String::from_utf8(data).unwrap().replace(
                    "</p:spTree>",
                    "<p:pic><p:blipFill><a:blip r:embed=\"rId99\"/></p:blipFill></p:pic></p:spTree>",
                );
                data = s.into_bytes();
            }
            out.start_file(name, FileOptions::default()).unwrap();
            out.write_all(&data).unwrap();
        }
        let broken = out.finish().unwrap().into_inner();
        let report = validate_pptx_bytes(&broken);
        assert!(!report.ok);
        assert!(report.errors.iter().any(|e| e.contains("rId99")));
    }

    #[test]
    fn rejects_dangling_presentation_relationship() {
        let orig = create_blank_pptx_bytes().unwrap();
        let mut archive = ZipArchive::new(Cursor::new(orig)).unwrap();
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..archive.len() {
            let mut f = archive.by_index(i).unwrap();
            let name = f.name().to_owned();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            if name == "ppt/_rels/presentation.xml.rels" {
                let s = String::from_utf8(data)
                    .unwrap()
                    .replace(
                        "</Relationships>",
                        "<Relationship Id=\"rId99\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide99.xml\"/></Relationships>",
                    );
                data = s.into_bytes();
            }
            out.start_file(name, FileOptions::default()).unwrap();
            out.write_all(&data).unwrap();
        }
        let broken = out.finish().unwrap().into_inner();
        let report = validate_pptx_bytes(&broken);
        assert!(!report.ok, "dangling presentation relationship must fail");
        assert!(
            report.errors.iter().any(|e| e.contains("rId99")),
            "unexpected errors: {:?}",
            report.errors
        );
    }

    #[test]
    fn rejects_excessive_group_nesting_depth() {
        let orig = create_blank_pptx_bytes().unwrap();
        let mut archive = ZipArchive::new(Cursor::new(orig)).unwrap();
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        let deep_open = "<p:grpSp>".repeat(MAX_GROUP_DEPTH + 1);
        let deep_close = "</p:grpSp>".repeat(MAX_GROUP_DEPTH + 1);
        let bomb = format!("{deep_open}{deep_close}</p:spTree>");
        for i in 0..archive.len() {
            let mut f = archive.by_index(i).unwrap();
            let name = f.name().to_owned();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            if name == "ppt/slides/slide1.xml" {
                let s = String::from_utf8(data).unwrap().replace("</p:spTree>", &bomb);
                data = s.into_bytes();
            }
            out.start_file(name, FileOptions::default()).unwrap();
            out.write_all(&data).unwrap();
        }
        let broken = out.finish().unwrap().into_inner();
        let report = validate_pptx_bytes(&broken);
        assert!(!report.ok);
        assert!(report.errors.iter().any(|e| e.contains("组合形状嵌套超过")));
    }
}
