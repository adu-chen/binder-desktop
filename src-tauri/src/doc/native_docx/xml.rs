//! DOC-CONVERT · XML/HTML 转义、属性与子节点切片。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

/**
 * @GOV
 * codes: UTIL-DOC-DOC-CONVERT-001
 * type: UTIL
 * chain: DOC-CONVERT
 * rules: []
 * boundary: in=xmlText | out=escapedXmlText | does_not=own_decision
 */
pub(super) fn escape_xml_text(s: &str) -> String {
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

pub(super) fn escape_xml_attr(s: &str) -> String {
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

/**
 * @GOV
 * codes: UTIL-DOC-DOC-CONVERT-002
 * type: UTIL
 * chain: DOC-CONVERT
 * rules: []
 * boundary: in=htmlText | out=escapedHtmlText | does_not=own_decision
 */
pub(super) fn escape_html_text(s: &str) -> String {
    escape_xml_text(s)
}

pub(super) fn escape_html_attr(s: &str) -> String {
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

pub(super) fn unescape_entities(s: &str) -> String {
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
/**
 * @GOV
 * codes: UTIL-DOC-DOC-CONVERT-003
 * type: UTIL
 * chain: DOC-CONVERT
 * rules: []
 * boundary: in=xmlOpeningTagAndAttributeName | out=attributeTextOrNone | does_not=own_decision
 */
pub(super) fn xml_attr(tag: &str, attr_name: &str) -> Option<String> {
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

#[derive(Debug, Clone)]
pub(super) struct XmlElemSpan {
    pub(super) name: String,
    pub(super) open_start: usize,
    pub(super) open_end: usize,
    pub(super) inner_start: usize,
    pub(super) inner_end: usize,
    pub(super) close_end: usize,
    pub(super) self_closing: bool,
}

impl XmlElemSpan {
    pub(super) fn open_tag<'a>(&self, xml: &'a str) -> &'a str {
        &xml[self.open_start..self.open_end]
    }
    pub(super) fn inner_xml<'a>(&self, xml: &'a str) -> &'a str {
        if self.self_closing {
            ""
        } else {
            &xml[self.inner_start..self.inner_end]
        }
    }
    pub(super) fn full_xml<'a>(&self, xml: &'a str) -> &'a str {
        &xml[self.open_start..self.close_end]
    }
}

pub(super) fn find_xml_tag_end(xml: &str, open_pos: usize) -> Option<usize> {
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

pub(super) fn extract_tag_name(open_tag: &str) -> &str {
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
/**
 * @GOV
 * codes: UTIL-DOC-DOC-CONVERT-004
 * type: UTIL
 * chain: DOC-CONVERT
 * rules: []
 * boundary: in=xmlFragment | out=directChildElementSpans | does_not=own_decision
 */
pub(super) fn direct_child_elements(xml: &str) -> Vec<XmlElemSpan> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while let Some(rel_lt) = xml[pos..].find('<') {
        let lt = pos + rel_lt;
        let rest = &xml[lt..];
        if rest.starts_with("<!--") {
            pos = rest.find("-->").map_or(xml.len(), |e| lt + e + 3);
            continue;
        }
        if rest.starts_with("<![CDATA[") {
            pos = rest.find("]]>").map_or(xml.len(), |e| lt + e + 3);
            continue;
        }
        if rest.starts_with("<?") {
            pos = rest.find("?>").map_or(xml.len(), |e| lt + e + 2);
            continue;
        }
        if rest.starts_with("<!") {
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
        let is_html_void = matches!(
            name.to_ascii_lowercase().as_str(),
            "hr" | "br"
                | "img"
                | "input"
                | "meta"
                | "link"
                | "area"
                | "base"
                | "col"
                | "embed"
                | "param"
                | "source"
                | "track"
                | "wbr"
        );
        let self_closing = open_tag.trim_end().ends_with("/>") || is_html_void;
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
            if next_rest.starts_with("<![CDATA[") {
                cursor = next_rest.find("]]>").map_or(xml.len(), |e| next_lt + e + 3);
                continue;
            }
            if next_rest.starts_with("<?") {
                cursor = next_rest.find("?>").map_or(xml.len(), |e| next_lt + e + 2);
                continue;
            }
            if next_rest.starts_with("<!") {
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

pub(super) fn find_first_child<'a>(xml: &'a str, name: &str) -> Option<XmlElemSpan> {
    direct_child_elements(xml)
        .into_iter()
        .find(|el| el.name == name)
}
