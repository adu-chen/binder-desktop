//! DOC-CONVERT · 空白 OOXML 模板与包生成。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::convert_fail;
use super::PageSetupMeta;
use crate::ipc::IpcError;
use std::io::Cursor;
use zip::write::FileOptions;
use zip::CompressionMethod;
use zip::ZipWriter;

use std::io::Write;
pub(super) const BLANK_CONTENT_TYPES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>"#;

pub(super) const BLANK_ROOT_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>"#;

pub(super) const BLANK_DOC_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>"#;

pub(super) const BLANK_CORE_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title></dc:title>
  <dc:creator>Binder</dc:creator>
</cp:coreProperties>"#;

pub(super) const BLANK_APP_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Binder</Application>
</Properties>"#;

pub(super) const BLANK_STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="336" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="240" w:after="120"/><w:jc w:val="center"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light" w:eastAsia="宋体"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:after="160"/><w:jc w:val="center"/></w:pPr>
    <w:rPr><w:i/><w:color w:val="595959"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading5">
    <w:name w:val="heading 5"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:outlineLvl w:val="4"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading6">
    <w:name w:val="heading 6"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:outlineLvl w:val="5"/></w:pPr>
    <w:rPr><w:b/><w:i/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:ind w:left="720"/></w:pPr>
    <w:rPr><w:i/><w:color w:val="595959"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:ind w:left="720"/></w:pPr>
  </w:style>
  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="VerbatimChar">
    <w:name w:val="Verbatim Char"/>
    <w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOCHeading">
    <w:name w:val="TOC Heading"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="1E293B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC1">
    <w:name w:val="toc 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="60"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC2">
    <w:name w:val="toc 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="360"/><w:spacing w:after="40"/></w:pPr>
    <w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC3">
    <w:name w:val="toc 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="720"/><w:spacing w:after="40"/></w:pPr>
    <w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Header">
    <w:name w:val="header"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="64748B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Footer">
    <w:name w:val="footer"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="64748B"/></w:rPr>
  </w:style>
</w:styles>"#;

pub(super) const BLANK_NUMBERING_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2160" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%3."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2160" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>"#;

const BLANK_DOCUMENT_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p></w:p>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>"#;

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-192
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=blankOoxmlTemplates | out=blankDocxBytes | consumer=edit_chain::build_blank_docx_bytes
 */
/// 生成合规空白 `.docx` 二进制字节（零外部进程依赖）。
pub fn build_blank_docx_bytes() -> Result<Vec<u8>, IpcError> {
    build_docx_with_document(BLANK_DOCUMENT_XML)
}

/// 以给定 `word/document.xml` 组装完整 DOCX 包（其余部件复用空白模板）。
fn build_docx_with_document(document_xml: &str) -> Result<Vec<u8>, IpcError> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        let options = FileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, content) in [
            ("[Content_Types].xml", BLANK_CONTENT_TYPES_XML),
            ("_rels/.rels", BLANK_ROOT_RELS_XML),
            ("docProps/core.xml", BLANK_CORE_XML),
            ("docProps/app.xml", BLANK_APP_XML),
            ("word/_rels/document.xml.rels", BLANK_DOC_RELS_XML),
            ("word/styles.xml", BLANK_STYLES_XML),
            ("word/numbering.xml", BLANK_NUMBERING_XML),
            ("word/document.xml", document_xml),
        ] {
            zip.start_file(name, options)
                .map_err(|e| convert_fail(format!("构建空白 docx {name} 失败: {e}")))?;
            zip.write_all(content.as_bytes())
                .map_err(|e| convert_fail(format!("写入空白 docx {name} 失败: {e}")))?;
        }
        zip.finish()
            .map_err(|e| convert_fail(format!("完成空白 docx 失败: {e}")))?;
    }
    Ok(buf.into_inner())
}

/// `word/document.xml` 头部（命名空间与空白模板一致）。
const DOCUMENT_OPEN: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
"#;

/// 页面设置 → `<w:sectPr>`（纯数值映射，零 HTML）。
fn sect_pr_xml(page_setup: Option<&PageSetupMeta>) -> String {
    use super::sections::{mm_to_twips, paper_size_portrait_twips};
    let (mut width, mut height) = page_setup
        .map(|setup| paper_size_portrait_twips(&setup.paper_size))
        .unwrap_or((11906, 16838));
    let landscape = page_setup
        .map(|setup| setup.orientation.eq_ignore_ascii_case("landscape"))
        .unwrap_or(false);
    if (landscape && width < height) || (!landscape && width > height) {
        std::mem::swap(&mut width, &mut height);
    }
    let orientation = if landscape {
        " w:orient=\"landscape\""
    } else {
        ""
    };
    let (top, right, bottom, left) = page_setup
        .map(|setup| {
            (
                mm_to_twips(setup.margin_top_mm),
                mm_to_twips(setup.margin_right_mm),
                mm_to_twips(setup.margin_bottom_mm),
                mm_to_twips(setup.margin_left_mm),
            )
        })
        .unwrap_or((1440, 1440, 1440, 1440));
    format!(
        "    <w:sectPr><w:pgSz w:w=\"{width}\" w:h=\"{height}\"{orientation}/><w:pgMar w:top=\"{top}\" w:right=\"{right}\" w:bottom=\"{bottom}\" w:left=\"{left}\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/></w:sectPr>\n"
    )
}

/// 由段落纯文本直接生成 `word/document.xml`（不解析 HTML）。
fn document_xml(paragraphs: &[&str], page_setup: Option<&PageSetupMeta>) -> String {
    let mut body = String::new();
    if paragraphs.is_empty() {
        body.push_str("    <w:p></w:p>\n");
    } else {
        for text in paragraphs {
            body.push_str(&format!(
                "    <w:p><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>\n",
                super::xml::escape_xml_text(text)
            ));
        }
    }
    format!(
        "{DOCUMENT_OPEN}{body}{}  </w:body>\n</w:document>",
        sect_pr_xml(page_setup)
    )
}

/// 所有原生构造的 DOCX 字节必须通过 OOXML 硬门禁。
fn validate_created_docx(bytes: Vec<u8>) -> Result<Vec<u8>, IpcError> {
    let report = super::ooxml_validator::validate_docx_bytes(&bytes);
    if !report.ok {
        return Err(IpcError::new(
            "DOC_OOXML_VALIDATION_FAILED",
            &format!("原生 DOCX 构造未通过硬门禁: {}", report.errors.join("; ")),
            false,
            false,
        ));
    }
    Ok(bytes)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-326
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=optionalPageSetup | out=validatedBlankDocxBytes | does_not=parseHtml
 */
/// DOCX 2.0 原生空文档构造：零 HTML 中间态，可直接替换 `html_to_docx("<p></p>")`。
pub fn create_blank_docx_bytes(page_setup: Option<&PageSetupMeta>) -> Result<Vec<u8>, IpcError> {
    let bytes = build_docx_with_document(&document_xml(&[], page_setup))?;
    validate_created_docx(bytes)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-327
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=plainTextParagraphsAndOptionalPageSetup | out=validatedStructuredDocxBytes | does_not=parseHtml
 */
/// DOCX 2.0 原生结构化构造：每个元素一个普通段落（纯文本，零 HTML 解析）。
pub fn create_structured_docx_bytes(
    paragraphs: &[&str],
    page_setup: Option<&PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    let bytes = build_docx_with_document(&document_xml(paragraphs, page_setup))?;
    validate_created_docx(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn read_part(bytes: &[u8], name: &str) -> String {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).unwrap();
        let mut file = archive.by_name(name).unwrap();
        let mut out = String::new();
        file.read_to_string(&mut out).unwrap();
        out
    }

    fn assert_valid(bytes: &[u8]) {
        let report = crate::doc::native_docx::validate_docx_bytes(bytes);
        assert!(report.ok, "{:?}", report.errors);
    }

    #[test]
    fn create_blank_docx_bytes_passes_ooxml_gate() {
        let bytes = create_blank_docx_bytes(None).unwrap();
        assert_valid(&bytes);
        let document = read_part(&bytes, "word/document.xml");
        assert!(document.contains("<w:sectPr>"));
        assert!(document.contains("w:w=\"11906\""));
        assert!(document.contains("w:h=\"16838\""));
    }

    #[test]
    fn create_structured_docx_bytes_writes_plain_paragraphs_and_escapes_text() {
        let bytes = create_structured_docx_bytes(&["第一段", "a & b < c"], None).unwrap();
        assert_valid(&bytes);
        let document = read_part(&bytes, "word/document.xml");
        assert!(document.contains("第一段"));
        assert!(document.contains("a &amp; b &lt; c"));
        assert!(!document.contains("<p>"));
        assert_eq!(document.matches("<w:p>").count(), 2);
    }

    #[test]
    fn create_blank_docx_bytes_applies_page_setup() {
        let setup = PageSetupMeta {
            paper_size: "Letter".to_string(),
            orientation: "landscape".to_string(),
            margin_top_mm: 12.7,
            ..Default::default()
        };
        let bytes = create_blank_docx_bytes(Some(&setup)).unwrap();
        assert_valid(&bytes);
        let document = read_part(&bytes, "word/document.xml");
        assert!(document.contains("w:w=\"15840\""), "{document}");
        assert!(document.contains("w:h=\"12240\""), "{document}");
        assert!(document.contains("w:orient=\"landscape\""), "{document}");
        assert!(document.contains("w:top=\"720\""), "{document}");
    }
}
