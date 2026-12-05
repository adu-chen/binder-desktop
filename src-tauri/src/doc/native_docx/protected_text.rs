//! Editable text inside a protected top-level paragraph. XML outside a writable text node is retained.
use super::read_paragraphs::parse_paragraph_props;
use super::read_runs::{format_half_pt_as_css_pt, parse_run_props};
use super::styles::DocxPackageContext;
use super::units::{highlight_name_to_css, normalize_hex_color};
use super::xml::{
    direct_child_elements, escape_html_attr, escape_html_text, escape_xml_text, find_first_child,
    unescape_entities, xml_attr, XmlElemSpan,
};
use crate::ipc::IpcError;
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

struct TextSlot<'a> {
    open: &'a str,
    xml: &'a str,
    style: String,
}

enum Run<'a> {
    Text(TextSlot<'a>),
    Revision {
        kind: &'static str,
        text: String,
        source: Option<RevisionSource<'a>>,
    },
}

struct RevisionSource<'a> {
    id: String,
    wrapper: &'a str,
    run: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ProtectedTextEdits {
    slots: Vec<String>,
    pub(super) decisions: BTreeMap<String, RevisionEdit>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RevisionEdit {
    kind: String,
    accept: bool,
    text: String,
}

fn revision_id(value: String) -> Option<String> {
    Some(value.parse::<i64>().ok()?.to_string())
}

struct Line<'a> {
    align: Option<String>,
    runs: Vec<Run<'a>>,
}

struct ProtectedText<'a> {
    lines: Vec<Line<'a>>,
    box_style: String,
}

fn child<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    Some(find_first_child(xml, name)?.inner_xml(xml))
}

fn only_child<'a>(xml: &'a str, name: &str, allowed: &[&str]) -> Option<XmlElemSpan> {
    let children = direct_child_elements(xml);
    if children
        .iter()
        .any(|element| element.name != name && !allowed.contains(&element.name.as_str()))
    {
        return None;
    }
    let mut matches = children.into_iter().filter(|element| element.name == name);
    let found = matches.next()?;
    matches.next().is_none().then_some(found)
}

fn run_style(run: &str, ctx: &DocxPackageContext) -> String {
    let Some(properties) = child(run, "w:rPr") else {
        return String::new();
    };
    let props = parse_run_props(properties, ctx);
    let mut styles = Vec::new();
    if props.bold {
        styles.push("font-weight:bold".to_owned());
    }
    if props.italic {
        styles.push("font-style:italic".to_owned());
    }
    if props.underline || props.strike {
        let decoration = match (props.underline, props.strike) {
            (true, true) => "underline line-through",
            (true, false) => "underline",
            _ => "line-through",
        };
        styles.push(format!("text-decoration:{decoration}"));
    }
    if let Some(color) = props.color {
        styles.push(format!("color:#{color}"));
    }
    if let Some(size) = props.font_size_half_pt {
        styles.push(format!("font-size:{}", format_half_pt_as_css_pt(size)));
    }
    if let Some(font) = props
        .font_family
        .filter(|font| !font.contains([';', '{', '}']))
    {
        styles.push(format!("font-family:{font}"));
    }
    if let Some(vert) = props.vert_align {
        styles.push(format!(
            "vertical-align:{}",
            if vert == "subscript" { "sub" } else { "super" }
        ));
    }
    if let Some(color) = props.highlight.as_deref().and_then(highlight_name_to_css) {
        styles.push(format!("background-color:{color}"));
    }
    styles.join(";")
}

fn revision_text(xml: &str, text_tag: &str) -> Option<String> {
    let mut text = String::new();
    for run in direct_child_elements(xml) {
        if run.name != "w:r" {
            return None;
        }
        let inner = run.inner_xml(xml);
        let span = only_child(inner, text_tag, &["w:rPr"])?;
        let value = span.inner_xml(inner);
        if value.contains('<') {
            return None;
        }
        text.push_str(&unescape_entities(value));
    }
    Some(text)
}

fn revision<'a>(kind: &'static str, paragraph: &'a str, span: &XmlElemSpan) -> Option<Run<'a>> {
    let inner = span.inner_xml(paragraph);
    let text_tag = if kind == "insert" { "w:t" } else { "w:delText" };
    let text = revision_text(inner, text_tag)?;
    let source = (|| {
        let id = xml_attr(span.open_tag(paragraph), "w:id").and_then(revision_id)?;
        let run = only_child(inner, "w:r", &[])?.full_xml(inner);
        let run_inner = child(run, "w:r")?;
        let value = only_child(run_inner, text_tag, &["w:rPr"])?;
        if value.self_closing
            || child(run_inner, "w:rPr").is_some_and(|props| {
                props.contains("<w:rPrChange")
                    || props.contains("<w:ins")
                    || props.contains("<w:del")
            })
        {
            return None;
        }
        Some(RevisionSource {
            id,
            wrapper: span.full_xml(paragraph),
            run,
        })
    })();
    Some(Run::Revision { kind, text, source })
}

fn line<'a>(xml: &'a str, revisions: bool, ctx: &DocxPackageContext) -> Option<Line<'a>> {
    let align = child(xml, "w:pPr").and_then(|props| parse_paragraph_props(props, ctx).align);
    let mut runs = Vec::new();
    let mut seen = BTreeSet::new();
    let mut duplicates = BTreeSet::new();
    for node in direct_child_elements(xml) {
        let inner = node.inner_xml(xml);
        if revisions && matches!(node.name.as_str(), "w:ins" | "w:del") {
            if let Some(id) = xml_attr(node.open_tag(xml), "w:id").and_then(revision_id) {
                if !seen.insert(id.clone()) {
                    duplicates.insert(id);
                }
            }
        }
        match node.name.as_str() {
            "w:pPr" => {}
            "w:commentRangeStart" | "w:commentRangeEnd" if revisions => {}
            "w:r" => {
                if revisions && only_child(inner, "w:commentReference", &["w:rPr"]).is_some() {
                    continue;
                }
                let text = only_child(inner, "w:t", &["w:rPr"])?;
                let value = text.inner_xml(inner);
                if text.self_closing || value.contains('<') {
                    return None;
                }
                runs.push(Run::Text(TextSlot {
                    open: text.open_tag(inner),
                    xml: value,
                    style: run_style(inner, ctx),
                }));
            }
            "w:ins" if revisions => runs.push(revision("insert", xml, &node)?),
            "w:del" if revisions => runs.push(revision("delete", xml, &node)?),
            _ => return None,
        }
    }
    for run in &mut runs {
        if let Run::Revision { source, .. } = run {
            if source
                .as_ref()
                .is_some_and(|source| duplicates.contains(&source.id))
            {
                *source = None;
            }
        }
    }
    Some(Line { align, runs })
}

fn box_style(open: &str) -> String {
    let mut styles = Vec::new();
    if let Some(style) = xml_attr(open, "style") {
        for (key, value) in style.split(';').filter_map(|pair| pair.split_once(':')) {
            let key = match key.trim() {
                "width" => "width",
                "height" => "min-height",
                _ => continue,
            };
            let value = value.trim();
            if let Some(length) = value
                .strip_suffix("pt")
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite() && *v > 0.0)
            {
                styles.push(format!("{key}:{length}pt"));
            }
        }
    }
    for (attr, property) in [
        ("fillcolor", "background-color"),
        ("strokecolor", "border-color"),
    ] {
        if let Some(color) = xml_attr(open, attr).and_then(|v| normalize_hex_color(&v)) {
            styles.push(format!("{property}:#{color}"));
        }
    }
    if let Some(width) = xml_attr(open, "strokeweight")
        .and_then(|v| v.strip_suffix("pt")?.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
    {
        styles.push(format!("border-width:{width}pt"));
    }
    styles.join(";")
}

fn parse<'a>(raw: &'a str, kind: &str, ctx: &DocxPackageContext) -> Option<ProtectedText<'a>> {
    let paragraph = only_child(raw, "w:p", &[])?.inner_xml(raw);
    let (lines, box_style) = match kind {
        "textbox" => {
            let run = only_child(paragraph, "w:r", &["w:pPr"])?.inner_xml(paragraph);
            let pict = only_child(run, "w:pict", &["w:rPr"])?.inner_xml(run);
            let shape = only_child(pict, "v:shape", &["v:shapetype"])?;
            let contents = shape.inner_xml(pict);
            let textbox = only_child(
                contents,
                "v:textbox",
                &["v:fill", "v:stroke", "v:shadow", "o:lock"],
            )?
            .inner_xml(contents);
            let body = only_child(textbox, "w:txbxContent", &[])?.inner_xml(textbox);
            let lines = direct_child_elements(body)
                .into_iter()
                .map(|p| {
                    (p.name == "w:p")
                        .then(|| line(p.inner_xml(body), false, ctx))
                        .flatten()
                })
                .collect::<Option<Vec<_>>>()?;
            (lines, box_style(shape.open_tag(pict)))
        }
        "revision" | "comment" => (vec![line(paragraph, true, ctx)?], String::new()),
        _ => return None,
    };
    lines
        .iter()
        .any(|line| {
            line.runs.iter().any(|run| {
                matches!(
                    run,
                    Run::Text(_)
                        | Run::Revision {
                            source: Some(_),
                            ..
                        }
                )
            })
        })
        .then_some(ProtectedText { lines, box_style })
}

pub(super) fn is_binder_authored_textbox(raw: &str) -> bool {
    raw.contains("id=\"BinderTextBox") || raw.contains("id='BinderTextBox")
}

pub(super) fn render(
    raw: &str,
    index: usize,
    kind: &str,
    ctx: &DocxPackageContext,
) -> Option<String> {
    let content = parse(raw, kind, ctx)?;
    let authored = kind == "textbox" && is_binder_authored_textbox(raw);
    let mut html = format!(
        r#"<div data-docx-index="{index}" data-docx-protected="1" data-docx-protected-kind="{kind}" data-docx-text-layout="1"{}{} style="{}">"#,
        if kind == "revision" {
            r#" data-docx-revision-model="1""#
        } else {
            ""
        },
        if authored { r#" data-binder-authored="1""# } else { "" },
        escape_html_attr(&content.box_style),
    );
    let mut slot = 0;
    for line in content.lines {
        let style = line
            .align
            .map(|align| format!("text-align:{align}"))
            .unwrap_or_default();
        html.push_str(&format!(
            r#"<p data-docx-protected-line="1" style="{}">"#,
            escape_html_attr(&style)
        ));
        for run in line.runs {
            match run {
                Run::Text(run) => {
                    html.push_str(&format!(
                        r#"<span data-docx-text-slot="{slot}" style="{}">{}</span>"#,
                        escape_html_attr(&run.style),
                        escape_html_text(&unescape_entities(run.xml)),
                    ));
                    slot += 1;
                }
                Run::Revision { kind, text, source } => {
                    let (identity, style) = if let Some(source) = source {
                        let style = child(source.run, "w:r")
                            .map(|inner| run_style(inner, ctx))
                            .unwrap_or_default();
                        (
                            format!(
                                r#" data-docx-revision-id="{}""#,
                                escape_html_attr(&source.id)
                            ),
                            style,
                        )
                    } else {
                        (String::new(), String::new())
                    };
                    html.push_str(&format!(
                        r#"<span data-docx-locked-run="{kind}"{identity} style="{}">{}</span>"#,
                        escape_html_attr(&style),
                        escape_html_text(&text),
                    ));
                }
            }
        }
        html.push_str("</p>");
    }
    html.push_str("</div>");
    Some(html)
}

pub(super) fn submitted_text(html: &str) -> Option<ProtectedTextEdits> {
    let mut values = Vec::new();
    let mut decisions = BTreeMap::new();
    for line in direct_child_elements(html) {
        if line.name != "p"
            || xml_attr(line.open_tag(html), "data-docx-protected-line").as_deref() != Some("1")
        {
            return None;
        }
        let inner = line.inner_xml(html);
        for run in direct_child_elements(inner) {
            if run.name != "span" {
                return None;
            }
            let open = run.open_tag(inner);
            if let Some(decision) = xml_attr(open, "data-docx-revision-decision") {
                let accept = match decision.as_str() {
                    "accept" => true,
                    "reject" => false,
                    _ => return None,
                };
                let id = xml_attr(open, "data-docx-revision-id").and_then(revision_id)?;
                let kind = xml_attr(open, "data-docx-locked-run")
                    .filter(|kind| matches!(kind.as_str(), "insert" | "delete"))?;
                let inner = run.inner_xml(inner);
                if xml_attr(open, "data-docx-text-slot").is_some()
                    || inner.contains('<')
                    || (accept != (kind == "insert") && !inner.is_empty())
                {
                    return None;
                }
                if decisions
                    .insert(
                        id,
                        RevisionEdit {
                            kind,
                            accept,
                            text: unescape_entities(inner),
                        },
                    )
                    .is_some()
                {
                    return None;
                }
            } else if let Some(slot) = xml_attr(open, "data-docx-text-slot") {
                if slot.parse::<usize>().ok() != Some(values.len())
                    || run.inner_xml(inner).contains('<')
                {
                    return None;
                }
                values.push(unescape_entities(run.inner_xml(inner)));
            } else if !matches!(
                xml_attr(open, "data-docx-locked-run").as_deref(),
                Some("insert" | "delete")
            ) {
                return None;
            }
        }
    }
    Some(ProtectedTextEdits {
        slots: values,
        decisions,
    })
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-204
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=ProtectedParagraphXmlAndTextSlotsAndRevisionDecisions | out=LocallyPatchedParagraphXmlOrProtectedSourceError | does_not=replaceUnrelatedRevisionOrComment
 */
pub(super) fn patch(
    raw: &str,
    submitted: Option<&ProtectedTextEdits>,
    kind: &str,
    ctx: &DocxPackageContext,
) -> Result<String, IpcError> {
    let invalid = || {
        IpcError::new(
            "DOCX_PROTECTED_TEXT_CHANGED",
            "无法安全定位受保护对象中修改的文字",
            true,
            false,
        )
    };
    let content = parse(raw, kind, ctx).ok_or_else(invalid)?;
    let submitted = submitted.ok_or_else(invalid)?;
    let mut slots = submitted.slots.iter();
    let mut remaining = submitted.decisions.clone();
    let mut changes = Vec::new();
    for run in content.lines.iter().flat_map(|line| &line.runs) {
        match run {
            Run::Text(slot) => replace_text(
                raw,
                slot.open,
                slot.xml,
                slots.next().ok_or_else(invalid)?,
                &mut changes,
            )
            .ok_or_else(invalid)?,
            Run::Revision {
                kind,
                source: Some(source),
                ..
            } => {
                let Some(decision) = remaining.remove(&source.id) else {
                    continue;
                };
                if decision.kind != *kind {
                    return Err(invalid());
                }
                let mut replacement = String::new();
                if decision.accept == (*kind == "insert") {
                    let text_tag = if *kind == "insert" {
                        "w:t"
                    } else {
                        "w:delText"
                    };
                    let inner = child(source.run, "w:r").ok_or_else(invalid)?;
                    let span = only_child(inner, text_tag, &["w:rPr"]).ok_or_else(invalid)?;
                    let mut edits = Vec::new();
                    replace_text(
                        source.run,
                        span.open_tag(inner),
                        span.inner_xml(inner),
                        &decision.text,
                        &mut edits,
                    )
                    .ok_or_else(invalid)?;
                    if *kind == "delete" {
                        let start = offset(source.run, span.open_tag(inner));
                        edits.push((start + 1..start + 1 + text_tag.len(), "w:t".into()));
                        let close_name = offset(source.run, inner) + span.inner_end + 2;
                        edits.push((close_name..close_name + text_tag.len(), "w:t".into()));
                    }
                    replacement = apply_changes(source.run, edits);
                }
                let start = offset(raw, source.wrapper);
                changes.push((start..start + source.wrapper.len(), replacement));
            }
            Run::Revision { .. } => {}
        }
    }
    if slots.next().is_some() || !remaining.is_empty() {
        return Err(invalid());
    }
    Ok(apply_changes(raw, changes))
}

fn offset(raw: &str, part: &str) -> usize {
    part.as_ptr() as usize - raw.as_ptr() as usize
}

fn replace_text(
    raw: &str,
    open: &str,
    value: &str,
    text: &str,
    changes: &mut Vec<(Range<usize>, String)>,
) -> Option<()> {
    if text == unescape_entities(value) {
        return Some(());
    }
    if text.chars().any(char::is_control) {
        return None;
    }
    let start = offset(raw, value);
    changes.push((start..start + value.len(), escape_xml_text(text)));
    if text.trim() != text {
        match xml_attr(open, "xml:space").as_deref() {
            Some("preserve") => {}
            None => {
                let end = offset(raw, open) + open.len() - 1;
                changes.push((end..end, r#" xml:space="preserve""#.to_owned()));
            }
            _ => return None,
        }
    }
    Some(())
}

fn apply_changes(raw: &str, mut changes: Vec<(Range<usize>, String)>) -> String {
    changes.sort_by_key(|(range, _)| range.start);
    let mut patched = raw.to_owned();
    for (range, text) in changes.into_iter().rev() {
        patched.replace_range(range, &text);
    }
    patched
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-215
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=rawProtectedXmlAndKindAndContext | out=protectedTextLayoutOrNone | consumer=read_paragraphs::render_paragraph_block
 */
/// 由 OOXML 直接产出受保护对象的版面结构（与 `render` 消费同一份 `parse()` 结果）。
#[cfg(test)]
pub(super) fn render_layout(
    raw: &str,
    kind: &str,
    ctx: &DocxPackageContext,
) -> Option<super::blocks::ProtectedTextLayout> {
    let content = parse(raw, kind, ctx)?;
    let mut slot = 0usize;
    let mut lines = Vec::new();
    for line in content.lines {
        let mut runs = Vec::new();
        for run in line.runs {
            match run {
                Run::Text(text) => {
                    runs.push(super::blocks::ProtectedTextRun::Text {
                        slot,
                        text: unescape_entities(text.xml),
                        style: text.style,
                    });
                    slot += 1;
                }
                Run::Revision { kind, text, source } => {
                    let (style, revision_id) = match source {
                        Some(source) => {
                            let style = child(source.run, "w:r")
                                .map(|inner| run_style(inner, ctx))
                                .unwrap_or_default();
                            (style, Some(source.id))
                        }
                        None => (String::new(), None),
                    };
                    runs.push(super::blocks::ProtectedTextRun::Locked {
                        kind: kind.to_string(),
                        text,
                        style,
                        revision_id,
                    });
                }
            }
        }
        lines.push(super::blocks::ProtectedTextLine { align: line.align, runs });
    }
    Some(super::blocks::ProtectedTextLayout {
        box_style: content.box_style,
        lines,
    })
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-216
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=protectedDivOpenTagAndInnerHtml | out=protectedTextLayoutOrNone | consumer=html::parse_html_to_top_blocks
 */
/// 从提交侧 HTML 反解受保护对象的版面结构，作为 `render_layout` 的对称实现（双跑对照用）。
pub(super) fn layout_from_html(
    open: &str,
    inner: &str,
) -> Option<super::blocks::ProtectedTextLayout> {
    let box_style = xml_attr(open, "style").unwrap_or_default();
    let mut lines = Vec::new();
    for line in direct_child_elements(inner) {
        if line.name != "p" {
            return None;
        }
        let line_inner = line.inner_xml(inner);
        let align = xml_attr(line.open_tag(inner), "style")
            .and_then(|style| css_prop(&style, "text-align"));
        let mut runs = Vec::new();
        for run in direct_child_elements(line_inner) {
            if run.name != "span" {
                return None;
            }
            let run_open = run.open_tag(line_inner);
            let text = unescape_entities(run.inner_xml(line_inner));
            let style = xml_attr(run_open, "style").unwrap_or_default();
            if let Some(slot) = xml_attr(run_open, "data-docx-text-slot") {
                runs.push(super::blocks::ProtectedTextRun::Text {
                    slot: slot.parse().ok()?,
                    text,
                    style,
                });
            } else if let Some(kind) = xml_attr(run_open, "data-docx-locked-run") {
                runs.push(super::blocks::ProtectedTextRun::Locked {
                    kind,
                    text,
                    style,
                    revision_id: xml_attr(run_open, "data-docx-revision-id"),
                });
            } else {
                return None;
            }
        }
        lines.push(super::blocks::ProtectedTextLine { align, runs });
    }
    Some(super::blocks::ProtectedTextLayout { box_style, lines })
}

/// 从内联样式串中取单个声明的值。
fn css_prop(style: &str, name: &str) -> Option<String> {
    style.split(';').find_map(|declaration| {
        let (key, value) = declaration.split_once(':')?;
        (key.trim().eq_ignore_ascii_case(name))
            .then(|| value.trim().to_string())
            .filter(|value| !value.is_empty())
    })
}
