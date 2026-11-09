//! 原生 OOXML (`.docx` / `BDocx`) 创建、解析与块级手术式 Patch 保存引擎。
//!
//! 设计目标（DOCX-NATIVE-ENGINE-01）：
//! 1. 彻底替代 BDocx 创建与编辑主链（含手动编辑与 Agent 编辑）对外部 Pandoc 子进程与 `BINDER_*` 文本走私标记的依赖；
//! 2. 打开侧（`docx_to_edit_html`）：直接解析 `.docx` ZIP 包（`word/document.xml`、`word/styles.xml`、`word/numbering.xml`、
//!    `word/_rels/document.xml.rels`、`word/media/*`），将顶层块映射为带 `data-docx-index` 与稳定 `data-block-id` 的编辑器 HTML；
//! 3. 保存侧（`patch_docx_with_html` / `html_to_docx`）：
//!    - 当存在原 `.docx` 基线字节（`base_docx`）时，执行**块级手术式 Patch（Surgical Block Patch）**：
//!      未修改的顶层块直接复用原 `word/document.xml` 中的原始 XML 字节切片，并完整保留原 ZIP 包中的页眉页脚、节属性、
//!      样式表、主题、脚注尾注、批注、图表、SmartArt、OMML 公式与未改动复杂表格；
//!    - 仅对被修改或新增的块生成标准 OOXML `<w:p>` / `<w:tbl>` / `<w:drawing>`，按需增量写入新增媒体与关系；
//!    - 当全文块均未发生语义修改时，直接返回原 `base_docx` 字节（100% 字节级恒等）。

use crate::doc::block_backfill;
use crate::doc::docx_cell_shading::CellShadingRecovery;
use crate::doc::docx_color::ColorRecovery;
use crate::doc::docx_image_layout;
use crate::doc::edit_chain::EditHtml;
use crate::doc::image_media::{self, ImageRecovery};
use crate::doc::style_subset;
use crate::ipc::IpcError;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;
use zip::write::FileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_WP: &str = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const REL_TYPE_IMAGE: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const REL_TYPE_HYPERLINK: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const REL_TYPE_NUMBERING: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";

fn convert_fail(msg: impl Into<String>) -> IpcError {
    IpcError::new("DOC_CONVERT_FAILED", &msg.into(), true, false)
}

// ============================================================================
// 1. 空白合规 OOXML 模板生成（用于新建 BDocx 与无基线 HTML -> DOCX）
// ============================================================================

const BLANK_CONTENT_TYPES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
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

const BLANK_ROOT_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>"#;

const BLANK_DOC_RELS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>"#;

const BLANK_CORE_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title></dc:title>
  <dc:creator>Binder</dc:creator>
</cp:coreProperties>"#;

const BLANK_APP_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Binder</Application>
</Properties>"#;

const BLANK_STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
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
        <w:spacing w:after="160" w:line="259" w:lineRule="auto"/>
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
    <w:rPr><w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light" w:eastAsia="等线 Light"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr>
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
</w:styles>"#;

const BLANK_NUMBERING_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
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
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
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
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-017
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=void | out=validBlankDocxBytes(zeroSubprocessStandardOOXML)
 */
/// 生成合规空白 `.docx` 二进制字节（零外部进程依赖）。
pub fn build_blank_docx_bytes() -> Result<Vec<u8>, IpcError> {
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
            ("word/document.xml", BLANK_DOCUMENT_XML),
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

// ============================================================================
// 2. XML 与 CSS 辅助工具
// ============================================================================

fn escape_xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

fn escape_xml_attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

fn escape_html_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

fn escape_html_attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

fn unescape_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        if let Some(semi) = after.find(';') {
            let ent = &after[..semi];
            let decoded = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some('\u{00a0}'),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                    u32::from_str_radix(&ent[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                }
                _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(ch) = decoded {
                out.push(ch);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
}

/// 从标签头字符串提取属性值（支持精确属性名匹配，忽略大小写）。
fn xml_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let target = attr_name.to_ascii_lowercase();
    let mut search = 0usize;
    while let Some(rel) = lower[search..].find(&target) {
        let pos = search + rel;
        let before_ok = pos == 0
            || matches!(
                lower.as_bytes()[pos - 1],
                b' ' | b'\t' | b'\r' | b'\n' | b'<' | b'/'
            );
        let after_pos = pos + target.len();
        let after = lower[after_pos..].trim_start();
        if before_ok && after.starts_with('=') {
            let eq_offset = lower[after_pos..].find('=')?;
            let val_part = &tag[after_pos + eq_offset + 1..];
            let val_trimmed = val_part.trim_start();
            let quote = val_trimmed.chars().next()?;
            if quote == '"' || quote == '\'' {
                let content = &val_trimmed[quote.len_utf8()..];
                let end = content.find(quote)?;
                return Some(unescape_entities(&content[..end]));
            }
        }
        search = after_pos;
    }
    None
}

fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('#').trim();
    if trimmed.eq_ignore_ascii_case("auto")
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("transparent")
        || trimmed.eq_ignore_ascii_case("inherit")
        || trimmed.is_empty()
    {
        return None;
    }
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some(trimmed.to_ascii_uppercase());
    }
    if trimmed.len() == 3 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut out = String::with_capacity(6);
        for c in trimmed.chars() {
            out.push(c.to_ascii_uppercase());
            out.push(c.to_ascii_uppercase());
        }
        return Some(out);
    }
    // rgb(r, g, b) or rgba(r, g, b, a)
    let lower = trimmed.to_ascii_lowercase();
    let inner_opt = if let Some(inner) = lower.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
        Some(inner)
    } else {
        lower.strip_prefix("rgba(").and_then(|s| s.strip_suffix(')'))
    };
    if let Some(inner) = inner_opt {
        let parts: Vec<&str> = inner.split(',').collect();
        if parts.len() >= 3 {
            let r = parts[0].trim().parse::<u8>().ok()?;
            let g = parts[1].trim().parse::<u8>().ok()?;
            let b = parts[2].trim().parse::<u8>().ok()?;
            if parts.len() >= 4 {
                let a = parts[3].trim().parse::<f64>().ok().unwrap_or(1.0);
                if a <= 0.05 {
                    return None;
                }
            }
            return Some(format!("{r:02X}{g:02X}{b:02X}"));
        }
    }
    None
}

fn format_emu_as_in(emu: u64) -> String {
    let inches = emu as f64 / 914_400.0;
    let formatted = format!("{inches:.5}");
    let trimmed = formatted.trim_end_matches('0').trim_end_matches('.');
    format!("{trimmed}in")
}

fn css_length_to_emu(value: &str, unitless_is_px: bool) -> Option<u64> {
    let value = value.trim().to_ascii_lowercase();
    let split = value
        .find(|ch: char| !ch.is_ascii_digit() && ch != '.')
        .unwrap_or(value.len());
    let number = value[..split].parse::<f64>().ok()?;
    if !number.is_finite() || number <= 0.0 {
        return None;
    }
    let unit = value[split..].trim();
    let factor = match unit {
        "" if unitless_is_px => 9_525.0,
        "px" => 9_525.0,
        "in" => 914_400.0,
        "cm" => 360_000.0,
        "mm" => 36_000.0,
        "pt" => 12_700.0,
        "pc" => 152_400.0,
        _ => return None,
    };
    Some((number * factor).round() as u64)
}

fn css_font_size_to_half_pt(value: &str) -> Option<u32> {
    let v = value.trim().to_ascii_lowercase();
    if let Some(pt_str) = v.strip_suffix("pt") {
        let pt = pt_str.trim().parse::<f64>().ok()?;
        if pt > 0.0 {
            return Some((pt * 2.0).round() as u32);
        }
    } else if let Some(px_str) = v.strip_suffix("px") {
        let px = px_str.trim().parse::<f64>().ok()?;
        if px > 0.0 {
            // 1px = 0.75pt -> half-pt = px * 1.5
            return Some((px * 1.5).round() as u32);
        }
    } else if let Ok(pt) = v.parse::<f64>() {
        if pt > 0.0 {
            return Some((pt * 2.0).round() as u32);
        }
    }
    None
}

fn highlight_name_to_css(val: &str) -> Option<&'static str> {
    match val.trim().to_ascii_lowercase().as_str() {
        "yellow" => Some("#ffff00"),
        "green" => Some("#00ff00"),
        "cyan" => Some("#00ffff"),
        "magenta" => Some("#ff00ff"),
        "blue" => Some("#0000ff"),
        "red" => Some("#ff0000"),
        "darkblue" => Some("#00008b"),
        "darkcyan" => Some("#008b8b"),
        "darkgreen" => Some("#006400"),
        "darkmagenta" => Some("#8b008b"),
        "darkred" => Some("#8b0000"),
        "darkyellow" => Some("#808000"),
        "darkgray" | "darkgrey" => Some("#a9a9a9"),
        "lightgray" | "lightgrey" => Some("#d3d3d3"),
        "black" => Some("#000000"),
        "none" => None,
        _ => None,
    }
}

fn match_standard_highlight_name(raw: &str) -> Option<&'static str> {
    let norm = raw.trim().to_ascii_lowercase();
    match norm.as_str() {
        "yellow" | "#ffff00" => Some("yellow"),
        "green" | "#00ff00" => Some("green"),
        "cyan" | "#00ffff" => Some("cyan"),
        "magenta" | "#ff00ff" => Some("magenta"),
        "blue" | "#0000ff" => Some("blue"),
        "red" | "#ff0000" => Some("red"),
        "darkblue" | "#00008b" => Some("darkBlue"),
        "darkcyan" | "#008b8b" => Some("darkCyan"),
        "darkgreen" | "#006400" => Some("darkGreen"),
        "darkmagenta" | "#8b008b" => Some("darkMagenta"),
        "darkred" | "#8b0000" => Some("darkRed"),
        "darkyellow" | "#808000" => Some("darkYellow"),
        "darkgray" | "darkgrey" | "#a9a9a9" => Some("darkGray"),
        "lightgray" | "lightgrey" | "#d3d3d3" => Some("lightGray"),
        "black" | "#000000" => Some("black"),
        _ => None,
    }
}

#[allow(dead_code)]
fn css_to_highlight_name(raw: &str) -> &'static str {
    match_standard_highlight_name(raw).unwrap_or("yellow")
}

fn inspect_image_pixel_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG: 8-byte signature + IHDR chunk (width at 16..20, height at 20..24)
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG: scan SOF0..SOF2 markers
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            if marker == 0xFF {
                i += 1;
                continue;
            }
            if matches!(marker, 0xC0 | 0xC1 | 0xC2) {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
                break;
            }
            if matches!(marker, 0xD8 | 0xD9 | 0x01) || (0xD0..=0xD7).contains(&marker) {
                i += 2;
                continue;
            }
            let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    None
}

// ============================================================================
// 3. XML 简易树节点扫描器（用于准确切分顶层块与解析段落/表格/样式/编号）
// ============================================================================

#[derive(Debug, Clone)]
struct XmlElemSpan {
    name: String,
    open_start: usize,
    open_end: usize,
    inner_start: usize,
    inner_end: usize,
    close_end: usize,
    self_closing: bool,
}

impl XmlElemSpan {
    fn open_tag<'a>(&self, xml: &'a str) -> &'a str {
        &xml[self.open_start..self.open_end]
    }
    fn inner_xml<'a>(&self, xml: &'a str) -> &'a str {
        if self.self_closing {
            ""
        } else {
            &xml[self.inner_start..self.inner_end]
        }
    }
    fn full_xml<'a>(&self, xml: &'a str) -> &'a str {
        &xml[self.open_start..self.close_end]
    }
}

fn find_xml_tag_end(xml: &str, open_pos: usize) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (offset, ch) in xml[open_pos..].char_indices() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => {}
            None if ch == '"' || ch == '\'' => quote = Some(ch),
            None if ch == '>' => return Some(open_pos + offset + 1),
            None => {}
        }
    }
    None
}

fn extract_tag_name(open_tag: &str) -> &str {
    let body = open_tag
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim_end_matches('/');
    let trimmed = body.trim_start_matches('/');
    let end = trimmed
        .find(|c: char| c.is_whitespace() || c == '/' || c == '>')
        .unwrap_or(trimmed.len());
    &trimmed[..end]
}

/// 扫描 `xml` 的直接子元素（跳过注释、PI、声明）。
fn direct_child_elements(xml: &str) -> Vec<XmlElemSpan> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while let Some(rel_lt) = xml[pos..].find('<') {
        let lt = pos + rel_lt;
        let rest = &xml[lt..];
        if rest.starts_with("<!--") {
            pos = rest.find("-->").map_or(xml.len(), |e| lt + e + 3);
            continue;
        }
        if rest.starts_with("<?") || rest.starts_with("<!") {
            pos = rest.find('>').map_or(xml.len(), |e| lt + e + 1);
            continue;
        }
        let Some(tag_end) = find_xml_tag_end(xml, lt) else {
            break;
        };
        let open_tag = &xml[lt..tag_end];
        if open_tag.starts_with("</") {
            pos = tag_end;
            continue;
        }
        let name = extract_tag_name(open_tag).to_string();
        let self_closing = open_tag.trim_end().ends_with("/>");
        if self_closing {
            out.push(XmlElemSpan {
                name,
                open_start: lt,
                open_end: tag_end,
                inner_start: tag_end,
                inner_end: tag_end,
                close_end: tag_end,
                self_closing: true,
            });
            pos = tag_end;
            continue;
        }
        // 查找匹配的闭合标签（处理同名嵌套）
        let mut depth = 1usize;
        let mut cursor = tag_end;
        let mut matched_inner_end = xml.len();
        let mut matched_close_end = xml.len();
        while let Some(next_rel) = xml[cursor..].find('<') {
            let next_lt = cursor + next_rel;
            let next_rest = &xml[next_lt..];
            if next_rest.starts_with("<!--") {
                cursor = next_rest.find("-->").map_or(xml.len(), |e| next_lt + e + 3);
                continue;
            }
            if next_rest.starts_with("<?") || next_rest.starts_with("<!") {
                cursor = next_rest.find('>').map_or(xml.len(), |e| next_lt + e + 1);
                continue;
            }
            let Some(next_end) = find_xml_tag_end(xml, next_lt) else {
                break;
            };
            let next_tag = &xml[next_lt..next_end];
            let next_name = extract_tag_name(next_tag);
            if next_tag.starts_with("</") {
                if next_name == name {
                    depth -= 1;
                    if depth == 0 {
                        matched_inner_end = next_lt;
                        matched_close_end = next_end;
                        break;
                    }
                }
            } else if !next_tag.trim_end().ends_with("/>") && next_name == name {
                depth += 1;
            }
            cursor = next_end;
        }
        out.push(XmlElemSpan {
            name,
            open_start: lt,
            open_end: tag_end,
            inner_start: tag_end,
            inner_end: matched_inner_end,
            close_end: matched_close_end,
            self_closing: false,
        });
        pos = matched_close_end;
    }
    out
}

fn find_first_child<'a>(xml: &'a str, name: &str) -> Option<XmlElemSpan> {
    direct_child_elements(xml)
        .into_iter()
        .find(|el| el.name == name)
}

// ============================================================================
// 4. DOCX 样式、主题、编号与关系表解析
// ============================================================================

#[derive(Debug, Clone, Default)]
struct DocxThemeInfo {
    colors: BTreeMap<String, String>,
    major_latin: Option<String>,
    major_ea: Option<String>,
    minor_latin: Option<String>,
    minor_ea: Option<String>,
}

impl DocxThemeInfo {
    fn with_office_defaults() -> Self {
        let mut colors = BTreeMap::new();
        for (k, v) in [
            ("dk1", "000000"),
            ("lt1", "FFFFFF"),
            ("dk2", "0E2841"),
            ("lt2", "E8E8E8"),
            ("accent1", "156082"),
            ("accent2", "E97132"),
            ("accent3", "196B24"),
            ("accent4", "0F9ED5"),
            ("accent5", "A02B93"),
            ("accent6", "4EA72E"),
            ("hlink", "467886"),
            ("folHlink", "96607D"),
        ] {
            colors.insert(k.to_string(), v.to_string());
        }
        Self {
            colors,
            major_latin: None,
            major_ea: None,
            minor_latin: None,
            minor_ea: None,
        }
    }
}

fn apply_theme_tint_or_shade(
    base_hex: &str,
    tint_hex: Option<&str>,
    shade_hex: Option<&str>,
) -> String {
    let Some(norm) = normalize_hex_color(base_hex) else {
        return base_hex.to_string();
    };
    let Ok(r) = u8::from_str_radix(&norm[0..2], 16) else {
        return norm;
    };
    let Ok(g) = u8::from_str_radix(&norm[2..4], 16) else {
        return norm;
    };
    let Ok(b) = u8::from_str_radix(&norm[4..6], 16) else {
        return norm;
    };

    let (mut rf, mut gf, mut bf) = (r as f64, g as f64, b as f64);
    if let Some(sh) = shade_hex.and_then(|s| u8::from_str_radix(s.trim(), 16).ok()) {
        let factor = (sh as f64) / 255.0;
        rf = (rf * factor).round().clamp(0.0, 255.0);
        gf = (gf * factor).round().clamp(0.0, 255.0);
        bf = (bf * factor).round().clamp(0.0, 255.0);
    } else if let Some(ti) = tint_hex.and_then(|s| u8::from_str_radix(s.trim(), 16).ok()) {
        let factor = (ti as f64) / 255.0;
        rf = (rf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
        gf = (gf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
        bf = (bf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
    }
    format!("{:02X}{:02X}{:02X}", rf as u8, gf as u8, bf as u8)
}

fn parse_theme_xml(xml: &str) -> DocxThemeInfo {
    let mut theme = DocxThemeInfo::with_office_defaults();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("theme"))
    else {
        return theme;
    };
    let root_inner = root.inner_xml(xml);
    let Some(theme_els) = direct_child_elements(root_inner)
        .into_iter()
        .find(|e| e.name.ends_with("themeElements"))
    else {
        return theme;
    };
    let te_inner = theme_els.inner_xml(root_inner);
    for child in direct_child_elements(te_inner) {
        if child.name.ends_with("clrScheme") {
            let cs_inner = child.inner_xml(te_inner);
            for c_el in direct_child_elements(cs_inner) {
                let short_name = c_el
                    .name
                    .rsplit_once(':')
                    .map_or(c_el.name.as_str(), |(_, n)| n);
                let c_inner = c_el.inner_xml(cs_inner);
                for sub in direct_child_elements(c_inner) {
                    let sub_open = sub.open_tag(c_inner);
                    if sub.name.ends_with("srgbClr") {
                        if let Some(val) =
                            xml_attr(sub_open, "val").and_then(|v| normalize_hex_color(&v))
                        {
                            theme.colors.insert(short_name.to_string(), val);
                        }
                    } else if sub.name.ends_with("sysClr") {
                        if let Some(val) = xml_attr(sub_open, "lastClr")
                            .or_else(|| xml_attr(sub_open, "val"))
                            .and_then(|v| normalize_hex_color(&v))
                        {
                            theme.colors.insert(short_name.to_string(), val);
                        }
                    }
                }
            }
        } else if child.name.ends_with("fontScheme") {
            let fs_inner = child.inner_xml(te_inner);
            for f_el in direct_child_elements(fs_inner) {
                let is_major = f_el.name.ends_with("majorFont");
                let is_minor = f_el.name.ends_with("minorFont");
                if !is_major && !is_minor {
                    continue;
                }
                let f_inner = f_el.inner_xml(fs_inner);
                let mut latin = None;
                let mut ea = None;
                let mut hans = None;
                for sub in direct_child_elements(f_inner) {
                    let sub_open = sub.open_tag(f_inner);
                    if sub.name.ends_with("latin") {
                        if let Some(tf) = xml_attr(sub_open, "typeface") {
                            if !tf.trim().is_empty() {
                                latin = Some(tf.trim().to_string());
                            }
                        }
                    } else if sub.name.ends_with("ea") {
                        if let Some(tf) = xml_attr(sub_open, "typeface") {
                            if !tf.trim().is_empty() {
                                ea = Some(tf.trim().to_string());
                            }
                        }
                    } else if sub.name.ends_with("font") {
                        if xml_attr(sub_open, "script")
                            .is_some_and(|s| s.eq_ignore_ascii_case("Hans"))
                        {
                            if let Some(tf) = xml_attr(sub_open, "typeface") {
                                if !tf.trim().is_empty() {
                                    hans = Some(tf.trim().to_string());
                                }
                            }
                        }
                    }
                }
                if is_major {
                    theme.major_latin = latin;
                    theme.major_ea = ea.or(hans);
                } else {
                    theme.minor_latin = latin;
                    theme.minor_ea = ea.or(hans);
                }
            }
        }
    }
    theme
}

fn resolve_color_from_open_tag(open_tag: &str, theme: &DocxThemeInfo) -> Option<String> {
    if let Some(val) = xml_attr(open_tag, "w:val").and_then(|v| normalize_hex_color(&v)) {
        return Some(val);
    }
    let theme_color = xml_attr(open_tag, "w:themeColor")?;
    let mapped_key = match theme_color.trim() {
        "text1" => "dk1",
        "background1" => "lt1",
        "text2" => "dk2",
        "background2" => "lt2",
        "hyperlink" => "hlink",
        "followedHyperlink" => "folHlink",
        other => other,
    };
    let base = theme.colors.get(mapped_key)?;
    let tint = xml_attr(open_tag, "w:themeTint");
    let shade = xml_attr(open_tag, "w:themeShade");
    Some(apply_theme_tint_or_shade(
        base,
        tint.as_deref(),
        shade.as_deref(),
    ))
}

fn resolve_shading_color_from_open_tag(open_tag: &str, theme: &DocxThemeInfo) -> Option<String> {
    if let Some(val) = xml_attr(open_tag, "w:fill").and_then(|v| normalize_hex_color(&v)) {
        if val != "FFFFFF" && val != "000000" {
            return Some(val);
        }
    }
    let theme_fill = xml_attr(open_tag, "w:themeFill").or_else(|| xml_attr(open_tag, "w:themeColor"))?;
    let mapped_key = match theme_fill.trim() {
        "text1" => "dk1",
        "background1" => "lt1",
        "text2" => "dk2",
        "background2" => "lt2",
        "hyperlink" => "hlink",
        "followedHyperlink" => "folHlink",
        other => other,
    };
    let base = theme.colors.get(mapped_key)?;
    let tint = xml_attr(open_tag, "w:themeFillTint").or_else(|| xml_attr(open_tag, "w:themeTint"));
    let shade = xml_attr(open_tag, "w:themeFillShade").or_else(|| xml_attr(open_tag, "w:themeShade"));
    let resolved = apply_theme_tint_or_shade(base, tint.as_deref(), shade.as_deref());
    if resolved != "FFFFFF" && resolved != "000000" {
        Some(resolved)
    } else {
        None
    }
}

fn resolve_font_from_open_tag(open_tag: &str, theme: &DocxThemeInfo) -> Option<String> {
    if let Some(explicit) = xml_attr(open_tag, "w:eastAsia")
        .or_else(|| xml_attr(open_tag, "w:ascii"))
        .or_else(|| xml_attr(open_tag, "w:hAnsi"))
    {
        if !explicit.trim().is_empty() {
            return Some(explicit.trim().to_string());
        }
    }
    if let Some(theme_key) = xml_attr(open_tag, "w:eastAsiaTheme")
        .or_else(|| xml_attr(open_tag, "w:asciiTheme"))
        .or_else(|| xml_attr(open_tag, "w:hAnsiTheme"))
    {
        let resolved = match theme_key.trim() {
            "majorEastAsia" => theme.major_ea.clone().or_else(|| theme.major_latin.clone()),
            "minorEastAsia" => theme.minor_ea.clone().or_else(|| theme.minor_latin.clone()),
            "majorHAnsi" | "majorAscii" | "majorBidi" => {
                theme.major_ea.clone().or_else(|| theme.major_latin.clone())
            }
            "minorHAnsi" | "minorAscii" | "minorBidi" => {
                theme.minor_ea.clone().or_else(|| theme.minor_latin.clone())
            }
            _ => None,
        };
        if let Some(f) = resolved {
            if !f.trim().is_empty() {
                return Some(f);
            }
        }
    }
    None
}

#[derive(Debug, Clone, Default)]
#[allow(dead_code)]
struct DocxStyleDef {
    style_id: String,
    name: String,
    style_type: String,
    based_on: Option<String>,
    linked_style: Option<String>,
    heading_level: Option<u8>,
    is_title: bool,
    is_subtitle: bool,
    is_quote: bool,
    is_code: bool,
    // 样式级段落与字符视觉属性（经过 basedOn / link 继承解析后）
    align: Option<String>,
    space_before_twips: Option<u32>,
    space_after_twips: Option<u32>,
    line_spacing_twips: Option<u32>,
    line_rule: Option<String>,
    indent_left_twips: Option<i32>,
    indent_right_twips: Option<i32>,
    indent_first_line_twips: Option<i32>,
    shading_hex: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    color: Option<String>,
    font_size_half_pt: Option<u32>,
    font_family: Option<String>,
    highlight: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ListKind {
    Bullet,
    Ordered,
}

#[derive(Debug, Clone)]
struct DocxRelationship {
    id: String,
    rel_type: String,
    target: String,
    target_mode: Option<String>,
}

#[derive(Debug, Clone, Default)]
struct DocxPackageContext {
    theme: DocxThemeInfo,
    styles: BTreeMap<String, DocxStyleDef>,
    numbering_kind: BTreeMap<(String, u8), ListKind>,
    default_bullet_num_id: String,
    default_ordered_num_id: String,
    relationships: BTreeMap<String, DocxRelationship>,
}

fn detect_title_style(style_id: &str, style_name: &str) -> bool {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        if lower == "title"
            || lower == "doctitle"
            || lower == "document title"
            || lower == "标题"
            || lower == "文档标题"
        {
            return true;
        }
    }
    false
}

fn detect_subtitle_style(style_id: &str, style_name: &str) -> bool {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        if lower == "subtitle" || lower == "docsubtitle" || lower == "副标题" {
            return true;
        }
    }
    false
}

fn parse_style_ppr_into(ppr_xml: &str, theme: &DocxThemeInfo, def: &mut DocxStyleDef) {
    for el in direct_child_elements(ppr_xml) {
        let open = el.open_tag(ppr_xml);
        match el.name.as_str() {
            "w:outlineLvl" => {
                if let Some(lvl) = xml_attr(open, "w:val").and_then(|v| v.parse::<u8>().ok()) {
                    if def.heading_level.is_none() && lvl < 6 {
                        def.heading_level = Some(lvl + 1);
                    }
                }
            }
            "w:jc" => {
                if let Some(val) = xml_attr(open, "w:val") {
                    let mapped = match val.to_ascii_lowercase().as_str() {
                        "center" => Some("center"),
                        "right" | "end" => Some("right"),
                        "both" | "distribute" | "justify" => Some("justify"),
                        "left" | "start" => Some("left"),
                        _ => None,
                    };
                    if let Some(a) = mapped {
                        def.align = Some(a.to_string());
                    }
                }
            }
            "w:spacing" => {
                if let Some(before) = xml_attr(open, "w:before").and_then(|v| v.parse::<u32>().ok())
                {
                    def.space_before_twips = Some(before);
                }
                if let Some(after) = xml_attr(open, "w:after").and_then(|v| v.parse::<u32>().ok()) {
                    def.space_after_twips = Some(after);
                }
                if let Some(line) = xml_attr(open, "w:line").and_then(|v| v.parse::<u32>().ok()) {
                    if line > 0 {
                        def.line_spacing_twips = Some(line);
                    }
                }
                if let Some(rule) = xml_attr(open, "w:lineRule") {
                    def.line_rule = Some(rule);
                }
            }
            "w:ind" => {
                if let Some(left) = xml_attr(open, "w:left")
                    .or_else(|| xml_attr(open, "w:start"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_left_twips = Some(left);
                }
                if let Some(right) = xml_attr(open, "w:right")
                    .or_else(|| xml_attr(open, "w:end"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_right_twips = Some(right);
                }
                if let Some(fl) =
                    xml_attr(open, "w:firstLine").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some(fl);
                } else if let Some(fl_chars) =
                    xml_attr(open, "w:firstLineChars").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some((fl_chars as f64 * 2.4).round() as i32);
                } else if let Some(hang) =
                    xml_attr(open, "w:hanging").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some(-hang);
                }
            }
            "w:shd" => {
                if let Some(fill) = resolve_shading_color_from_open_tag(open, theme) {
                    def.shading_hex = Some(fill);
                }
            }
            _ => {}
        }
    }
}

fn parse_style_rpr_into(rpr_xml: &str, theme: &DocxThemeInfo, def: &mut DocxStyleDef) {
    for el in direct_child_elements(rpr_xml) {
        let open = el.open_tag(rpr_xml);
        let val = xml_attr(open, "w:val");
        let is_off = val.as_deref().is_some_and(|v| {
            v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
        });
        match el.name.as_str() {
            "w:b" => def.bold = Some(!is_off),
            "w:i" => def.italic = Some(!is_off),
            "w:u" => def.underline = Some(!is_off),
            "w:strike" | "w:dstrike" => def.strike = Some(!is_off),
            "w:color" => {
                if let Some(c) = resolve_color_from_open_tag(open, theme) {
                    def.color = Some(c);
                }
            }
            "w:sz" => {
                if let Some(sz) = val.and_then(|s| s.parse::<u32>().ok()) {
                    if sz > 0 {
                        def.font_size_half_pt = Some(sz);
                    }
                }
            }
            "w:rFonts" => {
                if let Some(ff) = resolve_font_from_open_tag(open, theme) {
                    def.font_family = Some(ff);
                }
            }
            "w:highlight" => {
                if let Some(v) = val {
                    if let Some(css_color) = highlight_name_to_css(&v) {
                        def.highlight = Some(css_color.to_string());
                    } else if let Some(hex) = normalize_hex_color(&v) {
                        def.highlight = Some(format!("#{hex}"));
                    }
                }
            }
            "w:shd" => {
                if let Some(shd_hex) = resolve_shading_color_from_open_tag(open, theme) {
                    if def.highlight.is_none() {
                        def.highlight = Some(format!("#{shd_hex}"));
                    }
                }
            }
            _ => {}
        }
    }
}

fn parse_styles_xml_with_theme(
    xml: &str,
    theme: &DocxThemeInfo,
) -> BTreeMap<String, DocxStyleDef> {
    let mut raw_map: BTreeMap<String, DocxStyleDef> = BTreeMap::new();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("styles"))
    else {
        return raw_map;
    };
    // 关键修复：必须对 root_inner 取切片，不能把外层 xml 传给子节点的 open_tag/inner_xml
    let styles_inner = root.inner_xml(xml);
    for el in direct_child_elements(styles_inner) {
        if el.name != "w:style" && !el.name.ends_with(":style") {
            continue;
        }
        let open = el.open_tag(styles_inner);
        let Some(style_id) = xml_attr(open, "w:styleId").or_else(|| xml_attr(open, "styleId"))
        else {
            continue;
        };
        let style_type = xml_attr(open, "w:type")
            .or_else(|| xml_attr(open, "type"))
            .unwrap_or_else(|| "paragraph".to_string());
        let inner = el.inner_xml(styles_inner);
        let name = find_first_child(inner, "w:name")
            .and_then(|n| xml_attr(n.open_tag(inner), "w:val"))
            .unwrap_or_else(|| style_id.clone());
        let based_on = find_first_child(inner, "w:basedOn")
            .and_then(|n| xml_attr(n.open_tag(inner), "w:val"));
        let linked_style =
            find_first_child(inner, "w:link").and_then(|n| xml_attr(n.open_tag(inner), "w:val"));

        let heading_level = detect_heading_level(&style_id, &name);
        let is_title = heading_level.is_none() && detect_title_style(&style_id, &name);
        let is_subtitle =
            heading_level.is_none() && !is_title && detect_subtitle_style(&style_id, &name);
        let lower_id = style_id.to_ascii_lowercase();
        let lower_name = name.to_ascii_lowercase();
        let is_quote =
            lower_id.contains("quote") || lower_name.contains("quote") || lower_name == "引用";
        let is_code = lower_id.contains("verbatim")
            || lower_id.contains("code")
            || lower_name.contains("verbatim")
            || lower_name.contains("source code");

        let mut def = DocxStyleDef {
            style_id: style_id.clone(),
            name,
            style_type,
            based_on,
            linked_style,
            heading_level,
            is_title,
            is_subtitle,
            is_quote,
            is_code,
            ..Default::default()
        };
        if let Some(ppr) = find_first_child(inner, "w:pPr") {
            parse_style_ppr_into(ppr.inner_xml(inner), theme, &mut def);
        }
        if let Some(rpr) = find_first_child(inner, "w:rPr") {
            parse_style_rpr_into(rpr.inner_xml(inner), theme, &mut def);
        }
        raw_map.insert(style_id, def);
    }

    // 解析 docDefaults 作为基底默认属性
    let mut doc_defaults = DocxStyleDef::default();
    if let Some(dd) = find_first_child(styles_inner, "w:docDefaults") {
        let dd_inner = dd.inner_xml(styles_inner);
        if let Some(rprd) = find_first_child(dd_inner, "w:rPrDefault") {
            if let Some(rpr) = find_first_child(rprd.inner_xml(dd_inner), "w:rPr") {
                parse_style_rpr_into(rpr.inner_xml(rprd.inner_xml(dd_inner)), theme, &mut doc_defaults);
            }
        }
        if let Some(pprd) = find_first_child(dd_inner, "w:pPrDefault") {
            if let Some(ppr) = find_first_child(pprd.inner_xml(dd_inner), "w:pPr") {
                parse_style_ppr_into(ppr.inner_xml(pprd.inner_xml(dd_inner)), theme, &mut doc_defaults);
            }
        }
    }

    // 解析 basedOn 与 link 链式继承（最多 8 层防环）
    let keys: Vec<String> = raw_map.keys().cloned().collect();
    let mut resolved_map = BTreeMap::new();
    for key in keys {
        let Some(mut cur) = raw_map.get(&key).cloned() else {
            continue;
        };
        // 1. 合并关联字符样式（w:link）的 rPr 属性（当前段落样式未显式指定时回退到 link 样式）
        if let Some(ref link_id) = cur.linked_style.clone() {
            if let Some(linked) = raw_map.get(link_id) {
                if cur.bold.is_none() {
                    cur.bold = linked.bold;
                }
                if cur.italic.is_none() {
                    cur.italic = linked.italic;
                }
                if cur.underline.is_none() {
                    cur.underline = linked.underline;
                }
                if cur.strike.is_none() {
                    cur.strike = linked.strike;
                }
                if cur.color.is_none() {
                    cur.color = linked.color.clone();
                }
                if cur.highlight.is_none() {
                    cur.highlight = linked.highlight.clone();
                }
                if cur.font_size_half_pt.is_none() {
                    cur.font_size_half_pt = linked.font_size_half_pt;
                }
                if cur.font_family.is_none() {
                    cur.font_family = linked.font_family.clone();
                }
            }
        }
        // 2. 沿 basedOn 链向上回退未定义属性
        let mut parent_id = cur.based_on.clone();
        let mut depth = 0usize;
        while let Some(pid) = parent_id {
            if depth >= 8 || pid == cur.style_id {
                break;
            }
            depth += 1;
            let Some(parent) = raw_map.get(&pid) else {
                break;
            };
            if cur.heading_level.is_none() && !cur.is_title && !cur.is_subtitle {
                cur.heading_level = parent.heading_level;
            }
            if !cur.is_title {
                cur.is_title = parent.is_title;
            }
            if !cur.is_subtitle {
                cur.is_subtitle = parent.is_subtitle;
            }
            if !cur.is_quote {
                cur.is_quote = parent.is_quote;
            }
            if !cur.is_code {
                cur.is_code = parent.is_code;
            }
            if cur.align.is_none() {
                cur.align = parent.align.clone();
            }
            if cur.space_before_twips.is_none() {
                cur.space_before_twips = parent.space_before_twips;
            }
            if cur.space_after_twips.is_none() {
                cur.space_after_twips = parent.space_after_twips;
            }
            if cur.line_spacing_twips.is_none() {
                cur.line_spacing_twips = parent.line_spacing_twips;
                cur.line_rule = parent.line_rule.clone();
            }
            if cur.indent_left_twips.is_none() {
                cur.indent_left_twips = parent.indent_left_twips;
            }
            if cur.indent_right_twips.is_none() {
                cur.indent_right_twips = parent.indent_right_twips;
            }
            if cur.indent_first_line_twips.is_none() {
                cur.indent_first_line_twips = parent.indent_first_line_twips;
            }
            if cur.shading_hex.is_none() {
                cur.shading_hex = parent.shading_hex.clone();
            }
            if cur.bold.is_none() {
                cur.bold = parent.bold;
            }
            if cur.italic.is_none() {
                cur.italic = parent.italic;
            }
            if cur.underline.is_none() {
                cur.underline = parent.underline;
            }
            if cur.strike.is_none() {
                cur.strike = parent.strike;
            }
            if cur.color.is_none() {
                cur.color = parent.color.clone();
            }
            if cur.highlight.is_none() {
                cur.highlight = parent.highlight.clone();
            }
            if cur.font_size_half_pt.is_none() {
                cur.font_size_half_pt = parent.font_size_half_pt;
            }
            if cur.font_family.is_none() {
                cur.font_family = parent.font_family.clone();
            }
            parent_id = parent.based_on.clone();
        }
        if cur.style_id.eq_ignore_ascii_case("Normal") || cur.name.eq_ignore_ascii_case("Normal") {
            if cur.font_family.is_none() {
                cur.font_family = doc_defaults.font_family.clone();
            }
            if cur.font_size_half_pt.is_none() {
                cur.font_size_half_pt = doc_defaults.font_size_half_pt;
            }
        }
        resolved_map.insert(key, cur);
    }
    resolved_map
}

fn detect_heading_level(style_id: &str, style_name: &str) -> Option<u8> {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        for lvl in 1..=6u8 {
            if lower == format!("heading{lvl}")
                || lower == format!("heading {lvl}")
                || lower == format!("标题 {lvl}")
                || lower == format!("标题{lvl}")
            {
                return Some(lvl);
            }
        }
    }
    None
}

fn parse_numbering_xml(xml: &str) -> (BTreeMap<(String, u8), ListKind>, String, String) {
    let mut abstract_levels: BTreeMap<(String, u8), ListKind> = BTreeMap::new();
    let mut num_to_abstract: BTreeMap<String, String> = BTreeMap::new();
    let mut kind_map: BTreeMap<(String, u8), ListKind> = BTreeMap::new();
    let mut bullet_num_id = None;
    let mut ordered_num_id = None;

    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("numbering"))
    else {
        return (kind_map, "1".to_string(), "2".to_string());
    };
    let root_inner = root.inner_xml(xml);
    for el in direct_child_elements(root_inner) {
        if el.name == "w:abstractNum" {
            let Some(abs_id) = xml_attr(el.open_tag(root_inner), "w:abstractNumId") else {
                continue;
            };
            let abs_inner = el.inner_xml(root_inner);
            for child in direct_child_elements(abs_inner) {
                if child.name == "w:lvl" {
                    let ilvl = xml_attr(child.open_tag(abs_inner), "w:ilvl")
                        .and_then(|v| v.parse::<u8>().ok())
                        .unwrap_or(0);
                    let lvl_inner = child.inner_xml(abs_inner);
                    let num_fmt = find_first_child(lvl_inner, "w:numFmt")
                        .and_then(|nf| xml_attr(nf.open_tag(lvl_inner), "w:val"))
                        .unwrap_or_else(|| "bullet".to_string());
                    let kind = if num_fmt.eq_ignore_ascii_case("bullet")
                        || num_fmt.eq_ignore_ascii_case("none")
                    {
                        ListKind::Bullet
                    } else {
                        ListKind::Ordered
                    };
                    abstract_levels.insert((abs_id.clone(), ilvl), kind);
                }
            }
        } else if el.name == "w:num" {
            let Some(num_id) = xml_attr(el.open_tag(root_inner), "w:numId") else {
                continue;
            };
            let num_inner = el.inner_xml(root_inner);
            if let Some(abs_el) = find_first_child(num_inner, "w:abstractNumId") {
                if let Some(abs_id) = xml_attr(abs_el.open_tag(num_inner), "w:val") {
                    num_to_abstract.insert(num_id, abs_id);
                }
            }
        }
    }

    for (num_id, abs_id) in &num_to_abstract {
        for ilvl in 0..=8u8 {
            let kind = abstract_levels
                .get(&(abs_id.clone(), ilvl))
                .or_else(|| abstract_levels.get(&(abs_id.clone(), 0)))
                .copied()
                .unwrap_or(ListKind::Bullet);
            if ilvl == 0 {
                match kind {
                    ListKind::Bullet if bullet_num_id.is_none() => {
                        bullet_num_id = Some(num_id.clone())
                    }
                    ListKind::Ordered if ordered_num_id.is_none() => {
                        ordered_num_id = Some(num_id.clone())
                    }
                    _ => {}
                }
            }
            kind_map.insert((num_id.clone(), ilvl), kind);
        }
    }

    (
        kind_map,
        bullet_num_id.unwrap_or_else(|| "1".to_string()),
        ordered_num_id.unwrap_or_else(|| "2".to_string()),
    )
}

fn parse_rels_xml(xml: &str) -> BTreeMap<String, DocxRelationship> {
    let mut map = BTreeMap::new();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("Relationships"))
    else {
        return map;
    };
    let root_inner = root.inner_xml(xml);
    for el in direct_child_elements(root_inner) {
        if !el.name.ends_with("Relationship") {
            continue;
        }
        let open = el.open_tag(root_inner);
        let Some(id) = xml_attr(open, "Id") else {
            continue;
        };
        let Some(target) = xml_attr(open, "Target") else {
            continue;
        };
        let rel_type = xml_attr(open, "Type").unwrap_or_default();
        let target_mode = xml_attr(open, "TargetMode");
        map.insert(
            id.clone(),
            DocxRelationship {
                id,
                rel_type,
                target,
                target_mode,
            },
        );
    }
    map
}

// ============================================================================
// 5. 打开侧：OOXML -> HTML（带 `data-docx-index` 与完整恢复计数）
// ============================================================================

#[derive(Debug, Clone)]
struct RawBodyElement {
    docx_index: usize,
    name: String,
    raw_xml: String,
    leading_markers: String,
    trailing_markers: String,
}

impl RawBodyElement {
    fn full_slice_with_markers(&self) -> String {
        if self.leading_markers.is_empty() && self.trailing_markers.is_empty() {
            self.raw_xml.clone()
        } else {
            format!(
                "{}{}{}",
                self.leading_markers, self.raw_xml, self.trailing_markers
            )
        }
    }
}

#[derive(Debug, Clone)]
enum RenderedTopBlock {
    Normal(String),
    ListItem {
        kind: ListKind,
        docx_index: usize,
        align: Option<String>,
        inner_html: String,
    },
}

struct OpenMetrics {
    color: ColorRecovery,
    cell_shading: CellShadingRecovery,
    detected_images: usize,
    restored_images: usize,
    detected_sized_images: usize,
    restored_sized_images: usize,
    detected_resources: usize,
}

/// 判断 `<w:body>` 顶层直接子节点是否为非可视范围标记（如 `<w:bookmarkStart/>`、`<w:bookmarkEnd/>`、`<w:proofErr/>` 等）。
/// 这类节点不构成可见段落块，不应在编辑器中渲染为 `[复杂块]`，而在 `RawBodyElement` 前后原样挂载保留。
fn is_invisible_body_marker(el_name: &str) -> bool {
    let short = el_name.rsplit_once(':').map_or(el_name, |(_, local)| local);
    matches!(
        short,
        "bookmarkStart"
            | "bookmarkEnd"
            | "proofErr"
            | "permStart"
            | "permEnd"
            | "commentRangeStart"
            | "commentRangeEnd"
            | "commentReference"
            | "moveFromRangeStart"
            | "moveFromRangeEnd"
            | "moveToRangeStart"
            | "moveToRangeEnd"
            | "customXmlInsRangeStart"
            | "customXmlInsRangeEnd"
            | "customXmlDelRangeStart"
            | "customXmlDelRangeEnd"
            | "customXmlMoveFromRangeStart"
            | "customXmlMoveFromRangeEnd"
            | "customXmlMoveToRangeStart"
            | "customXmlMoveToRangeEnd"
    )
}

/// 将 `word/document.xml` 切分为 `(body_prefix, Vec<RawBodyElement>, sect_pr_xml, body_suffix)`。
fn split_document_body(
    document_xml: &str,
) -> Result<(String, Vec<RawBodyElement>, String, String), IpcError> {
    let doc_el = direct_child_elements(document_xml)
        .into_iter()
        .find(|e| e.name == "w:document" || e.name.ends_with(":document"))
        .ok_or_else(|| convert_fail("word/document.xml 缺少 w:document 根节点"))?;
    let doc_inner = doc_el.inner_xml(document_xml);
    let body_el = direct_child_elements(doc_inner)
        .into_iter()
        .find(|e| e.name == "w:body" || e.name.ends_with(":body"))
        .ok_or_else(|| convert_fail("word/document.xml 缺少 w:body 节点"))?;

    let body_inner_abs_start = doc_el.inner_start + body_el.inner_start;
    let body_inner_abs_end = doc_el.inner_start + body_el.inner_end;
    let body_prefix = document_xml[..body_inner_abs_start].to_string();
    let body_suffix = document_xml[body_inner_abs_end..].to_string();

    let body_inner = &document_xml[body_inner_abs_start..body_inner_abs_end];
    let children = direct_child_elements(body_inner);
    let mut elements: Vec<RawBodyElement> = Vec::new();
    let mut pending_leading_markers = String::new();
    let mut sect_pr_xml = String::new();
    for (idx, child) in children.iter().enumerate() {
        let is_last = idx + 1 == children.len();
        if is_last && (child.name == "w:sectPr" || child.name.ends_with(":sectPr")) {
            sect_pr_xml = child.full_xml(body_inner).to_string();
        } else if is_invisible_body_marker(&child.name) {
            if let Some(last) = elements.last_mut() {
                last.trailing_markers.push_str(child.full_xml(body_inner));
            } else {
                pending_leading_markers.push_str(child.full_xml(body_inner));
            }
        } else {
            let docx_index = elements.len();
            elements.push(RawBodyElement {
                docx_index,
                name: child.name.clone(),
                raw_xml: child.full_xml(body_inner).to_string(),
                leading_markers: std::mem::take(&mut pending_leading_markers),
                trailing_markers: String::new(),
            });
        }
    }
    if !pending_leading_markers.is_empty() {
        sect_pr_xml = format!("{pending_leading_markers}{sect_pr_xml}");
    }
    Ok((body_prefix, elements, sect_pr_xml, body_suffix))
}

fn is_protected_complex_element(el_name: &str, raw_xml: &str) -> bool {
    if el_name == "w:sdt"
        || el_name == "m:oMathPara"
        || el_name == "m:oMath"
        || el_name.starts_with("w:customXml")
    {
        return true;
    }
    raw_xml.contains("<m:oMath")
        || raw_xml.contains("<c:chart")
        || raw_xml.contains("<dgm:relIds")
        || raw_xml.contains("<w:sdt")
        || raw_xml.contains("<w:fldSimple")
        || raw_xml.contains("<w:instrText")
}

fn extract_plain_text_from_w_t(xml: &str) -> String {
    let mut out = String::new();
    let mut pos = 0usize;
    while pos < xml.len() {
        let next_w = xml[pos..].find("<w:t").map(|o| (pos + o, "w:t"));
        let next_m = xml[pos..].find("<m:t").map(|o| (pos + o, "m:t"));
        let Some((start, expected_tag)) = (match (next_w, next_m) {
            (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }) else {
            break;
        };
        let Some(open_end) = find_xml_tag_end(xml, start) else {
            break;
        };
        let open_tag = &xml[start..open_end];
        if open_tag.trim_end().ends_with("/>") {
            pos = open_end;
            continue;
        }
        let name = extract_tag_name(open_tag);
        if name != expected_tag {
            pos = open_end;
            continue;
        }
        let close_needle = format!("</{expected_tag}>");
        let Some(close_rel) = xml[open_end..].find(&close_needle) else {
            break;
        };
        let inner = &xml[open_end..open_end + close_rel];
        out.push_str(&unescape_entities(inner));
        pos = open_end + close_rel + close_needle.len();
    }
    out
}

fn render_run_drawing_html(
    drawing_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<String> {
    metrics.detected_images += 1;
    let extent_span = find_descendant_tag(drawing_xml, "wp:extent");
    let (cx, cy) = match extent_span {
        Some(tag) => {
            metrics.detected_sized_images += 1;
            (
                xml_attr(&tag, "cx").and_then(|v| v.parse::<u64>().ok()),
                xml_attr(&tag, "cy").and_then(|v| v.parse::<u64>().ok()),
            )
        }
        None => (None, None),
    };
    let blip_tag = find_descendant_tag(drawing_xml, "a:blip")
        .or_else(|| find_descendant_tag(drawing_xml, "v:imagedata"))?;
    let r_id = xml_attr(&blip_tag, "r:embed").or_else(|| xml_attr(&blip_tag, "r:id"))?;
    let rel = ctx.relationships.get(&r_id)?;
    let normalized_target = rel
        .target
        .trim_start_matches('/')
        .trim_start_matches("word/")
        .trim_start_matches("../");
    let src = if normalized_target.starts_with("media/") {
        normalized_target.to_string()
    } else {
        format!("media/{normalized_target}")
    };
    let alt = find_descendant_tag(drawing_xml, "wp:docPr")
        .and_then(|tag| xml_attr(&tag, "descr").or_else(|| xml_attr(&tag, "title")))
        .unwrap_or_default();

    let mut attrs = format!(r#"src="{}""#, escape_html_attr(&src));
    if !alt.is_empty() {
        attrs.push_str(&format!(r#" alt="{}""#, escape_html_attr(&alt)));
    }
    let mut styles = Vec::new();
    if let Some(cx_val) = cx {
        styles.push(format!("width:{}", format_emu_as_in(cx_val)));
    }
    if let Some(cy_val) = cy {
        styles.push(format!("height:{}", format_emu_as_in(cy_val)));
    }
    if !styles.is_empty() {
        metrics.restored_sized_images += 1;
        attrs.push_str(&format!(r#" style="{}""#, styles.join(";")));
    }
    metrics.restored_images += 1;
    Some(format!("<img {attrs}>"))
}

fn find_descendant_tag(xml: &str, tag_name: &str) -> Option<String> {
    let needle = format!("<{tag_name}");
    let mut search = 0usize;
    while let Some(rel) = xml[search..].find(&needle) {
        let start = search + rel;
        let end = find_xml_tag_end(xml, start)?;
        let open_tag = &xml[start..end];
        if extract_tag_name(open_tag) == tag_name {
            return Some(open_tag.to_string());
        }
        search = end;
    }
    None
}

#[derive(Debug, Clone, Default)]
struct RunProps {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    vert_align: Option<String>, // "superscript" | "subscript"
    code: bool,
    color: Option<String>,
    highlight: Option<String>,
    font_size_half_pt: Option<u32>,
    font_family: Option<String>,
}

fn parse_run_props(rpr_xml: &str, ctx: &DocxPackageContext) -> RunProps {
    let mut props = RunProps::default();
    for el in direct_child_elements(rpr_xml) {
        let open = el.open_tag(rpr_xml);
        let val = xml_attr(open, "w:val");
        let is_off = val.as_deref().is_some_and(|v| {
            v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
        });
        match el.name.as_str() {
            "w:b" if !is_off => props.bold = true,
            "w:i" if !is_off => props.italic = true,
            "w:u" if !is_off => props.underline = true,
            "w:strike" | "w:dstrike" if !is_off => props.strike = true,
            "w:vertAlign" => {
                if let Some(v) = val {
                    if v.eq_ignore_ascii_case("superscript") || v.eq_ignore_ascii_case("subscript")
                    {
                        props.vert_align = Some(v.to_ascii_lowercase());
                    }
                }
            }
            "w:rStyle" => {
                if let Some(style_id) = val {
                    if style_id.to_ascii_lowercase().contains("verbatim")
                        || style_id.to_ascii_lowercase().contains("code")
                        || ctx.styles.get(&style_id).is_some_and(|s| s.is_code)
                    {
                        props.code = true;
                    } else if let Some(s) = ctx.styles.get(&style_id) {
                        if s.bold == Some(true) {
                            props.bold = true;
                        }
                        if s.italic == Some(true) {
                            props.italic = true;
                        }
                        if s.underline == Some(true) {
                            props.underline = true;
                        }
                        if s.strike == Some(true) {
                            props.strike = true;
                        }
                        if props.color.is_none() {
                            props.color = s.color.clone();
                        }
                        if props.highlight.is_none() {
                            props.highlight = s.highlight.clone();
                        }
                        if props.font_size_half_pt.is_none() {
                            props.font_size_half_pt = s.font_size_half_pt;
                        }
                        if props.font_family.is_none() {
                            props.font_family = s.font_family.clone();
                        }
                    }
                }
            }
            "w:color" => {
                if let Some(c) = resolve_color_from_open_tag(open, &ctx.theme) {
                    props.color = Some(c);
                }
            }
            "w:highlight" => {
                if let Some(v) = val {
                    if let Some(css_color) = highlight_name_to_css(&v) {
                        props.highlight = Some(css_color.to_string());
                    } else if let Some(hex) = normalize_hex_color(&v) {
                        props.highlight = Some(format!("#{hex}"));
                    }
                }
            }
            "w:shd" => {
                if let Some(shd_hex) = resolve_shading_color_from_open_tag(open, &ctx.theme) {
                    if props.highlight.is_none() {
                        props.highlight = Some(format!("#{shd_hex}"));
                    }
                }
            }
            "w:sz" => {
                if let Some(v) = val.and_then(|s| s.parse::<u32>().ok()) {
                    if v > 0 {
                        props.font_size_half_pt = Some(v);
                    }
                }
            }
            "w:rFonts" => {
                if let Some(font) = resolve_font_from_open_tag(open, &ctx.theme) {
                    props.font_family = Some(font);
                }
            }
            _ => {}
        }
    }
    props
}

fn format_half_pt_as_css_pt(half_pt: u32) -> String {
    if half_pt % 2 == 0 {
        format!("{}pt", half_pt / 2)
    } else {
        format!("{}.5pt", half_pt / 2)
    }
}

fn render_run_element_html(
    run_inner_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
    in_hyperlink: bool,
) -> String {
    let mut rpr = RunProps::default();
    let mut content_html = String::new();

    for child in direct_child_elements(run_inner_xml) {
        match child.name.as_str() {
            "w:rPr" => {
                rpr = parse_run_props(child.inner_xml(run_inner_xml), ctx);
            }
            "w:t" => {
                let text = unescape_entities(child.inner_xml(run_inner_xml));
                content_html.push_str(&escape_html_text(&text));
            }
            "w:br" => {
                let open = child.open_tag(run_inner_xml);
                if xml_attr(open, "w:type").as_deref() == Some("page") {
                    content_html.push_str(r#"<hr data-page-break="1" class="ed-page-break" />"#);
                } else {
                    content_html.push_str("<br>");
                }
            }
            "w:tab" => {
                content_html.push('\t');
            }
            "w:drawing" | "w:pict" => {
                if let Some(img_html) =
                    render_run_drawing_html(child.full_xml(run_inner_xml), ctx, metrics)
                {
                    content_html.push_str(&img_html);
                }
            }
            _ => {}
        }
    }

    if content_html.is_empty() {
        return String::new();
    }

    // 若包含图片且无纯文本，直接返回图片标签
    if content_html.starts_with("<img ") && !content_html.contains("</") {
        return content_html;
    }

    let mut out = content_html;
    if rpr.code {
        out = format!("<code>{out}</code>");
    }
    if let Some(ref va) = rpr.vert_align {
        if va == "superscript" {
            out = format!("<sup>{out}</sup>");
        } else if va == "subscript" {
            out = format!("<sub>{out}</sub>");
        }
    }
    if rpr.strike {
        out = format!("<s>{out}</s>");
    }
    // 超链接自带默认下划线与蓝色时，避免冗余包裹影响链接结构，但若显式设置了非默认颜色则保留
    if rpr.underline && !in_hyperlink {
        out = format!("<u>{out}</u>");
    }
    if rpr.italic {
        out = format!("<em>{out}</em>");
    }
    if rpr.bold {
        out = format!("<strong>{out}</strong>");
    }
    if let Some(ref hl) = rpr.highlight {
        out = format!(r#"<mark data-color="{hl}">{out}</mark>"#);
    }

    let mut span_styles = Vec::new();
    if let Some(ref hex) = rpr.color {
        if !(in_hyperlink && hex == "0563C1") {
            metrics.color.detected_colored_runs += 1;
            metrics.color.restored_runs += 1;
            span_styles.push(format!("color:#{hex}"));
        }
    }
    if let Some(half_pt) = rpr.font_size_half_pt {
        span_styles.push(format!("font-size:{}", format_half_pt_as_css_pt(half_pt)));
    }
    if let Some(ref family) = rpr.font_family {
        span_styles.push(format!("font-family:{}", escape_html_attr(family)));
    }
    if !span_styles.is_empty() {
        out = format!(r#"<span style="{}">{out}</span>"#, span_styles.join(";"));
    }
    out
}

fn render_paragraph_children_html(
    p_inner_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> String {
    let mut out = String::new();
    for child in direct_child_elements(p_inner_xml) {
        match child.name.as_str() {
            "w:r" => {
                out.push_str(&render_run_element_html(
                    child.inner_xml(p_inner_xml),
                    ctx,
                    metrics,
                    false,
                ));
            }
            "w:hyperlink" => {
                let open = child.open_tag(p_inner_xml);
                let r_id = xml_attr(open, "r:id");
                let anchor = xml_attr(open, "w:anchor");
                let href = r_id
                    .and_then(|id| ctx.relationships.get(&id).map(|r| r.target.clone()))
                    .or_else(|| anchor.map(|a| format!("#{a}")))
                    .unwrap_or_else(|| "#".to_string());
                let link_inner = child.inner_xml(p_inner_xml);
                let mut link_content = String::new();
                for sub in direct_child_elements(link_inner) {
                    if sub.name == "w:r" {
                        link_content.push_str(&render_run_element_html(
                            sub.inner_xml(link_inner),
                            ctx,
                            metrics,
                            true,
                        ));
                    }
                }
                if !link_content.is_empty() {
                    out.push_str(&format!(
                        r#"<a href="{}">{link_content}</a>"#,
                        escape_html_attr(&href)
                    ));
                }
            }
            "w:drawing" | "w:pict" => {
                if let Some(img_html) =
                    render_run_drawing_html(child.full_xml(p_inner_xml), ctx, metrics)
                {
                    out.push_str(&img_html);
                }
            }
            _ => {}
        }
    }
    out
}

#[derive(Debug, Clone, Default)]
struct ParagraphProps {
    style_id: Option<String>,
    heading_level: Option<u8>,
    is_title: bool,
    is_subtitle: bool,
    is_quote: bool,
    list_info: Option<(ListKind, u8, String)>, // (kind, ilvl, num_id)
    align: Option<String>,
    outline_lvl: Option<u8>,
    style_color: Option<String>,
    style_font_size_half_pt: Option<u32>,
    style_font_family: Option<String>,
    shading_hex: Option<String>,
    border_bottom_color: Option<String>,
    line_spacing_twips: Option<u32>,
    line_rule: Option<String>,
    space_before_twips: Option<u32>,
    space_after_twips: Option<u32>,
    indent_left_twips: Option<i32>,
    indent_right_twips: Option<i32>,
    indent_first_line_twips: Option<i32>,
    page_break_before: bool,
}

fn parse_paragraph_props(ppr_xml: &str, ctx: &DocxPackageContext) -> ParagraphProps {
    let mut props = ParagraphProps::default();
    let mut style_align = None;
    for el in direct_child_elements(ppr_xml) {
        let open = el.open_tag(ppr_xml);
        match el.name.as_str() {
            "w:pStyle" => {
                if let Some(val) = xml_attr(open, "w:val") {
                    if let Some(lvl) = detect_heading_level(&val, &val) {
                        props.heading_level = Some(lvl);
                    }
                    if detect_title_style(&val, &val) {
                        props.is_title = true;
                    } else if detect_subtitle_style(&val, &val) {
                        props.is_subtitle = true;
                    }
                    if let Some(style_def) = ctx.styles.get(&val) {
                        if let Some(lvl) = style_def.heading_level {
                            props.heading_level = Some(lvl);
                        } else if style_def.is_title {
                            props.is_title = true;
                        } else if style_def.is_subtitle {
                            props.is_subtitle = true;
                        } else if style_def.is_quote {
                            props.is_quote = true;
                        }
                        if style_def.align.is_some() {
                            style_align = style_def.align.clone();
                        }
                        props.style_color = style_def.color.clone();
                        props.style_font_size_half_pt = style_def.font_size_half_pt;
                        props.style_font_family = style_def.font_family.clone();
                        if props.shading_hex.is_none() {
                            props.shading_hex = style_def.shading_hex.clone();
                        }
                        if props.line_spacing_twips.is_none() {
                            props.line_spacing_twips = style_def.line_spacing_twips;
                            props.line_rule = style_def.line_rule.clone();
                        }
                        if props.space_before_twips.is_none() {
                            props.space_before_twips = style_def.space_before_twips;
                        }
                        if props.space_after_twips.is_none() {
                            props.space_after_twips = style_def.space_after_twips;
                        }
                        if props.indent_left_twips.is_none() {
                            props.indent_left_twips = style_def.indent_left_twips;
                        }
                        if props.indent_right_twips.is_none() {
                            props.indent_right_twips = style_def.indent_right_twips;
                        }
                        if props.indent_first_line_twips.is_none() {
                            props.indent_first_line_twips = style_def.indent_first_line_twips;
                        }
                    } else if val.to_ascii_lowercase().contains("quote") {
                        props.is_quote = true;
                    }
                    props.style_id = Some(val);
                }
            }
            "w:outlineLvl" => {
                if let Some(lvl) = xml_attr(open, "w:val").and_then(|v| v.parse::<u8>().ok()) {
                    props.outline_lvl = Some(lvl);
                    if props.heading_level.is_none() && !props.is_title && !props.is_subtitle && lvl < 6 {
                        props.heading_level = Some(lvl + 1);
                    }
                }
            }
            "w:jc" => {
                if let Some(val) = xml_attr(open, "w:val") {
                    let mapped = match val.to_ascii_lowercase().as_str() {
                        "center" => Some("center"),
                        "right" | "end" => Some("right"),
                        "both" | "distribute" | "justify" => Some("justify"),
                        "left" | "start" => Some("left"),
                        _ => None,
                    };
                    props.align = mapped.map(str::to_string);
                }
            }
            "w:spacing" => {
                if let Some(before) = xml_attr(open, "w:before").and_then(|v| v.parse::<u32>().ok()) {
                    props.space_before_twips = Some(before);
                }
                if let Some(after) = xml_attr(open, "w:after").and_then(|v| v.parse::<u32>().ok()) {
                    props.space_after_twips = Some(after);
                }
                if let Some(line) = xml_attr(open, "w:line").and_then(|v| v.parse::<u32>().ok()) {
                    if line > 0 {
                        props.line_spacing_twips = Some(line);
                    }
                }
                if let Some(rule) = xml_attr(open, "w:lineRule") {
                    props.line_rule = Some(rule);
                }
            }
            "w:ind" => {
                if let Some(left) = xml_attr(open, "w:left")
                    .or_else(|| xml_attr(open, "w:start"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_left_twips = Some(left);
                }
                if let Some(right) = xml_attr(open, "w:right")
                    .or_else(|| xml_attr(open, "w:end"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_right_twips = Some(right);
                }
                if let Some(fl) = xml_attr(open, "w:firstLine").and_then(|v| v.parse::<i32>().ok()) {
                    props.indent_first_line_twips = Some(fl);
                } else if let Some(fl_chars) =
                    xml_attr(open, "w:firstLineChars").and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_first_line_twips = Some((fl_chars as f64 * 2.4).round() as i32);
                } else if let Some(hang) = xml_attr(open, "w:hanging").and_then(|v| v.parse::<i32>().ok()) {
                    props.indent_first_line_twips = Some(-hang);
                }
            }
            "w:shd" => {
                if let Some(fill) = resolve_shading_color_from_open_tag(open, &ctx.theme) {
                    props.shading_hex = Some(fill);
                }
            }
            "w:pBdr" => {
                let bdr_inner = el.inner_xml(ppr_xml);
                if let Some(bottom) = find_first_child(bdr_inner, "w:bottom") {
                    let b_open = bottom.open_tag(bdr_inner);
                    let val = xml_attr(b_open, "w:val").unwrap_or_default();
                    if val != "none" && val != "nil" {
                        let color = xml_attr(b_open, "w:color")
                            .and_then(|c| normalize_hex_color(&c))
                            .unwrap_or_else(|| "CBD5E1".to_string());
                        props.border_bottom_color = Some(color);
                    }
                }
            }
            "w:pageBreakBefore" => {
                let val = xml_attr(open, "w:val");
                let is_off = val.as_deref().is_some_and(|v| {
                    v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
                });
                if !is_off {
                    props.page_break_before = true;
                }
            }
            "w:numPr" => {
                let num_inner = el.inner_xml(ppr_xml);
                let ilvl = find_first_child(num_inner, "w:ilvl")
                    .and_then(|n| xml_attr(n.open_tag(num_inner), "w:val"))
                    .and_then(|v| v.parse::<u8>().ok())
                    .unwrap_or(0);
                let num_id = find_first_child(num_inner, "w:numId")
                    .and_then(|n| xml_attr(n.open_tag(num_inner), "w:val"))
                    .unwrap_or_else(|| "0".to_string());
                if num_id != "0" {
                    let kind = ctx
                        .numbering_kind
                        .get(&(num_id.clone(), ilvl))
                        .or_else(|| ctx.numbering_kind.get(&(num_id.clone(), 0)))
                        .copied()
                        .unwrap_or(if num_id == "2" {
                            ListKind::Ordered
                        } else {
                            ListKind::Bullet
                        });
                    props.list_info = Some((kind, ilvl, num_id));
                }
            }
            _ => {}
        }
    }
    if props.align.is_none() {
        props.align = style_align;
    }
    props
}

fn render_paragraph_top_block(
    docx_index: usize,
    raw_p_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> RenderedTopBlock {
    if is_protected_complex_element("w:p", raw_p_xml) {
        let fallback_text = extract_plain_text_from_w_t(raw_p_xml);
        let display = if fallback_text.trim().is_empty() {
            "[复杂对象]".to_string()
        } else {
            escape_html_text(&fallback_text)
        };
        return RenderedTopBlock::Normal(format!(
            r#"<p data-docx-index="{docx_index}" data-docx-protected="1">{display}</p>"#
        ));
    }

    let Some(p_span) = direct_child_elements(raw_p_xml).into_iter().next() else {
        return RenderedTopBlock::Normal(format!(r#"<p data-docx-index="{docx_index}"></p>"#));
    };
    let p_inner = p_span.inner_xml(raw_p_xml);
    let ppr = find_first_child(p_inner, "w:pPr")
        .map(|el| parse_paragraph_props(el.inner_xml(p_inner), ctx))
        .unwrap_or_default();
    let inner_html = render_paragraph_children_html(p_inner, ctx, metrics);

    if let Some((kind, _ilvl, _num_id)) = ppr.list_info {
        return RenderedTopBlock::ListItem {
            kind,
            docx_index,
            align: ppr.align,
            inner_html,
        };
    }

    let mut attr_str = format!(r#" data-docx-index="{docx_index}""#);
    if ppr.is_title {
        let sid = ppr.style_id.as_deref().unwrap_or("Title");
        attr_str.push_str(&format!(
            r#" data-docx-style-id="{}" data-docx-style-role="title""#,
            escape_html_attr(sid)
        ));
    } else if ppr.is_subtitle {
        let sid = ppr.style_id.as_deref().unwrap_or("Subtitle");
        attr_str.push_str(&format!(
            r#" data-docx-style-id="{}" data-docx-style-role="subtitle""#,
            escape_html_attr(sid)
        ));
    } else if let Some(ref sid) = ppr.style_id {
        if !sid.eq_ignore_ascii_case("Normal") && !sid.eq_ignore_ascii_case("a") && !ppr.is_quote {
            attr_str.push_str(&format!(r#" data-docx-style-id="{}""#, escape_html_attr(sid)));
        }
    }

    let mut block_styles = Vec::new();
    if let Some(ref align) = ppr.align {
        if align != "left" {
            block_styles.push(format!("text-align: {align}"));
        }
    }
    if ppr.is_title || ppr.is_subtitle || ppr.heading_level.is_some() {
        if let Some(ref c) = ppr.style_color {
            block_styles.push(format!("color: #{c}"));
        }
        if let Some(sz) = ppr.style_font_size_half_pt {
            block_styles.push(format!("font-size: {}", format_half_pt_as_css_pt(sz)));
        }
        if let Some(ref ff) = ppr.style_font_family {
            block_styles.push(format!("font-family: {}", escape_html_attr(ff)));
        }
    }
    if let Some(ref shd) = ppr.shading_hex {
        block_styles.push(format!("background-color: #{shd}"));
    }
    if let Some(ref bdr) = ppr.border_bottom_color {
        block_styles.push(format!("border-bottom: 1px solid #{bdr}"));
    }
    if let Some(line) = ppr.line_spacing_twips {
        if ppr.line_rule.as_deref() == Some("exact") {
            block_styles.push(format!("line-height: {}pt", line as f64 / 20.0));
        } else {
            let mult = (line as f64) / 240.0;
            block_styles.push(format!("line-height: {mult:.2}"));
        }
    }
    if let Some(before) = ppr.space_before_twips {
        if before > 0 {
            block_styles.push(format!("margin-top: {}pt", before as f64 / 20.0));
        }
    }
    if let Some(after) = ppr.space_after_twips {
        if after > 0 {
            block_styles.push(format!("margin-bottom: {}pt", after as f64 / 20.0));
        }
    }
    if let Some(left) = ppr.indent_left_twips {
        if left > 0 {
            block_styles.push(format!("margin-left: {}pt", left as f64 / 20.0));
        }
    }
    if let Some(right) = ppr.indent_right_twips {
        if right > 0 {
            block_styles.push(format!("margin-right: {}pt", right as f64 / 20.0));
        }
    }
    if let Some(first) = ppr.indent_first_line_twips {
        if first != 0 {
            block_styles.push(format!("text-indent: {}pt", first as f64 / 20.0));
        }
    }
    if ppr.page_break_before {
        attr_str.push_str(r#" data-page-break="before""#);
    }
    if !block_styles.is_empty() {
        attr_str.push_str(&format!(r#" style="{}""#, block_styles.join("; ")));
    }
    if let Some(lvl) = ppr.heading_level {
        let lvl = lvl.clamp(1, 6);
        return RenderedTopBlock::Normal(format!("<h{lvl}{attr_str}>{inner_html}</h{lvl}>"));
    }
    if ppr.is_quote {
        return RenderedTopBlock::Normal(format!(
            "<blockquote{attr_str}><p>{inner_html}</p></blockquote>"
        ));
    }
    RenderedTopBlock::Normal(format!("<p{attr_str}>{inner_html}</p>"))
}

#[derive(Debug, Clone)]
enum RawVmerge {
    None,
    Restart,
    Continue,
}

#[derive(Debug, Clone)]
struct RawParsedCell {
    col_start: usize,
    colspan: usize,
    vmerge: RawVmerge,
    shading_hex: Option<String>,
    inner_html: String,
}

fn render_table_top_block(
    docx_index: usize,
    raw_tbl_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> String {
    let Some(tbl_span) = direct_child_elements(raw_tbl_xml).into_iter().next() else {
        return format!(r#"<table data-docx-index="{docx_index}"><tbody></tbody></table>"#);
    };
    let tbl_inner = tbl_span.inner_xml(raw_tbl_xml);
    let mut raw_rows: Vec<(bool, Vec<RawParsedCell>)> = Vec::new();

    for row_el in direct_child_elements(tbl_inner) {
        if row_el.name != "w:tr" {
            continue;
        }
        let tr_inner = row_el.inner_xml(tbl_inner);
        let is_header = find_first_child(tr_inner, "w:trPr")
            .and_then(|trpr| find_first_child(trpr.inner_xml(tr_inner), "w:tblHeader"))
            .is_some();
        let mut cells = Vec::new();
        let mut col_cursor = 0usize;
        for cell_el in direct_child_elements(tr_inner) {
            if cell_el.name != "w:tc" {
                continue;
            }
            let tc_inner = cell_el.inner_xml(tr_inner);
            let mut colspan = 1usize;
            let mut vmerge = RawVmerge::None;
            let mut shading_hex = None;
            if let Some(tcpr) = find_first_child(tc_inner, "w:tcPr") {
                let tcpr_inner = tcpr.inner_xml(tc_inner);
                if let Some(gs) = find_first_child(tcpr_inner, "w:gridSpan") {
                    if let Some(n) = xml_attr(gs.open_tag(tcpr_inner), "w:val")
                        .and_then(|v| v.parse::<usize>().ok())
                    {
                        colspan = n.max(1);
                    }
                }
                if let Some(vm) = find_first_child(tcpr_inner, "w:vMerge") {
                    let val = xml_attr(vm.open_tag(tcpr_inner), "w:val")
                        .unwrap_or_else(|| "continue".to_string());
                    if val.eq_ignore_ascii_case("restart") {
                        vmerge = RawVmerge::Restart;
                    } else {
                        vmerge = RawVmerge::Continue;
                    }
                }
                if let Some(shd) = find_first_child(tcpr_inner, "w:shd") {
                    let shd_open = shd.open_tag(tcpr_inner);
                    if let Some(hex) = resolve_shading_color_from_open_tag(shd_open, &ctx.theme) {
                        metrics.cell_shading.detected_shaded_cells += 1;
                        metrics.cell_shading.restored_cells += 1;
                        shading_hex = Some(format!("#{hex}"));
                    }
                }
            }

            let mut cell_paragraphs = Vec::new();
            for p_el in direct_child_elements(tc_inner) {
                if p_el.name == "w:p" {
                    let p_inner = p_el.inner_xml(tc_inner);
                    let ppr = find_first_child(p_inner, "w:pPr")
                        .map(|el| parse_paragraph_props(el.inner_xml(p_inner), ctx))
                        .unwrap_or_default();
                    let p_html = render_paragraph_children_html(p_inner, ctx, metrics);
                    let mut p_styles = Vec::new();
                    if let Some(ref a) = ppr.align {
                        if a != "left" {
                            p_styles.push(format!("text-align: {a}"));
                        }
                    }
                    if let Some(ref shd) = ppr.shading_hex {
                        p_styles.push(format!("background-color: #{shd}"));
                    }
                    let align_attr = if p_styles.is_empty() {
                        String::new()
                    } else {
                        format!(r#" style="{}""#, p_styles.join("; "))
                    };
                    cell_paragraphs.push(format!("<p{align_attr}>{p_html}</p>"));
                }
            }
            if cell_paragraphs.is_empty() {
                cell_paragraphs.push("<p></p>".to_string());
            }
            cells.push(RawParsedCell {
                col_start: col_cursor,
                colspan,
                vmerge,
                shading_hex,
                inner_html: cell_paragraphs.join(""),
            });
            col_cursor += colspan;
        }
        raw_rows.push((is_header, cells));
    }

    // 计算 vMerge restart 对应的 rowspan
    let mut rows_html = String::new();
    for r_idx in 0..raw_rows.len() {
        let (is_header, ref cells) = raw_rows[r_idx];
        let cell_tag = if is_header || (r_idx == 0 && raw_rows.len() > 1 && raw_rows.iter().all(|(h, _)| !*h)) {
            if is_header {
                "th"
            } else {
                "td"
            }
        } else {
            "td"
        };
        let mut tr_inner_html = String::new();
        for cell in cells {
            if matches!(cell.vmerge, RawVmerge::Continue) {
                continue;
            }
            let mut rowspan = 1usize;
            if matches!(cell.vmerge, RawVmerge::Restart) {
                for next_r in (r_idx + 1)..raw_rows.len() {
                    let next_cell = raw_rows[next_r]
                        .1
                        .iter()
                        .find(|c| c.col_start == cell.col_start && c.colspan == cell.colspan);
                    if let Some(nc) = next_cell {
                        if matches!(nc.vmerge, RawVmerge::Continue) {
                            rowspan += 1;
                            continue;
                        }
                    }
                    break;
                }
            }
            let mut attrs = String::new();
            if cell.colspan > 1 {
                attrs.push_str(&format!(r#" colspan="{}""#, cell.colspan));
            }
            if rowspan > 1 {
                attrs.push_str(&format!(r#" rowspan="{}""#, rowspan));
            }
            if let Some(ref hex) = cell.shading_hex {
                attrs.push_str(&format!(
                    r#" data-binder-cell-shading="{hex}" style="background-color:{hex}""#
                ));
            }
            tr_inner_html.push_str(&format!(
                "<{cell_tag}{attrs}>{}</{cell_tag}>",
                cell.inner_html
            ));
        }
        rows_html.push_str(&format!("<tr>{tr_inner_html}</tr>"));
    }

    format!(r#"<table data-docx-index="{docx_index}"><tbody>{rows_html}</tbody></table>"#)
}

fn assemble_top_blocks_html(blocks: Vec<RenderedTopBlock>) -> String {
    let mut out = String::new();
    let mut open_list: Option<ListKind> = None;

    for block in blocks {
        match block {
            RenderedTopBlock::ListItem {
                kind,
                docx_index,
                align,
                inner_html,
            } => {
                if open_list != Some(kind) {
                    if let Some(prev_kind) = open_list.take() {
                        out.push_str(match prev_kind {
                            ListKind::Bullet => "</ul>",
                            ListKind::Ordered => "</ol>",
                        });
                    }
                    out.push_str(match kind {
                        ListKind::Bullet => "<ul>",
                        ListKind::Ordered => "<ol>",
                    });
                    open_list = Some(kind);
                }
                let align_attr = align
                    .as_deref()
                    .filter(|a| *a != "left")
                    .map(|a| format!(r#" style="text-align: {a}""#))
                    .unwrap_or_default();
                out.push_str(&format!(
                    r#"<li data-docx-index="{docx_index}"><p data-docx-index="{docx_index}"{align_attr}>{inner_html}</p></li>"#
                ));
            }
            RenderedTopBlock::Normal(html) => {
                if let Some(prev_kind) = open_list.take() {
                    out.push_str(match prev_kind {
                        ListKind::Bullet => "</ul>",
                        ListKind::Ordered => "</ol>",
                    });
                }
                out.push_str(&html);
            }
        }
    }

    if let Some(prev_kind) = open_list.take() {
        out.push_str(match prev_kind {
            ListKind::Bullet => "</ul>",
            ListKind::Ordered => "</ol>",
        });
    }
    out
}

fn parse_docx_bytes_to_raw_html_and_context(
    source_docx: &[u8],
    work_dir: Option<&Path>,
) -> Result<(String, DocxPackageContext, Vec<RawBodyElement>, OpenMetrics), IpcError> {
    let mut archive = ZipArchive::new(Cursor::new(source_docx))
        .map_err(|e| convert_fail(format!("解析 docx ZIP 失败: {e}")))?;

    let mut document_xml = String::new();
    let mut styles_xml = String::new();
    let mut theme_xml = String::new();
    let mut numbering_xml = String::new();
    let mut rels_xml = String::new();
    let mut detected_resources = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| convert_fail(format!("读取 docx 条目失败: {e}")))?;
        let name = entry.name().to_string();
        if name == "word/document.xml" {
            entry
                .read_to_string(&mut document_xml)
                .map_err(|e| convert_fail(format!("读取 word/document.xml 失败: {e}")))?;
        } else if name == "word/styles.xml" {
            let _ = entry.read_to_string(&mut styles_xml);
        } else if name == "word/theme/theme1.xml" {
            let _ = entry.read_to_string(&mut theme_xml);
        } else if name == "word/numbering.xml" {
            let _ = entry.read_to_string(&mut numbering_xml);
        } else if name == "word/_rels/document.xml.rels" {
            let _ = entry.read_to_string(&mut rels_xml);
        } else if name.starts_with("word/media/") && !name.ends_with('/') {
            detected_resources += 1;
            if let Some(dir) = work_dir {
                let rel_media = name.trim_start_matches("word/");
                let dest = dir.join(rel_media);
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)
                        .map_err(|e| convert_fail(format!("创建媒体目录失败: {e}")))?;
                }
                let mut media_bytes = Vec::new();
                entry
                    .read_to_end(&mut media_bytes)
                    .map_err(|e| convert_fail(format!("读取媒体资源 {name} 失败: {e}")))?;
                std::fs::write(&dest, &media_bytes)
                    .map_err(|e| convert_fail(format!("写入媒体资源 {name} 失败: {e}")))?;
            }
        }
    }

    if document_xml.is_empty() {
        return Err(convert_fail("docx 缺少 word/document.xml"));
    }

    let theme = parse_theme_xml(&theme_xml);
    let styles = parse_styles_xml_with_theme(&styles_xml, &theme);
    let (numbering_kind, default_bullet_num_id, default_ordered_num_id) =
        parse_numbering_xml(&numbering_xml);
    let relationships = parse_rels_xml(&rels_xml);
    let ctx = DocxPackageContext {
        theme,
        styles,
        numbering_kind,
        default_bullet_num_id,
        default_ordered_num_id,
        relationships,
    };

    let (_prefix, elements, _sect_pr, _suffix) = split_document_body(&document_xml)?;
    let mut metrics = OpenMetrics {
        color: ColorRecovery::default(),
        cell_shading: CellShadingRecovery::default(),
        detected_images: 0,
        restored_images: 0,
        detected_sized_images: 0,
        restored_sized_images: 0,
        detected_resources,
    };

    let mut rendered_blocks = Vec::with_capacity(elements.len());
    for elem in &elements {
        match elem.name.as_str() {
            "w:p" => {
                rendered_blocks.push(render_paragraph_top_block(
                    elem.docx_index,
                    &elem.raw_xml,
                    &ctx,
                    &mut metrics,
                ));
            }
            "w:tbl" => {
                rendered_blocks.push(RenderedTopBlock::Normal(render_table_top_block(
                    elem.docx_index,
                    &elem.raw_xml,
                    &ctx,
                    &mut metrics,
                )));
            }
            _ => {
                let fallback_text = extract_plain_text_from_w_t(&elem.raw_xml);
                let display = if fallback_text.trim().is_empty() {
                    "[复杂块]".to_string()
                } else {
                    escape_html_text(&fallback_text)
                };
                rendered_blocks.push(RenderedTopBlock::Normal(format!(
                    r#"<p data-docx-index="{}" data-docx-protected="1">{display}</p>"#,
                    elem.docx_index
                )));
            }
        }
    }

    let raw_html = assemble_top_blocks_html(rendered_blocks);
    Ok((raw_html, ctx, elements, metrics))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-018, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-018
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=docxFilePathAndWorkdir | out=editableHtmlWithStylesAndMetrics(nativeOOXMLZeroPandoc)
 */
/// 原生打开侧：解析 `.docx` 并生成编辑器 HTML 与样式恢复报告（零 Pandoc 进程）。
pub fn docx_to_edit_html(docx_path: &Path, work_dir: &Path) -> Result<EditHtml, IpcError> {
    std::fs::create_dir_all(work_dir).map_err(|e| convert_fail(e.to_string()))?;
    let source_docx = std::fs::read(docx_path).map_err(|e| convert_fail(e.to_string()))?;
    let (raw_html, _ctx, _elements, metrics) =
        parse_docx_bytes_to_raw_html_and_context(&source_docx, Some(work_dir))?;

    let html = block_backfill::inject_missing_data_block_ids(&raw_html);
    let image_recovery = image_media::inspect_recovery(&source_docx, &html, work_dir)
        .unwrap_or_else(|_| ImageRecovery {
            detected_images: metrics.detected_images,
            restored_images: metrics.restored_images,
            unrecovered_images: metrics
                .detected_images
                .saturating_sub(metrics.restored_images),
            detected_resources: metrics.detected_resources,
            restored_resources: metrics.restored_images,
            detected_sized_images: metrics.detected_sized_images,
            restored_sized_images: metrics.restored_sized_images,
            unrecovered_sized_images: metrics
                .detected_sized_images
                .saturating_sub(metrics.restored_sized_images),
            missing_resources: Vec::new(),
        });
    let style_report = style_subset::inspect_html(
        &html,
        metrics.color,
        metrics.cell_shading,
        image_recovery,
    );
    Ok(EditHtml { html, style_report })
}

// ============================================================================
// 6. 保存侧：HTML 规范化块解析 + 手术式块级 Patch 与 OOXML 生成
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
enum NormalizedRun {
    Text {
        text: String,
        bold: bool,
        italic: bool,
        underline: bool,
        strike: bool,
        vert_align: Option<String>,
        code: bool,
        color: Option<String>,
        highlight: Option<String>,
        font_size_half_pt: Option<u32>,
        font_family: Option<String>,
        link_href: Option<String>,
    },
    LineBreak,
    Image {
        src: String,
        alt: String,
        width_emu: Option<u64>,
        height_emu: Option<u64>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct NormalizedParagraph {
    style_id: Option<String>,
    style_role: Option<String>,
    heading_level: Option<u8>,
    is_quote: bool,
    list_kind: Option<ListKind>,
    list_level: u8,
    align: Option<String>,
    line_height_240: Option<u32>,
    space_before_twips: Option<u32>,
    space_after_twips: Option<u32>,
    indent_left_twips: Option<u32>,
    indent_right_twips: Option<u32>,
    indent_first_line_twips: Option<u32>,
    shading_hex: Option<String>,
    border_bottom_color: Option<String>,
    page_break_before: bool,
    runs: Vec<NormalizedRun>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct NormalizedTableCell {
    is_header: bool,
    colspan: usize,
    rowspan: usize,
    shading_hex: Option<String>,
    paragraphs: Vec<NormalizedParagraph>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct NormalizedTable {
    rows: Vec<Vec<NormalizedTableCell>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum NormalizedBlockContent {
    Paragraph(NormalizedParagraph),
    Table(NormalizedTable),
    Protected,
}

#[derive(Debug, Clone)]
struct ParsedHtmlTopBlock {
    docx_index: Option<usize>,
    protected: bool,
    content: NormalizedBlockContent,
}

#[derive(Debug, Clone, Default)]
struct ActiveInlineMarks {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    vert_align: Option<String>,
    code: bool,
    color: Option<String>,
    highlight: Option<String>,
    font_size_half_pt: Option<u32>,
    font_family: Option<String>,
    link_href: Option<String>,
}

fn parse_inline_html(inner_html: &str, marks: &ActiveInlineMarks, out: &mut Vec<NormalizedRun>) {
    let mut pos = 0usize;
    while pos < inner_html.len() {
        let Some(rel_lt) = inner_html[pos..].find('<') else {
            let text = unescape_entities(&inner_html[pos..]);
            push_normalized_text(out, &text, marks);
            break;
        };
        let lt = pos + rel_lt;
        if lt > pos {
            let text = unescape_entities(&inner_html[pos..lt]);
            push_normalized_text(out, &text, marks);
        }
        let rest = &inner_html[lt..];
        if rest.starts_with("<!--") {
            pos = rest.find("-->").map_or(inner_html.len(), |e| lt + e + 3);
            continue;
        }
        let Some(tag_end) = find_xml_tag_end(inner_html, lt) else {
            let text = unescape_entities(&inner_html[lt..]);
            push_normalized_text(out, &text, marks);
            break;
        };
        let open_tag = &inner_html[lt..tag_end];
        if open_tag.starts_with("</") {
            pos = tag_end;
            continue;
        }
        let tag_name = extract_tag_name(open_tag).to_ascii_lowercase();
        let self_closing = open_tag.trim_end().ends_with("/>")
            || matches!(tag_name.as_str(), "br" | "img" | "hr");

        if tag_name == "br" {
            out.push(NormalizedRun::LineBreak);
            pos = tag_end;
            continue;
        }
        if tag_name == "img" {
            let src = xml_attr(open_tag, "data-binder-media-src")
                .or_else(|| xml_attr(open_tag, "src"))
                .unwrap_or_default();
            let alt = xml_attr(open_tag, "alt").unwrap_or_default();
            let width_emu = html_img_dimension_emu(open_tag, "width");
            let height_emu = html_img_dimension_emu(open_tag, "height");
            out.push(NormalizedRun::Image {
                src,
                alt,
                width_emu,
                height_emu,
            });
            pos = tag_end;
            continue;
        }
        if self_closing {
            pos = tag_end;
            continue;
        }

        // 查找匹配闭合标签
        let (inner_end, close_end) = find_matching_html_close(inner_html, tag_end, &tag_name);
        let child_inner = &inner_html[tag_end..inner_end];
        let mut next_marks = marks.clone();
        match tag_name.as_str() {
            "strong" | "b" => next_marks.bold = true,
            "em" | "i" => next_marks.italic = true,
            "u" => next_marks.underline = true,
            "s" | "strike" | "del" => next_marks.strike = true,
            "sup" => next_marks.vert_align = Some("superscript".to_string()),
            "sub" => next_marks.vert_align = Some("subscript".to_string()),
            "code" => next_marks.code = true,
            "mark" => {
                let color = xml_attr(open_tag, "data-color")
                    .or_else(|| extract_css_prop(open_tag, "background-color"))
                    .unwrap_or_else(|| "#ffff00".to_string());
                next_marks.highlight = Some(color.to_ascii_lowercase());
            }
            "a" => {
                if let Some(href) = xml_attr(open_tag, "href") {
                    next_marks.link_href = Some(href);
                }
            }
            "span" => {
                if let Some(c) = extract_css_prop(open_tag, "color")
                    .and_then(|v| normalize_hex_color(&v))
                {
                    next_marks.color = Some(c);
                }
                if let Some(bg) = extract_css_prop(open_tag, "background-color") {
                    let norm_bg = bg.trim().to_ascii_lowercase();
                    if !matches!(
                        norm_bg.as_str(),
                        "transparent" | "inherit" | "initial" | "none" | "rgba(0, 0, 0, 0)"
                    ) {
                        if next_marks.highlight.is_none() {
                            next_marks.highlight = Some(bg);
                        }
                    }
                }
                if let Some(fs) = extract_css_prop(open_tag, "font-size")
                    .and_then(|v| css_font_size_to_half_pt(&v))
                {
                    next_marks.font_size_half_pt = Some(fs);
                }
                if let Some(ff) = extract_css_prop(open_tag, "font-family") {
                    let clean = ff.trim().trim_matches('"').trim_matches('\'').to_string();
                    if !clean.is_empty() {
                        next_marks.font_family = Some(clean);
                    }
                }
            }
            _ => {}
        }
        parse_inline_html(child_inner, &next_marks, out);
        pos = close_end;
    }
}

fn push_normalized_text(out: &mut Vec<NormalizedRun>, text: &str, marks: &ActiveInlineMarks) {
    if text.is_empty() {
        return;
    }
    if let Some(NormalizedRun::Text {
        text: prev_text,
        bold,
        italic,
        underline,
        strike,
        vert_align,
        code,
        color,
        highlight,
        font_size_half_pt,
        font_family,
        link_href,
    }) = out.last_mut()
    {
        if *bold == marks.bold
            && *italic == marks.italic
            && *underline == marks.underline
            && *strike == marks.strike
            && *vert_align == marks.vert_align
            && *code == marks.code
            && *color == marks.color
            && *highlight == marks.highlight
            && *font_size_half_pt == marks.font_size_half_pt
            && *font_family == marks.font_family
            && *link_href == marks.link_href
        {
            prev_text.push_str(text);
            return;
        }
    }
    out.push(NormalizedRun::Text {
        text: text.to_string(),
        bold: marks.bold,
        italic: marks.italic,
        underline: marks.underline,
        strike: marks.strike,
        vert_align: marks.vert_align.clone(),
        code: marks.code,
        color: marks.color.clone(),
        highlight: marks.highlight.clone(),
        font_size_half_pt: marks.font_size_half_pt,
        font_family: marks.font_family.clone(),
        link_href: marks.link_href.clone(),
    });
}

fn find_matching_html_close(html: &str, after_open: usize, tag_name: &str) -> (usize, usize) {
    let mut depth = 1usize;
    let mut cursor = after_open;
    while let Some(rel_lt) = html[cursor..].find('<') {
        let lt = cursor + rel_lt;
        let rest = &html[lt..];
        if rest.starts_with("<!--") {
            cursor = rest.find("-->").map_or(html.len(), |e| lt + e + 3);
            continue;
        }
        let Some(tag_end) = find_xml_tag_end(html, lt) else {
            break;
        };
        let tag = &html[lt..tag_end];
        let name = extract_tag_name(tag).to_ascii_lowercase();
        if tag.starts_with("</") {
            if name == tag_name {
                depth -= 1;
                if depth == 0 {
                    return (lt, tag_end);
                }
            }
        } else if !tag.trim_end().ends_with("/>")
            && !matches!(name.as_str(), "br" | "img" | "hr")
            && name == tag_name
        {
            depth += 1;
        }
        cursor = tag_end;
    }
    (html.len(), html.len())
}

fn extract_css_prop(open_tag: &str, prop_name: &str) -> Option<String> {
    let style = xml_attr(open_tag, "style")?;
    for decl in style.split(';') {
        let Some((k, v)) = decl.split_once(':') else {
            continue;
        };
        if k.trim().eq_ignore_ascii_case(prop_name) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn extract_html_align(open_tag: &str) -> Option<String> {
    let raw = extract_css_prop(open_tag, "text-align")
        .or_else(|| xml_attr(open_tag, "align"))?;
    match raw.trim().to_ascii_lowercase().as_str() {
        "center" => Some("center".to_string()),
        "right" | "end" => Some("right".to_string()),
        "justify" | "both" => Some("justify".to_string()),
        _ => None,
    }
}

fn css_length_to_twips(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "0" || s == "0px" || s == "0pt" {
        return None;
    }
    let val = if let Some(num) = s.strip_suffix("pt") {
        num.trim().parse::<f64>().ok()? * 20.0
    } else if let Some(num) = s.strip_suffix("px") {
        num.trim().parse::<f64>().ok()? * 15.0
    } else if let Some(num) = s.strip_suffix("em") {
        num.trim().parse::<f64>().ok()? * 240.0
    } else if let Some(num) = s.strip_suffix("in") {
        num.trim().parse::<f64>().ok()? * 1440.0
    } else if let Some(num) = s.strip_suffix("cm") {
        num.trim().parse::<f64>().ok()? * 566.929
    } else {
        s.parse::<f64>().ok()? * 20.0
    };
    if val <= 0.0 {
        None
    } else {
        Some(val.round() as u32)
    }
}

fn css_line_height_to_240(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "normal" {
        return None;
    }
    let mult = if let Some(pct) = s.strip_suffix('%') {
        pct.trim().parse::<f64>().ok()? / 100.0
    } else {
        s.parse::<f64>().ok()?
    };
    if mult <= 0.0 {
        None
    } else {
        Some((mult * 240.0).round() as u32)
    }
}

fn extract_paragraph_base_from_open_tag(open_tag: &str) -> NormalizedParagraph {
    let style_id = xml_attr(open_tag, "data-docx-style-id").filter(|s| !s.trim().is_empty());
    let style_role = xml_attr(open_tag, "data-docx-style-role").filter(|s| !s.trim().is_empty());
    let align = extract_html_align(open_tag);
    let line_height_240 = extract_css_prop(open_tag, "line-height")
        .and_then(|v| css_line_height_to_240(&v));
    let space_before_twips = extract_css_prop(open_tag, "margin-top")
        .and_then(|v| css_length_to_twips(&v));
    let space_after_twips = extract_css_prop(open_tag, "margin-bottom")
        .and_then(|v| css_length_to_twips(&v));
    let indent_left_twips = extract_css_prop(open_tag, "margin-left")
        .or_else(|| extract_css_prop(open_tag, "padding-left"))
        .and_then(|v| css_length_to_twips(&v));
    let indent_right_twips = extract_css_prop(open_tag, "margin-right")
        .and_then(|v| css_length_to_twips(&v));
    let indent_first_line_twips = extract_css_prop(open_tag, "text-indent")
        .and_then(|v| css_length_to_twips(&v));
    let shading_hex = extract_css_prop(open_tag, "background-color")
        .and_then(|v| normalize_hex_color(&v));
    let border_bottom_color = extract_css_prop(open_tag, "border-bottom").and_then(|v| {
        let lower = v.to_ascii_lowercase();
        if lower.contains("none") {
            None
        } else if let Some(rgb_idx) = lower.find("rgb(") {
            let tail = &v[rgb_idx..];
            let end = tail.find(')').map_or(tail.len(), |i| i + 1);
            normalize_hex_color(&tail[..end]).or_else(|| Some("CBD5E1".to_string()))
        } else {
            v.split_whitespace()
                .find_map(normalize_hex_color)
                .or_else(|| Some("CBD5E1".to_string()))
        }
    });
    let page_break_before = xml_attr(open_tag, "data-page-break")
        .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("before"))
        || extract_css_prop(open_tag, "page-break-before")
            .is_some_and(|v| v.eq_ignore_ascii_case("always"));

    NormalizedParagraph {
        style_id,
        style_role,
        align,
        line_height_240,
        space_before_twips,
        space_after_twips,
        indent_left_twips,
        indent_right_twips,
        indent_first_line_twips,
        shading_hex,
        border_bottom_color,
        page_break_before,
        ..NormalizedParagraph::default()
    }
}

fn html_img_dimension_emu(open_tag: &str, name: &str) -> Option<u64> {
    xml_attr(open_tag, name)
        .and_then(|v| css_length_to_emu(&v, true))
        .or_else(|| extract_css_prop(open_tag, name).and_then(|v| css_length_to_emu(&v, false)))
}

fn parse_html_table(table_inner_html: &str) -> NormalizedTable {
    let mut rows = Vec::new();
    // 支持 <thead> / <tbody> / <tfoot> 或直接 <tr>
    let mut tr_containers = Vec::new();
    for el in direct_child_elements(table_inner_html) {
        let name = el.name.to_ascii_lowercase();
        if matches!(name.as_str(), "thead" | "tbody" | "tfoot") {
            let section_inner = el.inner_xml(table_inner_html);
            for tr in direct_child_elements(section_inner) {
                if tr.name.eq_ignore_ascii_case("tr") {
                    tr_containers.push((
                        name == "thead",
                        tr.inner_xml(section_inner).to_string(),
                    ));
                }
            }
        } else if name == "tr" {
            tr_containers.push((false, el.inner_xml(table_inner_html).to_string()));
        }
    }

    for (in_thead, tr_inner) in tr_containers {
        let mut cells = Vec::new();
        for cell_el in direct_child_elements(&tr_inner) {
            let cell_tag = cell_el.name.to_ascii_lowercase();
            if cell_tag != "td" && cell_tag != "th" {
                continue;
            }
            let open = cell_el.open_tag(&tr_inner);
            let is_header = in_thead || cell_tag == "th";
            let colspan = xml_attr(open, "colspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let rowspan = xml_attr(open, "rowspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let shading_hex = xml_attr(open, "data-binder-cell-shading")
                .or_else(|| extract_css_prop(open, "background-color"))
                .and_then(|v| normalize_hex_color(&v));

            let cell_inner = cell_el.inner_xml(&tr_inner);
            let child_elems = direct_child_elements(cell_inner);
            let mut paragraphs = Vec::new();
            let has_block_p = child_elems
                .iter()
                .any(|e| matches!(e.name.to_ascii_lowercase().as_str(), "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"));
            if has_block_p {
                for p_el in child_elems {
                    let p_name = p_el.name.to_ascii_lowercase();
                    if matches!(p_name.as_str(), "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
                        let p_open = p_el.open_tag(cell_inner);
                        let mut p = extract_paragraph_base_from_open_tag(p_open);
                        parse_inline_html(
                            p_el.inner_xml(cell_inner),
                            &ActiveInlineMarks::default(),
                            &mut p.runs,
                        );
                        paragraphs.push(p);
                    }
                }
            } else {
                let mut runs = Vec::new();
                parse_inline_html(cell_inner, &ActiveInlineMarks::default(), &mut runs);
                paragraphs.push(NormalizedParagraph {
                    align: extract_html_align(open),
                    runs,
                    ..NormalizedParagraph::default()
                });
            }
            if paragraphs.is_empty() {
                paragraphs.push(NormalizedParagraph::default());
            }
            cells.push(NormalizedTableCell {
                is_header,
                colspan,
                rowspan,
                shading_hex,
                paragraphs,
            });
        }
        if !cells.is_empty() {
            rows.push(cells);
        }
    }
    NormalizedTable { rows }
}

fn parse_html_list_items(
    list_inner_html: &str,
    kind: ListKind,
    level: u8,
    out: &mut Vec<ParsedHtmlTopBlock>,
) {
    for li_el in direct_child_elements(list_inner_html) {
        if !li_el.name.eq_ignore_ascii_case("li") {
            continue;
        }
        let li_open = li_el.open_tag(list_inner_html);
        let li_docx_index = xml_attr(li_open, "data-docx-index").and_then(|v| v.parse().ok());
        let li_inner = li_el.inner_xml(list_inner_html);
        let li_children = direct_child_elements(li_inner);

        // 若 <li> 内含 <p> 或嵌套 <ul>/<ol>
        let has_p_or_list = li_children.iter().any(|c| {
            matches!(
                c.name.to_ascii_lowercase().as_str(),
                "p" | "ul" | "ol"
            )
        });
        if has_p_or_list {
            for child in li_children {
                let cname = child.name.to_ascii_lowercase();
                if cname == "p" {
                    let p_open = child.open_tag(li_inner);
                    let docx_index = xml_attr(p_open, "data-docx-index")
                        .and_then(|v| v.parse().ok())
                        .or(li_docx_index);
                    let mut p = extract_paragraph_base_from_open_tag(p_open);
                    if p.align.is_none() {
                        p.align = extract_html_align(li_open);
                    }
                    p.list_kind = Some(kind);
                    p.list_level = level;
                    parse_inline_html(
                        child.inner_xml(li_inner),
                        &ActiveInlineMarks::default(),
                        &mut p.runs,
                    );
                    out.push(ParsedHtmlTopBlock {
                        docx_index,
                        protected: false,
                        content: NormalizedBlockContent::Paragraph(p),
                    });
                } else if cname == "ul" {
                    parse_html_list_items(
                        child.inner_xml(li_inner),
                        ListKind::Bullet,
                        (level + 1).min(8),
                        out,
                    );
                } else if cname == "ol" {
                    parse_html_list_items(
                        child.inner_xml(li_inner),
                        ListKind::Ordered,
                        (level + 1).min(8),
                        out,
                    );
                }
            }
        } else {
            let mut p = extract_paragraph_base_from_open_tag(li_open);
            p.list_kind = Some(kind);
            p.list_level = level;
            parse_inline_html(li_inner, &ActiveInlineMarks::default(), &mut p.runs);
            out.push(ParsedHtmlTopBlock {
                docx_index: li_docx_index,
                protected: false,
                content: NormalizedBlockContent::Paragraph(p),
            });
        }
    }
}

fn parse_html_to_top_blocks(html: &str) -> Vec<ParsedHtmlTopBlock> {
    let mut out = Vec::new();
    let top_elements = direct_child_elements(html);
    if top_elements.is_empty() && !html.trim().is_empty() {
        let mut runs = Vec::new();
        parse_inline_html(html, &ActiveInlineMarks::default(), &mut runs);
        out.push(ParsedHtmlTopBlock {
            docx_index: None,
            protected: false,
            content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                runs,
                ..NormalizedParagraph::default()
            }),
        });
        return out;
    }

    for el in top_elements {
        let tag = el.name.to_ascii_lowercase();
        let open = el.open_tag(html);
        let docx_index = xml_attr(open, "data-docx-index").and_then(|v| v.parse::<usize>().ok());
        let protected = xml_attr(open, "data-docx-protected").as_deref() == Some("1");
        if protected && docx_index.is_some() {
            out.push(ParsedHtmlTopBlock {
                docx_index,
                protected: true,
                content: NormalizedBlockContent::Protected,
            });
            continue;
        }
        let inner = el.inner_xml(html);
        match tag.as_str() {
            "p" | "div" => {
                let mut p = extract_paragraph_base_from_open_tag(open);
                parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let lvl = tag[1..].parse::<u8>().unwrap_or(1);
                let mut p = extract_paragraph_base_from_open_tag(open);
                p.heading_level = Some(lvl);
                parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "blockquote" => {
                let children = direct_child_elements(inner);
                let inner_content = if children.len() == 1 && children[0].name.eq_ignore_ascii_case("p") {
                    children[0].inner_xml(inner)
                } else {
                    inner
                };
                let mut p = extract_paragraph_base_from_open_tag(open);
                p.is_quote = true;
                parse_inline_html(inner_content, &ActiveInlineMarks::default(), &mut p.runs);
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "pre" => {
                let children = direct_child_elements(inner);
                let code_inner = if children.len() == 1 && children[0].name.eq_ignore_ascii_case("code") {
                    children[0].inner_xml(inner)
                } else {
                    inner
                };
                let mut marks = ActiveInlineMarks::default();
                marks.code = true;
                let mut runs = Vec::new();
                parse_inline_html(code_inner, &marks, &mut runs);
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                        runs,
                        ..NormalizedParagraph::default()
                    }),
                });
            }
            "hr" => {
                let is_page_break = xml_attr(open, "data-page-break")
                    .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                    || xml_attr(open, "class")
                        .is_some_and(|c| c.contains("ed-page-break"));
                let mut p = NormalizedParagraph::default();
                if is_page_break {
                    p.page_break_before = true;
                } else {
                    p.border_bottom_color = Some("CBD5E1".to_string());
                }
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "ul" => {
                parse_html_list_items(inner, ListKind::Bullet, 0, &mut out);
            }
            "ol" => {
                parse_html_list_items(inner, ListKind::Ordered, 0, &mut out);
            }
            "table" => {
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Table(parse_html_table(inner)),
                });
            }
            _ => {
                let mut runs = Vec::new();
                parse_inline_html(el.full_xml(html), &ActiveInlineMarks::default(), &mut runs);
                out.push(ParsedHtmlTopBlock {
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                        runs,
                        ..NormalizedParagraph::default()
                    }),
                });
            }
        }
    }
    out
}

// ============================================================================
// 7. OOXML 块生成器与关系/媒体增量打包器
// ============================================================================

struct PackageBuilderState {
    relationships: BTreeMap<String, DocxRelationship>,
    next_rel_num: u32,
    next_doc_pr_id: u32,
    media_files: BTreeMap<String, Vec<u8>>, // key: "word/media/..."
    bullet_num_id: String,
    ordered_num_id: String,
    needs_numbering_part: bool,
}

impl PackageBuilderState {
    fn new(ctx: &DocxPackageContext, existing_media: BTreeMap<String, Vec<u8>>) -> Self {
        let mut max_rel = 2u32;
        for id in ctx.relationships.keys() {
            if let Some(num) = id.strip_prefix("rId").and_then(|s| s.parse::<u32>().ok()) {
                max_rel = max_rel.max(num);
            }
        }
        Self {
            relationships: ctx.relationships.clone(),
            next_rel_num: max_rel + 1,
            next_doc_pr_id: 1,
            media_files: existing_media,
            bullet_num_id: ctx.default_bullet_num_id.clone(),
            ordered_num_id: ctx.default_ordered_num_id.clone(),
            needs_numbering_part: false,
        }
    }

    fn alloc_rel_id(&mut self) -> String {
        while self
            .relationships
            .contains_key(&format!("rId{}", self.next_rel_num))
        {
            self.next_rel_num += 1;
        }
        let id = format!("rId{}", self.next_rel_num);
        self.next_rel_num += 1;
        id
    }

    fn alloc_doc_pr_id(&mut self) -> u32 {
        let id = self.next_doc_pr_id;
        self.next_doc_pr_id += 1;
        id
    }

    fn register_hyperlink(&mut self, href: &str) -> String {
        for rel in self.relationships.values() {
            if rel.rel_type == REL_TYPE_HYPERLINK
                && rel.target == href
                && rel.target_mode.as_deref() == Some("External")
            {
                return rel.id.clone();
            }
        }
        let id = self.alloc_rel_id();
        self.relationships.insert(
            id.clone(),
            DocxRelationship {
                id: id.clone(),
                rel_type: REL_TYPE_HYPERLINK.to_string(),
                target: href.to_string(),
                target_mode: Some("External".to_string()),
            },
        );
        id
    }

    fn register_image(
        &mut self,
        src: &str,
        media_dir: Option<&Path>,
    ) -> Result<(String, u32, u32), IpcError> {
        // 解析图片字节
        let normalized_rel = src
            .trim()
            .trim_start_matches('/')
            .trim_start_matches("word/");
        let zip_key = if normalized_rel.starts_with("media/") {
            format!("word/{normalized_rel}")
        } else {
            format!("word/media/{normalized_rel}")
        };
        let target_in_rels = zip_key.trim_start_matches("word/").to_string();

        // 优先从 media_dir 读取最新媒体文件；若无 media_dir 则尝试包内既有媒体
        let bytes = if let Some(dir) = media_dir {
            let candidate = dir.join(normalized_rel);
            if candidate.is_file() {
                std::fs::read(&candidate).map_err(|e| {
                    IpcError::new(
                        "DOC_IMAGE_RESOURCE_MISSING",
                        &format!("读取图片媒体 {normalized_rel} 失败: {e}"),
                        true,
                        false,
                    )
                })?
            } else if let Some(existing) = self.media_files.get(&zip_key) {
                existing.clone()
            } else {
                return Err(IpcError::new(
                    "DOC_IMAGE_RESOURCE_MISSING",
                    &format!("图片资源不存在: {normalized_rel}"),
                    true,
                    false,
                ));
            }
        } else if let Some(existing) = self.media_files.get(&zip_key) {
            existing.clone()
        } else {
            return Err(IpcError::new(
                "DOC_IMAGE_RESOURCE_MISSING",
                &format!("缺少媒体目录且包内无该图片资源: {normalized_rel}"),
                true,
                false,
            ));
        };

        let dims = inspect_image_pixel_dimensions(&bytes).unwrap_or((96, 96));
        self.media_files.insert(zip_key, bytes);

        for rel in self.relationships.values() {
            if rel.rel_type == REL_TYPE_IMAGE
                && rel.target.trim_start_matches("../") == target_in_rels
            {
                return Ok((rel.id.clone(), dims.0, dims.1));
            }
        }
        let id = self.alloc_rel_id();
        self.relationships.insert(
            id.clone(),
            DocxRelationship {
                id: id.clone(),
                rel_type: REL_TYPE_IMAGE.to_string(),
                target: target_in_rels,
                target_mode: None,
            },
        );
        Ok((id, dims.0, dims.1))
    }

    fn ensure_numbering_relationship(&mut self) {
        self.needs_numbering_part = true;
        let has_num_rel = self
            .relationships
            .values()
            .any(|r| r.rel_type == REL_TYPE_NUMBERING || r.target.ends_with("numbering.xml"));
        if !has_num_rel {
            let id = self.alloc_rel_id();
            self.relationships.insert(
                id.clone(),
                DocxRelationship {
                    id,
                    rel_type: REL_TYPE_NUMBERING.to_string(),
                    target: "numbering.xml".to_string(),
                    target_mode: None,
                },
            );
        }
    }
}

fn generate_run_ooxml(
    run: &NormalizedRun,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    match run {
        NormalizedRun::LineBreak => Ok("<w:r><w:br/></w:r>".to_string()),
        NormalizedRun::Image {
            src,
            alt,
            width_emu,
            height_emu,
        } => {
            let (r_id, px_w, px_h) = state.register_image(src, media_dir)?;
            let cx = width_emu.unwrap_or_else(|| (px_w as u64) * 9_525);
            let cy = height_emu.unwrap_or_else(|| {
                if let Some(w_emu) = *width_emu {
                    if px_w > 0 {
                        (w_emu * (px_h as u64)) / (px_w as u64)
                    } else {
                        w_emu
                    }
                } else {
                    (px_h as u64) * 9_525
                }
            });
            let doc_pr_id = state.alloc_doc_pr_id();
            let descr = escape_xml_attr(alt);
            let name = format!("Picture {doc_pr_id}");
            Ok(format!(
                concat!(
                    "<w:r><w:drawing>",
                    r#"<wp:inline distT="0" distB="0" distL="0" distR="0">"#,
                    r#"<wp:extent cx="{cx}" cy="{cy}"/>"#,
                    r#"<wp:effectExtent l="0" t="0" r="0" b="0"/>"#,
                    r#"<wp:docPr id="{doc_pr_id}" name="{name}" descr="{descr}"/>"#,
                    "<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>",
                    "<a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">",
                    "<a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">",
                    "<pic:pic xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">",
                    "<pic:nvPicPr>",
                    r#"<pic:cNvPr id="{doc_pr_id}" name="{name}" descr="{descr}"/>"#,
                    "<pic:cNvPicPr/>",
                    "</pic:nvPicPr>",
                    "<pic:blipFill>",
                    r#"<a:blip r:embed="{r_id}"/>"#,
                    "<a:stretch><a:fillRect/></a:stretch>",
                    "</pic:blipFill>",
                    "<pic:spPr>",
                    r#"<a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>"#,
                    r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#,
                    "</pic:spPr>",
                    "</pic:pic>",
                    "</a:graphicData>",
                    "</a:graphic>",
                    "</wp:inline>",
                    "</w:drawing></w:r>"
                ),
                cx = cx,
                cy = cy,
                doc_pr_id = doc_pr_id,
                name = name,
                descr = descr,
                r_id = r_id,
            ))
        }
        NormalizedRun::Text {
            text,
            bold,
            italic,
            underline,
            strike,
            vert_align,
            code,
            color,
            highlight,
            font_size_half_pt,
            font_family,
            link_href,
        } => {
            let mut rpr = String::new();
            if *code {
                rpr.push_str(r#"<w:rStyle w:val="VerbatimChar"/><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>"#);
            } else if let Some(ref ff) = font_family {
                let esc = escape_xml_attr(ff);
                rpr.push_str(&format!(
                    r#"<w:rFonts w:ascii="{esc}" w:hAnsi="{esc}" w:eastAsia="{esc}" w:cs="{esc}"/>"#
                ));
            }
            if link_href.is_some() && !*underline && color.is_none() {
                rpr.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
            }
            if *bold {
                rpr.push_str("<w:b/><w:bCs/>");
            }
            if *italic {
                rpr.push_str("<w:i/><w:iCs/>");
            }
            if *underline || link_href.is_some() {
                rpr.push_str(r#"<w:u w:val="single"/>"#);
            }
            if *strike {
                rpr.push_str("<w:strike/>");
            }
            if let Some(ref hex) = color {
                rpr.push_str(&format!(r#"<w:color w:val="{hex}"/>"#));
            } else if link_href.is_some() {
                rpr.push_str(r#"<w:color w:val="0563C1"/>"#);
            }
            if let Some(half_pt) = font_size_half_pt {
                rpr.push_str(&format!(
                    r#"<w:sz w:val="{half_pt}"/><w:szCs w:val="{half_pt}"/>"#
                ));
            }
            if let Some(ref hl) = highlight {
                if let Some(hl_name) = match_standard_highlight_name(hl) {
                    rpr.push_str(&format!(r#"<w:highlight w:val="{hl_name}"/>"#));
                } else if let Some(hex) = normalize_hex_color(hl) {
                    rpr.push_str(&format!(
                        r#"<w:shd w:val="clear" w:color="auto" w:fill="{hex}"/>"#
                    ));
                } else {
                    rpr.push_str(r#"<w:highlight w:val="yellow"/>"#);
                }
            }
            if let Some(ref va) = vert_align {
                rpr.push_str(&format!(r#"<w:vertAlign w:val="{}"/>"#, escape_xml_attr(va)));
            }

            let rpr_xml = if rpr.is_empty() {
                String::new()
            } else {
                format!("<w:rPr>{rpr}</w:rPr>")
            };
            let run_xml = format!(
                r#"<w:r>{rpr_xml}<w:t xml:space="preserve">{}</w:t></w:r>"#,
                escape_xml_text(text)
            );
            if let Some(ref href) = link_href {
                let r_id = state.register_hyperlink(href);
                Ok(format!(
                    r#"<w:hyperlink r:id="{r_id}">{run_xml}</w:hyperlink>"#
                ))
            } else {
                Ok(run_xml)
            }
        }
    }
}

/// 从原 `<w:p>` 的 `<w:pPr>` 中提取未在 HTML 层显式建模但应当保留的子节点（如段落级 `<w:sectPr>`、`<w:spacing>`、`<w:ind>` 等）。
fn extract_preserved_ppr_children(
    orig_p_xml: Option<&str>,
    is_list_or_heading: bool,
    has_custom_spacing: bool,
    has_custom_ind: bool,
) -> String {
    let Some(raw) = orig_p_xml else {
        return String::new();
    };
    let Some(p_span) = direct_child_elements(raw).into_iter().next() else {
        return String::new();
    };
    let p_inner = p_span.inner_xml(raw);
    let Some(ppr_span) = find_first_child(p_inner, "w:pPr") else {
        return String::new();
    };
    let ppr_inner = ppr_span.inner_xml(p_inner);
    let mut kept = String::new();
    for child in direct_child_elements(ppr_inner) {
        match child.name.as_str() {
            // 始终保留段落内的分节符 <w:sectPr>
            "w:sectPr" => kept.push_str(child.full_xml(ppr_inner)),
            // 非标题/列表段落且未显式覆盖时保留原有的行距与缩进设置
            "w:spacing" if !is_list_or_heading && !has_custom_spacing => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:ind" if !is_list_or_heading && !has_custom_ind => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            "w:keepNext" | "w:keepLines" if !is_list_or_heading => {
                kept.push_str(child.full_xml(ppr_inner))
            }
            _ => {}
        }
    }
    kept
}

fn generate_paragraph_ooxml(
    p: &NormalizedParagraph,
    orig_p_xml: Option<&str>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    let mut ppr_parts = String::new();
    let is_list_or_heading = p.heading_level.is_some() || p.list_kind.is_some() || p.is_quote;

    if let Some(lvl) = p.heading_level {
        let lvl = lvl.clamp(1, 6);
        let style_val = p
            .style_id
            .as_deref()
            .filter(|_| orig_p_xml.is_some())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Heading{lvl}"));
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(&style_val)
        ));
    } else if p.style_role.as_deref() == Some("title") {
        let style_val = p.style_id.as_deref().unwrap_or("Title");
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(style_val)
        ));
    } else if p.style_role.as_deref() == Some("subtitle") {
        let style_val = p.style_id.as_deref().unwrap_or("Subtitle");
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="{}"/>"#,
            escape_xml_attr(style_val)
        ));
    } else if p.is_quote {
        ppr_parts.push_str(r#"<w:pStyle w:val="Quote"/>"#);
    } else if let Some(kind) = p.list_kind {
        state.ensure_numbering_relationship();
        let num_id = match kind {
            ListKind::Bullet => state.bullet_num_id.clone(),
            ListKind::Ordered => state.ordered_num_id.clone(),
        };
        let ilvl = p.list_level.min(8);
        ppr_parts.push_str(&format!(
            r#"<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num_id}"/></w:numPr>"#
        ));
    } else if let Some(ref sid) = p.style_id {
        if !sid.eq_ignore_ascii_case("Normal") && !sid.eq_ignore_ascii_case("a") {
            ppr_parts.push_str(&format!(r#"<w:pStyle w:val="{}"/>"#, escape_xml_attr(sid)));
        }
    }

    if p.page_break_before {
        ppr_parts.push_str("<w:pageBreakBefore/>");
    }

    let has_custom_spacing = p.line_height_240.is_some()
        || p.space_before_twips.is_some()
        || p.space_after_twips.is_some();
    if has_custom_spacing {
        let mut sp_attrs = String::new();
        if let Some(before) = p.space_before_twips {
            sp_attrs.push_str(&format!(r#" w:before="{before}""#));
        }
        if let Some(after) = p.space_after_twips {
            sp_attrs.push_str(&format!(r#" w:after="{after}""#));
        }
        if let Some(line) = p.line_height_240 {
            sp_attrs.push_str(&format!(r#" w:line="{line}" w:lineRule="auto""#));
        }
        ppr_parts.push_str(&format!("<w:spacing{sp_attrs}/>"));
    }

    let has_custom_ind = p.indent_left_twips.is_some()
        || p.indent_right_twips.is_some()
        || p.indent_first_line_twips.is_some();
    if has_custom_ind {
        let mut ind_attrs = String::new();
        if let Some(left) = p.indent_left_twips {
            ind_attrs.push_str(&format!(r#" w:left="{left}""#));
        }
        if let Some(right) = p.indent_right_twips {
            ind_attrs.push_str(&format!(r#" w:right="{right}""#));
        }
        if let Some(first) = p.indent_first_line_twips {
            ind_attrs.push_str(&format!(r#" w:firstLine="{first}""#));
        }
        ppr_parts.push_str(&format!("<w:ind{ind_attrs}/>"));
    }

    if let Some(ref hex) = p.shading_hex {
        ppr_parts.push_str(&format!(
            r#"<w:shd w:val="clear" w:color="auto" w:fill="{hex}"/>"#
        ));
    }

    if let Some(ref bdr_hex) = p.border_bottom_color {
        ppr_parts.push_str(&format!(
            r#"<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="{bdr_hex}"/></w:pBdr>"#
        ));
    }

    if let Some(ref align) = p.align {
        let jc = match align.as_str() {
            "center" => "center",
            "right" => "right",
            "justify" => "both",
            _ => "left",
        };
        if jc != "left" {
            ppr_parts.push_str(&format!(r#"<w:jc w:val="{jc}"/>"#));
        }
    }

    ppr_parts.push_str(&extract_preserved_ppr_children(
        orig_p_xml,
        is_list_or_heading,
        has_custom_spacing,
        has_custom_ind,
    ));

    let ppr_xml = if ppr_parts.is_empty() {
        String::new()
    } else {
        format!("<w:pPr>{ppr_parts}</w:pPr>")
    };

    let mut runs_xml = String::new();
    for run in &p.runs {
        runs_xml.push_str(&generate_run_ooxml(run, state, media_dir)?);
    }

    Ok(format!("<w:p>{ppr_xml}{runs_xml}</w:p>"))
}

fn generate_table_ooxml(
    tbl: &NormalizedTable,
    orig_tbl_xml: Option<&str>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    // 计算列数
    let mut num_cols = 0usize;
    if let Some(first_row) = tbl.rows.first() {
        num_cols = first_row.iter().map(|c| c.colspan).sum();
    }
    num_cols = num_cols.max(1);

    // 若原表格存在，优先复用其 <w:tblPr>（及列数相同时的 <w:tblGrid>）
    let mut tbl_pr_xml = None;
    let mut tbl_grid_xml = None;
    if let Some(raw) = orig_tbl_xml {
        if let Some(tbl_span) = direct_child_elements(raw).into_iter().next() {
            let inner = tbl_span.inner_xml(raw);
            if let Some(pr) = find_first_child(inner, "w:tblPr") {
                tbl_pr_xml = Some(pr.full_xml(inner).to_string());
            }
            if let Some(grid) = find_first_child(inner, "w:tblGrid") {
                let grid_cols = direct_child_elements(grid.inner_xml(inner))
                    .iter()
                    .filter(|e| e.name == "w:gridCol")
                    .count();
                if grid_cols == num_cols {
                    tbl_grid_xml = Some(grid.full_xml(inner).to_string());
                }
            }
        }
    }

    let tbl_pr = tbl_pr_xml.unwrap_or_else(|| {
        concat!(
            "<w:tblPr>",
            r#"<w:tblW w:w="0" w:type="auto"/>"#,
            "<w:tblBorders>",
            r#"<w:top w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:left w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:right w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            r#"<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>"#,
            "</w:tblBorders>",
            r#"<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>"#,
            "</w:tblPr>"
        )
        .to_string()
    });

    let tbl_grid = tbl_grid_xml.unwrap_or_else(|| {
        let col_w = (9000 / num_cols).max(720);
        let cols: String = (0..num_cols)
            .map(|_| format!(r#"<w:gridCol w:w="{col_w}"/>"#))
            .collect();
        format!("<w:tblGrid>{cols}</w:tblGrid>")
    });

    // 处理 rowspan (vMerge restart + continue)
    // pending_vmerge[col] = Some((remaining_rows, colspan, shading_hex))
    let mut pending_vmerge: Vec<Option<(usize, usize, Option<String>)>> = vec![None; num_cols];
    let mut rows_xml = String::new();

    for row in &tbl.rows {
        let is_header_row = !row.is_empty() && row.iter().all(|c| c.is_header);
        let tr_pr = if is_header_row {
            "<w:trPr><w:tblHeader/></w:trPr>"
        } else {
            ""
        };
        let mut cells_xml = String::new();
        let mut col = 0usize;
        let mut cell_iter = row.iter();

        while col < num_cols {
            if let Some((rem, span, ref shd)) = pending_vmerge[col].clone() {
                // 输出被 rowspan 覆盖的 vMerge continue 占位单元格
                let mut tc_pr = String::new();
                if span > 1 {
                    tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
                }
                tc_pr.push_str("<w:vMerge/>");
                if let Some(ref hex) = shd {
                    tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
                }
                cells_xml.push_str(&format!(
                    "<w:tc><w:tcPr>{tc_pr}</w:tcPr><w:p></w:p></w:tc>"
                ));
                if rem > 1 {
                    pending_vmerge[col] = Some((rem - 1, span, shd.clone()));
                } else {
                    pending_vmerge[col] = None;
                }
                col += span;
                continue;
            }

            let Some(cell) = cell_iter.next() else {
                break;
            };
            let span = cell.colspan.max(1);
            let mut tc_pr = String::new();
            if span > 1 {
                tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
            }
            if cell.rowspan > 1 {
                tc_pr.push_str(r#"<w:vMerge w:val="restart"/>"#);
                if col < pending_vmerge.len() {
                    pending_vmerge[col] =
                        Some((cell.rowspan - 1, span, cell.shading_hex.clone()));
                }
            }
            if let Some(ref hex) = cell.shading_hex {
                tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
            }
            let tc_pr_xml = if tc_pr.is_empty() {
                String::new()
            } else {
                format!("<w:tcPr>{tc_pr}</w:tcPr>")
            };

            let mut cell_ps_xml = String::new();
            for p in &cell.paragraphs {
                cell_ps_xml.push_str(&generate_paragraph_ooxml(p, None, state, media_dir)?);
            }
            if cell_ps_xml.is_empty() {
                cell_ps_xml.push_str("<w:p></w:p>");
            }
            cells_xml.push_str(&format!("<w:tc>{tc_pr_xml}{cell_ps_xml}</w:tc>"));
            col += span;
        }

        // 若行内还有剩余未消费单元格（例如表格列数动态扩展）
        for cell in cell_iter {
            let span = cell.colspan.max(1);
            let mut tc_pr = String::new();
            if span > 1 {
                tc_pr.push_str(&format!(r#"<w:gridSpan w:val="{span}"/>"#));
            }
            if cell.rowspan > 1 {
                tc_pr.push_str(r#"<w:vMerge w:val="restart"/>"#);
            }
            if let Some(ref hex) = cell.shading_hex {
                tc_pr.push_str(&format!(r#"<w:shd w:val="clear" w:fill="{hex}"/>"#));
            }
            let tc_pr_xml = if tc_pr.is_empty() {
                String::new()
            } else {
                format!("<w:tcPr>{tc_pr}</w:tcPr>")
            };
            let mut cell_ps_xml = String::new();
            for p in &cell.paragraphs {
                cell_ps_xml.push_str(&generate_paragraph_ooxml(p, None, state, media_dir)?);
            }
            if cell_ps_xml.is_empty() {
                cell_ps_xml.push_str("<w:p></w:p>");
            }
            cells_xml.push_str(&format!("<w:tc>{tc_pr_xml}{cell_ps_xml}</w:tc>"));
        }

        rows_xml.push_str(&format!("<w:tr>{tr_pr}{cells_xml}</w:tr>"));
    }

    Ok(format!("<w:tbl>{tbl_pr}{tbl_grid}{rows_xml}</w:tbl>"))
}

fn serialize_rels_xml(relationships: &BTreeMap<String, DocxRelationship>) -> String {
    let mut out = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    for rel in relationships.values() {
        let mode_attr = rel
            .target_mode
            .as_deref()
            .map(|m| format!(r#" TargetMode="{}""#, escape_xml_attr(m)))
            .unwrap_or_default();
        out.push_str(&format!(
            r#"<Relationship Id="{}" Type="{}" Target="{}"{mode_attr}/>"#,
            escape_xml_attr(&rel.id),
            escape_xml_attr(&rel.rel_type),
            escape_xml_attr(&rel.target),
        ));
    }
    out.push_str("</Relationships>");
    out
}

fn ensure_content_types_extensions(content_types_xml: &str, ensure_numbering: bool) -> String {
    let mut xml = content_types_xml.to_string();
    let defaults = [
        ("png", "image/png"),
        ("jpeg", "image/jpeg"),
        ("jpg", "image/jpeg"),
        ("gif", "image/gif"),
        ("webp", "image/webp"),
        ("svg", "image/svg+xml"),
    ];
    for (ext, mime) in defaults {
        let needle = format!(r#"Extension="{ext}""#);
        if !xml.contains(&needle) {
            if let Some(close_pos) = xml.rfind("</Types>") {
                xml.insert_str(
                    close_pos,
                    &format!(r#"<Default Extension="{ext}" ContentType="{mime}"/>"#),
                );
            }
        }
    }
    if ensure_numbering && !xml.contains("/word/numbering.xml") {
        if let Some(close_pos) = xml.rfind("</Types>") {
            xml.insert_str(
                close_pos,
                r#"<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>"#,
            );
        }
    }
    xml
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-019, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-019
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=baseDocxBytesAndHtmlAndMediaDir | out=patchedDocxBytesSurgicalBlockPreserved(unmodifiedBlocksBytePreserved)
 */
/// 基于 `base_docx` 对编辑后的 `html` 执行手术式块级 Patch 保存。
///
/// - 若所有块与 `base_docx` 初始块在语义和顺序上完全一致，直接返回 `base_docx.to_vec()`（100% 字节恒等）；
/// - 若部分块修改，未修改块直接复用 `base_docx` 的原始 XML 切片，其余 ZIP 条目（页眉页脚、样式、主题、图表、公式等）原样保留。
pub fn patch_docx_with_html(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
) -> Result<Vec<u8>, IpcError> {
    // 1. 保存前校验 HTML 中引用的本地图片资源必须存在
    let preflight = image_media::inspect_html_resources(html, media_dir)?;
    if !preflight.missing_resources.is_empty() {
        return Err(IpcError::new(
            "DOC_IMAGE_RESOURCE_MISSING",
            &format!(
                "检测到缺失的图片资源（{}），已拒绝覆盖原文档",
                preflight.missing_resources.join("、")
            ),
            true,
            false,
        ));
    }

    // 2. 解析 base_docx 的原始块与初始 HTML 块
    let (orig_raw_html, ctx, orig_elements, _metrics) =
        parse_docx_bytes_to_raw_html_and_context(base_docx, None)?;
    let orig_parsed_blocks = parse_html_to_top_blocks(&orig_raw_html);
    let mut orig_by_index: BTreeMap<usize, &NormalizedBlockContent> = BTreeMap::new();
    let mut orig_elem_by_index: BTreeMap<usize, &RawBodyElement> = BTreeMap::new();
    for el in &orig_elements {
        orig_elem_by_index.insert(el.docx_index, el);
    }
    for b in &orig_parsed_blocks {
        if let Some(idx) = b.docx_index {
            orig_by_index.insert(idx, &b.content);
        }
    }

    // 3. 解析当前编辑后的 HTML 块
    let mut edited_blocks = parse_html_to_top_blocks(html);

    // 去重 data-docx-index：若段落拆分导致两个块共享同一 docx_index，仅保留与原块匹配者或首个块，后续副本视为新块
    let mut index_counts: BTreeMap<usize, usize> = BTreeMap::new();
    for b in &edited_blocks {
        if let Some(idx) = b.docx_index {
            *index_counts.entry(idx).or_insert(0) += 1;
        }
    }
    let mut seen_indices: BTreeSet<usize> = BTreeSet::new();
    for b in &mut edited_blocks {
        if let Some(idx) = b.docx_index {
            if index_counts.get(&idx).copied().unwrap_or(0) > 1 {
                let matches_orig = orig_by_index
                    .get(&idx)
                    .is_some_and(|orig_c| *orig_c == &b.content);
                if matches_orig && !seen_indices.contains(&idx) {
                    seen_indices.insert(idx);
                } else {
                    b.docx_index = None;
                }
            } else {
                seen_indices.insert(idx);
            }
        }
    }

    // 对于缺少 data-docx-index 的块（例如经过未携带属性的外部替换），若与同位置未使用的原块内容完全相等，则自动配对
    for (pos, b) in edited_blocks.iter_mut().enumerate() {
        if b.docx_index.is_none() && ! seen_indices.contains(&pos) {
            if let Some(orig_c) = orig_by_index.get(&pos) {
                if *orig_c == &b.content {
                    b.docx_index = Some(pos);
                    seen_indices.insert(pos);
                }
            }
        }
    }

    // 4. 快速路径：若块数量一致，且每个块的 docx_index == 0..N 且内容未变，则直接返回 base_docx 原始字节！
    if edited_blocks.len() == orig_elements.len()
        && edited_blocks.iter().enumerate().all(|(i, b)| {
            b.docx_index == Some(i)
                && (b.protected
                    || orig_by_index
                        .get(&i)
                        .is_some_and(|orig_c| *orig_c == &b.content))
        })
    {
        image_media::verify_docx_images(html, base_docx, media_dir)?;
        docx_image_layout::verify_docx_image_layouts(html, base_docx)?;
        return Ok(base_docx.to_vec());
    }

    // 5. 读取 base_docx 中的所有 ZIP 条目与既有媒体
    let mut archive = ZipArchive::new(Cursor::new(base_docx))
        .map_err(|e| convert_fail(format!("打开 base_docx 失败: {e}")))?;
    let mut zip_entries: Vec<(String, CompressionMethod, Vec<u8>)> = Vec::new();
    let mut existing_media: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut base_document_xml = String::new();
    let mut has_numbering_xml = false;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| convert_fail(format!("读取 base_docx 条目失败: {e}")))?;
        let name = entry.name().to_string();
        let compression = entry.compression();
        let mut data = Vec::new();
        entry
            .read_to_end(&mut data)
            .map_err(|e| convert_fail(format!("读取 {name} 字节失败: {e}")))?;
        if name == "word/document.xml" {
            base_document_xml = String::from_utf8(data.clone())
                .map_err(|e| convert_fail(format!("word/document.xml UTF-8 无效: {e}")))?;
        } else if name == "word/numbering.xml" {
            has_numbering_xml = true;
        } else if name.starts_with("word/media/") && !name.ends_with('/') {
            existing_media.insert(name.clone(), data.clone());
        }
        zip_entries.push((name, compression, data));
    }

    let (mut body_prefix, _orig_elems, sect_pr_xml, body_suffix) =
        split_document_body(&base_document_xml)?;
    // 确保 <w:document> 声明了绘图所需的命名空间（防止向原本无图的文档插入图片时缺失 xmlns:wp / xmlns:r）
    for (ns_prefix, ns_uri) in [
        ("xmlns:r=", NS_R),
        ("xmlns:wp=", NS_WP),
        ("xmlns:a=", NS_A),
        ("xmlns:pic=", NS_PIC),
    ] {
        if !body_prefix.contains(ns_prefix) {
            if let Some(doc_pos) = body_prefix.find("<w:document") {
                if let Some(gt_rel) = body_prefix[doc_pos..].find('>') {
                    let insert_at = doc_pos + gt_rel;
                    let attr_name = ns_prefix.trim_end_matches('=');
                    body_prefix.insert_str(insert_at, &format!(r#" {attr_name}="{ns_uri}""#));
                }
            }
        }
    }

    let mut state = PackageBuilderState::new(&ctx, existing_media);
    let mut new_body_inner = String::new();

    if edited_blocks.is_empty() {
        new_body_inner.push_str("<w:p></w:p>");
    } else {
        for block in &edited_blocks {
            // 手术式复用判定：有唯一 docx_index 且（protected 或 规范化内容未变）
            if let Some(idx) = block.docx_index {
                let is_unmodified = block.protected
                    || orig_by_index
                        .get(&idx)
                        .is_some_and(|orig_c| *orig_c == &block.content);
                if is_unmodified {
                    if let Some(orig_el) = orig_elem_by_index.get(&idx) {
                        new_body_inner.push_str(&orig_el.full_slice_with_markers());
                        continue;
                    }
                }
            }

            let orig_el = block
                .docx_index
                .and_then(|idx| orig_elem_by_index.get(&idx).copied());
            let orig_slice = orig_el.map(|el| el.raw_xml.as_str());
            if let Some(el) = orig_el {
                new_body_inner.push_str(&el.leading_markers);
            }
            match &block.content {
                NormalizedBlockContent::Paragraph(p) => {
                    new_body_inner.push_str(&generate_paragraph_ooxml(
                        p, orig_slice, &mut state, media_dir,
                    )?);
                }
                NormalizedBlockContent::Table(tbl) => {
                    new_body_inner.push_str(&generate_table_ooxml(
                        tbl, orig_slice, &mut state, media_dir,
                    )?);
                }
                NormalizedBlockContent::Protected => {
                    if let Some(raw_slice) = orig_slice {
                        new_body_inner.push_str(raw_slice);
                    }
                }
            }
            if let Some(el) = orig_el {
                new_body_inner.push_str(&el.trailing_markers);
            }
        }
    }

    new_body_inner.push_str(&sect_pr_xml);
    let new_document_xml = format!("{body_prefix}{new_body_inner}{body_suffix}");
    let new_rels_xml = serialize_rels_xml(&state.relationships);
    let add_numbering_xml = state.needs_numbering_part && !has_numbering_xml;

    // 6. 写回 ZIP 包（保留所有原有条目，仅更新 document.xml、rels、Content_Types 及新增媒体/编号）
    let mut out_buf = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut out_buf);
        let mut written_names = BTreeSet::new();
        for (name, compression, data) in zip_entries {
            let options = FileOptions::default().compression_method(
                if compression == CompressionMethod::Stored {
                    CompressionMethod::Stored
                } else {
                    CompressionMethod::Deflated
                },
            );
            writer
                .start_file(&name, options)
                .map_err(|e| convert_fail(format!("写入 ZIP 条目 {name} 失败: {e}")))?;
            if name == "word/document.xml" {
                writer
                    .write_all(new_document_xml.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if name == "word/_rels/document.xml.rels" {
                writer
                    .write_all(new_rels_xml.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if name == "[Content_Types].xml" {
                let ct_str = String::from_utf8_lossy(&data);
                let updated_ct = ensure_content_types_extensions(&ct_str, add_numbering_xml);
                writer
                    .write_all(updated_ct.as_bytes())
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else if let Some(updated_media) = state.media_files.get(&name) {
                writer
                    .write_all(updated_media)
                    .map_err(|e| convert_fail(e.to_string()))?;
            } else {
                writer
                    .write_all(&data)
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
            written_names.insert(name);
        }

        let default_options =
            FileOptions::default().compression_method(CompressionMethod::Deflated);
        if !written_names.contains("word/_rels/document.xml.rels") {
            writer
                .start_file("word/_rels/document.xml.rels", default_options)
                .map_err(|e| convert_fail(e.to_string()))?;
            writer
                .write_all(new_rels_xml.as_bytes())
                .map_err(|e| convert_fail(e.to_string()))?;
        }
        if add_numbering_xml && !written_names.contains("word/numbering.xml") {
            writer
                .start_file("word/numbering.xml", default_options)
                .map_err(|e| convert_fail(e.to_string()))?;
            writer
                .write_all(BLANK_NUMBERING_XML.as_bytes())
                .map_err(|e| convert_fail(e.to_string()))?;
        }
        for (media_name, media_bytes) in &state.media_files {
            if !written_names.contains(media_name) {
                writer
                    .start_file(media_name, default_options)
                    .map_err(|e| convert_fail(e.to_string()))?;
                writer
                    .write_all(media_bytes)
                    .map_err(|e| convert_fail(e.to_string()))?;
            }
        }
        writer.finish().map_err(|e| convert_fail(e.to_string()))?;
    }

    let bytes = out_buf.into_inner();
    image_media::verify_docx_images(html, &bytes, media_dir)?;
    docx_image_layout::verify_docx_image_layouts(html, &bytes)?;
    Ok(bytes)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-020
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=editedHtmlAndOptionalMediaDir | out=validDocxBytesNativeOOXML(builtFromBlankDocx)
 */
/// 无原文档基线时，将编辑器 HTML 直接转换为标准 `.docx` 字节（零 Pandoc 进程）。
pub fn html_to_docx(html: &str, media_dir: Option<&Path>) -> Result<Vec<u8>, IpcError> {
    let blank = build_blank_docx_bytes()?;
    patch_docx_with_html(&blank, html, media_dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_zip_entry(docx: &[u8], entry_name: &str) -> String {
        let mut archive = ZipArchive::new(Cursor::new(docx)).expect("valid docx zip");
        let mut content = String::new();
        archive
            .by_name(entry_name)
            .unwrap_or_else(|_| panic!("missing zip entry {entry_name}"))
            .read_to_string(&mut content)
            .expect("utf-8 zip entry");
        content
    }

    fn build_complex_test_docx() -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let options = FileOptions::default().compression_method(CompressionMethod::Deflated);

            let doc_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p><w:pPr><w:spacing w:before="360" w:after="240"/><w:ind w:firstLine="480"/></w:pPr><w:bookmarkStart w:id="99" w:name="ImportantAnchor"/><w:r><w:t>第一段保持未改动</w:t></w:r><w:bookmarkEnd w:id="99"/></w:p>
    <w:p><w:pPr><w:spacing w:before="180" w:after="120"/></w:pPr><w:r><w:t>第二段将被修改</w:t></w:r></w:p>
    <w:p><m:oMathPara><m:oMath><m:r><m:t>E=mc^2</m:t></m:r></m:oMath></m:oMathPara></w:p>
    <w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="double" w:sz="12" w:space="0" w:color="1F4E79"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:shd w:val="clear" w:fill="FFE699"/></w:tcPr><w:p><w:r><w:t>合并表头</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>左格</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>右格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:sectPr><w:headerReference w:type="default" r:id="rIdHeader1"/><w:footerReference w:type="default" r:id="rIdFooter1"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr>
  </w:body>
</w:document>"#;

            for (name, content) in [
                ("[Content_Types].xml", BLANK_CONTENT_TYPES_XML),
                ("_rels/.rels", BLANK_ROOT_RELS_XML),
                ("docProps/core.xml", BLANK_CORE_XML),
                ("docProps/app.xml", BLANK_APP_XML),
                ("word/_rels/document.xml.rels", BLANK_DOC_RELS_XML),
                ("word/styles.xml", BLANK_STYLES_XML),
                ("word/numbering.xml", BLANK_NUMBERING_XML),
                ("word/header1.xml", "<w:hdr xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:p><w:r><w:t>机密页眉</w:t></w:r></w:p></w:hdr>"),
                ("word/footer1.xml", "<w:ftr xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:p><w:r><w:t>第 1 页</w:t></w:r></w:p></w:ftr>"),
                ("word/charts/chart1.xml", "<c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\"/>"),
                ("word/document.xml", doc_xml),
            ] {
                zip.start_file(name, options).unwrap();
                zip.write_all(content.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    // covers: BR-DOC-DATA-001, BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn blank_docx_creation_and_roundtrip_without_external_tools() {
        let blank = build_blank_docx_bytes().expect("生成空白 docx");
        assert!(&blank[..2] == b"PK");
        let dir = std::env::temp_dir().join(format!("binder_native_blank_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("blank.docx");
        std::fs::write(&path, &blank).unwrap();

        let opened = docx_to_edit_html(&path, &dir.join("work")).expect("打开空白 docx");
        assert!(opened.html.contains("data-block-id="));
        assert!(opened.html.contains("data-docx-index=\"0\""));

        let saved = patch_docx_with_html(&blank, &opened.html, None).expect("未改动保存");
        assert_eq!(saved, blank, "未修改保存必须 100% 字节恒等");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn surgical_patch_preserves_unmodified_blocks_and_package_parts_byte_for_byte() {
        let complex = build_complex_test_docx();
        let dir =
            std::env::temp_dir().join(format!("binder_native_surgical_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("complex.docx");
        std::fs::write(&path, &complex).unwrap();

        let opened = docx_to_edit_html(&path, &dir.join("work")).expect("打开复杂 docx");
        // 1. 完全未修改时保存 -> 100% 字节恒等
        let untouched = patch_docx_with_html(&complex, &opened.html, None).expect("无改动保存");
        assert_eq!(untouched, complex, "复杂文档打开后无改动保存必须字节恒等");

        // 2. 仅修改第 2 段（data-docx-index="1"），模拟 TipTap 输出
        let edited_html = opened.html.replace(
            "第二段将被修改",
            r##"第二段已修改为<strong>加粗</strong>与<span style="color:#008000">绿字</span>"##,
        );
        let patched =
            patch_docx_with_html(&complex, &edited_html, None).expect("手术式单段 Patch 保存");

        // 页眉、页脚、图表等附加部件必须 100% 原样保留
        assert_eq!(
            read_zip_entry(&patched, "word/header1.xml"),
            read_zip_entry(&complex, "word/header1.xml"),
            "页眉部件必须无损保留"
        );
        assert_eq!(
            read_zip_entry(&patched, "word/footer1.xml"),
            read_zip_entry(&complex, "word/footer1.xml"),
            "页脚部件必须无损保留"
        );
        assert_eq!(
            read_zip_entry(&patched, "word/charts/chart1.xml"),
            read_zip_entry(&complex, "word/charts/chart1.xml"),
            "内嵌图表部件必须无损保留"
        );

        let patched_doc_xml = read_zip_entry(&patched, "word/document.xml");
        // 未改动的第 0 段书签与缩进必须逐字节保留
        assert!(
            patched_doc_xml.contains(r#"<w:bookmarkStart w:id="99" w:name="ImportantAnchor"/>"#),
            "未改动段落内的书签必须原样保留"
        );
        // 修改的第 1 段仍保留其原有的段前段后间距 <w:spacing w:before="180" w:after="120"/>
        assert!(
            patched_doc_xml.contains(r#"<w:spacing w:before="180" w:after="120"/>"#),
            "被修改段落的原有段前段后间距属性必须保留"
        );
        assert!(
            patched_doc_xml.contains("第二段已修改为")
                && patched_doc_xml.contains(r#"<w:color w:val="008000"/>"#),
            "被修改段落的新文本与样式必须写入"
        );
        // 第 2 段受保护的 OMML 公式必须原样保留
        assert!(
            patched_doc_xml
                .contains("<m:oMathPara><m:oMath><m:r><m:t>E=mc^2</m:t></m:r></m:oMath></m:oMathPara>"),
            "OMML 公式块必须原样保留"
        );
        // 第 3 段未改动的复杂表格（双线边框 + 合并单元格）必须原样保留
        assert!(
            patched_doc_xml.contains(r#"<w:top w:val="double" w:sz="12" w:space="0" w:color="1F4E79"/>"#),
            "未改动表格的自定义边框必须原样保留"
        );
        // 分节符与横向纸张设置必须原样保留
        assert!(
            patched_doc_xml.contains(r#"<w:headerReference w:type="default" r:id="rIdHeader1"/>"#)
                && patched_doc_xml.contains(r#"w:orient="landscape""#),
            "文档末尾 sectPr 必须原样保留"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn full_formatting_subset_roundtrip_covers_headings_marks_lists_links_and_merged_tables() {
        let rich_html = concat!(
            r##"<h1 style="text-align: center">一级居中标题</h1>"##,
            r##"<h2>二级标题</h2>"##,
            r##"<p style="text-align: justify">正文含<strong>粗体</strong>、<em>斜体</em>、<u>下划线</u>、<s>删除线</s>、<sup>上标</sup>、<sub>下标</sub>、<code>行内代码</code>、<mark data-color="#ffff00">高亮</mark>、<span style="color:#FF0000;font-size:16pt;font-family:SimHei">红字黑体十六磅</span>以及<a href="https://example.com/docs">超链接</a>。</p>"##,
            r##"<blockquote><p>引用段落内容</p></blockquote>"##,
            r##"<ul><li><p>无序第一项</p></li><li><p>无序第二项</p></li></ul>"##,
            r##"<ol><li><p>有序第一项</p></li><li><p>有序第二项</p></li></ol>"##,
            r##"<table><tbody>"##,
            r##"<tr><th colspan="2" data-binder-cell-shading="#FFE699" style="background-color:#FFE699"><p>横向合并表头</p></th></tr>"##,
            r##"<tr><td rowspan="2" data-binder-cell-shading="#DDEBF7" style="background-color:#DDEBF7"><p>纵向合并左列</p></td><td><p>右上单元格</p></td></tr>"##,
            r##"<tr><td><p>右下单元格</p></td></tr>"##,
            r##"</tbody></table>"##
        );

        let docx = html_to_docx(rich_html, None).expect("富格式 HTML -> DOCX");
        let doc_xml = read_zip_entry(&docx, "word/document.xml");
        assert!(doc_xml.contains(r#"<w:pStyle w:val="Heading1"/>"#));
        assert!(doc_xml.contains(r#"<w:pStyle w:val="Heading2"/>"#));
        assert!(doc_xml.contains(r#"<w:jc w:val="center"/>"#));
        assert!(doc_xml.contains(r#"<w:jc w:val="both"/>"#));
        assert!(doc_xml.contains("<w:b/>"));
        assert!(doc_xml.contains("<w:i/>"));
        assert!(doc_xml.contains(r#"<w:u w:val="single"/>"#));
        assert!(doc_xml.contains("<w:strike/>"));
        assert!(doc_xml.contains(r#"<w:vertAlign w:val="superscript"/>"#));
        assert!(doc_xml.contains(r#"<w:vertAlign w:val="subscript"/>"#));
        assert!(doc_xml.contains(r#"<w:highlight w:val="yellow"/>"#));
        assert!(doc_xml.contains(r#"<w:color w:val="FF0000"/>"#));
        assert!(doc_xml.contains(r#"<w:sz w:val="32"/>"#));
        assert!(doc_xml.contains(r#"w:eastAsia="SimHei""#));
        assert!(doc_xml.contains("<w:hyperlink "));
        assert!(doc_xml.contains(r#"<w:gridSpan w:val="2"/>"#));
        assert!(doc_xml.contains(r#"<w:vMerge w:val="restart"/>"#));
        assert!(doc_xml.contains("<w:vMerge/>"));
        assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:fill="FFE699"/>"#));
        assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:fill="DDEBF7"/>"#));

        let dir =
            std::env::temp_dir().join(format!("binder_native_rich_rt_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rich.docx");
        std::fs::write(&path, &docx).unwrap();

        let reopened = docx_to_edit_html(&path, &dir.join("work")).expect("重开富格式 DOCX");
        let h = &reopened.html;
        assert!(h.contains("<h1") && h.contains("一级居中标题"));
        assert!(h.contains("<h2") && h.contains("二级标题"));
        assert!(h.contains("<strong>粗体</strong>"));
        assert!(h.contains("<em>斜体</em>"));
        assert!(h.contains("<u>下划线</u>"));
        assert!(h.contains("<s>删除线</s>"));
        assert!(h.contains("<sup>上标</sup>"));
        assert!(h.contains("<sub>下标</sub>"));
        assert!(h.contains("<code>行内代码</code>"));
        assert!(h.contains("<mark data-color=\"#ffff00\">高亮</mark>"));
        assert!(h.contains("color:#FF0000"));
        assert!(h.contains("font-size:16pt"));
        assert!(h.contains("font-family:SimHei"));
        assert!(h.contains(r#"<a href="https://example.com/docs">超链接</a>"#));
        assert!(h.contains("<blockquote") && h.contains("引用段落内容"));
        assert!(h.contains("<ul") && h.contains("无序第一项") && h.contains("无序第二项"));
        assert!(h.contains("<ol") && h.contains("有序第一项") && h.contains("有序第二项"));
        assert!(h.contains(r#"colspan="2""#));
        assert!(h.contains(r#"rowspan="2""#));
        assert!(h.contains(r##"data-binder-cell-shading="#FFE699""##));
        assert!(h.contains(r##"data-binder-cell-shading="#DDEBF7""##));

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn top_level_bookmarks_and_theme_linked_styles_decode_with_full_fidelity() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let options = FileOptions::default().compression_method(CompressionMethod::Deflated);

            // 模拟 WPS / Word 真实文档：顶层 <w:bookmarkStart/>、<w:bookmarkEnd/>，以及带 basedOn/link 与 themeColor/themeShade 的 styles.xml + theme1.xml
            let doc_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:t>新文档</w:t></w:r></w:p>
    <w:bookmarkStart w:id="0" w:name="_Toc13956"/>
    <w:p><w:pPr><w:pStyle w:val="2"/><w:jc w:val="center"/></w:pPr><w:r><w:t>新文档</w:t></w:r></w:p>
    <w:bookmarkStart w:id="1" w:name="_GoBack"/>
    <w:bookmarkEnd w:id="0"/>
    <w:bookmarkEnd w:id="1"/>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>"#;

            let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="1">
    <w:name w:val="Normal"/>
    <w:pPr><w:jc w:val="both"/></w:pPr>
    <w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:eastAsiaTheme="minorEastAsia"/><w:sz w:val="21"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="2">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="1"/>
    <w:link w:val="10"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:eastAsiaTheme="majorEastAsia"/><w:color w:val="0F4761" w:themeColor="accent1" w:themeShade="BF"/><w:sz w:val="40"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="3">
    <w:name w:val="Title"/>
    <w:basedOn w:val="1"/>
    <w:link w:val="11"/>
    <w:pPr><w:jc w:val="center"/></w:pPr>
    <w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:eastAsiaTheme="majorEastAsia"/><w:sz w:val="56"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="10">
    <w:name w:val="标题 1 字符"/>
    <w:link w:val="2"/>
    <w:rPr><w:color w:val="0F4761" w:themeColor="accent1" w:themeShade="BF"/><w:sz w:val="40"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="11">
    <w:name w:val="标题 字符"/>
    <w:link w:val="3"/>
    <w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:eastAsiaTheme="majorEastAsia"/><w:sz w:val="56"/></w:rPr>
  </w:style>
</w:styles>"#;

            let theme_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office 主题">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="0E2841"/></a:dk2>
      <a:lt2><a:srgbClr val="E8E8E8"/></a:lt2>
      <a:accent1><a:srgbClr val="156082"/></a:accent1>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont>
        <a:latin typeface="Aptos Display"/>
        <a:ea typeface=""/>
        <a:font script="Hans" typeface="等线 Light"/>
      </a:majorFont>
      <a:minorFont>
        <a:latin typeface="Aptos"/>
        <a:ea typeface=""/>
        <a:font script="Hans" typeface="等线"/>
      </a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>"#;

            for (name, content) in [
                ("[Content_Types].xml", BLANK_CONTENT_TYPES_XML),
                ("_rels/.rels", BLANK_ROOT_RELS_XML),
                ("docProps/core.xml", BLANK_CORE_XML),
                ("docProps/app.xml", BLANK_APP_XML),
                ("word/_rels/document.xml.rels", BLANK_DOC_RELS_XML),
                ("word/styles.xml", styles_xml),
                ("word/theme/theme1.xml", theme_xml),
                ("word/document.xml", doc_xml),
            ] {
                zip.start_file(name, options).unwrap();
                zip.write_all(content.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        let sample_docx = buf.into_inner();
        let dir = std::env::temp_dir().join(format!(
            "binder_native_wps_title_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.docx");
        std::fs::write(&path, &sample_docx).unwrap();

        let opened = docx_to_edit_html(&path, &dir.join("work")).expect("打开含顶层书签与主题样式的 docx");
        // 1. 绝不能把顶层 <w:bookmarkStart/> / <w:bookmarkEnd/> 渲染为 [复杂块]
        assert!(
            !opened.html.contains("[复杂块]"),
            "顶层书签标记不得生成 [复杂块]，实际 HTML: {}",
            opened.html
        );
        // 2. Title 段落还原：居中 + 28pt + 等线 Light + data-docx-style-role="title"
        assert!(
            opened.html.contains(r#"data-docx-style-role="title""#)
                && opened.html.contains("font-size: 28pt")
                && opened.html.contains("font-family: 等线 Light")
                && opened.html.contains("text-align: center"),
            "Title 样式未完整还原: {}",
            opened.html
        );
        // 3. Heading 1 段落还原：<h1> + 居中 + #0F4761 + 20pt
        assert!(
            opened.html.contains("<h1")
                && opened.html.contains("color: #0F4761")
                && opened.html.contains("font-size: 20pt"),
            "Heading 1 样式未完整还原: {}",
            opened.html
        );

        // 4. 未修改保存 100% 字节恒等，顶层书签无损保留
        let untouched = patch_docx_with_html(&sample_docx, &opened.html, None).expect("未改动保存");
        assert_eq!(untouched, sample_docx, "未修改保存必须 100% 字节恒等");

        // 5. 修改 Heading 1 文本后保存，顶层书签与样式 ID 依然保留
        let edited_html = opened
            .html
            .replacen(">新文档</h1>", ">新文档（标题已更新）</h1>", 1);
        let patched = patch_docx_with_html(&sample_docx, &edited_html, None).expect("修改后保存");
        let patched_doc_xml = read_zip_entry(&patched, "word/document.xml");
        assert!(patched_doc_xml.contains("新文档（标题已更新）"));
        assert!(patched_doc_xml.contains(r#"<w:pStyle w:val="2"/>"#));
        assert!(patched_doc_xml.contains(r#"<w:bookmarkStart w:id="0" w:name="_Toc13956"/>"#));
        assert!(patched_doc_xml.contains(r#"<w:bookmarkStart w:id="1" w:name="_GoBack"/>"#));

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn style_fidelity_text_highlight_and_paragraph_formatting_roundtrip() {
        let input_html = concat!(
            r##"<p style="background-color: #E8F4FD; border-bottom: 1px solid #1F4E79; line-height: 1.50; margin-top: 12pt; margin-bottom: 6pt; text-indent: 24pt">"##,
            r##"文本包含<mark data-color="#ffff00">标准荧光黄</mark>、"##,
            r##"<mark data-color="#bbf7d0">自定义柔和背景绿</mark>，以及"##,
            r##"<span style="background-color:#FEF08A">行内背景浅黄</span>。"##,
            r##"</p>"##
        );

        let docx_bytes = html_to_docx(input_html, None).expect("生成带丰富背景与段落样式的 docx");
        let doc_xml = read_zip_entry(&docx_bytes, "word/document.xml");

        // 验证段落样式写回
        assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="E8F4FD"/>"#), "段落底纹必须写回");
        assert!(doc_xml.contains(r#"<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="1F4E79"/></w:pBdr>"#), "段落底边框必须写回");
        assert!(doc_xml.contains(r#"w:before="240""#) && doc_xml.contains(r#"w:after="120""#), "段前段后间距必须写回");
        assert!(doc_xml.contains(r#"w:line="360""#), "行距必须写回");
        assert!(doc_xml.contains(r#"w:firstLine="480""#), "首行缩进必须写回");

        // 验证字符背景色写回：标准色写 highlight，自定义色写字符 shd
        assert!(doc_xml.contains(r#"<w:highlight w:val="yellow"/>"#), "标准黄应写 highlight");
        assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="BBF7D0"/>"#), "自定义柔和绿应无损写字符 shd");
        assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="FEF08A"/>"#), "span 背景黄应无损写字符 shd");

        // 重开验证：打开侧完整还原到 HTML
        let dir = std::env::temp_dir().join(format!("binder_native_style_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("styles.docx");
        std::fs::write(&path, &docx_bytes).unwrap();

        let reopened = docx_to_edit_html(&path, &dir.join("work")).expect("重新打开验证还原度");
        let h = &reopened.html;

        assert!(h.contains("background-color: #E8F4FD"), "段落底色在重新打开时必须还原: {h}");
        assert!(h.contains("border-bottom: 1px solid #1F4E79"), "段落边框在重新打开时必须还原: {h}");
        assert!(h.contains("line-height: 1.50"), "段落行距在重新打开时必须还原: {h}");
        assert!(h.contains("margin-top: 12pt"), "段前距在重新打开时必须还原: {h}");
        assert!(h.contains("margin-bottom: 6pt"), "段后距在重新打开时必须还原: {h}");
        assert!(h.contains("text-indent: 24pt"), "首行缩进在重新打开时必须还原: {h}");

        assert!(h.contains(r##"<mark data-color="#ffff00">标准荧光黄</mark>"##), "标准黄背景必须还原: {h}");
        assert!(h.contains(r##"<mark data-color="#BBF7D0">自定义柔和背景绿</mark>"##), "字符底纹必须还原为 mark: {h}");
        assert!(h.contains(r##"<mark data-color="#FEF08A">行内背景浅黄</mark>"##), "span 底纹必须还原为 mark: {h}");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
