//! PI-PRV-EPUB · EPUB 3 导出（PRV-EPUB-EXPORT-01 / PRV-EPUB-BOOK-01）
//!
//! 承接 A-PRV-M-T-01 §4bis/§4ter 与 REQ-PRV-004：把单文档或多章节（`.md/.markdown/.txt/.docx`）经既有
//! 纯 Rust DOC 管线转成 XHTML，再打包为合规 EPUB 3。只读导出目标：不写源文件、不读网络、不做阅读器。
//! 打包器自身无状态：章节 HTML/媒体目录/元数据由调用方给出。

use crate::ipc::IpcError;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const CONTAINER_XML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"#;

const STYLE_CSS: &str = r#"body { font-family: serif; line-height: 1.7; margin: 0 auto; max-width: 42em; padding: 1.2em; }
h1, h2, h3 { font-family: sans-serif; line-height: 1.3; margin: 1.4em 0 0.6em; }
p { margin: 0 0 0.9em; }
img { max-width: 100%; height: auto; }
.cover { text-align: center; margin: 0; padding: 0; }
.cover img { max-width: 100%; max-height: 100vh; }
table { border-collapse: collapse; margin: 1em 0; max-width: 100%; }
td, th { border: 1px solid #999; padding: 0.3em 0.5em; }
blockquote { margin: 1em 1.5em; color: #444; }
pre, code { font-family: monospace; }
"#;

pub(crate) struct BookMeta {
    pub title: String,
    pub author: Option<String>,
    pub language: String,
}

pub(crate) struct ChapterSource {
    pub fallback_title: String,
    pub html: String,
    pub media_dir: PathBuf,
}

pub(crate) struct CoverImage {
    pub bytes: Vec<u8>,
    /// `png` | `jpg`
    pub ext: String,
}

pub(crate) struct BookSummary {
    pub chapters: usize,
    pub images: usize,
    pub bytes: u64,
}

struct Asset {
    zip_name: String,
    href: String,
    mime: String,
    bytes: Vec<u8>,
}

struct ProcessedChapter {
    href: String,
    title: String,
    xhtml: String,
    headings: Vec<(String, String, u8)>,
    assets: Vec<Asset>,
}

fn epub_error(context: &str) -> IpcError {
    IpcError::new("PRV_EPUB_BUILD_FAILED", context, false, false)
}

fn escape_xml_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// RFC 3986 路径百分号编码（逐段；保留 `/` 与 unreserved 字符）。
pub(crate) fn encode_href(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for byte in path.as_bytes() {
        let keep = matches!(
            *byte,
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/'
        );
        if keep {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn normalize_ampersands(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let rest = &input[i + 1..];
            let valid = rest.starts_with("amp;")
                || rest.starts_with("lt;")
                || rest.starts_with("gt;")
                || rest.starts_with("quot;")
                || rest.starts_with("apos;")
                || rest.starts_with('#');
            out.push_str(if valid { "&" } else { "&amp;" });
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8() - 1;
        }
        i += 1;
    }
    out
}

fn tag_name(tag: &str) -> String {
    let inner = tag.trim_start_matches('<').trim_start_matches('/');
    inner
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}

const VOID_TAGS: &[&str] = &["br", "img", "hr", "col", "meta", "link", "input", "source", "wbr"];

/// HTML 片段 → XML 良构：void 自闭合、裸 & 转义、脚本剔除、未打包图片移除。
fn normalize_xhtml_fragment(input: &str) -> String {
    let escaped = normalize_ampersands(input);
    let mut out = String::with_capacity(escaped.len());
    let mut rest = escaped.as_str();
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let Some(end) = after.find('>') else {
            out.push_str(after);
            break;
        };
        let tag = &after[..=end];
        rest = &after[end + 1..];
        if tag.starts_with("<!") || tag.starts_with("<?") {
            continue;
        }
        let name = tag_name(tag);
        if name == "script" || name == "style" {
            if let Some(close) = rest.to_ascii_lowercase().find(&format!("</{name}>")) {
                rest = &rest[close + name.len() + 3..];
            }
            continue;
        }
        if name == "img" && !(tag.contains("src=\"../images/") || tag.contains("src='../images/")) {
            continue;
        }
        if VOID_TAGS.contains(&name.as_str()) && !tag.ends_with("/>") {
            out.push_str(tag.trim_end_matches('>'));
            out.push_str("/>");
        } else {
            out.push_str(tag);
        }
    }
    out.push_str(rest);
    out
}

fn sha8(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest[..4].iter().map(|byte| format!("{byte:02x}")).collect()
}

fn sanitize_asset_name(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
            out.push(ch);
        } else if ch.is_whitespace() || !ch.is_ascii() {
            out.push('_');
        } else {
            out.push('_');
        }
        if out.chars().count() >= 60 {
            break;
        }
    }
    let trimmed = out.trim_matches('.').to_string();
    if trimmed.is_empty() {
        "image".to_string()
    } else {
        trimmed
    }
}

fn mime_for(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        Some("image/png")
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        Some("image/jpeg")
    } else if lower.ends_with(".gif") {
        Some("image/gif")
    } else if lower.ends_with(".svg") {
        Some("image/svg+xml")
    } else if lower.ends_with(".webp") {
        Some("image/webp")
    } else {
        None
    }
}

/// 重写本章图片引用为包内路径，并收集资源（文件名带章序号+哈希前缀，避免跨章覆盖）。
fn rewrite_images(fragment: &mut String, media_dir: &Path, chapter_no: usize) -> Vec<Asset> {
    let mut assets = Vec::new();
    let Ok(entries) = std::fs::read_dir(media_dir) else {
        return assets;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(mime) = mime_for(name) else {
            continue;
        };
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let safe = sanitize_asset_name(name);
        let packaged = format!("{:03}-{}-{}", chapter_no, sha8(&bytes), safe);
        let href = format!("../images/{}", encode_href(&packaged));
        let absolute = path.to_string_lossy().to_string();
        for candidate in [
            format!("media/{name}"),
            format!("source_media/{name}"),
            format!("file://{absolute}"),
            absolute,
        ] {
            if fragment.contains(&candidate) {
                *fragment = fragment.replace(&candidate, &href);
            }
        }
        assets.push(Asset {
            zip_name: format!("OEBPS/images/{packaged}"),
            href,
            mime: mime.to_string(),
            bytes,
        });
    }
    assets
}

/// 为标题注入稳定锚点，并返回 (锚点, 标题, 级别)。
fn collect_headings(fragment: &mut String, chapter_no: usize) -> Vec<(String, String, u8)> {
    let mut headings = Vec::new();
    let mut insertions: Vec<(usize, String)> = Vec::new();
    let bytes = fragment.as_bytes();
    let mut i = 0;
    let mut seq = 0;
    while i + 3 < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        let level = match bytes.get(i + 2) {
            Some(b'1') if bytes.get(i + 1) == Some(&b'h') => 1,
            Some(b'2') if bytes.get(i + 1) == Some(&b'h') => 2,
            Some(b'3') if bytes.get(i + 1) == Some(&b'h') => 3,
            _ => {
                i += 1;
                continue;
            }
        };
        if !matches!(bytes.get(i + 3), Some(b'>') | Some(b' ')) {
            i += 1;
            continue;
        }
        let Some(open_rel) = fragment[i..].find('>') else { break };
        let open_end = i + open_rel;
        let Some(close_rel) = fragment[open_end..]
            .to_ascii_lowercase()
            .find(&format!("</h{level}>"))
        else {
            i = open_end + 1;
            continue;
        };
        let close = open_end + close_rel;
        let inner = fragment[open_end + 1..close].to_string();
        let label = strip_tags(&inner);
        if label.trim().is_empty() {
            i = close + 1;
            continue;
        }
        let open_tag = &fragment[i..=open_end];
        let existing = open_tag
            .find(" id=\"")
            .and_then(|pos| open_tag[pos + 5..].find('"').map(|end| open_tag[pos + 5..pos + 5 + end].to_string()));
        let id = match existing {
            Some(id) => id,
            None => {
                seq += 1;
                let id = format!("ch{chapter_no}-sec{seq}");
                insertions.push((i + 3, format!(" id=\"{id}\"")));
                id
            }
        };
        headings.push((id, label, level));
        i = close + 1;
    }
    for (pos, text) in insertions.into_iter().rev() {
        fragment.insert_str(pos, &text);
    }
    headings
}

fn strip_tags(value: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in value.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .trim()
        .to_string()
}

fn xhtml_page(title: &str, body: &str, css_href: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"zh\" lang=\"zh\">\n<head>\n<meta charset=\"utf-8\"/>\n<title>{}</title>\n<link rel=\"stylesheet\" type=\"text/css\" href=\"{}\"/>\n</head>\n<body>\n{}\n</body>\n</html>\n",
        escape_xml_text(title),
        css_href,
        body
    )
}

fn process_chapter(
    chapter_no: usize,
    source: &ChapterSource,
) -> Result<ProcessedChapter, IpcError> {
    let mut fragment = source.html.clone();
    let assets = rewrite_images(&mut fragment, &source.media_dir, chapter_no);
    let headings = collect_headings(&mut fragment, chapter_no);
    let fragment = normalize_xhtml_fragment(&fragment);
    let title = headings
        .first()
        .map(|(_, label, _)| label.clone())
        .filter(|label| !label.trim().is_empty())
        .unwrap_or_else(|| source.fallback_title.clone());
    let children: Vec<(String, String, u8)> = headings
        .iter()
        .enumerate()
        .filter(|(index, _)| *index != 0)
        .filter(|(_, (_, _, level))| *level <= 2)
        .map(|(_, heading)| heading.clone())
        .collect();
    let body = format!("<section epub:type=\"chapter\">{fragment}</section>");
    let href = format!("chapters/ch_{:03}.xhtml", chapter_no);
    let xhtml = xhtml_page(&title, &body, "../style.css");
    Ok(ProcessedChapter {
        href,
        title,
        xhtml,
        headings: children,
        assets,
    })
}

fn nav_page(chapters: &[ProcessedChapter]) -> String {
    let mut items = String::new();
    for chapter in chapters {
        let chapter_href = encode_href(&chapter.href);
        items.push_str(&format!(
            "<li><a href=\"{}\">{}</a>",
            chapter_href,
            escape_xml_text(&chapter.title)
        ));
        if !chapter.headings.is_empty() {
            items.push_str("<ol>");
            for (id, label, _) in &chapter.headings {
                items.push_str(&format!(
                    "<li><a href=\"{}#{}\">{}</a></li>",
                    chapter_href,
                    encode_href(id),
                    escape_xml_text(label)
                ));
            }
            items.push_str("</ol>");
        }
        items.push_str("</li>");
    }
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"zh\" lang=\"zh\">\n<head><meta charset=\"utf-8\"/><title>目录</title></head>\n<body>\n<nav epub:type=\"toc\" id=\"toc\"><h1>目录</h1><ol>{items}</ol></nav>\n</body>\n</html>\n"
    )
}

fn opf_document(
    meta: &BookMeta,
    identifier: &str,
    modified: &str,
    chapters: &[ProcessedChapter],
    cover_xhtml: bool,
    cover_asset: Option<&Asset>,
) -> String {
    let mut manifest = String::from(
        "<item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n<item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>\n",
    );
    if cover_xhtml {
        manifest.push_str("<item id=\"cover\" href=\"cover.xhtml\" media-type=\"application/xhtml+xml\"/>\n");
    }
    if let Some(asset) = cover_asset {
        manifest.push_str(&format!(
            "<item id=\"cover-image\" href=\"{}\" media-type=\"{}\" properties=\"cover-image\"/>\n",
            asset.href.trim_start_matches("../"),
            asset.mime
        ));
    }
    for (index, chapter) in chapters.iter().enumerate() {
        manifest.push_str(&format!(
            "<item id=\"ch{}\" href=\"{}\" media-type=\"application/xhtml+xml\"/>\n",
            index + 1,
            encode_href(&chapter.href)
        ));
        for (asset_index, asset) in chapter.assets.iter().enumerate() {
            manifest.push_str(&format!(
                "<item id=\"ch{}img{}\" href=\"{}\" media-type=\"{}\"/>\n",
                index + 1,
                asset_index + 1,
                encode_href(asset.zip_name.trim_start_matches("OEBPS/")),
                asset.mime
            ));
        }
    }
    let mut spine = String::new();
    if cover_xhtml {
        spine.push_str("<itemref idref=\"cover\"/>\n");
    }
    for index in 0..chapters.len() {
        spine.push_str(&format!("<itemref idref=\"ch{}\"/>\n", index + 1));
    }
    let creator = meta
        .author
        .as_deref()
        .filter(|author| !author.trim().is_empty())
        .map(|author| format!("<dc:creator>{}</dc:creator>\n", escape_xml_text(author)))
        .unwrap_or_default();
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"pub-id\" xml:lang=\"{lang}\">\n<metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n<dc:identifier id=\"pub-id\">{identifier}</dc:identifier>\n<dc:title>{title}</dc:title>\n<dc:language>{lang}</dc:language>\n{creator}<meta property=\"dcterms:modified\">{modified}</meta>\n</metadata>\n<manifest>\n{manifest}</manifest>\n<spine>\n{spine}</spine>\n</package>\n",
        lang = escape_xml_text(&meta.language),
        identifier = escape_xml_text(identifier),
        title = escape_xml_text(&meta.title),
        creator = creator,
        modified = modified,
        manifest = manifest,
        spine = spine
    )
}

/// UTC 秒 → RFC3339（独立函数便于边界单测）。
pub(crate) fn format_rfc3339(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year,
        month,
        day,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn modified_stamp() -> String {
    format_rfc3339(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
    )
}


/**
 * @GOV
 * codes:    BR-PRV-DATA-005-IO-PRV-PRV-VIEW-010
 * type:     IO
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=OrderedChapterHtmlMediaAndBookMeta | out=Epub3BookFileOnDisk(orderedSpineNavEncodedHrefAtomicNoSourceMutation)
 */
/// 多章节 EPUB 3 打包（无状态）：章节顺序即 spine/nav 顺序；跨章图片按章序号+哈希隔离。
pub(crate) fn write_book(
    dest: &Path,
    meta: &BookMeta,
    chapters: &[ChapterSource],
    cover: Option<&CoverImage>,
) -> Result<BookSummary, IpcError> {
    if chapters.is_empty() {
        return Err(epub_error("EPUB 至少需要一章"));
    }
    let mut processed = Vec::with_capacity(chapters.len());
    for (index, chapter) in chapters.iter().enumerate() {
        processed.push(process_chapter(index + 1, chapter)?);
    }
    let cover_asset = match cover {
        Some(image) => {
            let ext = if image.ext.eq_ignore_ascii_case("jpg") || image.ext.eq_ignore_ascii_case("jpeg") {
                "jpg"
            } else {
                "png"
            };
            let mime = if ext == "jpg" { "image/jpeg" } else { "image/png" };
            Some(Asset {
                zip_name: format!("OEBPS/images/cover.{ext}"),
                href: format!("images/cover.{ext}"),
                mime: mime.to_string(),
                bytes: image.bytes.clone(),
            })
        }
        None => None,
    };
    let cover_xhtml = cover_asset.as_ref().map(|asset| {
        let ext = asset.zip_name.rsplit('.').next().unwrap_or("png");
        xhtml_page(
            &meta.title,
            &format!("<div class=\"cover\"><img src=\"images/cover.{ext}\" alt=\"封面\"/></div>"),
            "style.css",
        )
    });
    let nav = nav_page(&processed);
    let identifier = format!("urn:uuid:{}", uuid::Uuid::new_v4());
    let opf = opf_document(
        meta,
        &identifier,
        &modified_stamp(),
        &processed,
        cover_xhtml.is_some(),
        cover_asset.as_ref(),
    );
    let tmp = dest.with_extension("epub.tmp");
    let result = build_archive(
        &tmp,
        &opf,
        &nav,
        cover_xhtml.as_deref(),
        &processed,
        cover_asset.as_ref(),
    );
    if let Err(error) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(error);
    }
    std::fs::rename(&tmp, dest)
        .map_err(|e| epub_error(&format!("替换 EPUB 失败: {e}")))?;
    let bytes = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    let images = processed.iter().map(|c| c.assets.len()).sum::<usize>()
        + usize::from(cover_asset.is_some());
    Ok(BookSummary {
        chapters: processed.len(),
        images,
        bytes,
    })
}

fn build_archive(
    tmp: &Path,
    opf: &str,
    nav: &str,
    cover_xhtml: Option<&str>,
    chapters: &[ProcessedChapter],
    cover: Option<&Asset>,
) -> Result<(), IpcError> {
    let open_err = |e: std::io::Error| epub_error(&format!("写入 EPUB 失败: {e}"));
    let file = std::fs::File::create(tmp).map_err(open_err)?;
    let mut zip = zip::ZipWriter::new(file);
    let stored = zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let deflated = zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip.start_file("mimetype", stored)
        .map_err(|e| epub_error(&format!("写 mimetype 失败: {e}")))?;
    zip.write_all(b"application/epub+zip").map_err(open_err)?;
    for (name, content) in [
        ("META-INF/container.xml", CONTAINER_XML.as_bytes()),
        ("OEBPS/content.opf", opf.as_bytes()),
        ("OEBPS/nav.xhtml", nav.as_bytes()),
        ("OEBPS/style.css", STYLE_CSS.as_bytes()),
    ] {
        zip.start_file(name, deflated)
            .map_err(|e| epub_error(&format!("写 {name} 失败: {e}")))?;
        zip.write_all(content).map_err(open_err)?;
    }
    if let Some(xhtml) = cover_xhtml {
        zip.start_file("OEBPS/cover.xhtml", deflated)
            .map_err(|e| epub_error(&format!("写封面页失败: {e}")))?;
        zip.write_all(xhtml.as_bytes()).map_err(open_err)?;
    }
    let mut seen = HashSet::new();
    for chapter in chapters {
        zip.start_file(format!("OEBPS/{}", chapter.href), deflated)
            .map_err(|e| epub_error(&format!("写章节失败: {e}")))?;
        zip.write_all(chapter.xhtml.as_bytes()).map_err(open_err)?;
        for asset in &chapter.assets {
            if !seen.insert(asset.zip_name.clone()) {
                continue;
            }
            zip.start_file(&asset.zip_name, deflated)
                .map_err(|e| epub_error(&format!("写图片失败: {e}")))?;
            zip.write_all(&asset.bytes).map_err(open_err)?;
        }
    }
    if let Some(asset) = cover {
        zip.start_file(&asset.zip_name, deflated)
            .map_err(|e| epub_error(&format!("写封面失败: {e}")))?;
        zip.write_all(&asset.bytes).map_err(open_err)?;
    }
    zip.finish()
        .map_err(|e| epub_error(&format!("收尾 EPUB 失败: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use quick_xml::events::Event;
    use std::io::Read;

    fn assert_xml_well_formed(xml: &str) {
        let mut reader = quick_xml::Reader::from_str(xml);
        loop {
            match reader.read_event() {
                Ok(Event::Eof) => break,
                Ok(_) => {}
                Err(error) => panic!("XHTML 非良构: {error}\n{xml}"),
            }
        }
    }

    const TINY_PNG: &[u8] = &[
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
        8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120, 156, 99, 248, 207,
        192, 0, 0, 3, 1, 1, 0, 201, 254, 146, 239, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ];

    fn sample_image() -> Vec<u8> {
        let repo_png = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.num-zoom.png");
        std::fs::read(repo_png).unwrap_or_else(|_| TINY_PNG.to_vec())
    }

    fn keep_artifacts(dir: &Path) {
        if std::env::var("BINDER_KEEP_EPUB").is_ok() {
            println!("KEEP_EPUB={}", dir.join("book.epub").display());
        } else {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    fn write_media(dir: &Path, name: &str, bytes: &[u8]) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(name), bytes).unwrap();
    }

    // covers: BR-PRV-DATA-005
    #[test]
    fn multichapter_spine_nav_order_and_image_isolation() {
        let dir = std::env::temp_dir().join(format!("binder_epub_book_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let media_a = dir.join("media_a");
        let media_b = dir.join("media_b");
        write_media(&media_a, "image1.png", &sample_image());
        write_media(&media_b, "image1.png", &[TINY_PNG, b"chapter-b-different"].concat());
        let chapters = vec![
            ChapterSource {
                fallback_title: "第一章".into(),
                html: "<h1>第一章</h1><p>A<img src=\"media/image1.png\"></p>".into(),
                media_dir: media_a,
            },
            ChapterSource {
                fallback_title: "Second".into(),
                html: "<h1>Second</h1><h2>子节</h2><p>B<img src=\"media/image1.png\"></p>".into(),
                media_dir: media_b,
            },
            ChapterSource {
                fallback_title: "第三章".into(),
                html: "<h1>第三章</h1><p>无图章节</p>".into(),
                media_dir: dir.join("media_empty"),
            },
            ChapterSource {
                fallback_title: "第四章".into(),
                html: "<h1>第四章</h1><p>结局</p>".into(),
                media_dir: dir.join("media_empty"),
            },
        ];
        let cover = CoverImage {
            bytes: sample_image(),
            ext: "png".into(),
        };
        let meta = BookMeta {
            title: "测试书".into(),
            author: Some("作者".into()),
            language: "zh".into(),
        };
        let dest = dir.join("book.epub");
        let summary = write_book(&dest, &meta, &chapters, Some(&cover)).unwrap();
        assert_eq!(summary.chapters, 4);
        assert!(summary.images >= 3);

        let raw = std::fs::read(&dest).unwrap();
        assert_eq!(&raw[0..4], b"PK\x03\x04");
        assert_eq!(u16::from_le_bytes([raw[8], raw[9]]), 0);
        let file = std::fs::File::open(&dest).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let mut opf = String::new();
        zip.by_name("OEBPS/content.opf").unwrap().read_to_string(&mut opf).unwrap();
        assert_xml_well_formed(&opf);
        // spine 顺序 = 入参顺序
        let spine_positions: Vec<usize> = (1..=4)
            .map(|i| opf.find(&format!("idref=\"ch{i}\"")).unwrap())
            .collect();
        assert!(spine_positions.windows(2).all(|w| w[0] < w[1]), "spine 顺序错误: {opf}");
        assert!(opf.contains("properties=\"cover-image\""));
        assert!(opf.contains("<dc:creator>作者</dc:creator>"));
        assert!(opf.contains("<dc:title>测试书</dc:title>"));
        // nav 顺序与子目录
        let mut nav = String::new();
        zip.by_name("OEBPS/nav.xhtml").unwrap().read_to_string(&mut nav).unwrap();
        assert_xml_well_formed(&nav);
        let nav_first = nav.find("第一章").unwrap();
        let nav_second = nav.find("Second").unwrap();
        assert!(nav_first < nav_second);
        assert!(nav.contains("#ch2-sec2"), "章内子目录缺失: {nav}");
        // 跨章同名图片隔离（不同哈希/章前缀）
        let mut chapter_a = String::new();
        let mut chapter_b = String::new();
        zip.by_name("OEBPS/chapters/ch_001.xhtml").unwrap().read_to_string(&mut chapter_a).unwrap();
        zip.by_name("OEBPS/chapters/ch_002.xhtml").unwrap().read_to_string(&mut chapter_b).unwrap();
        assert_xml_well_formed(&chapter_a);
        assert!(chapter_a.contains("images/001-"));
        assert!(chapter_b.contains("images/002-"));
        let images = zip
            .file_names()
            .filter(|name| name.starts_with("OEBPS/images/"))
            .map(|name| name.to_string())
            .collect::<Vec<_>>();
        assert_eq!(images.len(), 3, "两张章图 + 封面: {images:?}");
        drop(zip);
        keep_artifacts(&dir);
    }

    // covers: BR-PRV-DATA-005
    #[test]
    fn href_encoding_and_modified_time_boundaries() {
        assert_eq!(encode_href("images/中文 名.png"), "images/%E4%B8%AD%E6%96%87%20%E5%90%8D.png");
        assert_eq!(encode_href("chapters/ch_001.xhtml"), "chapters/ch_001.xhtml");
        assert_eq!(encode_href("a+b&c.png"), "a%2Bb%26c.png");
        assert_eq!(format_rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_rfc3339(86_399), "1970-01-01T23:59:59Z");
        assert_eq!(format_rfc3339(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(format_rfc3339(1_764_892_800), "2025-12-05T00:00:00Z");
        assert_eq!(format_rfc3339(1_767_225_599), "2025-12-31T23:59:59Z");
    }

    // covers: BR-PRV-DATA-005
    #[test]
    fn mixed_markdown_and_docx_chapters_export_in_order() {
        let dir = std::env::temp_dir().join(format!("binder_epub_mixed_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let md = dir.join("01.md");
        std::fs::write(&md, "# 第一篇\n\n正文").unwrap();
        let docx = dir.join("02.docx");
        crate::prv::export(&md, "md", "docx", &docx).expect("md→docx 应成功");
        let dest = dir.join("book.epub");
        let meta = BookMeta { title: "合集".into(), author: None, language: "zh".into() };
        let summary = crate::prv::export_book(
            &dest,
            meta,
            &[(md, "md".into()), (docx, "docx".into())],
            None,
        )
        .expect("混合章节导出应成功");
        assert_eq!(summary.chapters, 2);
        let file = std::fs::File::open(&dest).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let mut opf = String::new();
        zip.by_name("OEBPS/content.opf").unwrap().read_to_string(&mut opf).unwrap();
        assert!(opf.find("idref=\"ch1\"").unwrap() < opf.find("idref=\"ch2\"").unwrap());
        let mut chapter = String::new();
        zip.by_name("OEBPS/chapters/ch_002.xhtml").unwrap().read_to_string(&mut chapter).unwrap();
        assert!(chapter.contains("第一篇") || chapter.contains("正文"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-PRV-DATA-002
    #[test]
    fn single_source_markdown_exports_epub_through_doc_pipeline() {
        let dir = std::env::temp_dir().join(format!("binder_epub_md_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("book.md");
        std::fs::write(&src, "# 第一章 开始\n\n正文 **加粗** 内容。\n").unwrap();
        let dest = dir.join("book.epub");
        crate::prv::export(&src, "md", "epub", &dest).expect("md → epub 应成功");
        let file = std::fs::File::open(&dest).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let mut chapter = String::new();
        zip.by_name("OEBPS/chapters/ch_001.xhtml").unwrap().read_to_string(&mut chapter).unwrap();
        assert!(chapter.contains("第一章"));
        assert_xml_well_formed(&chapter);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
