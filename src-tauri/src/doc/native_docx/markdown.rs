//! DOC-CONVERT · Markdown 导入导出与 DOCX 纯文本提取。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::split_document_body;
use super::convert_fail;
use super::blocks::{NormalizedBlockContent, NormalizedRun};
use super::html::parse_html_to_top_blocks;
use super::patch::html_to_docx;
use super::read::parse_docx_bytes_to_raw_html_and_context;
use super::read_runs::extract_plain_text_from_w_t;
use super::styles::ListKind;
use super::xml::{direct_child_elements, escape_html_attr, escape_html_text};
use crate::doc::image_media;
use crate::ipc::IpcError;
use std::path::Path;

/// 提取 `.docx` 的纯文本内容（供 `ref.build_injection` `@xxx.docx` 引用组装使用，零外部进程）。
/**
 * @GOV
 * codes: BR-DOC-DATA-001-QUERY-DOC-DOC-CONVERT-002
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-001
 * boundary: in=docxFilePath | out=plainTextProjectionOrIpcError | consumer=edit_chain::extract_plain_text
 */
pub fn extract_plain_text(docx_path: &Path) -> Result<String, IpcError> {
    let bytes =
        std::fs::read(docx_path).map_err(|e| convert_fail(format!("读取 docx 文件失败: {e}")))?;
    extract_plain_text_from_bytes(&bytes)
}

/// 从内存 `.docx` ZIP 字节流提取可读纯文本（供时间轴快照预览复用，避免向前端输出二进制乱码）。
pub fn extract_plain_text_from_bytes(bytes: &[u8]) -> Result<String, IpcError> {
    let mut archive = image_media::open_bounded_zip_archive(bytes, "DOC_CONVERT_FAILED")?;
    let mut total_bytes = 0u64;
    let doc_xml = image_media::read_bounded_zip_by_name_string(
        &mut archive,
        "word/document.xml",
        &mut total_bytes,
        "DOC_CONVERT_FAILED",
    )?;

    let (_prefix, elements, _sect, _suffix) = split_document_body(&doc_xml)?;
    let mut lines = Vec::new();
    for el in elements {
        if el.name == "w:tbl" {
            if let Some(tbl_span) = direct_child_elements(&el.raw_xml).into_iter().next() {
                let tbl_inner = tbl_span.inner_xml(&el.raw_xml);
                for tr in direct_child_elements(tbl_inner) {
                    if tr.name != "w:tr" {
                        continue;
                    }
                    let tr_inner = tr.inner_xml(tbl_inner);
                    let mut cells = Vec::new();
                    for tc in direct_child_elements(tr_inner) {
                        if tc.name == "w:tc" {
                            cells.push(
                                extract_plain_text_from_w_t(tc.full_xml(tr_inner))
                                    .trim()
                                    .to_string(),
                            );
                        }
                    }
                    if !cells.is_empty() {
                        lines.push(cells.join("\t"));
                    }
                }
            }
        } else {
            let text = extract_plain_text_from_w_t(&el.raw_xml);
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                lines.push(trimmed.to_string());
            }
        }
    }
    Ok(lines.join("\n"))
}

fn md_inline_to_html(src: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = src.chars().collect();
    let len = chars.len();
    let mut i = 0usize;
    while i < len {
        // Inline code `...`
        if chars[i] == '`' {
            if let Some(end) = ((i + 1)..len).find(|&j| chars[j] == '`') {
                let code: String = chars[(i + 1)..end].iter().collect();
                out.push_str(&format!("<code>{}</code>", escape_html_text(&code)));
                i = end + 1;
                continue;
            }
        }
        // Bold **...**
        if i + 1 < len && chars[i] == '*' && chars[i + 1] == '*' {
            if let Some(end) =
                ((i + 2)..len.saturating_sub(1)).find(|&j| chars[j] == '*' && chars[j + 1] == '*')
            {
                let inner: String = chars[(i + 2)..end].iter().collect();
                out.push_str(&format!("<strong>{}</strong>", md_inline_to_html(&inner)));
                i = end + 2;
                continue;
            }
        }
        // Strike ~~...~~
        if i + 1 < len && chars[i] == '~' && chars[i + 1] == '~' {
            if let Some(end) =
                ((i + 2)..len.saturating_sub(1)).find(|&j| chars[j] == '~' && chars[j + 1] == '~')
            {
                let inner: String = chars[(i + 2)..end].iter().collect();
                out.push_str(&format!("<s>{}</s>", md_inline_to_html(&inner)));
                i = end + 2;
                continue;
            }
        }
        // Italic *...*
        if chars[i] == '*' {
            if let Some(end) = ((i + 1)..len).find(|&j| chars[j] == '*') {
                let inner: String = chars[(i + 1)..end].iter().collect();
                if !inner.is_empty() {
                    out.push_str(&format!("<em>{}</em>", md_inline_to_html(&inner)));
                    i = end + 1;
                    continue;
                }
            }
        }
        // Inline math $...$
        if chars[i] == '$' && (i + 1 >= len || chars[i + 1] != '$') {
            if let Some(end) = ((i + 1)..len).find(|&j| chars[j] == '$') {
                let tex: String = chars[(i + 1)..end].iter().collect();
                if !tex.trim().is_empty() {
                    out.push_str(&format!(
                        r#"<span data-type="math" data-latex="{}" data-display="inline">{}</span>"#,
                        escape_html_attr(tex.trim()),
                        escape_html_text(tex.trim()),
                    ));
                    i = end + 1;
                    continue;
                }
            }
        }
        // Link [label](href)
        if chars[i] == '[' {
            if let Some(close_b) = ((i + 1)..len).find(|&j| chars[j] == ']') {
                if close_b + 1 < len && chars[close_b + 1] == '(' {
                    if let Some(close_p) = ((close_b + 2)..len).find(|&j| chars[j] == ')') {
                        let label: String = chars[(i + 1)..close_b].iter().collect();
                        let href: String = chars[(close_b + 2)..close_p].iter().collect();
                        out.push_str(&format!(
                            r#"<a href="{}">{}</a>"#,
                            escape_html_attr(href.trim()),
                            md_inline_to_html(&label),
                        ));
                        i = close_p + 1;
                        continue;
                    }
                }
            }
        }
        let s = chars[i].to_string();
        out.push_str(&escape_html_text(&s));
        i += 1;
    }
    out
}

/// 纯 Rust 将 Markdown/TXT 转换为标准 `.docx` 字节（零 Pandoc 进程）。
/**
 * @GOV
 * codes: BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-025
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-001
 * boundary: in=markdownText | out=docxArchiveBytes | consumer=edit_chain::markdown_to_docx | delegate=html_to_docx
 */
pub fn markdown_to_docx(md: &str) -> Result<Vec<u8>, IpcError> {
    let lines: Vec<&str> = md.lines().collect();
    let mut html = String::new();
    let mut i = 0usize;

    while i < lines.len() {
        let trimmed = lines[i].trim();
        if trimmed.is_empty() {
            i += 1;
            continue;
        }
        // Fenced code block
        if trimmed.starts_with("```") {
            i += 1;
            let mut code_lines = Vec::new();
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code_lines.push(escape_html_text(lines[i]));
                i += 1;
            }
            if i < lines.len() {
                i += 1;
            }
            html.push_str(&format!(
                "<pre><code>{}</code></pre>",
                code_lines.join("<br>")
            ));
            continue;
        }
        // Block math $$...$$
        if trimmed == "$$"
            || (trimmed.starts_with("$$") && trimmed.ends_with("$$") && trimmed.len() > 4)
        {
            if trimmed.starts_with("$$") && trimmed.ends_with("$$") && trimmed.len() > 4 {
                let tex = trimmed[2..trimmed.len() - 2].trim();
                html.push_str(&format!(
                    r#"<div data-type="math" data-latex="{}">{}</div>"#,
                    escape_html_attr(tex),
                    escape_html_text(tex),
                ));
                i += 1;
            } else {
                i += 1;
                let mut tex_lines = Vec::new();
                while i < lines.len() && lines[i].trim() != "$$" {
                    tex_lines.push(lines[i].trim());
                    i += 1;
                }
                if i < lines.len() {
                    i += 1;
                }
                let tex = tex_lines.join(" ");
                html.push_str(&format!(
                    r#"<div data-type="math" data-latex="{}">{}</div>"#,
                    escape_html_attr(&tex),
                    escape_html_text(&tex),
                ));
            }
            continue;
        }
        // Horizontal rule
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            html.push_str("<hr/>");
            i += 1;
            continue;
        }
        // Headings
        let hashes = trimmed.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) && trimmed.chars().nth(hashes) == Some(' ') {
            let content = trimmed[hashes + 1..].trim();
            html.push_str(&format!(
                "<h{hashes}>{}</h{hashes}>",
                md_inline_to_html(content)
            ));
            i += 1;
            continue;
        }
        // Blockquote
        if let Some(rest) = trimmed.strip_prefix("> ") {
            html.push_str(&format!(
                "<blockquote><p>{}</p></blockquote>",
                md_inline_to_html(rest)
            ));
            i += 1;
            continue;
        }
        // Markdown table
        if trimmed.starts_with('|')
            && i + 1 < lines.len()
            && lines[i + 1].trim().starts_with('|')
            && lines[i + 1].contains('-')
        {
            let parse_cells = |row: &str| -> Vec<String> {
                row.trim()
                    .trim_matches('|')
                    .split('|')
                    .map(|c| c.trim().to_string())
                    .collect()
            };
            let header_cells = parse_cells(trimmed);
            i += 2;
            let mut tbl = String::from("<table><tbody><tr>");
            for cell in header_cells {
                tbl.push_str(&format!("<th><p>{}</p></th>", md_inline_to_html(&cell)));
            }
            tbl.push_str("</tr>");
            while i < lines.len() && lines[i].trim().starts_with('|') {
                let row_cells = parse_cells(lines[i]);
                tbl.push_str("<tr>");
                for cell in row_cells {
                    tbl.push_str(&format!("<td><p>{}</p></td>", md_inline_to_html(&cell)));
                }
                tbl.push_str("</tr>");
                i += 1;
            }
            tbl.push_str("</tbody></table>");
            html.push_str(&tbl);
            continue;
        }
        // Unordered list
        if trimmed.starts_with("- ") || trimmed.starts_with("* ") || trimmed.starts_with("+ ") {
            html.push_str("<ul>");
            while i < lines.len() {
                let lt = lines[i].trim();
                if lt.starts_with("- ") || lt.starts_with("* ") || lt.starts_with("+ ") {
                    html.push_str(&format!("<li><p>{}</p></li>", md_inline_to_html(&lt[2..])));
                    i += 1;
                } else {
                    break;
                }
            }
            html.push_str("</ul>");
            continue;
        }
        // Ordered list
        let digit_count = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
        if digit_count > 0 && trimmed[digit_count..].starts_with(". ") {
            html.push_str("<ol>");
            while i < lines.len() {
                let lt = lines[i].trim();
                let dc = lt.chars().take_while(|c| c.is_ascii_digit()).count();
                if dc > 0 && lt[dc..].starts_with(". ") {
                    html.push_str(&format!(
                        "<li><p>{}</p></li>",
                        md_inline_to_html(&lt[dc + 2..])
                    ));
                    i += 1;
                } else {
                    break;
                }
            }
            html.push_str("</ol>");
            continue;
        }
        // Paragraph (accumulate contiguous plain lines)
        let mut para_parts = vec![trimmed.to_string()];
        i += 1;
        while i < lines.len() {
            let nxt = lines[i].trim();
            if nxt.is_empty()
                || nxt.starts_with('#')
                || nxt.starts_with("> ")
                || nxt.starts_with("```")
                || nxt.starts_with("- ")
                || nxt.starts_with("* ")
                || nxt.starts_with("+ ")
                || nxt.starts_with('|')
                || nxt == "---"
            {
                break;
            }
            let dc = nxt.chars().take_while(|c| c.is_ascii_digit()).count();
            if dc > 0 && nxt[dc..].starts_with(". ") {
                break;
            }
            para_parts.push(nxt.to_string());
            i += 1;
        }
        html.push_str(&format!(
            "<p>{}</p>",
            md_inline_to_html(&para_parts.join(" "))
        ));
    }

    if html.is_empty() {
        html.push_str("<p></p>");
    }
    html_to_docx(&html, None)
}

fn runs_to_markdown(runs: &[NormalizedRun]) -> String {
    let mut out = String::new();
    for run in runs {
        match run {
            NormalizedRun::LineBreak => out.push_str("  \n"),
            NormalizedRun::PageBreak => out.push_str("\n---\n"),
            NormalizedRun::Math { latex, display } => {
                if *display {
                    out.push_str(&format!("$${latex}$$"));
                } else {
                    out.push_str(&format!("${latex}$"));
                }
            }
            NormalizedRun::Image { alt, src, .. } => {
                out.push_str(&format!("![{alt}]({src})"));
            }
            NormalizedRun::Text {
                text,
                bold,
                italic,
                strike,
                code,
                link_href,
                ..
            } => {
                let mut s = if *code {
                    format!("`{text}`")
                } else {
                    text.clone()
                };
                if *bold {
                    s = format!("**{s}**");
                }
                if *italic {
                    s = format!("*{s}*");
                }
                if *strike {
                    s = format!("~~{s}~~");
                }
                if let Some(href) = link_href {
                    s = format!("[{s}]({href})");
                }
                out.push_str(&s);
            }
        }
    }
    out
}

/// 纯 Rust 将 `.docx` 字节导出为 Markdown 文本（零 Pandoc 进程）。
/**
 * @GOV
 * codes: BR-DOC-DATA-001-RB-DOC-DOC-CONVERT-026
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-001
 * boundary: in=docxArchiveBytes | out=markdownProjection | consumer=edit_chain::docx_to_markdown
 */
pub fn docx_to_markdown(docx_bytes: &[u8]) -> Result<String, IpcError> {
    let (raw_html, _ctx, _elements, _metrics, _ps, _sect) =
        parse_docx_bytes_to_raw_html_and_context(docx_bytes, None)?;
    let blocks = parse_html_to_top_blocks(&raw_html);
    let mut out_blocks = Vec::new();
    let mut ordered_idx = 0usize;

    for block in blocks {
        match block.content {
            NormalizedBlockContent::Paragraph(p) => {
                let text = runs_to_markdown(&p.runs);
                let trimmed = text.trim();
                if p.heading_level.is_some() || p.style_role.as_deref() == Some("title") {
                    ordered_idx = 0;
                    let lvl = p.heading_level.unwrap_or(1).clamp(1, 6) as usize;
                    out_blocks.push(format!("{} {}", "#".repeat(lvl), trimmed));
                } else if p.is_quote || p.is_callout {
                    ordered_idx = 0;
                    out_blocks.push(format!("> {trimmed}"));
                } else if let Some(kind) = p.list_kind {
                    let indent = "  ".repeat(p.list_level as usize);
                    match kind {
                        ListKind::Bullet => {
                            ordered_idx = 0;
                            out_blocks.push(format!("{indent}- {trimmed}"));
                        }
                        ListKind::Ordered => {
                            ordered_idx += 1;
                            out_blocks.push(format!("{indent}{ordered_idx}. {trimmed}"));
                        }
                    }
                } else {
                    ordered_idx = 0;
                    if !trimmed.is_empty() {
                        out_blocks.push(trimmed.to_string());
                    }
                }
            }
            NormalizedBlockContent::Table(tbl) => {
                ordered_idx = 0;
                let mut rows_md = Vec::new();
                for (r_idx, row) in tbl.rows.iter().enumerate() {
                    let cells: Vec<String> = row
                        .iter()
                        .map(|c| {
                            c.paragraphs
                                .iter()
                                .map(|p| runs_to_markdown(&p.runs).trim().to_string())
                                .collect::<Vec<_>>()
                                .join(" ")
                                .replace('|', "\\|")
                        })
                        .collect();
                    let col_count = cells.len().max(1);
                    rows_md.push(format!("| {} |", cells.join(" | ")));
                    if r_idx == 0 {
                        let sep = vec!["---"; col_count].join(" | ");
                        rows_md.push(format!("| {sep} |"));
                    }
                }
                if !rows_md.is_empty() {
                    out_blocks.push(rows_md.join("\n"));
                }
            }
            NormalizedBlockContent::CoverPage {
                title,
                subtitle,
                author,
                date,
                ..
            } => {
                ordered_idx = 0;
                if !title.is_empty() {
                    out_blocks.push(format!("# {title}"));
                }
                if !subtitle.is_empty() {
                    out_blocks.push(subtitle);
                }
                let meta: Vec<&str> = [author.as_str(), date.as_str()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect();
                if !meta.is_empty() {
                    out_blocks.push(meta.join(" · "));
                }
            }
            NormalizedBlockContent::Toc { title, entries, .. } => {
                ordered_idx = 0;
                let mut toc_lines = vec![format!("## {title}")];
                for e in entries {
                    let indent = "  ".repeat((e.level.saturating_sub(1)) as usize);
                    toc_lines.push(format!("{indent}- {}", e.text));
                }
                out_blocks.push(toc_lines.join("\n"));
            }
            NormalizedBlockContent::ColumnChart(rows) => {
                ordered_idx = 0;
                out_blocks.push(rows.iter().map(|r| format!("{}: {}", r.label, r.value)).collect::<Vec<_>>().join("\n"));
            }
            NormalizedBlockContent::Shape(_) => {
                ordered_idx = 0;
            }
            NormalizedBlockContent::Protected { .. } | NormalizedBlockContent::ProtectedText { .. } => {
                ordered_idx = 0;
            }
        }
    }

    Ok(out_blocks.join("\n\n"))
}
