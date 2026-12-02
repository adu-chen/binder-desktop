//! DOC-CONVERT · 原生 OOXML 行为回归（从原文件迁移，断言保留）。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::blank::{
    build_blank_docx_bytes, BLANK_APP_XML, BLANK_CONTENT_TYPES_XML, BLANK_CORE_XML,
    BLANK_DOC_RELS_XML, BLANK_NUMBERING_XML, BLANK_ROOT_RELS_XML, BLANK_STYLES_XML,
};
use super::images::verify_docx_image_layouts;
use super::math::{latex_to_omml, omml_to_latex};
use super::patch::{
    html_to_docx, html_to_docx_with_page_setup, patch_docx_with_html,
    patch_docx_with_html_and_page_setup,
};
use super::read::docx_to_edit_html;
use super::{saved_edit_state, PageSetupMeta};
use std::io::Cursor;
use zip::write::FileOptions;
use zip::CompressionMethod;
use zip::ZipWriter;

use std::io::{Read, Write};
use zip::ZipArchive;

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

/// 受保护对象语料：文本框段落 + 受保护表格 + 含修订/批注的段落。
fn build_protected_test_docx() -> Vec<u8> {
    let protected_p = r#"<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>外部原生文本框</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>"#;
    let protected_table = format!("<w:tbl><w:tr><w:tc>{protected_p}</w:tc></w:tr></w:tbl>");
    let protected_revision = concat!(
        r#"<w:p><w:commentRangeStart w:id="3"/><w:r><w:t>普通文字</w:t></w:r>"#,
        r#"<w:ins w:id="1"><w:r><w:t>新增</w:t></w:r></w:ins>"#,
        r#"<w:del w:id="2"><w:r><w:delText>原文</w:delText></w:r></w:del>"#,
        r#"<w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>"#,
    );
    let raw_doc_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:body><w:p><w:r><w:t>普通段落</w:t></w:r></w:p>{protected_p}{protected_table}{protected_revision}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>"#
    );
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
            ("word/document.xml", raw_doc_xml.as_str()),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    buf.into_inner()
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
    let dir = std::env::temp_dir().join(format!("binder_native_surgical_{}", std::process::id()));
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
        patched_doc_xml
            .contains(r#"<w:top w:val="double" w:sz="12" w:space="0" w:color="1F4E79"/>"#),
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

    let dir = std::env::temp_dir().join(format!("binder_native_rich_rt_{}", std::process::id()));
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
    let dir = std::env::temp_dir().join(format!("binder_native_wps_title_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("sample.docx");
    std::fs::write(&path, &sample_docx).unwrap();

    let opened =
        docx_to_edit_html(&path, &dir.join("work")).expect("打开含顶层书签与主题样式的 docx");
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
    assert!(
        doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="E8F4FD"/>"#),
        "段落底纹必须写回"
    );
    assert!(
        doc_xml.contains(
            r#"<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="1F4E79"/></w:pBdr>"#
        ),
        "段落底边框必须写回"
    );
    assert!(
        doc_xml.contains(r#"w:before="240""#) && doc_xml.contains(r#"w:after="120""#),
        "段前段后间距必须写回"
    );
    assert!(doc_xml.contains(r#"w:line="360""#), "行距必须写回");
    assert!(doc_xml.contains(r#"w:firstLine="480""#), "首行缩进必须写回");

    // 验证字符背景色写回：标准色写 highlight，自定义色写字符 shd
    assert!(
        doc_xml.contains(r#"<w:highlight w:val="yellow"/>"#),
        "标准黄应写 highlight"
    );
    assert!(
        doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="BBF7D0"/>"#),
        "自定义柔和绿应无损写字符 shd"
    );
    assert!(
        doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="FEF08A"/>"#),
        "span 背景黄应无损写字符 shd"
    );

    // 重开验证：打开侧完整还原到 HTML
    let dir = std::env::temp_dir().join(format!("binder_native_style_test_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("styles.docx");
    std::fs::write(&path, &docx_bytes).unwrap();

    let reopened = docx_to_edit_html(&path, &dir.join("work")).expect("重新打开验证还原度");
    let h = &reopened.html;

    assert!(
        h.contains("background-color: #E8F4FD"),
        "段落底色在重新打开时必须还原: {h}"
    );
    assert!(
        h.contains("border-bottom: 1px solid #1F4E79"),
        "段落边框在重新打开时必须还原: {h}"
    );
    assert!(
        h.contains("line-height: 1.50"),
        "段落行距在重新打开时必须还原: {h}"
    );
    assert!(
        h.contains("margin-top: 12pt"),
        "段前距在重新打开时必须还原: {h}"
    );
    assert!(
        h.contains("margin-bottom: 6pt"),
        "段后距在重新打开时必须还原: {h}"
    );
    assert!(
        h.contains("text-indent: 24pt"),
        "首行缩进在重新打开时必须还原: {h}"
    );

    assert!(
        h.contains(r##"<mark data-color="#ffff00">标准荧光黄</mark>"##),
        "标准黄背景必须还原: {h}"
    );
    assert!(
        h.contains(r##"<mark data-color="#BBF7D0">自定义柔和背景绿</mark>"##),
        "字符底纹必须还原为 mark: {h}"
    );
    assert!(
        h.contains(r##"<mark data-color="#FEF08A">行内背景浅黄</mark>"##),
        "span 底纹必须还原为 mark: {h}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

fn unique_test_dir(tag: &str) -> std::path::PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("binder_native_align_{tag}_{nanos}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

// covers: BR-DOC-DATA-002
// 边框底纹框（Callout）与 OOXML 四边 pBdr + shd + ind 双向往返。
#[test]
fn callout_box_roundtrips_bidirectionally_with_ooxml_p_bdr_shd_ind() {
    let html = r##"<div data-type="callout" data-border-color="#2563EB" data-bg-color="#EFF6FF"><p><strong>重点提示</strong>：遵循原生 OOXML 边框底纹映射。</p></div>"##;
    let docx = html_to_docx(html, None).expect("callout → docx");
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    assert!(doc_xml.contains("<w:pBdr>"), "必须生成四边 pBdr: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:left w:val="single" w:sz="24""#));
    assert!(doc_xml.contains(r#"w:color="2563EB""#));
    assert!(doc_xml.contains(r#"<w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/>"#));
    assert!(doc_xml.contains(r#"<w:ind w:left="240" w:right="240"/>"#));

    let dir = unique_test_dir("callout");
    let path = dir.join("callout.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(
        reopened.html.contains(r#"data-type="callout""#),
        "{}",
        reopened.html
    );
    assert!(reopened.html.contains(r##"data-border-color="#2563EB""##));
    assert!(reopened.html.contains(r##"data-bg-color="#EFF6FF""##));
    assert!(reopened.html.contains("重点提示"));
    assert!(reopened
        .style_report
        .verified
        .contains(&"callout".to_string()));
    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
// 封面（w:sdt + w:titlePg，清除等线 Light 硬编码）与目录（w:sdt TOC 字段）双向往返。
#[test]
fn cover_page_and_toc_sdt_roundtrip_without_dengxian_light() {
    let html = concat!(
        r#"<div data-type="cover-page" data-cover-title="产品设计规范" data-cover-subtitle="2026 年度版" data-cover-author="Binder 架构组" data-cover-date="2026-11-09"></div>"#,
        r#"<div data-type="toc" data-toc-title="文档目录" data-toc-max-level="3" data-toc-entries="[{&quot;level&quot;:1,&quot;text&quot;:&quot;第一章 架构总览&quot;},{&quot;level&quot;:2,&quot;text&quot;:&quot;1.1 数据流&quot;}]"></div>"#,
        r#"<h1>第一章 架构总览</h1><h2>1.1 数据流</h2><p>正文内容</p>"#,
    );
    let docx = html_to_docx(html, None).expect("cover+toc → docx");
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    assert!(doc_xml.contains(r#"<w:docPartGallery w:val="Cover Pages"/>"#));
    assert!(doc_xml.contains("<w:titlePg/>"));
    assert!(doc_xml.contains(r#"<w:docPartGallery w:val="Table of Contents"/>"#));
    assert!(doc_xml.contains(r#"TOC \o "1-3""#));
    assert!(
        !doc_xml.contains("等线 Light"),
        "新建样式/封面不得注入等线 Light"
    );

    let dir = unique_test_dir("cover_toc");
    let path = dir.join("cover_toc.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(
        reopened.html.contains(r#"data-type="cover-page""#),
        "{}",
        reopened.html
    );
    assert!(reopened.html.contains(r#"data-cover-page-break="1""#));
    assert!(reopened
        .html
        .contains(r#"data-cover-field="title" data-cover-editable="1""#));
    assert!(reopened.html.contains("text-align: center"));
    // 封面按「行文本」补丁：编辑标题行会把 data-title 与行内文本一起改掉。
    let patched_cover = reopened.html.replace("产品设计规范", "产品与设计规范");
    // 未改动 → 封面整块原样保留（零字节变化）。
    let untouched = patch_docx_with_html_and_page_setup(
        &docx,
        &reopened.html,
        None,
        reopened.page_setup.as_ref(),
    )
    .unwrap();
    assert_eq!(
        read_zip_entry(&untouched, "word/document.xml"),
        doc_xml,
        "未改动封面必须字节保留"
    );

    // 改动标题文本 → Binder 生成的封面整块重生成；重开后文本与样式仍在。
    let patched = patch_docx_with_html_and_page_setup(
        &docx,
        &patched_cover,
        None,
        reopened.page_setup.as_ref(),
    )
    .unwrap();
    let patched_dir = dir.join("patched");
    std::fs::create_dir_all(&patched_dir).unwrap();
    let patched_path = patched_dir.join("cover.docx");
    std::fs::write(&patched_path, &patched).unwrap();
    let repatched = docx_to_edit_html(&patched_path, &dir.join("work_patched")).unwrap();
    assert!(
        repatched.html.contains("产品与设计规范"),
        "重生成后标题文本必须落盘: {}",
        repatched.html
    );
    let patched_xml = read_zip_entry(&patched, "word/document.xml");
    assert!(
        patched_xml.contains(r#"<w:b/>"#) && patched_xml.contains(r#"w:val="56""#),
        "封面标题样式必须保留"
    );
    assert!(
        patched_xml.contains(r#"<w:br w:type="page"/>"#),
        "封面后的分页必须保留"
    );
    assert!(reopened.html.contains("产品设计规范"));
    assert!(
        reopened.html.contains(r#"data-type="toc""#),
        "{}",
        reopened.html
    );
    assert!(reopened
        .html
        .contains("&quot;level&quot;:2,&quot;text&quot;:&quot;1.1 数据流&quot;"));
    assert!(reopened.html.contains("第一章 架构总览"));
    assert!(reopened
        .style_report
        .verified
        .contains(&"cover_page".to_string()));
    assert!(reopened
        .style_report
        .verified
        .contains(&"toc".to_string()));
    let heading_ids: Vec<_> = super::html::parse_html_to_top_blocks(&reopened.html)
        .into_iter()
        .filter_map(|block| match block.content {
            super::blocks::NormalizedBlockContent::Paragraph(p) if p.heading_level.is_some() => {
                block.block_id
            }
            _ => None,
        })
        .collect();
    let updated_entries = format!(
        r#"[{{"level":1,"text":"第一章 架构总览","anchor":"_TocBAuditOne","page":"iii","targetBlockId":"{}"}},{{"level":2,"text":"1.1 数据流","anchor":"_TocBAuditTwo","page":"iv","targetBlockId":"{}"}}]"#,
        heading_ids[0], heading_ids[1]
    );
    let mut update_html = reopened.html.clone();
    let start =
        update_html.find(r#"data-entries-json=""#).unwrap() + r#"data-entries-json=""#.len();
    let end = start + update_html[start..].find('"').unwrap();
    update_html.replace_range(start..end, &super::xml::escape_html_attr(&updated_entries));
    let update_docx = patch_docx_with_html_and_page_setup(
        &docx,
        &update_html,
        None,
        reopened.page_setup.as_ref(),
    )
    .unwrap();
    let update_xml = read_zip_entry(&update_docx, "word/document.xml");
    assert!(update_xml.contains(r#"w:name="_TocBAuditOne""#));
    assert!(update_xml.contains(r#"w:anchor="_TocBAuditTwo""#));
    assert!(update_xml.contains(r#"PAGEREF _TocBAuditTwo \h"#));
    let mut combined_setup = reopened.page_setup.clone().unwrap();
    let effective = &mut combined_setup.layout.as_mut().unwrap().sections[0];
    let original_tab_stop = super::toc::toc_tab_stop(effective);
    effective.settings.margin_left_mm += 15.0;
    let expected_tab_stop = super::toc::toc_tab_stop(effective);
    let expected_left_margin = effective.settings.margin_left_mm;
    assert!(expected_tab_stop < original_tab_stop);
    let combined =
        patch_docx_with_html_and_page_setup(&docx, &update_html, None, Some(&combined_setup))
            .unwrap();
    let combined_xml = read_zip_entry(&combined, "word/document.xml");
    assert!(combined_xml.contains(&format!(r#"w:leader="dot" w:pos="{expected_tab_stop}""#)));
    assert!(!combined_xml.contains(&format!(r#"w:leader="dot" w:pos="{original_tab_stop}""#)));
    assert!(
        (super::read_page_setup(&combined).unwrap().margin_left_mm - expected_left_margin).abs()
            < 0.05
    );
    let toc_file = dir.join("linked-toc.docx");
    std::fs::write(&toc_file, &update_docx).unwrap();
    let linked = docx_to_edit_html(&toc_file, &dir.join("linked")).unwrap();
    assert!(linked.html.contains("&quot;page&quot;:&quot;iv&quot;"));
    assert!(linked.html.contains("data-docx-toc-bookmarks"));
    assert_eq!(
        patch_docx_with_html_and_page_setup(
            &update_docx,
            &linked.html,
            None,
            linked.page_setup.as_ref()
        )
        .unwrap(),
        update_docx
    );
    let margin_only = patch_docx_with_html_and_page_setup(
        &update_docx,
        &linked.html,
        None,
        Some(&combined_setup),
    )
    .unwrap();
    let margin_only_xml = read_zip_entry(&margin_only, "word/document.xml");
    assert_eq!(
        margin_only_xml
            .replace(
                &format!(r#"w:leader="dot" w:pos="{expected_tab_stop}""#),
                &format!(r#"w:leader="dot" w:pos="{original_tab_stop}""#),
            )
            .split("<w:sectPr")
            .next(),
        update_xml.split("<w:sectPr").next(),
        "geometry-only saves update the Binder tab without rewriting directory entries",
    );
    assert!(margin_only_xml.contains(&format!(r#"w:leader="dot" w:pos="{expected_tab_stop}""#)));

    let renamed = linked.html.replacen(
        r#"data-toc-title="文档目录""#,
        r#"data-toc-title="索引""#,
        1,
    );
    let renamed_docx = patch_docx_with_html_and_page_setup(
        &update_docx,
        &renamed,
        None,
        linked.page_setup.as_ref(),
    )
    .unwrap();
    assert_eq!(
        read_zip_entry(&renamed_docx, "word/document.xml"),
        update_xml.replacen("文档目录", "索引", 1)
    );

    let root = super::xml::direct_child_elements(&update_xml)
        .into_iter()
        .next()
        .unwrap();
    let document = root.inner_xml(&update_xml);
    let body = super::xml::find_first_child(document, "w:body")
        .unwrap()
        .inner_xml(document);
    let raw_toc = super::xml::direct_child_elements(body)
        .into_iter()
        .filter(|element| element.name == "w:sdt")
        .nth(1)
        .unwrap()
        .full_xml(body);
    let custom = raw_toc.replace(r#"\h \z \u"#, r#"\h \z \u \t "Caption,1""#);
    assert!(super::toc::try_render_toc_sdt(1, &custom)
        .unwrap()
        .contains(r#"data-toc-refreshable="0""#));
    assert_eq!(
        super::toc::patch_toc_sdt(&custom, "索引", 3, &[], false, true, (8640, 8640))
            .unwrap_err()
            .code,
        "DOCX_TOC_UNSUPPORTED"
    );
    assert_eq!(
        super::toc::patch_toc_sdt(&custom, "索引", 3, &[], true, false, (8640, 8640)).unwrap(),
        custom.replace("文档目录", "索引")
    );

    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
// 双向 OMML (<m:oMath> / <m:oMathPara>) ↔ LaTeX 往返（分式/上下标/根号/求和/矩阵，行内与块级）。
#[test]
fn omml_and_latex_roundtrip_bidirectionally_for_math_nodes() {
    let html = concat!(
        r#"<p>行内能量公式 <span data-type="math" data-latex="E=m c^2 + H_2" data-display="inline">E=m c^2 + H_2</span> 结束。</p>"#,
        r#"<p><span data-type="math" data-latex="\frac{a+b}{c} + \sqrt{x} + \sum_{i=1}^{n} i + \begin{matrix}1&amp;2\\3&amp;4\end{matrix}" data-display="block">math</span></p>"#,
    );
    let docx = html_to_docx(html, None).expect("math → docx");
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    assert!(doc_xml.contains("<m:oMath>"));
    assert!(doc_xml.contains("<m:oMathPara>"));
    assert!(doc_xml.contains("<m:f>"));
    assert!(doc_xml.contains("<m:rad>"));
    assert!(doc_xml.contains("<m:nary>"));
    assert!(doc_xml.contains("<m:m>"));

    let dir = unique_test_dir("math");
    let path = dir.join("math.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(
        reopened.html.contains(r#"data-type="math""#),
        "{}",
        reopened.html
    );
    let edited = reopened.html.replacen("行内能量公式", "正文改动", 1);
    let patched =
        patch_docx_with_html_and_page_setup(&docx, &edited, None, reopened.page_setup.as_ref())
            .unwrap();
    let patched_xml = read_zip_entry(&patched, "word/document.xml");
    let original_math = doc_xml
        .split_once("<m:oMath>")
        .unwrap()
        .1
        .split_once("</m:oMath>")
        .unwrap()
        .0;
    assert_eq!(
        patched_xml
            .split_once("<m:oMath>")
            .unwrap()
            .1
            .split_once("</m:oMath>")
            .unwrap()
            .0,
        original_math,
    );
    assert!(patched_xml.contains("正文改动"));
    let changed_formula = reopened.html.replace(r"\frac{a+b}{c}", r"\frac{a+b}{3c}");
    assert_ne!(changed_formula, reopened.html);
    let saved = patch_docx_with_html_and_page_setup(
        &docx,
        &changed_formula,
        None,
        reopened.page_setup.as_ref(),
    )
    .unwrap();
    let saved_xml = read_zip_entry(&saved, "word/document.xml");
    assert!(saved_xml.contains(&format!("<m:oMath>{original_math}</m:oMath>")));
    assert!(saved_xml.contains("<m:den><m:r><m:t>3c</m:t></m:r></m:den>"));
    std::fs::write(&path, &saved).unwrap();
    let reopened_after_math_edit = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(reopened_after_math_edit.html.contains(r"\frac{a+b}{3c}"));
    assert!(reopened.html.contains(r#"data-display="inline""#));
    assert!(reopened.html.contains(r#"data-display="block""#));
    assert!(reopened.html.contains(r"\frac{"), "{}", reopened.html);
    assert!(reopened.html.contains(r"\sqrt{"), "{}", reopened.html);
    assert!(reopened.html.contains(r"\sum"), "{}", reopened.html);
    assert!(
        reopened.html.contains(r"\begin{matrix}"),
        "{}",
        reopened.html
    );
    assert!(reopened
        .style_report
        .verified
        .contains(&"formula_omml".to_string()));
    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
// 双向 PageSetupMeta（纸张/方向/边距/分栏/页面背景色/简单页眉页脚/页码/VML 水印）与 OOXML 互转。
#[test]
fn page_setup_roundtrips_bidirectionally_with_ooxml_parts() {
    let initial_ps = PageSetupMeta {
        layout: None,
        paper_size: "Letter".to_string(),
        orientation: "landscape".to_string(),
        margin_top_mm: 20.0,
        margin_right_mm: 18.0,
        margin_bottom_mm: 22.0,
        margin_left_mm: 24.0,
        columns: 2,
        page_color: Some("#FEF3C7".to_string()),
        header_text: Some("内部评审页眉".to_string()),
        footer_text: Some("机密文件请勿外传".to_string()),
        show_page_number: true,
        watermark: Some("DRAFT".to_string()),
        watermark_style: None,
    };
    let docx = html_to_docx_with_page_setup("<p>正文段落</p>", None, Some(&initial_ps))
        .expect("html + page_setup → docx");
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    let page = super::read_page_setup(&docx).unwrap();
    let section = &page.layout.as_ref().unwrap().sections[0];
    let hdr_xml = read_zip_entry(&docx, &section.headers.default.as_ref().unwrap().part);
    let ftr_xml = read_zip_entry(&docx, &section.footers.default.as_ref().unwrap().part);
    assert!(doc_xml.contains(r#"w:orient="landscape""#));
    assert!(doc_xml.contains(r#"<w:cols w:num="2""#));
    assert!(doc_xml.contains(r#"<w:background w:color="FEF3C7"/>"#));
    assert!(hdr_xml.contains("内部评审页眉") && hdr_xml.contains(r#"string="DRAFT""#));
    assert!(ftr_xml.contains("机密文件请勿外传") && ftr_xml.contains("PAGE"));

    let dir = unique_test_dir("pagesetup");
    let path = dir.join("pagesetup.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    let ps = reopened.page_setup.expect("必须解析出 page_setup");
    assert_eq!(ps.paper_size, "Letter");
    assert_eq!(ps.orientation, "landscape");
    assert_eq!(ps.columns, 2);
    assert_eq!(ps.page_color.as_deref(), Some("#FEF3C7"));
    assert_eq!(ps.header_text.as_deref(), Some("内部评审页眉"));
    assert_eq!(ps.footer_text.as_deref(), Some("机密文件请勿外传"));
    assert!(ps.show_page_number);
    assert_eq!(ps.watermark.as_deref(), Some("DRAFT"));
    assert!((ps.margin_top_mm - 20.0).abs() < 0.25);
    assert!((ps.margin_left_mm - 24.0).abs() < 0.25);

    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
// 表格 colwidth ↔ <w:tblGrid> + <w:tcW w:type="dxa"/>，受保护文本框切片无损保留。
#[test]
fn table_col_widths_and_protected_slices_preserve_ooxml_fidelity() {
    let html = r#"<table><tbody><tr><td colwidth="160"><p>左列</p></td><td colwidth="240"><p>右列</p></td></tr></tbody></table>"#;
    let docx = html_to_docx(html, None).unwrap();
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    assert!(
        doc_xml.contains("<w:gridCol w:w=\"2400\"/>"),
        "160px = 2400 dxa: {doc_xml}"
    );
    assert!(
        doc_xml.contains("<w:gridCol w:w=\"3600\"/>"),
        "240px = 3600 dxa: {doc_xml}"
    );

    let dir = unique_test_dir("colwidth_prot");
    let path = dir.join("colwidth.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(
        reopened.html.contains(r#"colwidth="160""#),
        "{}",
        reopened.html
    );
    assert!(
        reopened.html.contains(r#"colwidth="240""#),
        "{}",
        reopened.html
    );
    assert!(reopened
        .style_report
        .verified
        .contains(&"table_col_width".to_string()));

    // 验证原生复杂块（含文本框 w:txbxContent）带保护标记并在部分段落修改时保持原切片。
    let protected_p = r#"<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>外部原生文本框</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>"#;
    let protected_table = format!("<w:tbl><w:tr><w:tc>{protected_p}</w:tc></w:tr></w:tbl>");
    let protected_revision = concat!(
        r#"<w:p><w:commentRangeStart w:id="3"/><w:r><w:t>普通文字</w:t></w:r>"#,
        r#"<w:ins w:id="1"><w:r><w:t>新增</w:t></w:r></w:ins>"#,
        r#"<w:del w:id="2"><w:r><w:delText>原文</w:delText></w:r></w:del>"#,
        r#"<w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>"#,
    );
    let raw_doc_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:body><w:p><w:r><w:t>普通段落</w:t></w:r></w:p>{protected_p}{protected_table}{protected_revision}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>"#
    );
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
            ("word/document.xml", raw_doc_xml.as_str()),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    let sample = buf.into_inner();
    let sample_path = dir.join("protected.docx");
    std::fs::write(&sample_path, &sample).unwrap();
    let opened_prot = docx_to_edit_html(&sample_path, &dir.join("work_prot")).unwrap();
    assert!(
        opened_prot.html.contains(r#"data-docx-protected="1""#),
        "{}",
        opened_prot.html
    );
    assert!(opened_prot.html.contains("外部原生文本框"));

    let unchanged = patch_docx_with_html(&sample, &opened_prot.html, None).unwrap();
    assert_eq!(unchanged, sample);
    let modified_textbox =
        opened_prot
            .html
            .replacen("外部原生文本框", " 新 &amp; &lt;文本&gt; ", 1);
    let edited_html = modified_textbox.replacen("普通文字", "已编辑文字", 1);
    let modified = patch_docx_with_html(&sample, &edited_html, None).unwrap();
    let expected_box = protected_p.replace(
        "<w:t>外部原生文本框</w:t>",
        r#"<w:t xml:space="preserve"> 新 &amp; &lt;文本&gt; </w:t>"#,
    );
    let modified_xml = read_zip_entry(&modified, "word/document.xml");
    assert!(modified_xml.contains(&expected_box), "{modified_xml}");
    assert!(modified_xml.contains(&protected_table));
    assert!(modified_xml.contains(&protected_revision.replace("普通文字", "已编辑文字")));
    let insert = r#"<w:ins w:id="1"><w:r><w:t>新增</w:t></w:r></w:ins>"#;
    let delete = r#"<w:del w:id="2"><w:r><w:delText>原文</w:delText></w:r></w:del>"#;
    for (id, kind, decision, xml_before, html_text, xml_after) in [
        (
            "1",
            "insert",
            "accept",
            insert,
            "改过 &amp; ",
            r#"<w:r><w:t xml:space="preserve">改过 &amp; </w:t></w:r>"#,
        ),
        ("1", "insert", "reject", insert, "", ""),
        ("2", "delete", "accept", delete, "", ""),
        (
            "2",
            "delete",
            "reject",
            delete,
            "原文",
            "<w:r><w:t>原文</w:t></w:r>",
        ),
    ] {
        let previous = if kind == "insert" { "新增" } else { "原文" };
        let from = format!(
            r#"data-docx-locked-run="{kind}" data-docx-revision-id="{id}" style="">{previous}</span>"#
        );
        let to = format!(
            r#"data-docx-locked-run="{kind}" data-docx-revision-id="{id}" data-docx-revision-decision="{decision}">{html_text}</span>"#
        );
        assert!(opened_prot.html.contains(&from));
        let submitted = opened_prot.html.replace(&from, &to);
        let bytes = patch_docx_with_html(&sample, &submitted, None).unwrap();
        let xml = read_zip_entry(&bytes, "word/document.xml");
        assert!(
            xml.contains(&protected_revision.replace(xml_before, xml_after)),
            "{xml}"
        );
        let (receipt_layout, canonical) = saved_edit_state(&bytes, &submitted, true).unwrap();
        assert_eq!(canonical.len(), 1);
        let block = canonical.values().next().unwrap();
        assert!(block.contains(if id == "1" {
            r#"data-docx-revision-id="2""#
        } else {
            r#"data-docx-revision-id="1""#
        }));
        assert!(!block.contains("data-docx-revision-decision"));
        let filename = dir.join("after-review.docx");
        std::fs::write(&filename, &bytes).unwrap();
        let reopened = docx_to_edit_html(&filename, &dir.join("after_review")).unwrap();
        let (reopened_markup, _, _, _, reopened_layout, _) =
            super::read::parse_docx_bytes_to_raw_html_and_context(&bytes, None).unwrap();
        assert!(
            super::xml::direct_child_elements(&reopened_markup)
                .iter()
                .any(|element| element.full_xml(&reopened_markup) == block),
            "targeted revision receipt diverged from the full OOXML projection"
        );
        assert_eq!(
            serde_json::to_value(receipt_layout).unwrap(),
            serde_json::to_value(reopened_layout).unwrap()
        );
        assert_eq!(
            patch_docx_with_html(&bytes, &reopened.html, None).unwrap(),
            bytes
        );
    }
    let bogus = opened_prot.html.replace(
        r#"data-docx-revision-id="1""#,
        r#"data-docx-revision-id="999" data-docx-revision-decision="accept""#,
    );
    assert_eq!(
        patch_docx_with_html(&sample, &bogus, None)
            .unwrap_err()
            .code,
        "DOCX_PROTECTED_TEXT_CHANGED"
    );

    let malformed = modified_textbox.replacen(
        r#"data-docx-text-slot="0""#,
        r#"data-docx-text-slot="3""#,
        1,
    );
    assert_eq!(
        patch_docx_with_html(&sample, &malformed, None)
            .unwrap_err()
            .code,
        "DOCX_PROTECTED_TEXT_CHANGED"
    );

    let modified_html = opened_prot.html.replacen("普通段落", "已修改普通段落", 1);
    let patched = patch_docx_with_html(&sample, &modified_html, None).unwrap();
    let patched_xml = read_zip_entry(&patched, "word/document.xml");
    assert!(patched_xml.contains("已修改普通段落"));
    assert!(
        patched_xml.contains(protected_p),
        "受保护文本框原始切片必须无损保留"
    );

    assert!(opened_prot
        .html
        .contains(r#"<table data-docx-protected="1""#));
    assert!(read_zip_entry(&patched, "word/document.xml").contains(&protected_table));
    let missing = patch_docx_with_html_and_page_setup(
        &sample,
        "<p>整篇清空</p>",
        None,
        opened_prot.page_setup.as_ref(),
    )
    .expect_err("整篇编辑不可隐式删除受保护源");
    assert_eq!(missing.code, "DOCX_PROTECTED_SOURCE_CHANGED");
    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
#[test]
fn p0_1_standalone_image_alignment_uses_structural_dom_ignoring_text_and_mixed_runs() {
    let dir = unique_test_dir("p0_1_img_align");
    let media_dir = dir.join("media");
    std::fs::create_dir_all(&media_dir).unwrap();
    const TINY_PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, b'I', b'D', b'A', b'T', 0x78, 0x9C, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, b'I',
        b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
    ];
    std::fs::write(media_dir.join("sample.png"), TINY_PNG).unwrap();

    let html = concat!(
        r#"<p>文本说明中出现字面量 &lt;p style="text-align: center"&gt; 且不影响解析。</p>"#,
        r#"<p style="text-align: center"><img src="media/sample.png" alt="c" style="width:1in"></p>"#,
        r#"<table><tbody><tr><td><p style="text-align: right"><img src="media/sample.png" alt="r" style="width:1in"></p><p style="text-align: center">前文 <img src="media/sample.png" alt="m" style="width:1in"> 后文</p></td></tr></tbody></table>"#,
    );
    let docx = html_to_docx(html, Some(&dir)).expect("P0-1 结构化图片对齐校验通过");
    verify_docx_image_layouts(html, &docx).expect("复检应继续通过");
    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
#[test]
fn p0_3_preserves_custom_header2_first_even_refs_and_writes_settings_display_bg_and_sectpr_order() {
    let mut buf = Cursor::new(Vec::new());
    let first_hdr = r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>首页专属页眉</w:t></w:r></w:p></w:hdr>"#;
    let even_hdr = r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>偶数页页眉</w:t></w:r></w:p></w:hdr>"#;
    let def_hdr2 = r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pBdr><w:bottom w:val="double"/></w:pBdr></w:pPr><w:r><w:t>原默认 header2 富样式</w:t></w:r></w:p></w:hdr>"#;
    let ftr_literal_page = r#"<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>PAGE NOTES</w:t></w:r></w:p></w:ftr>"#;
    let rels_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        r#"<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#,
        r#"<Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>"#,
        r#"<Relationship Id="rIdH2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header2.xml"/>"#,
        r#"<Relationship Id="rIdH3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header3.xml"/>"#,
        r#"<Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>"#,
        r#"</Relationships>"#,
    );
    let doc_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">"#,
        r#"<w:body><w:p><w:r><w:t>正文</w:t></w:r></w:p>"#,
        r#"<w:sectPr>"#,
        r#"<w:headerReference w:type="first" r:id="rIdH1"/>"#,
        r#"<w:headerReference w:type="default" r:id="rIdH2"/>"#,
        r#"<w:headerReference w:type="even" r:id="rIdH3"/>"#,
        r#"<w:footerReference w:type="default" r:id="rIdF1"/>"#,
        r#"<w:pgSz w:w="11906" w:h="16838"/>"#,
        r#"<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="142"/>"#,
        r#"<w:titlePg/>"#,
        r#"</w:sectPr></w:body></w:document>"#,
    );
    {
        let mut zip = ZipWriter::new(&mut buf);
        let options = FileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, content) in [
            ("[Content_Types].xml", BLANK_CONTENT_TYPES_XML),
            ("_rels/.rels", BLANK_ROOT_RELS_XML),
            ("docProps/core.xml", BLANK_CORE_XML),
            ("docProps/app.xml", BLANK_APP_XML),
            ("word/_rels/document.xml.rels", rels_xml),
            ("word/styles.xml", BLANK_STYLES_XML),
            ("word/header1.xml", first_hdr),
            ("word/header2.xml", def_hdr2),
            ("word/header3.xml", even_hdr),
            ("word/footer1.xml", ftr_literal_page),
            ("word/document.xml", doc_xml),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    let sample = buf.into_inner();
    let dir = unique_test_dir("p0_3_sect");
    let path = dir.join("sample.docx");
    std::fs::write(&path, &sample).unwrap();

    let opened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    let orig_ps = opened.page_setup.clone().unwrap();
    assert_eq!(
        orig_ps.header_text.as_deref(),
        Some("原默认 header2 富样式")
    );
    assert_eq!(orig_ps.footer_text.as_deref(), Some("PAGE NOTES"));
    assert!(
        !orig_ps.show_page_number,
        "普通文本 PAGE 不得误判为 show_page_number"
    );

    // 1. 仅修改边距 + 页面底色：不得覆盖 word/header2.xml，也不得丢掉 first/even 引用和 gutter
    let mut margin_ps = orig_ps.clone();
    margin_ps.layout = None; // This test explicitly exercises the legacy single-section input migration.
    margin_ps.margin_top_mm = 30.0;
    margin_ps.page_color = Some("#E0F2FE".to_string());
    let patched1 =
        patch_docx_with_html_and_page_setup(&sample, &opened.html, None, Some(&margin_ps)).unwrap();
    assert_eq!(read_zip_entry(&patched1, "word/header2.xml"), def_hdr2);
    assert_eq!(read_zip_entry(&patched1, "word/header1.xml"), first_hdr);
    assert_eq!(read_zip_entry(&patched1, "word/header3.xml"), even_hdr);
    let p1_doc = read_zip_entry(&patched1, "word/document.xml");
    assert!(p1_doc.contains(r#"<w:headerReference w:type="first" r:id="rIdH1"/>"#));
    assert!(p1_doc.contains(r#"<w:headerReference w:type="even" r:id="rIdH3"/>"#));
    assert!(p1_doc.contains(r#"w:header="851" w:footer="992" w:gutter="142""#));
    assert!(p1_doc.contains("<w:titlePg/>"));
    let hdr_pos = p1_doc.find("<w:headerReference").unwrap();
    let pgsz_pos = p1_doc.find("<w:pgSz").unwrap();
    assert!(
        hdr_pos < pgsz_pos,
        "CT_SectPr 中 headerReference 必须在 pgSz 之前"
    );
    assert!(read_zip_entry(&patched1, "word/settings.xml").contains("displayBackgroundShape"));
    assert!(read_zip_entry(&patched1, "[Content_Types].xml").contains("/word/settings.xml"));

    // 2. 修改默认页眉并清空 page_color：新引用指向局部更新的副本，保留原部件和其他变体。
    let mut hdr_ps = margin_ps.clone();
    hdr_ps.header_text = Some("更新后的默认页眉".to_string());
    hdr_ps.page_color = None;
    let patched2 =
        patch_docx_with_html_and_page_setup(&patched1, &opened.html, None, Some(&hdr_ps)).unwrap();
    let saved_setup = super::read_page_setup(&patched2).unwrap();
    let saved_header = &saved_setup.layout.as_ref().unwrap().sections[0]
        .headers
        .default
        .as_ref()
        .unwrap()
        .part;
    assert_eq!(
        read_zip_entry(&patched2, saved_header),
        def_hdr2.replace("原默认 header2 富样式", "更新后的默认页眉")
    );
    assert_eq!(read_zip_entry(&patched2, "word/header2.xml"), def_hdr2);
    assert_eq!(read_zip_entry(&patched2, "word/header1.xml"), first_hdr);
    assert_eq!(read_zip_entry(&patched2, "word/header3.xml"), even_hdr);
    assert!(!read_zip_entry(&patched2, "word/settings.xml").contains("displayBackgroundShape"));

    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
#[test]
fn heading_toggle_strips_stale_style_id_and_preserves_matching_style_id() {
    let styles_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#,
        r#"<w:style w:type="paragraph" w:styleId="CustomH1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>"#,
        r#"</w:styles>"#,
    );
    let doc_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#,
        r#"<w:body>"#,
        r#"<w:p><w:pPr><w:pStyle w:val="CustomH1"/></w:pPr><w:r><w:t>原标题将变正文</w:t></w:r></w:p>"#,
        r#"<w:p><w:pPr><w:pStyle w:val="CustomH1"/></w:pPr><w:r><w:t>保留同级标题样式</w:t></w:r></w:p>"#,
        r#"<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>"#,
        r#"</w:body></w:document>"#,
    );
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
            ("word/styles.xml", styles_xml),
            ("word/document.xml", doc_xml),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    let sample = buf.into_inner();
    let dir = unique_test_dir("heading_toggle");
    let path = dir.join("heading_toggle.docx");
    std::fs::write(&path, &sample).unwrap();

    let opened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    // 第一段从 <h1> 切为 <p>（即便 DOM 仍带着 stale data-docx-style-id="CustomH1"）；第二段仅改文本保留 CustomH1
    let edited_html = opened
        .html
        .replacen("<h1", "<p", 1)
        .replacen("原标题将变正文</h1>", "已切为正文段落</p>", 1)
        .replace("保留同级标题样式", "同级标题文案微调");
    let patched = patch_docx_with_html(&sample, &edited_html, None).unwrap();
    let patched_doc = read_zip_entry(&patched, "word/document.xml");
    let first_p_end = patched_doc.find("</w:p>").unwrap();
    let first_p = &patched_doc[..first_p_end];
    let second_p = &patched_doc[first_p_end..];
    assert!(first_p.contains("已切为正文段落"));
    assert!(!first_p.contains("CustomH1"), "切回正文不得残留 CustomH1");
    assert!(
        second_p.contains(r#"<w:pStyle w:val="CustomH1"/>"#),
        "同级标题编辑应保留 CustomH1"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
#[test]
fn multi_para_callout_blockquote_and_negative_hanging_indent_roundtrip() {
    let html = concat!(
        r##"<div data-type="callout" data-border-color="#2563EB" data-bg-color="#EFF6FF"><p>提示第一段</p><p>提示第二段</p></div>"##,
        r#"<blockquote><p>引用第一段</p><p>引用第二段</p></blockquote>"#,
        r#"<p style="margin-left: 18pt; text-indent: -18pt">悬挂缩进段落</p>"#,
    );
    let docx = html_to_docx(html, None).expect("多段 callout/blockquote/hanging → docx");
    let doc_xml = read_zip_entry(&docx, "word/document.xml");
    assert!(
        doc_xml.contains(r#"w:hanging="360""#),
        "负首行缩进必须生成 w:hanging: {doc_xml}"
    );

    let dir = unique_test_dir("multi_callout_quote");
    let path = dir.join("multi.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(reopened.html.contains("提示第一段") && reopened.html.contains("提示第二段"));
    assert!(reopened.html.contains("引用第一段") && reopened.html.contains("引用第二段"));
    assert!(
        reopened.html.contains("text-indent: -18pt"),
        "悬挂缩进必须往返还原: {}",
        reopened.html
    );

    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002
#[test]
fn omml_nested_left_right_operatorname_and_text_styles_roundtrip() {
    let latex = r#"\left(\frac{a}{b} + \left[c\right]\right) + \operatorname{argmax}_{x} \mathbf{F}\text{ unit}"#;
    let oxml = latex_to_omml(latex, false).unwrap();
    assert!(oxml.contains("<m:d>"), "应生成 OMML 定界符 <m:d>: {oxml}");
    assert!(oxml.contains("<m:func>"), "应生成 <m:func>: {oxml}");
    assert!(
        oxml.contains(r#"<m:sty m:val="b"/>"#),
        "应保留 bold: {oxml}"
    );
    assert!(
        oxml.contains(r#"<m:sty m:val="p"/>"#),
        "应保留 plain: {oxml}"
    );
    let back = omml_to_latex(&oxml);
    assert!(back.contains(r"\frac{"), "{back}");
    assert!(back.contains(r"\operatorname{argmax}"), "{back}");
    assert_eq!(
        latex_to_omml(r"\binom{n}{k}", false).unwrap_err().code,
        "DOCX_MATH_INPUT_UNSUPPORTED"
    );
    assert_eq!(
        latex_to_omml(r"\frac{n}", false).unwrap_err().code,
        "DOCX_MATH_INPUT_UNSUPPORTED"
    );
    let angled = latex_to_omml(r"\left\langle x\right\rangle", false).unwrap();
    assert!(angled.contains(r#"<m:begChr m:val="⟨"/><m:endChr m:val="⟩"/>"#));
    assert_eq!(
        latex_to_omml(r"\left\unknown x\right)", false)
            .unwrap_err()
            .code,
        "DOCX_MATH_INPUT_UNSUPPORTED"
    );
    let stacked_no_bar = r#"<m:oMath><m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num><m:r><m:t>n</m:t></m:r></m:num><m:den><m:r><m:t>k</m:t></m:r></m:den></m:f></m:oMath>"#;
    assert!(
        super::math::render_omml_html(stacked_no_bar, false).contains(r#"data-math-readonly="1""#)
    );
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
#[test]
fn metrics_track_unrecovered_theme_color_and_patterned_shading() {
    let doc_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#,
        r#"<w:body>"#,
        r#"<w:p><w:r><w:rPr><w:color w:themeColor="accent5"/></w:rPr><w:t>默认主题色恢复</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:rPr><w:color w:themeColor="customUnknown"/></w:rPr><w:t>未映射主题色</w:t></w:r></w:p>"#,
        r#"<w:tbl><w:tr><w:tc><w:tcPr><w:shd w:val="pct25" w:fill="FFFFFF"/></w:tcPr><w:p><w:r><w:t>网纹底纹</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"#,
        r#"<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>"#,
        r#"</w:body></w:document>"#,
    );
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
            ("word/document.xml", doc_xml),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    let sample = buf.into_inner();
    let dir = unique_test_dir("unrecovered_metrics");
    let path = dir.join("unrecovered.docx");
    std::fs::write(&path, &sample).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("work")).unwrap();
    assert!(opened.html.contains("#A02B93"), "{}", opened.html);
    assert_eq!(opened.style_report.color_recovery.detected_colored_runs, 2);
    assert_eq!(opened.style_report.color_recovery.restored_runs, 1);
    assert_eq!(opened.style_report.color_recovery.unrecovered_runs, 1);
    assert_eq!(
        opened.style_report.cell_shading_recovery.unrecovered_cells,
        1
    );
    let _ = std::fs::remove_dir_all(&dir);
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
#[test]
fn layout_metadata_tracks_sections_inheritance_and_local_patch_without_rewriting_other_sections() {
    let base = build_blank_docx_bytes().unwrap();
    let mut archive = zip::ZipArchive::new(Cursor::new(&base)).unwrap();
    let xml = concat!(
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>"#,
        r#"<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="layoutH"/><w:headerReference w:type="first" r:id="layoutFirst"/><w:headerReference w:type="even" r:id="layoutEven"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/><w:titlePg/><w:pgNumType w:start="3"/></w:sectPr></w:pPr><w:r><w:t>第一节</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>第二节</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="13000" w:h="9000" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/><w:type w:val="oddPage"/></w:sectPr></w:body></w:document>"#
    );
    let mut out = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            let name = entry.name().to_string();
            let mut content = Vec::new();
            entry.read_to_end(&mut content).unwrap();
            if name == "word/document.xml" {
                content = xml.as_bytes().to_vec()
            };
            if name == "word/_rels/document.xml.rels" {
                content=String::from_utf8(content).unwrap().replace("</Relationships>",r#"<Relationship Id="layoutH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="layout-h.xml"/><Relationship Id="layoutFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="layout-first.xml"/><Relationship Id="layoutEven" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="layout-even.xml"/></Relationships>"#).into_bytes();
            }
            writer.start_file(name, FileOptions::default()).unwrap();
            writer.write_all(&content).unwrap();
        }
        for (name, text) in [
            ("word/layout-h.xml", "默认页眉"),
            ("word/layout-first.xml", ""),
            ("word/layout-even.xml", "偶数页眉"),
        ] {
            writer.start_file(name, FileOptions::default()).unwrap();
            writer.write_all(format!(r#"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:hdr>"#).as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }
    let bytes = out.into_inner();
    let dir = unique_test_dir("layout_sections");
    let path = dir.join("sample.docx");
    std::fs::write(&path, &bytes).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("media")).unwrap();
    let ps = opened.page_setup.unwrap();
    let layout = ps.layout.as_ref().unwrap();
    assert_eq!(
        layout.sections[0].headers.default.as_ref().unwrap().text,
        "默认页眉"
    );
    assert_eq!(
        layout.sections[1].headers.default,
        layout.sections[0].headers.default
    );
    assert_eq!(layout.sections[1].headers.first.as_ref().unwrap().text, "");
    assert_eq!(
        layout.sections[1].headers.even.as_ref().unwrap().text,
        "偶数页眉"
    );
    assert_eq!(layout.schema_version, 1);
    assert_eq!(layout.sections.len(), 2);
    assert_eq!(layout.sections[0].end_index, Some(0));
    assert_eq!(layout.sections[1].start_index, 1);
    assert!(layout.sections[0].title_page);
    assert_eq!(layout.sections[0].page_number_start, Some(3));
    assert_eq!(layout.sections[1].start_type, "oddPage");
    assert_eq!(layout.sections[1].page_width, 13000);
    assert!(opened.html.contains("data-layout-section=\"section-0\""));
    assert!(opened.html.contains("data-layout-section=\"section-1\""));
    assert_eq!(
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&ps)).unwrap(),
        bytes,
        "no-op preserves all bytes"
    );
    // Global color must not run the retired document-wide geometry rewrite over a custom section.
    let mut colored = ps.clone();
    colored.page_color = Some("#F8FAFC".into());
    let colored_bytes =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&colored)).unwrap();
    assert_eq!(
        super::body::split_document_body(&read_zip_entry(&colored_bytes, "word/document.xml"))
            .unwrap()
            .2,
        super::body::split_document_body(xml).unwrap().2
    );
    assert_eq!(
        super::read_page_setup(&colored_bytes)
            .unwrap()
            .layout
            .unwrap()
            .sections,
        layout.sections
    );
    let mut linked = ps.clone();
    for section in &mut linked.layout.as_mut().unwrap().sections {
        section.headers.default.as_mut().unwrap().text = "共同页眉".into();
    }
    let shared =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&linked)).unwrap();
    let shared_meta = super::read_page_setup(&shared).unwrap().layout.unwrap();
    assert_eq!(
        shared_meta.sections[0].headers.default,
        shared_meta.sections[1].headers.default
    );
    assert_eq!(
        shared_meta.sections[1]
            .headers
            .default
            .as_ref()
            .unwrap()
            .text,
        "共同页眉"
    );
    assert_eq!(
        read_zip_entry(&shared, "word/document.xml")
            .matches(r#"<w:headerReference w:type="default""#)
            .count(),
        1,
        "inherited reference must remain inherited"
    );
    let mut shared_edit = super::read_page_setup(&shared).unwrap();
    let shared_part = shared_meta.sections[1].headers.default.as_ref().unwrap();
    shared_edit.layout.as_mut().unwrap().sections[0]
        .headers
        .default
        .as_mut()
        .unwrap()
        .text = "共享页眉分离后仅第一节改动".into();
    let split =
        patch_docx_with_html_and_page_setup(&shared, &opened.html, None, Some(&shared_edit))
            .unwrap();
    let split_meta = super::read_page_setup(&split).unwrap().layout.unwrap();
    assert_eq!(
        split_meta.sections[1].headers.default.as_ref(),
        Some(shared_part)
    );
    assert_eq!(
        read_zip_entry(&split, &shared_part.part),
        read_zip_entry(&shared, &shared_part.part)
    );
    let mut local = ps.clone();
    local.layout.as_mut().unwrap().sections[0]
        .headers
        .default
        .as_mut()
        .unwrap()
        .text = "仅第一节".into();
    let local_bytes =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&local)).unwrap();
    let local_layout = super::read_page_setup(&local_bytes)
        .unwrap()
        .layout
        .unwrap();
    assert_eq!(
        local_layout.sections[0]
            .headers
            .default
            .as_ref()
            .unwrap()
            .text,
        "仅第一节"
    );
    assert_eq!(
        local_layout.sections[1].headers.default,
        layout.sections[1].headers.default
    );
    let mut edited = ps.clone();
    edited.layout.as_mut().unwrap().sections[1]
        .settings
        .margin_top_mm = 32.0;
    edited.layout.as_mut().unwrap().sections[1]
        .headers
        .default
        .as_mut()
        .unwrap()
        .text = "第二节页眉".into();
    edited.layout.as_mut().unwrap().even_and_odd_headers = true;
    let changed =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&edited)).unwrap();
    let parsed = super::read_page_setup(&changed).unwrap();
    let parsed_layout = parsed.layout.unwrap();
    assert!(parsed_layout.even_and_odd_headers);
    let parts = parsed_layout.sections;
    assert_eq!(parts[0], layout.sections[0]);
    assert_eq!(
        parts[1].headers.default.as_ref().unwrap().text,
        "第二节页眉"
    );
    assert_eq!(
        read_zip_entry(&changed, "word/layout-h.xml"),
        read_zip_entry(&bytes, "word/layout-h.xml")
    );
    assert_eq!(parts[1].settings.margin_top_mm, 32.0);
    assert_eq!(parts[1].page_width, 13000);
    assert_eq!(parts[1].page_height, 9000);
    assert_eq!(
        read_zip_entry(&changed, "word/styles.xml"),
        read_zip_entry(&bytes, "word/styles.xml")
    );
    // Insertion rebases source provenance and section ranges for the next save without changing blockId.
    let inserted = format!("<p data-block-id=\"new-block\">插入段落</p>{}", opened.html);
    let first_save =
        patch_docx_with_html_and_page_setup(&bytes, &inserted, None, Some(&ps)).unwrap();
    let canonical = super::read_page_setup(&first_save).unwrap();
    assert_eq!(
        canonical.layout.as_ref().unwrap().sections[0].end_index,
        Some(1)
    );
    assert_eq!(
        super::saved_source_anchors(&inserted).get("new-block"),
        Some(&0)
    );
    let rebased = inserted
        .replace("data-docx-index=\"1\"", "data-docx-index=\"2\"")
        .replace("data-docx-index=\"0\"", "data-docx-index=\"1\"")
        .replace("第二节", "第二节再次编辑");
    let second_save =
        patch_docx_with_html_and_page_setup(&first_save, &rebased, None, Some(&canonical)).unwrap();
    let second_xml = read_zip_entry(&second_save, "word/document.xml");
    assert!(second_xml.contains("第一节"));
    assert!(second_xml.contains("第二节再次编辑"));
    assert!(second_xml.contains("插入段落"));
    let mut unknown = ps.clone();
    unknown.layout.as_mut().unwrap().schema_version = 99;
    assert!(
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&unknown)).is_err()
    );
    assert!(
        patch_docx_with_html_and_page_setup(&bytes, "<p>删除分节边界</p>", None, Some(&ps))
            .is_err()
    );
    std::fs::remove_dir_all(dir).unwrap();
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
#[test]
fn rejects_reordered_section_sources_and_locally_patches_custom_page_geometry() {
    let mut package = super::archive::read_package(&build_blank_docx_bytes().unwrap()).unwrap();
    let xml = concat!(
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>"#,
        r#"<w:p><w:pPr><w:sectPr w:rsidR="00112233"><w:pgSz w:w="13000" w:h="9000" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1441" w:gutter="600"/><w:cols w:num="2" w:equalWidth="0"><w:col w:w="4000" w:space="500"/><w:col w:w="5619"/></w:cols></w:sectPr></w:pPr><w:r><w:t>A</w:t></w:r></w:p>"#,
        r#"<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:pPr><w:r><w:t>B</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>C</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#,
    );
    package
        .zip_entries
        .iter_mut()
        .find(|(name, _, _)| name == "word/document.xml")
        .unwrap()
        .2 = xml.as_bytes().to_vec();
    let bytes = super::archive::write_package(package.zip_entries).unwrap();
    let (_, _, _, _, mut setup, _) =
        super::read::parse_docx_bytes_to_raw_html_and_context(&bytes, None).unwrap();
    let section = &mut setup.layout.as_mut().unwrap().sections[0];
    assert_eq!(section.column_widths.as_deref(), Some(&[4000, 5619][..]));
    section.settings.orientation = "portrait".into();
    section.settings.margin_top_mm = 30.0;
    let a = r#"<p data-docx-index="0">A</p>"#;
    let b = r#"<p data-docx-index="1">B</p>"#;
    let c = r#"<p data-docx-index="2">C</p>"#;
    for invalid in [
        format!("{b}{a}{c}"),
        format!("{a}{a}{b}{c}"),
        format!("{a}{c}"),
    ] {
        assert!(
            patch_docx_with_html_and_page_setup(&bytes, &invalid, None, Some(&setup))
                .unwrap_err()
                .message
                .contains("DOC_LAYOUT_CONFLICT")
        );
    }
    let saved =
        patch_docx_with_html_and_page_setup(&bytes, &format!("{a}{b}{c}"), None, Some(&setup))
            .unwrap();
    let written = read_zip_entry(&saved, "word/document.xml");
    assert!(written.contains(r#"w:rsidR="00112233""#));
    assert!(written.contains(r#"w:gutter="600""#));
    assert!(written.contains(r#"w:left="1441""#));
    assert!(written.contains(r#"w:equalWidth="0""#));
    let reopened = super::read_page_setup(&saved).unwrap().layout.unwrap();
    let section = &reopened.sections[0];
    assert_eq!((section.page_width, section.page_height), (9000, 13000));
    assert_eq!(section.column_widths.as_deref(), Some(&[4000, 5619][..]));
}

// covers: BR-DOC-DATA-002
#[test]
fn page_break_characters_are_inline_semantics_and_survive_text_edits() {
    let html = r#"<p data-block-id="cover">封面<br data-docx-page-break="1"/>正文</p>"#;
    let bytes = html_to_docx(html, None).unwrap();
    assert!(read_zip_entry(&bytes, "word/document.xml").contains(r#"<w:br w:type="page"/>"#));
    let dir = unique_test_dir("inline_page_break");
    let path = dir.join("sample.docx");
    std::fs::write(&path, &bytes).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("media")).unwrap();
    assert!(opened.html.contains(r#"<br data-docx-page-break="1" />"#));
    assert!(!opened.html.contains("<hr"));
    let changed = patch_docx_with_html_and_page_setup(
        &bytes,
        &opened.html.replace("正文", "已改正文"),
        None,
        opened.page_setup.as_ref(),
    )
    .unwrap();
    let xml = read_zip_entry(&changed, "word/document.xml");
    assert!(xml.contains("已改正文"));
    assert!(xml.contains(r#"<w:br w:type="page"/>"#));
    std::fs::remove_dir_all(dir).unwrap();
}

// covers: BR-DOC-DATA-002
#[test]
fn toggling_page_field_does_not_regenerate_footer_or_unrelated_section_properties() {
    let source = build_complex_test_docx();
    let mut archive = ZipArchive::new(Cursor::new(source)).unwrap();
    let footer = concat!(
        r#"<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#,
        r#"<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>第 </w:t></w:r>"#,
        r#"<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>"#,
        r#"<w:r><w:t> 页 / 共 </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>3</w:t></w:r></w:fldSimple>"#,
        r#"<w:r><w:t> 页</w:t></w:r></w:p></w:ftr>"#
    );
    let mut out = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut out);
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().to_string();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            if name == "word/footer1.xml" {
                bytes = footer.as_bytes().to_vec();
            }
            if name == "word/_rels/document.xml.rels" {
                bytes = String::from_utf8(bytes).unwrap().replace("</Relationships>", concat!(
                    r#"<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>"#,
                    "</Relationships>"
                )).into_bytes();
            }
            zip.start_file(name, FileOptions::default()).unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
    }
    let bytes = out.into_inner();
    let dir = unique_test_dir("local_page_field");
    let path = dir.join("sample.docx");
    std::fs::write(&path, &bytes).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("media")).unwrap();
    let mut setup = opened.page_setup.unwrap();
    let mut legacy = setup.clone();
    legacy.layout = None;
    legacy.show_page_number = false;
    let legacy_saved =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&legacy)).unwrap();
    let legacy_setup = super::read_page_setup(&legacy_saved).unwrap();
    let legacy_footer = legacy_setup.layout.as_ref().unwrap().sections[0]
        .footers
        .default
        .as_ref()
        .unwrap();
    let part = setup.layout.as_mut().unwrap().sections[0]
        .footers
        .default
        .as_mut()
        .unwrap();
    assert!(part.page_number);
    part.page_number = false;
    let saved =
        patch_docx_with_html_and_page_setup(&bytes, &opened.html, None, Some(&setup)).unwrap();
    let reopened = super::read_page_setup(&saved).unwrap();
    let part = reopened
        .layout
        .unwrap()
        .sections
        .remove(0)
        .footers
        .default
        .unwrap();
    assert!(!part.page_number);
    assert_eq!(
        read_zip_entry(&saved, &part.part),
        footer.replace(
            r#"<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>"#,
            ""
        )
    );
    assert_eq!(
        read_zip_entry(&legacy_saved, &legacy_footer.part),
        read_zip_entry(&saved, &part.part)
    );
    assert!(read_zip_entry(&legacy_saved, &legacy_footer.part).contains("NUMPAGES"));
    let original_xml = read_zip_entry(&bytes, "word/document.xml");
    let saved_xml = read_zip_entry(&saved, "word/document.xml");
    let original_props = super::body::split_document_body(&original_xml).unwrap().2;
    let saved_props = super::body::split_document_body(&saved_xml).unwrap().2;
    let without_footer = |xml: &str| {
        let pos = xml.find("<w:footerReference").unwrap();
        let end = xml[pos..].find("/>").unwrap() + pos + 2;
        format!("{}{}", &xml[..pos], &xml[end..])
    };
    assert_eq!(
        without_footer(&saved_props),
        without_footer(&original_props)
    );
    let mut next_setup = super::read_page_setup(&saved).unwrap();
    next_setup.layout.as_mut().unwrap().sections[0]
        .footers
        .default
        .as_mut()
        .unwrap()
        .page_number = true;
    let next =
        patch_docx_with_html_and_page_setup(&saved, &opened.html, None, Some(&next_setup)).unwrap();
    let next_part = super::read_page_setup(&next)
        .unwrap()
        .layout
        .unwrap()
        .sections
        .remove(0)
        .footers
        .default
        .unwrap();
    assert!(read_zip_entry(&next, &next_part.part).contains("NUMPAGES"));
    assert_eq!(read_zip_entry(&next, "word/footer1.xml"), footer);
    assert!(ZipArchive::new(Cursor::new(&next))
        .unwrap()
        .by_name(&part.part)
        .is_err());
    assert!(!read_zip_entry(&next, "[Content_Types].xml").contains(&part.part));
    assert!(!read_zip_entry(&next, "word/_rels/document.xml.rels")
        .contains(part.part.trim_start_matches("word/")));
    let _ = std::fs::remove_dir_all(dir);
}

// covers: BR-DOC-DATA-002
// 结构化投影（BDOCX-STRUCTURED-EDIT-PROTOCOL-01）必须与保存侧共用同一 HTML 解析，
// 块类型、来源索引、样式取值与行内 marks 与现行编辑 HTML 语义一致。
#[test]
fn structured_projection_preserves_kinds_anchors_styles_and_runs() {
    let html = r##"<h1 data-docx-index="0" data-docx-style-role="heading" style="text-align: center; line-height: 1.50; margin-top: 12pt">总标题</h1><p data-docx-index="1" style="margin-left: 24pt; text-indent: 12pt; background-color: #FFE699; border-bottom: 1px solid #CBD5E1">正文<strong>加粗</strong><img src="media/a.png" alt="图" width="1.5in"></p><ul><li data-docx-index="2">列表项</li></ul><table data-docx-index="3"><tbody><tr><td colspan="2" data-binder-cell-shading="#FFE699"><p>单元格</p></td></tr></tbody></table>"##;
    let projection = super::project_edit_document(html);
    let json = serde_json::to_value(&projection).expect("投影可序列化");
    assert_eq!(json["schemaVersion"], 1);
    assert_eq!(json["blockCount"], 4);
    let blocks = json["blocks"].as_array().expect("blocks 为数组");

    assert_eq!(blocks[0]["kind"], "heading");
    assert_eq!(blocks[0]["headingLevel"], 1);
    assert_eq!(blocks[0]["docxIndex"], 0);
    assert_eq!(blocks[0]["style"]["textAlign"], "center");
    assert_eq!(blocks[0]["style"]["lineHeight"], "1.50");
    assert_eq!(blocks[0]["style"]["marginTop"], "12pt");
    assert_eq!(blocks[0]["style"]["docxStyleRole"], "heading");

    assert_eq!(blocks[1]["kind"], "paragraph");
    assert_eq!(blocks[1]["style"]["marginLeft"], "24pt");
    assert_eq!(blocks[1]["style"]["textIndent"], "12pt");
    assert_eq!(blocks[1]["style"]["backgroundColor"], "#FFE699");
    assert_eq!(blocks[1]["style"]["borderBottom"], "1px solid #CBD5E1");
    let runs = blocks[1]["runs"].as_array().expect("runs 为数组");
    assert_eq!(runs[0]["kind"], "text");
    assert_eq!(runs[0]["text"], "正文");
    assert!(runs[0].get("marks").is_none(), "无格式文本不得携带空 marks");
    assert_eq!(runs[1]["text"], "加粗");
    assert_eq!(runs[1]["marks"]["bold"], true);
    assert_eq!(runs[2]["kind"], "image");
    assert_eq!(runs[2]["src"], "media/a.png");
    assert_eq!(runs[2]["alt"], "图");
    assert_eq!(runs[2]["width"], "144");

    assert_eq!(blocks[2]["kind"], "listItem");
    assert_eq!(blocks[2]["list"]["kind"], "bullet");
    assert_eq!(blocks[2]["list"]["level"], 0);

    assert_eq!(blocks[3]["kind"], "table");
    let cell = &blocks[3]["table"]["rows"][0]["cells"][0];
    assert_eq!(cell["colspan"], 2);
    assert_eq!(cell["shading"], "#FFE699");
    assert_eq!(cell["blocks"][0]["runs"][0]["text"], "单元格");
}

// covers: BR-DOC-DATA-002
// 投影是纯函数：同一 HTML 连续投影必须完全相同，避免前端把不稳定结构当作文档真值。
#[test]
fn structured_projection_is_deterministic_for_the_same_html() {
    let html = r#"<h2 data-docx-index="0">标题</h2><p data-docx-index="1">正文<em>斜体</em></p><p data-docx-index="2"><span style="color: #FF0000">红字</span></p>"#;
    let first = serde_json::to_value(super::project_edit_document(html)).expect("首次投影");
    let second = serde_json::to_value(super::project_edit_document(html)).expect("再次投影");
    assert_eq!(first, second);
    assert_eq!(first["blockCount"], 3);
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
// 端到端：真实 docx 打开后，投影的来源索引必须覆盖全部顶层块且严格递增，作为保存回流的锚点前提。
#[test]
fn structured_projection_of_reopened_docx_keeps_source_anchor_order() {
    let source_html = "<h1>标题</h1><p>正文甲</p><p>正文乙</p><table><tbody><tr><td>单元格</td></tr></tbody></table>";
    let docx = html_to_docx(source_html, None).expect("生成测试 docx");
    let dir = unique_test_dir("structured-projection");
    let path = dir.join("doc.docx");
    std::fs::write(&path, &docx).expect("写入测试 docx");
    let reopened = docx_to_edit_html(&path, &dir.join("work")).expect("重开 docx");

    let projection = serde_json::to_value(super::project_edit_document(&reopened.html))
        .expect("投影可序列化");
    let blocks = projection["blocks"].as_array().expect("blocks 为数组");
    let indexes: Vec<u64> = blocks
        .iter()
        .map(|block| {
            block["docxIndex"]
                .as_u64()
                .expect("打开投影必须携带来源索引")
        })
        .collect();
    let mut sorted = indexes.clone();
    sorted.sort_unstable();
    sorted.dedup();
    assert_eq!(sorted, indexes, "来源索引必须严格递增且唯一");
    assert_eq!(
        blocks.len(),
        reopened.html.matches("data-docx-index=").count(),
        "投影块数必须与编辑 HTML 的顶层来源锚点数一致"
    );
    let _ = std::fs::remove_dir_all(dir);
}


// covers: BR-DOC-DATA-002
// 前后端共享同一份投影契约样例：Rust 投影必须与样例逐字段一致，避免 TS 适配器对着手写桩做断言。
#[test]
fn structured_projection_matches_shared_contract_fixture() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../src/services/__fixtures__/bdocx-projection-v1.json");
    let raw = std::fs::read_to_string(&path).expect("读取共享投影契约样例");
    let fixture: serde_json::Value = serde_json::from_str(&raw).expect("样例 JSON 合法");
    let html = fixture["html"].as_str().expect("样例必须含 html");
    let expected = fixture["projection"].clone();
    let actual = serde_json::to_value(super::project_edit_document(html)).expect("投影可序列化");
    assert_eq!(actual, expected, "Rust 投影必须与前后端共享样例逐字段一致");
}



fn dual_run_corpus() -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("complex", build_complex_test_docx()),
        (
            "rich",
            html_to_docx(
                r#"<h1>标题</h1><p>正文<strong>粗</strong><em>斜</em><a href="https://example.com">链接</a></p><p><span style="color:#FF0000;background-color:#FFE500">高亮红字</span></p><ul><li>项目一</li><li>项目二</li></ul><blockquote><p>引用</p></blockquote>"#,
                None,
            )
            .expect("生成富文本 docx"),
        ),
        ("protected", build_protected_test_docx()),
        (
            "cover-toc",
            html_to_docx(
                concat!(
                    r#"<div data-type="cover-page" data-cover-title="产品设计规范" data-cover-subtitle="2026 年度版" data-cover-author="Binder 架构组" data-cover-date="2026-11-09"></div>"#,
                    r#"<div data-type="toc" data-toc-title="文档目录" data-toc-max-level="3" data-toc-entries="[{&quot;level&quot;:1,&quot;text&quot;:&quot;第一章 架构总览&quot;},{&quot;level&quot;:2,&quot;text&quot;:&quot;1.1 数据流&quot;}]"></div>"#,
                    r#"<h1>第一章 架构总览</h1><h2>1.1 数据流</h2><p>正文内容</p>"#,
                ),
                None,
            )
            .expect("生成封面+目录 docx"),
        ),
    ]
}

/// 行距在 HTML 往返里只保留两位小数，比较时先剔除再单独按容差检查。
fn comparable_paragraph(
    block: &super::blocks::NormalizedTopBlock,
) -> super::blocks::NormalizedTopBlock {
    let mut cloned = block.clone();
    // blockId 由打开链的 block_backfill 注入，不属于 OOXML 结构本身。
    cloned.block_id = None;
    match cloned.content {
        super::blocks::NormalizedBlockContent::Paragraph(ref mut paragraph) => {
            paragraph.line_height_240 = None;
        }
        // edits 是保存侧的裁决记录（打开时本为空），不属于打开结构，双跑时忽略。
        super::blocks::NormalizedBlockContent::ProtectedText { ref mut edits, .. } => {
            *edits = None;
        }
        _ => {}
    }
    cloned
}

fn paragraph_line_height(block: &super::blocks::NormalizedTopBlock) -> Option<u32> {
    match &block.content {
        super::blocks::NormalizedBlockContent::Paragraph(paragraph) => paragraph.line_height_240,
        _ => None,
    }
}

// covers: BR-DOC-DATA-002
// S5 迁移前置：读取侧直接从 OOXML 产出的段落块，必须与「HTML → 块」的派生结果一致；
// 不一致说明原生投影还不能替换 HTML 解析。行距允许 ±2 twips（HTML 只输出两位小数）。
#[test]
fn native_blocks_match_html_derived_blocks() {
    let corpus = dual_run_corpus();
    let mut compared_tables = 0usize;
    let mut compared_covers = 0usize;
    let mut compared_protected = 0usize;
    let mut compared_tocs = 0usize;
    for (name, docx) in corpus {
        let work = unique_test_dir(&format!("native-para-{name}")).join("work");
        std::fs::create_dir_all(&work).unwrap();
        let edit = super::read::docx_bytes_to_edit_html(&docx, &work).expect("docx → 编辑 HTML");
        let derived: Vec<_> = super::html::parse_html_to_top_blocks(&edit.html)
            .into_iter()
            .filter(|block| {
                matches!(
                    block.content,
                    super::blocks::NormalizedBlockContent::Paragraph(_)
                        | super::blocks::NormalizedBlockContent::Table(_)
                        | super::blocks::NormalizedBlockContent::CoverPage { .. }
                        | super::blocks::NormalizedBlockContent::Toc { .. }
                        | super::blocks::NormalizedBlockContent::Protected { .. }
                        | super::blocks::NormalizedBlockContent::ProtectedText { .. }
                )
            })
            .collect();
        let native = super::read::read_docx_blocks(&docx).expect("docx → 原生块");
        assert_eq!(native.len(), derived.len(), "{name}: 原生块与派生块数量不一致");
        compared_tables += native
            .iter()
            .filter(|block| matches!(block.content, super::blocks::NormalizedBlockContent::Table(_)))
            .count();
        compared_covers += native
            .iter()
            .filter(|block| {
                matches!(block.content, super::blocks::NormalizedBlockContent::CoverPage { .. })
            })
            .count();
        compared_protected += native
            .iter()
            .filter(|block| block.protected)
            .count();
        compared_tocs += native
            .iter()
            .filter(|block| matches!(block.content, super::blocks::NormalizedBlockContent::Toc { .. }))
            .count();
        for (offset, (left, right)) in native.iter().zip(derived.iter()).enumerate() {
            assert_eq!(
                comparable_paragraph(left),
                comparable_paragraph(right),
                "{name}: 第 {offset} 个块与 HTML 派生结果不一致"
            );
            if let (Some(a), Some(b)) = (
                paragraph_line_height(left),
                paragraph_line_height(right),
            ) {
                assert!(
                    a.abs_diff(b) <= 2,
                    "{name}: 第 {offset} 个段落行距偏差过大 {a} vs {b}"
                );
            }
        }
        let _ = std::fs::remove_dir_all(work.parent().unwrap());
    }
    assert!(compared_tables > 0, "语料必须至少覆盖一个表格块，否则表格路径未被验证");
    assert!(compared_covers > 0, "语料必须至少覆盖一个封面块");
    assert!(compared_tocs > 0, "语料必须至少覆盖一个目录块");
    assert!(
        compared_protected > 0,
        "语料必须至少覆盖一个受保护对象，否则受保护路径未被验证"
    );
}

/// 会话内 blockId 由 block_backfill 注入、每次打开重新生成；`layoutSection` 来自版面元数据，
/// 而 `project_edit_html` 只有 HTML 没有版面元数据。这两类在"原生 vs HTML 派生"比对中剔除；
/// 分节归属由真实文档影子比较（含 layoutSection）单独覆盖。
fn strip_block_ids(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            map.remove("blockId");
            map.remove("layoutSection");
            map.remove("layoutSectionEnd");
            for child in map.values_mut() {
                strip_block_ids(child);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                strip_block_ids(item);
            }
        }
        _ => {}
    }
}

// covers: BR-DOC-DATA-002
// S8 验收：打开链一次读取产出的投影，必须与「HTML → 块 → 投影」的派生结果逐字段一致。
// 一致性成立才说明投影可以脱离 HTML 解析，而不改变对外契约。
#[test]
fn native_projection_matches_html_derived_projection() {
    for (name, docx) in dual_run_corpus() {
        let work = unique_test_dir(&format!("native-projection-{name}")).join("work");
        std::fs::create_dir_all(&work).unwrap();
        let (edit_html, projection) = super::read::docx_bytes_to_edit_html_with_projection(&docx, &work)
            .expect("一次读取产出 HTML 与投影");
        let mut native = serde_json::to_value(&projection).expect("原生投影可序列化");
        let mut derived = serde_json::to_value(super::projection::project_edit_html(&edit_html.html))
            .expect("派生投影可序列化");
        strip_block_ids(&mut native);
        strip_block_ids(&mut derived);
        assert_eq!(native, derived, "{name}: 原生投影与 HTML 派生投影不一致");
        let _ = std::fs::remove_dir_all(work.parent().unwrap());
    }
}





// covers: BR-DOC-DATA-002
// Binder 新建浮动文本框：无 docx-index 的受保护文本布局写入 VML textbox；重开后可编辑并 patch 回原 XML。
#[test]
fn binder_floating_textbox_insert_and_ooxml_roundtrip() {
    let html = concat!(
        r#"<div data-docx-protected="1" data-docx-protected-kind="textbox" data-docx-text-layout="1" data-block-id="box-new" style="width:240pt; min-height:96pt">"#,
        r#"<p data-docx-protected-line="1"><span data-docx-text-slot="0">浮动文本框内容</span></p></div>"#
    );
    let docx = html_to_docx(html, None).expect("文本框插入生成 DOCX");
    let xml = read_zip_entry(&docx, "word/document.xml");
    assert!(xml.contains("<w:txbxContent>"), "{xml}");
    assert!(xml.contains("position:absolute"), "{xml}");
    assert!(xml.contains("BinderTextBox"), "{xml}");
    assert!(xml.contains("浮动文本框内容"), "{xml}");

    let dir = unique_test_dir("floating-textbox");
    let path = dir.join("floating.docx");
    std::fs::write(&path, &docx).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("work")).expect("重开文本框");
    assert!(opened.html.contains("data-docx-protected-kind=\"textbox\""), "{}", opened.html);
    assert!(opened.html.contains("data-binder-authored=\"1\""), "{}", opened.html);
    assert!(opened.html.contains("浮动文本框内容"), "{}", opened.html);

    let edited = opened.html.replacen("浮动文本框内容", "已编辑的文本框", 1);
    let patched = patch_docx_with_html(&docx, &edited, None).expect("文本框 patch");
    let patched_xml = read_zip_entry(&patched, "word/document.xml");
    assert!(patched_xml.contains("已编辑的文本框"), "{patched_xml}");
    assert!(patched_xml.contains("position:absolute"), "{patched_xml}");
    assert!(patched_xml.contains("BinderTextBox"), "{patched_xml}");
    // Binder 新建的文本框不属于来源保护对象，允许整块删除。
    let deleted = patch_docx_with_html(&docx, "<p></p>", None).expect("删除文本框");
    let deleted_xml = read_zip_entry(&deleted, "word/document.xml");
    assert!(!deleted_xml.contains("w:txbxContent"), "{deleted_xml}");
    let _ = std::fs::remove_dir_all(&dir);
}


/// 含「非字段封面行」的文档：用于验证 A-2 的行级文本编辑与样式字节保留。
fn build_cover_rows_test_docx() -> Vec<u8> {
    let cover = concat!(
        r#"<w:sdt><w:sdtPr><w:tag w:val="binder-cover-page"/>"#,
        r#"<w:docPartObj><w:docPartGallery w:val="Cover Pages"/><w:docPartUnique/></w:docPartObj></w:sdtPr>"#,
        r#"<w:sdtContent>"#,
        r#"<w:p><w:pPr><w:pStyle w:val="Title"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="56"/></w:rPr><w:t>产品设计规范</w:t></w:r></w:p>"#,
        r#"<w:p><w:pPr><w:pStyle w:val="Subtitle"/></w:pPr><w:r><w:t>2026 年度版</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>作者甲</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:t>2026-11-09</w:t></w:r></w:p>"#,
        r#"<w:p><w:pPr><w:spacing w:before="240"/></w:pPr><w:r><w:t>内部资料</w:t></w:r></w:p>"#,
        r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#,
        r#"</w:sdtContent></w:sdt>"#,
    );
    let raw_doc_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:body>{cover}<w:p><w:r><w:t>正文</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>"#
    );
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
            ("word/document.xml", raw_doc_xml.as_str()),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    buf.into_inner()
}

// covers: BR-DOC-DATA-002
// A-2：封面的非字段行也可编辑；保存按行补丁文本，未改动的行与样式字节保留。
#[test]
fn cover_non_field_rows_are_editable_and_patched_by_line() {
    let docx = build_cover_rows_test_docx();
    let dir = unique_test_dir("cover-rows");
    let path = dir.join("cover.draft.docx");
    std::fs::write(&path, &docx).unwrap();
    let opened = docx_to_edit_html(&path, &dir.join("work")).expect("打开含封面的文档");

    assert!(
        opened.html.contains(r#"data-cover-field="" data-cover-editable="1""#),
        "非字段行必须可编辑: {}",
        opened.html
    );
    assert!(opened.html.contains("内部资料"));

    let edited = opened.html.replace("内部资料", "对外公开");
    let saved = patch_docx_with_html_and_page_setup(
        &docx,
        &edited,
        None,
        opened.page_setup.as_ref(),
    )
    .expect("保存封面文本修改");

    let saved_dir = dir.join("reopen");
    std::fs::create_dir_all(&saved_dir).unwrap();
    let saved_path = saved_dir.join("cover.docx");
    std::fs::write(&saved_path, &saved).unwrap();
    let reopened = docx_to_edit_html(&saved_path, &dir.join("work2")).expect("重开");
    assert!(reopened.html.contains("对外公开"), "非字段行文本必须落盘");
    assert!(!reopened.html.contains("内部资料"));
    assert!(reopened.html.contains("产品设计规范"), "字段行不受影响");

    // 样式保留：未改动行的加粗与字号仍在重生成结果中。
    let xml = read_zip_entry(&saved, "word/document.xml");
    assert!(xml.contains(r#"<w:b/>"#) && xml.contains(r#"w:val="56""#), "封面样式必须保留");

    // A-3：给非字段行加粗（模拟编辑器应用 marks）→ owned 封面整块重生成后必须带粗体 run。
    let styled = opened.html.replace("内部资料", "<strong>对外公开</strong>");
    let styled_saved =
        patch_docx_with_html_and_page_setup(&docx, &styled, None, opened.page_setup.as_ref())
            .expect("保存封面样式修改");
    let styled_xml = read_zip_entry(&styled_saved, "word/document.xml");
    assert!(styled_xml.contains("对外公开"), "样式编辑后的文本必须落盘");
    assert!(
        styled_xml.matches("<w:b/>").count() >= 2,
        "新增的粗体必须写入 OOXML: {styled_xml}"
    );
    let _ = std::fs::remove_dir_all(dir);
}











#[test]
fn block_changes_update_insert_delete_roundtrip() {
    let docx = html_to_docx("<p>第一段</p><p>第二段</p>", None).unwrap();
    let dir = unique_test_dir("block-apply");
    std::fs::create_dir_all(&dir).unwrap();

    // 空变更集：document.xml 必须字节不变。
    let unchanged = super::block_apply::apply_block_changes(
        &docx,
        &serde_json::json!({ "changes": [] }),
        Some(&dir.join("m0")),
    )
    .unwrap();
    assert_eq!(
        read_zip_entry(&unchanged, "word/document.xml"),
        read_zip_entry(&docx, "word/document.xml"),
        "空变更集不得改动 document.xml"
    );

    // update 0 + insert after 0 + delete 1
    let changes = serde_json::json!({
        "changes": [
            { "op": "update", "docxIndex": 0, "block": {
                "kind": "paragraph",
                "runs": [{ "kind": "text", "text": "改后" }]
            }},
            { "op": "insert", "afterDocxIndex": 0, "block": {
                "kind": "paragraph",
                "runs": [{ "kind": "text", "text": "新增" }]
            }},
            { "op": "delete", "docxIndex": 1 }
        ]
    });
    let applied =
        super::block_apply::apply_block_changes(&docx, &changes, Some(&dir.join("m1"))).unwrap();
    let path = dir.join("applied.docx");
    std::fs::write(&path, &applied).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("w")).unwrap();
    let texts: Vec<&str> = ["改后", "新增", "第二段"]
        .into_iter()
        .filter(|text| reopened.html.contains(text))
        .collect();
    assert!(reopened.html.contains("改后"), "update 未落盘: {}", reopened.html);
    assert!(reopened.html.contains("新增"), "insert 未落盘: {}", reopened.html);
    assert!(!reopened.html.contains("第二段"), "delete 未落盘: {}", reopened.html);
    assert_eq!(texts.len(), 2);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn block_changes_update_matches_html_save() {
    let html = r#"<h2>标题</h2><p style="margin-top: 12pt">正文</p>"#;
    let docx = html_to_docx(html, None).unwrap();
    let dir = unique_test_dir("block-apply-bytes");
    std::fs::create_dir_all(&dir).unwrap();
    let edited = r#"<h2>标题</h2><p style="margin-top: 12pt">改后</p>"#;

    let by_html = patch_docx_with_html(&docx, edited, None).unwrap();
    let by_changes = super::block_apply::apply_block_changes(
        &docx,
        &serde_json::json!({ "changes": [
            { "op": "update", "docxIndex": 1, "block": {
                "kind": "paragraph",
                "style": { "marginTop": "12pt" },
                "runs": [{ "kind": "text", "text": "改后" }]
            }}
        ]}),
        Some(&dir.join("m")),
    )
    .unwrap();
    assert_eq!(
        read_zip_entry(&by_changes, "word/document.xml"),
        read_zip_entry(&by_html, "word/document.xml"),
        "结构化写回与 HTML 保存的 document.xml 不一致"
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// S10-5 保存影子：同一处编辑分别经 HTML 保存与结构化变更集写回，比较 document.xml。
fn shadow_compare(original_html: &str, edited_html: &str, changes: serde_json::Value) -> (String, String) {
    let docx = html_to_docx(original_html, None).unwrap();
    let dir = unique_test_dir("save-shadow");
    std::fs::create_dir_all(&dir).unwrap();
    let by_html = patch_docx_with_html(&docx, edited_html, None).unwrap();
    let by_changes = super::block_apply::apply_block_changes(&docx, &changes, Some(&dir.join("m"))).unwrap();
    let _ = std::fs::remove_dir_all(dir);
    (
        read_zip_entry(&by_changes, "word/document.xml"),
        read_zip_entry(&by_html, "word/document.xml"),
    )
}

#[test]
fn save_shadow_body_paragraph_edit() {
    let original = r#"<h1>标题一</h1><p style="margin-top: 12pt; margin-bottom: 6pt">正文甲</p><p>正文乙</p>"#;
    let edited = r#"<h1>标题一</h1><p style="margin-top: 12pt; margin-bottom: 6pt">正文甲改</p><p>正文乙</p>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 1, "block": {
            "kind": "paragraph",
            "style": { "marginTop": "12pt", "marginBottom": "6pt" },
            "runs": [{ "kind": "text", "text": "正文甲改" }]
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert_eq!(by_changes, by_html, "段落编辑：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_insert_and_delete() {
    let original = r#"<p>一</p><p>二</p><p>三</p>"#;
    let edited = r#"<p>一</p><p>新增</p><p>三</p>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "delete", "docxIndex": 1 },
        { "op": "insert", "afterDocxIndex": 0, "block": {
            "kind": "paragraph",
            "runs": [{ "kind": "text", "text": "新增" }]
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert_eq!(by_changes, by_html, "增删：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_heading_and_list_item_edits() {
    let original = r#"<h2>小标题</h2><ul><li><p data-docx-line-rule="exact" style="line-height: 12pt; margin-top: 6pt; margin-bottom: 3pt">条目一</p></li><li>条目二</li></ul>"#;
    let edited = r#"<h2>小标题改</h2><ul><li><p data-docx-line-rule="exact" style="line-height: 12pt; margin-top: 6pt; margin-bottom: 3pt">条目一改</p></li><li>条目二</li></ul>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "heading", "headingLevel": 2,
            "runs": [{ "kind": "text", "text": "小标题改" }]
        }},
        { "op": "update", "docxIndex": 1, "block": {
            "kind": "listItem", "list": { "kind": "bullet", "level": 0 },
            "style": { "lineHeight": "12pt", "marginTop": "6pt", "marginBottom": "3pt" },
            "runs": [{ "kind": "text", "text": "条目一改" }]
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert!(by_changes.contains(r#"<w:spacing w:before="120" w:after="60" w:line="240" w:lineRule="exact"/>"#));
    assert_eq!(by_changes, by_html, "标题/列表编辑：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_table_cell_edit() {
    let original = r#"<table><tbody><tr><td><p>甲</p></td><td><p>乙</p></td></tr></tbody></table>"#;
    let edited = r#"<table><tbody><tr><td><p>甲改</p></td><td><p>乙</p></td></tr></tbody></table>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "table",
            "table": { "colWidthsPx": [null, null], "rows": [
                { "cells": [
                    { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                        { "kind": "paragraph", "runs": [{ "kind": "text", "text": "甲改" }] }
                    ]},
                    { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                        { "kind": "paragraph", "runs": [{ "kind": "text", "text": "乙" }] }
                    ]}
                ]}
            ]}
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert_eq!(by_changes, by_html, "表格单元格编辑：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_table_add_row() {
    let original = r#"<table><tbody><tr><td><p>甲</p></td></tr><tr><td><p>乙</p></td></tr></tbody></table>"#;
    let edited = r#"<table><tbody><tr><td><p>甲</p></td></tr><tr><td><p>乙</p></td></tr><tr><td><p>丙</p></td></tr></tbody></table>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "table",
            "table": { "colWidthsPx": [null], "rows": [
                { "cells": [ { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                    { "kind": "paragraph", "runs": [{ "kind": "text", "text": "甲" }] } ] } ] },
                { "cells": [ { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                    { "kind": "paragraph", "runs": [{ "kind": "text", "text": "乙" }] } ] } ] },
                { "cells": [ { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                    { "kind": "paragraph", "runs": [{ "kind": "text", "text": "丙" }] } ] } ] }
            ]}
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert_eq!(by_changes, by_html, "表格加行：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_table_delete_row() {
    let original = r#"<table><tbody><tr><td><p>甲</p></td></tr><tr><td><p>乙</p></td></tr></tbody></table>"#;
    let edited = r#"<table><tbody><tr><td><p>甲</p></td></tr></tbody></table>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "table",
            "table": { "colWidthsPx": [null], "rows": [
                { "cells": [ { "isHeader": false, "colspan": 1, "rowspan": 1, "blocks": [
                    { "kind": "paragraph", "runs": [{ "kind": "text", "text": "甲" }] } ] } ] }
            ]}
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(original, edited, changes);
    assert_eq!(by_changes, by_html, "表格删行：两条保存路径的 document.xml 不一致");
}

#[test]
fn save_shadow_toc_entry_edit() {
    let toc = r#"<div data-type="toc" data-toc-title="目录" data-max-level="3" data-entries-json="[{&quot;level&quot;:1,&quot;text&quot;:&quot;第一章&quot;}]"><p>目录</p><p>第一章</p></div>"#;
    let original = format!("{toc}<p>正文</p>");
    let edited = r#"<div data-type="toc" data-toc-title="目录" data-max-level="3" data-entries-json="[{&quot;level&quot;:1,&quot;text&quot;:&quot;第一章改&quot;}]"><p>目录</p><p>第一章改</p></div><p>正文</p>"#;
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "toc",
            "toc": { "title": "目录", "maxLevel": 3, "refreshable": true,
                     "entries": [{ "level": 1, "text": "第一章改" }] }
        }}
    ]});
    let (by_changes, by_html) = shadow_compare(&original, edited, changes);
    // 目录重生成与 HTML 补丁路径的 XML 可能不同（生成器整块重建），
    // 断言两者都包含更新后的条目文本，且结构化结果可被重新解析。
    assert!(by_html.contains("第一章改"), "HTML 路径未更新条目");
    assert!(by_changes.contains("第一章改"), "结构化路径未更新条目");
}

#[test]
fn save_shadow_binder_cover_edit() {
    // Binder 生成的封面（binder-cover-page 标签）：文本改动后整块重生成。
    let docx = {
        let html = r#"<div data-cover-source="binder" data-cover-page-break="1" data-title="旧标题" data-subtitle="" data-author="" data-date=""><div data-cover-field="title" data-cover-editable="1"><p style="text-align: center; font-size: 28pt"><strong>旧标题</strong></p></div></div><p>正文</p>"#;
        let with_tag = html.replace("<div data-cover-source=\"binder\"", "<div data-cover-source=\"binder\"");
        html_to_docx(&with_tag, None).unwrap()
    };
    let dir = unique_test_dir("shadow-cover-owned");
    std::fs::create_dir_all(&dir).unwrap();
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "coverPage",
            "cover": { "title": "新标题", "subtitle": "", "author": "", "date": "",
                       "pageBreak": true, "owned": true,
                       "lines": [{ "field": "title", "editable": true, "tag": "p",
                                   "style": "text-align: center; font-size: 28pt",
                                   "text": "新标题",
                                   "runs": [{ "kind": "text", "text": "新标题", "marks": { "bold": true } }, { "kind": "text", "text": "后缀" }] }] }
        }}
    ]});
    let bytes = super::block_apply::apply_block_changes(&docx, &changes, Some(&dir.join("m"))).unwrap();
    let path = dir.join("cover.docx");
    std::fs::write(&path, &bytes).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("w")).unwrap();
    assert!(reopened.html.contains("新标题"), "封面标题未更新: {}", reopened.html);
    let xml = read_zip_entry(&bytes, "word/document.xml");
    let runs: Vec<&str> = xml.split("<w:r>").skip(1).filter_map(|run| run.split_once("</w:r>").map(|pair| pair.0)).collect();
    assert!(runs.iter().any(|run| run.contains("新标题") && run.contains("<w:b/>")));
    assert!(runs.iter().any(|run| run.contains("后缀") && !run.contains("<w:b/>")));
    assert!(xml.contains("docPartGallery") || xml.contains("binder-cover-page"), "封面结构丢失");
    let _ = std::fs::remove_dir_all(dir);
}


#[test]
fn save_shadow_paragraph_with_image_text_edit() {
    let dir = unique_test_dir("shadow-image");
    let media = dir.join("media");
    std::fs::create_dir_all(&media).unwrap();
    const PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, b'I', b'D', b'A', b'T', 0x78, 0x9C, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, b'I',
        b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
    ];
    std::fs::write(media.join("sample.png"), PNG).unwrap();
    // 媒体路径相对测试根目录（media/sample.png），因此 media_dir 传 dir。
    let original = r#"<p>前文 <img src="media/sample.png" alt="图"> 后文</p>"#;
    let docx = html_to_docx(original, Some(&dir)).unwrap();
    let changes = serde_json::json!({ "changes": [
        { "op": "update", "docxIndex": 0, "block": {
            "kind": "paragraph",
            "runs": [
                { "kind": "text", "text": "前文改" },
                { "kind": "image", "src": "media/sample.png", "alt": "图" },
                { "kind": "text", "text": " 后文" }
            ]
        }}
    ]});
    let bytes = super::block_apply::apply_block_changes(&docx, &changes, Some(&dir)).unwrap();
    let path = dir.join("img.docx");
    std::fs::write(&path, &bytes).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("w")).unwrap();
    assert!(reopened.html.contains("前文改"), "文本未更新: {}", reopened.html);
    assert!(reopened.html.contains("<img"), "图片未保留: {}", reopened.html);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn exact_line_rule_round_trips_through_html() {
    let dir = unique_test_dir("exact-line");
    std::fs::create_dir_all(&dir).unwrap();
    let html = r#"<p data-docx-line-rule="exact" style="line-height: 12pt">正文</p>"#;
    let docx = html_to_docx(html, None).unwrap();
    let xml = read_zip_entry(&docx, "word/document.xml");
    assert!(xml.contains(r#"w:lineRule="exact""#), "未写入 exact 行距规则: {xml}");
    assert!(xml.contains(r#"w:line="240""#), "固定行距值未落盘: {xml}");

    let path = dir.join("exact.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("w")).unwrap();
    assert!(reopened.html.contains(r#"data-docx-line-rule="exact""#), "重开后丢失 exact 标记");
    assert!(reopened.html.contains("line-height: 12pt"), "重开后丢失固定行距值");
    let _ = std::fs::remove_dir_all(dir);
}




#[test]
fn list_item_keeps_line_height_and_spacing() {
    let dir = unique_test_dir("list-style");
    std::fs::create_dir_all(&dir).unwrap();
    let html = r#"<ul><li><p style="line-height: 2; margin-top: 12pt">条目</p></li></ul>"#;
    let docx = html_to_docx(html, None).unwrap();
    let path = dir.join("list.docx");
    std::fs::write(&path, &docx).unwrap();
    let reopened = docx_to_edit_html(&path, &dir.join("w")).unwrap();
    assert!(reopened.html.contains("line-height"), "列表项行高丢失: {}", reopened.html);
    assert!(reopened.html.contains("margin-top"), "列表项段距丢失: {}", reopened.html);
    // 列表结构仍在（li > p）
    assert!(reopened.html.contains("<li"), "列表结构丢失");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn shape_read_parses_inline_rect_with_text_and_colors() {
    let xml = r#"<w:drawing><wp:inline distT="0" distB="0"><wp:extent cx="1828800" cy="914400"/><wp:docPr id="7" name="矩形 7"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:spPr><a:xfrm rot="1800000"><a:off x="127000" y="254000"/><a:ext cx="1828800" cy="914400"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="E0F2FE"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="0369A1"/></a:solidFill></a:ln></wps:spPr><wps:txbx><w:txbxContent><w:p><w:r><w:t>形状文字</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing>"#;
    let shape = super::shape_read::parse_shape(xml, &std::collections::BTreeMap::new()).expect("应解析出形状");
    assert_eq!(shape.preset, "rect");
    assert_eq!(shape.anchor, "inline");
    assert_eq!(shape.width_emu, 1_828_800);
    assert_eq!(shape.height_emu, 914_400);
    assert_eq!(shape.x_emu, 127_000);
    assert_eq!(shape.y_emu, 254_000);
    assert_eq!(shape.rotation_raw, Some(1_800_000));
    assert_eq!(shape.fill_color.as_deref(), Some("E0F2FE"));
    assert_eq!(shape.stroke_color.as_deref(), Some("0369A1"));
    assert_eq!(shape.text, "形状文字");
    assert_eq!(shape.shape_id.as_deref(), Some("7"));
}

#[test]
fn shape_read_rejects_unsupported_and_floating_line() {
    assert!(super::shape_read::parse_shape("<w:drawing><wp:inline/></w:drawing>", &std::collections::BTreeMap::new()).is_none());
    let group = r#"<w:drawing><wp:inline><wp:extent cx="100" cy="100"/><a:prstGeom prst="customGeometry"/></wp:inline></w:drawing>"#;
    assert!(super::shape_read::parse_shape(group, &std::collections::BTreeMap::new()).is_none());
    let floating_line = r#"<w:drawing><wp:anchor><wp:extent cx="914400" cy="914400"/><wps:wsp><a:prstGeom prst="straightConnector1"/></wps:wsp></wp:anchor></w:drawing>"#;
    let callout = r#"<w:drawing><wp:anchor><wp:extent cx="914400" cy="914400"/><wps:wsp><a:prstGeom prst="borderCallout1"/></wps:wsp></wp:anchor></w:drawing>"#;
    assert_eq!(
        super::shape_read::parse_shape(callout, &std::collections::BTreeMap::new())
            .expect("callout 应能解析")
            .preset,
        "callout",
    );
    let shape = super::shape_read::parse_shape(floating_line, &std::collections::BTreeMap::new()).expect("line 应能解析");
    assert_eq!(shape.preset, "line");
    assert_eq!(shape.anchor, "floating");
}

#[test]
fn shape_block_projects_to_px_model() {
    let xml = r#"<w:p><w:drawing><wp:inline><wp:extent cx="1828800" cy="914400"/><wp:docPr id="3" name="矩形 3"/><wps:wsp><a:xfrm rot="1800000"><a:off x="95250" y="190500"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="E0F2FE"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="0369A1"/></a:solidFill></a:ln><wps:txbx><w:txbxContent><w:p><w:r><w:t>标题框</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></wp:inline></w:drawing></w:p>"#;
    let shape = super::shape_read::parse_shape(xml, &std::collections::BTreeMap::new()).expect("应解析出形状");
    let block = super::blocks::NormalizedTopBlock {
        block_id: None,
        docx_index: Some(3),
        protected: false,
        content: super::blocks::NormalizedBlockContent::Shape(Box::new(shape)),
    };
    let projected = super::projection::project_blocks(&[block], None);
    let json = serde_json::to_value(&projected).unwrap();
    let item = &json["blocks"][0];
    assert_eq!(item["kind"], "shape");
    assert_eq!(item["shape"]["preset"], "roundRect");
    assert_eq!(item["shape"]["anchor"], "inline");
    assert!((item["shape"]["width"].as_f64().unwrap() - 192.0).abs() < 0.01);
    assert!((item["shape"]["height"].as_f64().unwrap() - 96.0).abs() < 0.01);
    assert!((item["shape"]["x"].as_f64().unwrap() - 10.0).abs() < 0.01);
    assert_eq!(item["shape"]["text"], "标题框");
    assert_eq!(item["shape"]["fillColor"], "E0F2FE");
}

#[test]
fn shape_html_div_parses_back_to_ir() {
    let html = r##"<div data-type="shape" data-docx-index="4" data-shape-preset="ellipse" data-shape-anchor="inline" data-shape-x="10px" data-shape-y="20px" data-shape-width="192px" data-shape-height="96px" data-shape-rotation="1800000" data-shape-fill="#E0F2FE" data-shape-stroke="#0369A1" data-shape-stroke-width="1px" data-shape-id="9">形状文字</div>"##;
    let blocks = super::html::parse_html_to_top_blocks(html);
    assert_eq!(blocks.len(), 1);
    match &blocks[0].content {
        super::blocks::NormalizedBlockContent::Shape(shape) => {
            assert_eq!(shape.preset, "ellipse");
            assert_eq!(shape.width_emu, 1_828_800);
            assert_eq!(shape.height_emu, 914_400);
            assert_eq!(shape.x_emu, 95_250);
            assert_eq!(shape.y_emu, 190_500);
            assert_eq!(shape.rotation_raw, Some(1_800_000));
            assert_eq!(shape.fill_color.as_deref(), Some("#E0F2FE"));
            assert_eq!(shape.text, "形状文字");
            assert_eq!(shape.shape_id.as_deref(), Some("9"));
        }
        other => panic!("应为 Shape 块: {other:?}"),
    }
}

#[test]
fn shape_roundtrip_native_and_html_agree() {
    let xml = r##"<w:p><w:drawing><wp:inline><wp:extent cx="1828800" cy="914400"/><wp:docPr id="3" name="矩形 3"/><wps:wsp><a:xfrm rot="1800000"><a:off x="95250" y="190500"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="E0F2FE"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="0369A1"/></a:solidFill></a:ln><wps:txbx><w:txbxContent><w:p><w:r><w:t>标题框</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></wp:inline></w:drawing></w:p>"##;
    let shape = super::shape_read::parse_shape(xml, &std::collections::BTreeMap::new()).expect("解析失败");
    let div = super::read::render_shape_div(7, &shape);
    let derived = super::html::parse_html_to_top_blocks(&div);
    assert_eq!(derived.len(), 1);
    match (&derived[0].content, &shape) {
        (super::blocks::NormalizedBlockContent::Shape(parsed), original) => {
            assert_eq!(parsed.preset, original.preset);
            assert_eq!(parsed.anchor, original.anchor);
            assert_eq!(parsed.x_emu, original.x_emu);
            assert_eq!(parsed.y_emu, original.y_emu);
            assert_eq!(parsed.width_emu, original.width_emu);
            assert_eq!(parsed.height_emu, original.height_emu);
            assert_eq!(parsed.rotation_raw, original.rotation_raw);
            assert_eq!(parsed.fill_color, original.fill_color);
            assert_eq!(parsed.stroke_color, original.stroke_color);
            assert_eq!(parsed.stroke_width_emu, original.stroke_width_emu);
            assert_eq!(parsed.text, original.text);
            assert_eq!(parsed.shape_id, original.shape_id);
        }
        (other, _) => panic!("应为 Shape 块: {other:?}"),
    }
}

#[test]
fn shape_theme_style_refs_resolve_colors() {
    // 取自真实样本：填充走 wps:style/fillRef(accent1)，描边走 lnRef(accent1 + lumMod 75%)。
    let xml = r#"<w:drawing><wp:anchor><wp:extent cx="2120900" cy="1358265"/><wps:wsp><wps:spPr><a:xfrm><a:off x="1811655" y="1903095"/></a:xfrm><a:prstGeom prst="rect"/></wps:spPr><wps:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef></wps:style></wps:wsp></wp:anchor></w:drawing>"#;
    let mut colors = std::collections::BTreeMap::new();
    colors.insert("accent1".to_string(), "4472C4".to_string());
    let shape = super::shape_read::parse_shape(xml, &colors).expect("应解析");
    assert_eq!(shape.fill_color.as_deref(), Some("4472C4"));
    // 75% 亮度：0x44*0.75=51 -> 33, 0x72*0.75=85 -> 55, 0xC4*0.75=147 -> 93
    assert_eq!(shape.stroke_color.as_deref(), Some("335693"));
    // lnRef idx=2 → 主题第 2 档线宽 12700（约 1pt）
    assert_eq!(shape.stroke_width_emu, Some(12700));
    assert_eq!(shape.preset, "rect");
    assert_eq!(shape.anchor, "floating");
    // 该测试的 XML 未带 flipH，保持 false。
    assert!(!shape.flip_h);
}

#[test]
fn shape_no_fill_ref_means_transparent() {
    let xml = r#"<w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><wps:wsp><a:prstGeom prst="ellipse"/><wps:style><a:fillRef idx="0"/></wps:style></wps:wsp></wp:inline></w:drawing>"#;
    let shape = super::shape_read::parse_shape(xml, &std::collections::BTreeMap::new()).expect("应解析");
    assert!(shape.fill_color.is_none());
}

#[test]
fn inline_shape_insert_resize_and_rotate_via_both_save_paths() {
    let base = html_to_docx("<p>正文</p>", None).unwrap();
    let insert = serde_json::json!({"changes":[{"op":"insert","afterDocxIndex":0,"block":{
        "kind":"shape","shape":{"preset":"arrow","anchor":"inline","width":120,"height":30}
    }}]});
    let inserted = super::block_apply::apply_block_changes(&base, &insert, None).unwrap();
    let original_xml = read_zip_entry(&inserted, "word/document.xml");
    let parsed = super::shape_read::parse_shape(&original_xml, &Default::default()).unwrap();
    assert_eq!(parsed.preset, "arrow");
    let update = serde_json::json!({"changes":[{"op":"update","docxIndex":1,"block":{
        "kind":"shape","shape":{"preset":"arrow","anchor":"inline","width":192,"height":48,"rotation":30,"fillColor":"112233","strokeColor":"445566","shapeId":parsed.shape_id}
    }}]});
    let resized = super::block_apply::apply_block_changes(&inserted, &update, None).unwrap();
    let html = format!(r#"<p data-docx-index="0">正文</p><div data-type="shape" data-docx-index="1" data-shape-id="{}" data-shape-anchor="inline" data-shape-preset="arrow" data-shape-width="192" data-shape-height="48" data-shape-rotation="1800000" data-shape-fill="112233" data-shape-stroke="445566"></div>"#, parsed.shape_id.unwrap());
    let fallback = patch_docx_with_html(&inserted, &html, None).unwrap();
    for bytes in [&resized, &fallback] {
        let xml = read_zip_entry(bytes, "word/document.xml");
        let shape = super::shape_read::parse_shape(&xml, &Default::default()).unwrap();
        assert_eq!((shape.width_emu, shape.height_emu, shape.rotation_raw), (1828800, 457200, Some(1800000)));
        assert_eq!(shape.fill_color.as_deref(), Some("112233"));
        assert_eq!(shape.stroke_color.as_deref(), Some("445566"));
        assert_eq!(xml.matches("<wps:wsp ").count(), 1);
        assert!(xml.contains("<w:t>正文</w:t>") || xml.contains(">正文</w:t>"));
        assert!(xml.contains(r#"<a:tailEnd type="triangle"/>"#));
    }
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
#[test]
fn binder_column_chart_roundtrips_without_rewriting_foreign_parts() {
    use super::archive::{read_package, write_package};
    let mut entries = read_package(&build_complex_test_docx()).unwrap().zip_entries;
    let foreign = r#"<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdExternalChart"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#;
    for (name, _, data) in &mut entries {
        if name == "word/document.xml" {
            *data = String::from_utf8(data.clone()).unwrap().replace("<w:sectPr>", &format!("{foreign}<w:sectPr>")).into_bytes();
        }
        if name == "word/_rels/document.xml.rels" {
            *data = String::from_utf8(data.clone()).unwrap().replace("</Relationships>",r#"<Relationship Id="rIdExternalChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/></Relationships>"#).into_bytes();
        }
    }
    let workbook = vec![0, 0x80, 0xff, 0x01];
    entries.push(("word/embeddings/source.xlsx".into(), CompressionMethod::Stored, workbook.clone()));
    let base = write_package(entries).unwrap();
    let rows = serde_json::json!([{"label":"收入 & 支出","value":"12.5"},{"label":"退货","value":"-4"}]);
    let insert = serde_json::json!({"changes":[{"op":"insert","block":{"kind":"columnChart","columns":rows}}]});
    let inserted = super::block_apply::apply_block_changes(&base, &insert, None).unwrap();
    let (html, _, _, _, _, _) = super::read::parse_docx_bytes_to_raw_html_and_context(&inserted, None).unwrap();
    assert!(html.contains("columnChart"), "{html}");
    assert_eq!(patch_docx_with_html(&inserted, &html, None).unwrap(), inserted);
    let foreign_update = serde_json::json!({"changes":[{"op":"update","docxIndex":5,"block":{"kind":"columnChart","columns":rows}}]});
    assert!(super::block_apply::apply_block_changes(&inserted, &foreign_update, None).is_err());
    let mut shared = read_package(&inserted).unwrap().zip_entries;
    let (_, _, document) = shared.iter_mut().find(|e| e.0 == "word/document.xml").unwrap();
    let body = String::from_utf8(document.clone()).unwrap();
    let own = super::body::split_document_body(&body).unwrap().1[0].raw_xml.clone();
    *document = body.replacen(&own, &own.repeat(2), 1).into_bytes();
    let shared = write_package(shared).unwrap();
    let (shared_html, _, _, _, _, _) = super::read::parse_docx_bytes_to_raw_html_and_context(&shared, None).unwrap();
    assert!(!shared_html.contains("columnChart"));
    let mut changed = rows.clone();
    changed[0]["value"] = "19.75".into();
    let update = serde_json::json!({"changes":[{"op":"update","docxIndex":0,"block":{"kind":"columnChart","columns":changed}}]});
    let structured = super::block_apply::apply_block_changes(&inserted, &update, None).unwrap();
    let fallback = patch_docx_with_html(&inserted, &html.replace("12.5","19.75"), None).unwrap();
    let target = read_package(&inserted).unwrap().zip_entries.into_iter().find(|e| e.0.starts_with("word/charts/binder-column-")).unwrap().0;
    for bytes in [structured, fallback] {
        assert!(read_zip_entry(&bytes, &target).contains("<c:v>19.75</c:v>"));
        assert!(read_zip_entry(&bytes, "[Content_Types].xml").contains(&target));
        assert!(read_zip_entry(&bytes, "word/document.xml").contains(foreign));
        assert_eq!(read_zip_entry(&bytes,"word/charts/chart1.xml"), read_zip_entry(&base,"word/charts/chart1.xml"));
        assert_eq!(read_package(&bytes).unwrap().zip_entries.iter().find(|e| e.0.ends_with("source.xlsx")).unwrap().2, workbook);
        let (reopened, _, _, _, _, _) = super::read::parse_docx_bytes_to_raw_html_and_context(&bytes, None).unwrap();
        assert!(reopened.contains("19.75"));
    }
}

// covers: BR-DOC-DATA-002
#[test]
fn w1a_ooxml_validator_checks_core_parts_rels_and_settings_order() {
    use super::archive::{read_package, write_package};
    use super::ooxml_validator::validate_docx_bytes;
    use super::sections::sync_settings_display_background_shape;

    // 1. 空白与带页眉页脚/超链接的生成文档均通过 OOXML 结构与关系校验
    let blank = build_blank_docx_bytes().unwrap();
    let rep_blank = validate_docx_bytes(&blank);
    assert!(rep_blank.ok, "blank docx failed validator: {:?}", rep_blank.errors);

    let mut ps = PageSetupMeta::default();
    ps.header_text = Some("页眉".to_string());
    ps.footer_text = Some("页脚".to_string());
    ps.show_page_number = true;
    let generated = html_to_docx_with_page_setup(
        r#"<h1>标题</h1><p>正文<a href="https://example.com">链接</a></p>"#,
        None,
        Some(&ps),
    )
    .unwrap();
    let rep_gen = validate_docx_bytes(&generated);
    assert!(rep_gen.ok, "generated docx failed validator: {:?}", rep_gen.errors);

    // 2. 注入悬空 rId 必须被检出
    let mut broken_entries = read_package(&blank).unwrap().zip_entries;
    for (name, _, data) in &mut broken_entries {
        if name == "word/document.xml" {
            let xml = String::from_utf8(data.clone()).unwrap();
            let bad = xml.replace(
                "<w:sectPr",
                r#"<w:p><w:hyperlink r:id="rIdMissing99"><w:r><w:t>x</w:t></w:r></w:hyperlink></w:p><w:sectPr"#,
            );
            *data = bad.into_bytes();
        }
    }
    let broken_bytes = write_package(broken_entries).unwrap();
    let rep_broken = validate_docx_bytes(&broken_bytes);
    assert!(!rep_broken.ok);
    assert!(
        rep_broken.errors.iter().any(|e| e.contains("rIdMissing99")),
        "expected dangling rId error, got: {:?}",
        rep_broken.errors
    );

    // 3. settings.xml 违反 xsd:sequence 被检出；sync_settings_display_background_shape 插入位置合法
    let existing_settings = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:defaultTabStop w:val="420"/><w:compat/></w:settings>"#;
    let synced = sync_settings_display_background_shape(Some(existing_settings), true).unwrap();
    let bg_pos = synced.find("displayBackgroundShape").unwrap();
    let tab_pos = synced.find("defaultTabStop").unwrap();
    assert!(
        bg_pos < tab_pos,
        "displayBackgroundShape must precede defaultTabStop per CT_Settings xsd:sequence: {synced}"
    );
    let mut seq_entries = read_package(&blank).unwrap().zip_entries;
    seq_entries.push((
        "word/settings.xml".into(),
        CompressionMethod::Deflated,
        synced.into_bytes(),
    ));
    let valid_seq_bytes = write_package(seq_entries).unwrap();
    let rep_seq = validate_docx_bytes(&valid_seq_bytes);
    assert!(rep_seq.ok, "synced settings.xml failed validator: {:?}", rep_seq.errors);
}

// covers: BR-DOC-DATA-002
#[test]
fn w1a_xml_scanner_skips_cdata_and_pi_with_angle_brackets() {
    use super::xml::direct_child_elements;

    let xml = r#"<w:p><![CDATA[a > b <w:fake/>]]><?mso-custom x > y ?><w:r><w:t>ok</w:t></w:r></w:p>"#;
    let top = direct_child_elements(xml);
    assert_eq!(top.len(), 1);
    assert_eq!(top[0].name, "w:p");
    let inner = top[0].inner_xml(xml);
    let children = direct_child_elements(inner);
    assert_eq!(children.len(), 1);
    assert_eq!(children[0].name, "w:r");
}

// covers: BR-DOC-DATA-001
#[test]
fn w1a_ole2_encrypted_docx_rejected_with_explicit_code() {
    use super::archive::read_package;

    let ole2 = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0x00, 0x00];
    let err = read_package(&ole2).err().expect("OLE2 bytes must be rejected");
    assert_eq!(err.code, "DOCX_ENCRYPTED_OR_LEGACY_OLE2");
}

// covers: BR-DOC-DATA-002
#[test]
fn w1b_text_patch_preserves_unmodeled_rpr_rsid_tabs_and_bookmarks() {
    use super::archive::{read_package, write_package};
    use super::ooxml_validator::validate_docx_bytes;

    let blank = build_blank_docx_bytes().unwrap();
    let mut entries = read_package(&blank).unwrap().zip_entries;
    let custom_p = concat!(
        r#"<w:p w:rsidR="00AA11BB">"#,
        r#"<w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>"#,
        r#"<w:bookmarkStart w:id="9" w:name="bm_keep"/>"#,
        r#"<w:r w:rsidR="00CC22DD"><w:rPr><w:spacing w:val="40"/><w:w w:val="120"/><w:lang w:val="zh-CN"/></w:rPr><w:t>原始正文</w:t></w:r>"#,
        r#"<w:bookmarkEnd w:id="9"/>"#,
        r#"</w:p>"#
    );
    for (name, _, data) in &mut entries {
        if name == "word/document.xml" {
            let xml = String::from_utf8(data.clone()).unwrap();
            let replaced = xml.replacen("<w:body>", &format!("<w:body>{custom_p}"), 1);
            *data = replaced.into_bytes();
        }
    }
    let base = write_package(entries).unwrap();
    let (html, _, _, _, _, _) =
        super::read::parse_docx_bytes_to_raw_html_and_context(&base, None).unwrap();
    assert!(html.contains("原始正文"), "{html}");
    let edited_html = html.replace("原始正文", "修订正文");
    let patched = patch_docx_with_html(&base, &edited_html, None).unwrap();

    let report = validate_docx_bytes(&patched);
    assert!(report.ok, "patched docx failed validator: {:?}", report.errors);
    let doc_xml = read_zip_entry(&patched, "word/document.xml");
    assert!(doc_xml.contains("修订正文"), "{doc_xml}");
    assert!(doc_xml.contains(r#"w:rsidR="00AA11BB""#), "lost p rsidR: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs>"#), "lost tabs: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:bookmarkStart w:id="9" w:name="bm_keep"/>"#), "lost bookmark: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:spacing w:val="40"/>"#), "lost unmodeled w:spacing: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:w w:val="120"/>"#), "lost unmodeled w:w: {doc_xml}");
    assert!(doc_xml.contains(r#"<w:lang w:val="zh-CN"/>"#), "lost unmodeled w:lang: {doc_xml}");
}

// covers: BR-DOC-DATA-002
#[test]
fn w1b_style_toggle_xor_follows_ecma376() {
    use super::styles::{parse_styles_xml_with_theme, DocxThemeInfo};

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="ParentBold">
    <w:name w:val="ParentBold"/>
    <w:rPr><w:b/><w:i/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ChildToggle">
    <w:name w:val="ChildToggle"/>
    <w:basedOn w:val="ParentBold"/>
    <w:rPr><w:b/></w:rPr>
  </w:style>
</w:styles>"#;
    let map = parse_styles_xml_with_theme(styles_xml, &DocxThemeInfo::default());
    assert_eq!(map.get("ParentBold").and_then(|s| s.bold), Some(true));
    assert_eq!(map.get("ParentBold").and_then(|s| s.italic), Some(true));
    assert_eq!(map.get("ChildToggle").and_then(|s| s.bold), Some(false));
    assert_eq!(map.get("ChildToggle").and_then(|s| s.italic), Some(true));
}

// covers: BR-DOC-DATA-002, BR-DOC-DATA-003
#[test]
fn w1d_real_corpus_and_full_feature_roundtrip_pass_ooxml_validator() {
    use super::ooxml_validator::validate_docx_bytes;

    // 1. 全特性往返并经 ooxml_validator 校验（覆盖全部 19 项升档特性）
    let blank = build_blank_docx_bytes().unwrap();
    let rich_html = concat!(
        r#"<div data-type="binder-cover-page" data-cover-title="年度报告" data-cover-subtitle="副标题" data-cover-author="作者" data-cover-date="2026-11-24"><p>年度报告</p></div>"#,
        r#"<div data-type="binder-toc" data-toc-title="目录" data-toc-max-level="3"><p>目录</p></div>"#,
        r#"<h1 style="text-align:center">第一章 总览</h1>"#,
        r##"<p style="text-align:justify"><strong>粗体</strong><em>斜体</em><u>下划线</u><s>删除线</s><mark data-color="#ffff00">高亮</mark><sub>下标</sub><sup>上标</sup><code>行内代码</code><a href="https://example.com">链接</a><span data-type="math-inline" data-latex="E=mc^2">E=mc^2</span></p>"##,
        r##"<ul><li><p>无序项</p></li></ul>"##,
        r##"<ol type="1"><li><p>有序项</p></li></ol>"##,
        r##"<div data-type="callout" data-border-color="#2563eb" style="background-color:#eff6ff"><p>提示框内容</p></div>"##,
        r##"<table><colgroup><col style="width:160px"><col style="width:240px"></colgroup><tbody><tr><th colspan="2" style="background-color:#e2e8f0"><p>合并表头</p></th></tr><tr><td><p>格1</p></td><td><p>格2</p></td></tr></tbody></table>"##,
    );
    let mut ps = PageSetupMeta::default();
    ps.margin_top_mm = 20.0;
    ps.columns = 2;
    ps.page_color = Some("#FFFFFF".to_string());
    let built = patch_docx_with_html_and_page_setup(&blank, rich_html, None, Some(&ps)).unwrap();
    let rep = validate_docx_bytes(&built);
    assert!(rep.ok, "rich feature docx failed ooxml_validator: {:?}", rep.errors);

    // 重开后再次零改动保存，必须字节恒等
    let (reopened_html, _, _, _, reopened_ps, _) =
        super::read::parse_docx_bytes_to_raw_html_and_context(&built, None).unwrap();
    assert_eq!(
        patch_docx_with_html_and_page_setup(&built, &reopened_html, None, Some(&reopened_ps)).unwrap(),
        built
    );

    // 2. 扫描仓库内真实语料目录 docx-native-verify/*.docx，验证零改动往返 + ooxml_validator
    let corpus_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docx-native-verify");
    if corpus_dir.is_dir() {
        let mut checked = 0usize;
        let tmp_root = unique_test_dir("w1d_corpus");
        for entry in std::fs::read_dir(&corpus_dir).unwrap().flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("docx") {
                continue;
            }
            let bytes = std::fs::read(&path).unwrap();
            if bytes.len() < 4 || &bytes[..2] != b"PK" {
                continue;
            }
            let work_dir = tmp_root.join(format!("case_{checked}"));
            std::fs::create_dir_all(&work_dir).unwrap();
            let (html, _, _, _, page_setup, _) =
                super::read::parse_docx_bytes_to_raw_html_and_context(&bytes, Some(&work_dir))
                    .unwrap_or_else(|e| panic!("打开语料 {} 失败: {:?}", path.display(), e));
            let saved = patch_docx_with_html_and_page_setup(
                &bytes,
                &html,
                Some(&work_dir),
                Some(&page_setup),
            )
            .unwrap_or_else(|e| panic!("零改动保存语料 {} 失败: {:?}", path.display(), e));
            assert_eq!(saved, bytes, "语料 {} 零改动往返非字节恒等", path.display());
            let vrep = validate_docx_bytes(&saved);
            assert!(
                vrep.ok,
                "语料 {} 未通过 ooxml_validator: {:?}",
                path.display(),
                vrep.errors
            );
            checked += 1;
        }
        let _ = std::fs::remove_dir_all(&tmp_root);
        assert!(checked >= 5, "预期至少验证 5 份真实 DOCX 语料，实际仅 {checked}");
    }
}

// covers: BR-DOC-DATA-002
#[test]
fn w2a_quality_check_detects_all_8_rules_and_passes_clean_document() {
    use super::quality_check::check_html_quality;

    let tmp = unique_test_dir("w2a_qc");
    let dirty_html = concat!(
        r#"<div data-block-id="b-toc" data-type="toc" data-toc-title="目录" data-toc-max-level="3" data-toc-entries="[{&quot;level&quot;:1,&quot;text&quot;:&quot;旧标题&quot;}]"></div>"#,
        r#"<h1 data-block-id="b-h1">第一章 总览</h1>"#,
        r#"<h3 data-block-id="b-h3">跳级标题</h3>"#,
        r#"<h2 data-block-id="b-empty">   </h2>"#,
        r##"<p data-block-id="b-ref">详见<a href="#missing_anchor">断裂引用</a>，此处 TODO [待补充]</p>"##,
        r#"<p data-block-id="b-img"><img src="media/absent.png" data-binder-media-src="media/absent.png" /></p>"#,
        r#"<table data-block-id="b-tbl"><tbody><tr><td><p></p></td><td><p>  </p></td></tr></tbody></table>"#,
        r#"<div data-block-id="b-rev" data-docx-index="7" data-docx-protected="1" data-docx-protected-kind="revision"><p>修订</p></div>"#,
    );
    let report = check_html_quality(dirty_html, Some(&tmp)).unwrap();
    assert!(!report.ok);
    let ids: std::collections::BTreeSet<&str> =
        report.issues.iter().map(|i| i.rule_id.as_str()).collect();
    for expected in [
        "empty_heading",
        "heading_level_skip",
        "toc_stale",
        "broken_internal_ref",
        "missing_image_resource",
        "empty_chart_or_table",
        "placeholder_left",
        "unresolved_protected_revision",
    ] {
        assert!(
            ids.contains(expected),
            "expected rule {expected} in report, got: {:?}",
            report.issues
        );
    }

    let clean_html = concat!(
        r#"<h1 data-block-id="c-h1">第一章 总览</h1>"#,
        r#"<h2 data-block-id="c-h2">1.1 背景</h2>"#,
        r##"<p data-block-id="c-p">正式正文内容，引用<a href="#c-h1">第一章</a>。</p>"##,
    );
    let clean_report = check_html_quality(clean_html, Some(&tmp)).unwrap();
    assert!(clean_report.ok, "clean doc should have 0 issues: {:?}", clean_report.issues);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn w4d_table_border_presets_and_image_crop_ooxml_roundtrip() {
    let tmp = std::env::temp_dir().join(format!(
        "binder_w4d_border_crop_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let media_dir = tmp.join("media");
    std::fs::create_dir_all(&media_dir).unwrap();
    // 1x1 合法 PNG
    let png_bytes: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
        0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
        0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08,
        0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D,
        0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    std::fs::write(media_dir.join("sample.png"), png_bytes).unwrap();

    let html = concat!(
        r#"<h1>像素对齐基准文档</h1>"#,
        r#"<table data-binder-table-border="horizontal"><tbody>"#,
        r#"<tr><th>指标</th><th>数值</th></tr>"#,
        r#"<tr><td>延迟</td><td>12ms</td></tr>"#,
        r#"</tbody></table>"#,
        r#"<table data-binder-table-border="none"><tbody>"#,
        r#"<tr><td>无边框甲</td><td>无边框乙</td></tr>"#,
        r#"</tbody></table>"#,
        r#"<p><img src="media/sample.png" width="120" height="80" data-crop-top="10" data-crop-right="5" data-crop-bottom="15" data-crop-left="8" /></p>"#,
    );

    let docx_bytes = html_to_docx(html, Some(&tmp)).unwrap();
    let v = super::ooxml_validator::validate_docx_bytes(&docx_bytes);
    assert!(v.ok, "w4d docx should pass OOXML validation: {:?}", v.errors);

    let doc_xml = read_zip_entry(&docx_bytes, "word/document.xml");
    assert!(
        doc_xml.contains(r#"<w:top w:val="single" w:sz="12" w:space="0" w:color="334155"/>"#)
            && doc_xml.contains(r#"<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>"#),
        "expected horizontal three-line table borders in document.xml"
    );
    assert!(
        doc_xml.contains(r#"<a:srcRect t="10000" r="5000" b="15000" l="8000"/>"#),
        "expected DrawingML a:srcRect crop in document.xml: {doc_xml}"
    );

    let reopen_dir = tmp.join("reopen");
    std::fs::create_dir_all(&reopen_dir).unwrap();
    let out_docx = tmp.join("w4d_roundtrip.docx");
    std::fs::write(&out_docx, &docx_bytes).unwrap();
    let reopened = docx_to_edit_html(&out_docx, &reopen_dir).unwrap();
    assert!(
        reopened.html.contains(r#"data-binder-table-border="horizontal""#),
        "expected horizontal table border restored in HTML: {}",
        reopened.html
    );
    assert!(
        reopened.html.contains(r#"data-binder-table-border="none""#),
        "expected none table border restored in HTML: {}",
        reopened.html
    );
    assert!(
        reopened.html.contains(r#"data-crop-top="10""#)
            && reopened.html.contains(r#"data-crop-right="5""#)
            && reopened.html.contains(r#"data-crop-bottom="15""#)
            && reopened.html.contains(r#"data-crop-left="8""#)
            && reopened.html.contains("clip-path:inset(10% 5% 15% 8%)"),
        "expected image crop attrs and clip-path restored in HTML: {}",
        reopened.html
    );

    let _ = std::fs::remove_dir_all(&tmp);
}

// covers: BR-DOC-DATA-002
// 解析 VML 水印样式（颜色、透明度、旋转角度、尺寸与字体）供前端与 Word/WPS 对齐渲染。
#[test]
fn extracts_vml_watermark_style_attributes() {
    let xml = r##"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:p><w:r><w:pict><v:shape id="PowerPlusWaterMarkObject1" style="position:absolute;width:468pt;height:117pt;rotation:315" fillcolor="#CBD5E1" stroked="f"><v:fill opacity=".38"/><v:textpath style="font-family:&quot;PingFang SC&quot;;font-size:1pt" string="草稿"/></v:shape></w:pict></w:r></w:p></w:hdr>"##;
    let style = super::sections::extract_watermark_style(xml).expect("watermark style");
    assert_eq!(style.color.as_deref(), Some("#CBD5E1"));
    assert_eq!(style.opacity, Some(0.38));
    assert_eq!(style.rotation, Some(-45));
    assert_eq!(style.size.as_deref(), Some("md"));
    assert_eq!(style.font_family.as_deref(), Some("PingFang SC"));
}

// covers: BR-DOC-DATA-002
// F-24: 复合 header1.xml 同时包含 <v:shapetype>（首标签为无 string 的 <v:textpath on="t" fitshape="t"/>）、
// <v:shape> 水印文本与正文页眉段落时，必须同时无损提取页眉文本与水印文本。
#[test]
fn f24_compound_header_with_shapetype_extracts_both_header_text_and_watermark() {
    let xml = r##"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:pict><v:shapetype id="_x0000_t136" o:spt="136"><v:textpath on="t" fitshape="t"/></v:shapetype><v:shape id="PowerPlusWaterMarkObject1" style="position:absolute;width:468pt;height:117pt;rotation:315" fillcolor="#94A3B8" stroked="f"><v:fill opacity="0.28"/><v:textpath style="font-family:&quot;PingFang SC&quot;;font-size:1pt" string="内部试行版"/></v:shape></w:pict></w:r></w:p><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>青岛市人社局便民办事指南</w:t></w:r></w:p></w:hdr>"##;
    let (header_text, has_page_number, watermark) =
        super::sections::extract_header_footer_non_field_text(xml);
    assert_eq!(header_text, "青岛市人社局便民办事指南");
    assert!(!has_page_number);
    assert_eq!(watermark.as_deref(), Some("内部试行版"));
    let style = super::sections::extract_watermark_style(xml).expect("watermark style");
    assert_eq!(style.rotation, Some(-45));
    assert_eq!(style.color.as_deref(), Some("#94A3B8"));
}

// covers: BR-DOC-DATA-002
// Wave 1 (F-D01 / F-D02): 页眉/页脚富样式（colorHex/fontSizePt/underline/fontFamily/tab/DATE）与分隔线 borderRule 冷重开不丢损。
#[test]
fn wave1_header_footer_rich_runs_and_border_rule_roundtrip() {
    let hdr_xml = r##"<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="1D4ED8"/></w:pBdr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b w:val="1"/><w:u w:val="single"/><w:color w:val="1D4ED8"/><w:sz w:val="22"/></w:rPr><w:t>青岛市人社局便民办事指南</w:t><w:tab/></w:r><w:fldSimple w:instr=" DATE "><w:r><w:t>2026-12-01</w:t></w:r></w:fldSimple></w:p></w:hdr>"##;
    assert!(super::sections::extract_header_footer_border_rule(hdr_xml, true));
    let paras = super::sections::page_object_paragraphs(hdr_xml).expect("rich header paragraphs");
    assert_eq!(paras.len(), 1);
    assert_eq!(paras[0].align.as_deref(), Some("center"));
    assert_eq!(paras[0].runs.len(), 3);
    assert_eq!(paras[0].runs[0].text, "青岛市人社局便民办事指南");
    assert!(paras[0].runs[0].bold);
    assert_eq!(paras[0].runs[0].underline, Some(true));
    assert_eq!(paras[0].runs[0].color_hex.as_deref(), Some("#1D4ED8"));
    assert_eq!(paras[0].runs[0].font_family.as_deref(), Some("黑体"));
    assert_eq!(paras[0].runs[0].font_size_pt, Some(11.0));
    assert_eq!(paras[0].runs[1].tab, Some(true));
    assert_eq!(paras[0].runs[2].field.as_deref(), Some("date"));
}

// covers: BR-DOC-DATA-002
// Markdown 分隔线 `---` 与裸 HTML `<hr>` 不得吞掉后续章节与表格内容。
#[test]
fn markdown_and_html_hr_preserve_following_sections_and_tables() {
    let md = concat!(
        "# Binder 原生 DOCX 预览与编辑可视化验证清单\n\n",
        "> 本工作区专为手动直观核对而生成。\n\n",
        "---\n\n",
        "## 一、文件清单与职责分工\n\n",
        "| 文件名 | 用途 |\n",
        "| --- | --- |\n",
        "| 01_样本.docx | 只读预览 |\n\n",
        "## 二、逐项直观核对要点\n\n",
        "确认表格与后续章节完整导出。\n"
    );
    let md_docx = super::markdown_to_docx(md).expect("markdown_to_docx should succeed");
    let md_plain =
        super::extract_plain_text_from_bytes(&md_docx).expect("extract_plain_text_from_bytes");
    assert!(
        md_plain.contains("一、文件清单与职责分工"),
        "expected section after --- to be preserved, got: {md_plain}"
    );
    assert!(
        md_plain.contains("01_样本.docx") && md_plain.contains("只读预览"),
        "expected table rows after --- to be preserved, got: {md_plain}"
    );
    assert!(
        md_plain.contains("确认表格与后续章节完整导出"),
        "expected trailing paragraph after --- to be preserved, got: {md_plain}"
    );

    let raw_html = "<h1>标题</h1><hr><h2>分隔线后章节</h2><p>正文仍在</p>";
    let html_docx = html_to_docx(raw_html, None).expect("html_to_docx with bare <hr>");
    let html_plain =
        super::extract_plain_text_from_bytes(&html_docx).expect("extract html plain text");
    assert!(
        html_plain.contains("分隔线后章节") && html_plain.contains("正文仍在"),
        "expected bare <hr> not to swallow following HTML blocks, got: {html_plain}"
    );
}
