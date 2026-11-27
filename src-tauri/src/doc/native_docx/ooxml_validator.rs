//! DOC-CONVERT · 纯 Rust OOXML 结构、关系与顺序校验器（W1a）。
//!
//! 校验生成的 `.docx` 字节流是否满足最小可打开与关系闭环契约：
//! 1. 合法 ZIP 归档且无重复条目名；
//! 2. 必备核心部件存在（`[Content_Types].xml`、`_rels/.rels`、`word/document.xml`）；
//! 3. 全部 `.xml` / `.rels` 部件均通过 `quick_xml` 良构性校验；
//! 4. `[Content_Types].xml` 覆盖关键部件与媒体扩展名；
//! 5. `_rels/.rels` 与 `word/_rels/*.rels` 内无重复 `Id` 且所有内部关系目标存在；
//! 6. `word/document.xml` 引用的 `r:embed` / `r:id` / `r:link` 均存在于 `word/_rels/document.xml.rels`；
//! 7. `word/settings.xml` 与 `<w:sectPr>` 子元素符合 ECMA-376 `xsd:sequence` 顺序。

use super::xml::{direct_child_elements, xml_attr};
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read};
use zip::ZipArchive;

/// ECMA-376 CT_Settings 常见子元素法定顺序（用于防 Word 打开修复提示）。
pub(super) const SETTINGS_CHILD_ORDER: &[&str] = &[
    "writeProtection",
    "view",
    "zoom",
    "removePersonalInformation",
    "removeDateAndTime",
    "doNotDisplayPageBoundaries",
    "displayBackgroundShape",
    "printPostScriptOverText",
    "printFractionalCharacterWidth",
    "printFormsData",
    "embedTrueTypeFonts",
    "embedSystemFonts",
    "saveSubsetFonts",
    "saveFormsData",
    "mirrorMargins",
    "alignBordersAndEdges",
    "bordersDoNotSurroundHeader",
    "bordersDoNotSurroundFooter",
    "gutterAtTop",
    "hideSpellingErrors",
    "hideGrammaticalErrors",
    "activeWritingStyle",
    "proofState",
    "formsDesign",
    "attachedTemplate",
    "linkStyles",
    "stylePaneFormatFilter",
    "stylePaneSortMethod",
    "documentType",
    "mailMerge",
    "revisionView",
    "trackRevisions",
    "doNotTrackMoves",
    "doNotTrackFormatting",
    "documentProtection",
    "autoFormatOverride",
    "styleLockTheme",
    "styleLockQFSet",
    "defaultTabStop",
    "autoHyphenation",
    "consecutiveHyphenLimit",
    "hyphenationZone",
    "doNotHyphenateCaps",
    "showEnvelope",
    "summaryLength",
    "clickAndTypeStyle",
    "defaultTableStyle",
    "evenAndOddHeaders",
    "bookFoldRevPrinting",
    "bookFoldPrinting",
    "bookFoldPrintingSheets",
    "drawingGridHorizontalSpacing",
    "drawingGridVerticalSpacing",
    "displayHorizontalDrawingGridEvery",
    "displayVerticalDrawingGridEvery",
    "doNotUseMarginsForDrawingGridOrigin",
    "drawingGridHorizontalOrigin",
    "drawingGridVerticalOrigin",
    "doNotShadeFormData",
    "noPunctuationKerning",
    "characterSpacingControl",
    "printTwoOnOne",
    "strictFirstAndLastChars",
    "noLineBreaksAfter",
    "noLineBreaksBefore",
    "savePreviewPicture",
    "doNotValidateAgainstSchema",
    "saveInvalidXml",
    "ignoreMixedContent",
    "alwaysShowPlaceholderText",
    "doNotDemarcateInvalidXml",
    "saveXmlDataOnly",
    "useXSLTWhenSaving",
    "saveThroughXslt",
    "showXMLTags",
    "alwaysMergeEmptyNamespace",
    "updateFields",
    "hdrShapeDefaults",
    "footnotePr",
    "endnotePr",
    "compat",
    "docVars",
    "rsids",
    "mathPr",
    "attachedSchema",
    "themeFontLang",
    "clrSchemeMapping",
    "doNotIncludeSubdocsInStats",
    "doNotAutoCompressPictures",
    "forceUpgrade",
    "captions",
    "readModeInkLockDown",
    "smartTagType",
    "schemaLibrary",
    "shapeDefaults",
    "doNotEmbedSmartTags",
    "decimalSymbol",
    "listSeparator",
];

/// ECMA-376 CT_SectPr 核心子元素法定顺序。
const SECT_PR_CHILD_ORDER: &[&str] = &[
    "headerReference",
    "footerReference",
    "footnotePr",
    "endnotePr",
    "type",
    "pgSz",
    "pgMar",
    "paperSrc",
    "pgBorders",
    "lnNumType",
    "pgNumType",
    "cols",
    "formProt",
    "vAlign",
    "noEndnote",
    "titlePg",
    "textDirection",
    "bidi",
    "rtlGutter",
    "docGrid",
    "printerSettings",
    "sectPrChange",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OoxmlValidationReport {
    pub(crate) ok: bool,
    pub(crate) errors: Vec<String>,
}

impl OoxmlValidationReport {
    fn from_errors(errors: Vec<String>) -> Self {
        Self {
            ok: errors.is_empty(),
            errors,
        }
    }
}

fn local_name(tag: &str) -> &str {
    tag.rsplit_once(':').map_or(tag, |(_, local)| local)
}

fn check_xml_well_formed(part_name: &str, xml: &str, errors: &mut Vec<String>) {
    let mut reader = Reader::from_str(xml);
    reader.check_end_names(true);
    let mut buf = Vec::new();
    let mut depth = 0usize;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(_)) => depth += 1,
            Ok(Event::End(_)) => {
                if depth == 0 {
                    errors.push(format!("{part_name}: 多余的闭合标签"));
                    return;
                }
                depth -= 1;
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => {
                errors.push(format!(
                    "{part_name}: XML 语法错误 (pos={}): {e}",
                    reader.buffer_position()
                ));
                return;
            }
        }
        buf.clear();
    }
    if depth != 0 {
        errors.push(format!("{part_name}: 存在 {depth} 个未闭合标签"));
    }
}

fn check_child_sequence(
    part_name: &str,
    container_label: &str,
    inner_xml: &str,
    order: &[&str],
    errors: &mut Vec<String>,
) {
    let mut last_idx: Option<(usize, String)> = None;
    for child in direct_child_elements(inner_xml) {
        let local = local_name(&child.name);
        if let Some(pos) = order.iter().position(|&item| item == local) {
            if let Some((prev_pos, prev_name)) = &last_idx {
                if pos < *prev_pos {
                    errors.push(format!(
                        "{part_name} ({container_label}): 子元素顺序违反 xsd:sequence: <{local}> 不应出现在 <{prev_name}> 之后"
                    ));
                }
            }
            last_idx = Some((pos, local.to_string()));
        }
    }
}

fn resolve_rel_target(rels_path: &str, target: &str) -> String {
    if let Some(stripped) = target.strip_prefix('/') {
        return stripped.to_string();
    }
    // `_rels/.rels` -> base ""
    // `word/_rels/document.xml.rels` -> base "word/"
    let base_dir = if let Some(idx) = rels_path.find("_rels/") {
        &rels_path[..idx]
    } else {
        ""
    };
    let combined = format!("{base_dir}{target}");
    let mut stack: Vec<&str> = Vec::new();
    for seg in combined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                stack.pop();
            }
            other => stack.push(other),
        }
    }
    stack.join("/")
}

fn parse_rels_entries(rels_xml: &str) -> Vec<(String, String, bool)> {
    let mut out = Vec::new();
    let Some(root) = direct_child_elements(rels_xml)
        .into_iter()
        .find(|el| local_name(&el.name) == "Relationships")
    else {
        return out;
    };
    let inner = root.inner_xml(rels_xml);
    for rel in direct_child_elements(inner) {
        if local_name(&rel.name) != "Relationship" {
            continue;
        }
        let tag = rel.open_tag(inner);
        let id = xml_attr(tag, "Id").unwrap_or_default();
        let target = xml_attr(tag, "Target").unwrap_or_default();
        let external = xml_attr(tag, "TargetMode")
            .map(|v| v.eq_ignore_ascii_case("External"))
            .unwrap_or(false);
        out.push((id, target, external));
    }
    out
}

fn collect_document_rel_ids(doc_xml: &str) -> Vec<(String, String)> {
    let mut ids = Vec::new();
    let mut reader = Reader::from_str(doc_xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let tag_name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                let local = local_name(&tag_name);
                if matches!(
                    local,
                    "blip"
                        | "headerReference"
                        | "footerReference"
                        | "hyperlink"
                        | "chart"
                        | "imagedata"
                ) {
                    for attr in e.attributes().flatten() {
                        let key = String::from_utf8_lossy(attr.key.as_ref()).to_string();
                        if matches!(key.as_str(), "r:embed" | "r:id" | "r:link") {
                            if let Ok(val) = attr.unescape_value() {
                                let v = val.trim().to_string();
                                if !v.is_empty() {
                                    ids.push((local.to_string(), v));
                                }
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

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-210
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=docxArchiveBytes | out=OoxmlValidationReport | does_not=mutate_docx_bytes
 */
pub(crate) fn validate_docx_bytes(bytes: &[u8]) -> OoxmlValidationReport {
    let mut errors = Vec::new();
    let mut archive = match ZipArchive::new(Cursor::new(bytes)) {
        Ok(a) => a,
        Err(e) => {
            errors.push(format!("无效 ZIP 归档: {e}"));
            return OoxmlValidationReport::from_errors(errors);
        }
    };

    let mut parts: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for i in 0..archive.len() {
        let mut entry = match archive.by_index(i) {
            Ok(e) => e,
            Err(e) => {
                errors.push(format!("读取 ZIP 条目 #{i} 失败: {e}"));
                continue;
            }
        };
        let name = entry.name().to_string();
        if name.ends_with('/') {
            continue;
        }
        let mut buf = Vec::new();
        if let Err(e) = entry.read_to_end(&mut buf) {
            errors.push(format!("解压 {name} 失败: {e}"));
            continue;
        }
        if parts.insert(name.clone(), buf).is_some() {
            errors.push(format!("ZIP 存在重复条目: {name}"));
        }
    }

    for required in ["[Content_Types].xml", "_rels/.rels", "word/document.xml"] {
        if !parts.contains_key(required) {
            errors.push(format!("缺少核心部件: {required}"));
        }
    }

    // 1. XML 良构性检查
    let mut xml_texts: BTreeMap<String, String> = BTreeMap::new();
    for (name, data) in &parts {
        if name.ends_with(".xml") || name.ends_with(".rels") {
            match std::str::from_utf8(data) {
                Ok(text) => {
                    check_xml_well_formed(name, text, &mut errors);
                    xml_texts.insert(name.clone(), text.to_string());
                }
                Err(e) => errors.push(format!("{name}: 非合法 UTF-8: {e}")),
            }
        }
    }

    // 2. [Content_Types].xml 覆盖检查
    if let Some(ct_xml) = xml_texts.get("[Content_Types].xml") {
        let mut default_exts: BTreeSet<String> = BTreeSet::new();
        let mut overrides: BTreeSet<String> = BTreeSet::new();
        if let Some(root) = direct_child_elements(ct_xml)
            .into_iter()
            .find(|el| local_name(&el.name) == "Types")
        {
            let ct_inner = root.inner_xml(ct_xml);
            for child in direct_child_elements(ct_inner) {
                let tag = child.open_tag(ct_inner);
                match local_name(&child.name) {
                    "Default" => {
                        if let Some(ext) = xml_attr(tag, "Extension") {
                            default_exts.insert(ext.to_ascii_lowercase());
                        }
                    }
                    "Override" => {
                        if let Some(part) = xml_attr(tag, "PartName") {
                            overrides.insert(part.trim_start_matches('/').to_string());
                        }
                    }
                    _ => {}
                }
            }
        }
        if !overrides.contains("word/document.xml") {
            errors.push("[Content_Types].xml: 缺少 /word/document.xml Override".to_string());
        }
        for name in parts.keys() {
            if name == "[Content_Types].xml" {
                continue;
            }
            if overrides.contains(name) {
                continue;
            }
            let ext = name
                .rsplit_once('.')
                .map(|(_, e)| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !ext.is_empty() && !default_exts.contains(&ext) {
                errors.push(format!(
                    "[Content_Types].xml: 部件 {name} 缺少扩展名 .{ext} 的 Default 或 Override 声明"
                ));
            }
        }
    }

    // 3. 关系闭环检查
    let mut doc_rel_ids: BTreeSet<String> = BTreeSet::new();
    for (name, text) in &xml_texts {
        if !name.ends_with(".rels") {
            continue;
        }
        let mut seen_ids: BTreeSet<String> = BTreeSet::new();
        for (id, target, external) in parse_rels_entries(text) {
            if id.is_empty() {
                errors.push(format!("{name}: 存在空 Relationship Id"));
                continue;
            }
            if !seen_ids.insert(id.clone()) {
                errors.push(format!("{name}: 重复 Relationship Id={id}"));
            }
            if name == "word/_rels/document.xml.rels" {
                doc_rel_ids.insert(id.clone());
            }
            if !external && !target.is_empty() {
                let resolved = resolve_rel_target(name, &target);
                if !parts.contains_key(&resolved) {
                    errors.push(format!(
                        "{name}: 关系 {id} 指向不存在的内部部件 {resolved} (Target={target})"
                    ));
                }
            }
        }
    }

    // 4. word/document.xml 中 rId 引用检查与 sectPr 顺序检查
    if let Some(doc_xml) = xml_texts.get("word/document.xml") {
        if xml_texts.contains_key("word/_rels/document.xml.rels") {
            for (tag, rid) in collect_document_rel_ids(doc_xml) {
                if !doc_rel_ids.contains(&rid) {
                    errors.push(format!(
                        "word/document.xml: <{tag}> 引用了未在 document.xml.rels 中声明的悬空关系 {rid}"
                    ));
                }
            }
        }
        if let Some(doc_root) = direct_child_elements(doc_xml)
            .into_iter()
            .find(|el| local_name(&el.name) == "document")
        {
            let doc_inner = doc_root.inner_xml(doc_xml);
            if let Some(body) = direct_child_elements(doc_inner)
                .into_iter()
                .find(|el| local_name(&el.name) == "body")
            {
                let body_inner = body.inner_xml(doc_inner);
                for el in direct_child_elements(body_inner) {
                    if local_name(&el.name) == "sectPr" {
                        check_child_sequence(
                            "word/document.xml",
                            "w:body/w:sectPr",
                            el.inner_xml(body_inner),
                            SECT_PR_CHILD_ORDER,
                            &mut errors,
                        );
                    }
                }
            }
        }
    }

    // 5. word/settings.xml xsd:sequence 顺序检查
    if let Some(settings_xml) = xml_texts.get("word/settings.xml") {
        if let Some(root) = direct_child_elements(settings_xml)
            .into_iter()
            .find(|el| local_name(&el.name) == "settings")
        {
            check_child_sequence(
                "word/settings.xml",
                "w:settings",
                root.inner_xml(settings_xml),
                SETTINGS_CHILD_ORDER,
                &mut errors,
            );
        }
    }

    OoxmlValidationReport::from_errors(errors)
}

#[cfg(test)]
mod anchor_validation_tests {
    use super::*;
    use std::io::Write;

    // covers: BR-DOC-DATA-002
    #[test]
    fn validates_docx_with_w14_para_id_and_binder_anchors_custom_xml() {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cursor);
            let opts = zip::write::FileOptions::default();
            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/customXml/binder-anchors.xml" ContentType="application/xml"/></Types>"#,
            )
            .unwrap();
            zip.start_file("_rels/.rels", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
            )
            .unwrap();
            zip.start_file("word/_rels/document.xml.rels", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/binder-anchors.xml"/></Relationships>"#,
            )
            .unwrap();
            zip.start_file("word/document.xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body><w:p w14:paraId="1A2B3C4D"><w:r><w:t>Hello</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>"#,
            )
            .unwrap();
            zip.start_file("customXml/binder-anchors.xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><binderAnchors version="1"><anchor docxIndex="1" kind="table" blockId="b_x_99887766" fingerprint="table:AABBCCDD"/></binderAnchors>"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        let report = validate_docx_bytes(&cursor.into_inner());
        assert!(report.ok, "OOXML validation errors: {:?}", report.errors);
    }
}
