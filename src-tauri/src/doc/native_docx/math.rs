//! DOC-CONVERT · OMML 与 LaTeX 编解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::read_runs::extract_plain_text_from_w_t;
use super::styles::DocxRelationship;
use super::xml::{
    direct_child_elements, escape_xml_attr, escape_xml_text, unescape_entities, xml_attr,
    XmlElemSpan,
};
use crate::doc::image_media;
use crate::ipc::IpcError;

pub(super) fn omml_local_name(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, l)| l)
}

fn omml_children_to_latex(inner_xml: &str) -> String {
    let mut out = String::new();
    for el in direct_child_elements(inner_xml) {
        out.push_str(&omml_elem_to_latex(&el, inner_xml));
    }
    out
}

fn find_omml_child<'a>(inner_xml: &'a str, local: &str) -> Option<XmlElemSpan> {
    direct_child_elements(inner_xml)
        .into_iter()
        .find(|el| omml_local_name(&el.name) == local)
}

pub(super) fn resolve_word_rel_zip_path(rel: &DocxRelationship) -> Option<String> {
    if rel
        .target_mode
        .as_deref()
        .is_some_and(|m| m.trim().eq_ignore_ascii_case("External"))
    {
        return None;
    }
    image_media::normalize_word_rel_target(&rel.target).ok()
}

fn omml_run_styled_latex(el: &XmlElemSpan, parent_xml: &str, preserve_raw_plain: bool) -> String {
    let inner = el.inner_xml(parent_xml);
    let mut txt = String::new();
    let mut style_val: Option<String> = None;
    for sub in direct_child_elements(inner) {
        let s_local = omml_local_name(&sub.name);
        if s_local == "t" {
            txt.push_str(&unescape_entities(sub.inner_xml(inner)));
        } else if s_local == "rPr" {
            let rpr_inner = sub.inner_xml(inner);
            if let Some(sty) = find_omml_child(rpr_inner, "sty") {
                let open = sty.open_tag(rpr_inner);
                style_val = xml_attr(open, "m:val").or_else(|| xml_attr(open, "val"));
            }
        } else if s_local != "rPr2" {
            txt.push_str(&omml_elem_to_latex(&sub, inner));
        }
    }
    if preserve_raw_plain {
        return txt;
    }
    match style_val.as_deref() {
        Some("p") if !txt.is_empty() => {
            if txt.chars().any(char::is_whitespace) {
                format!(r"\text{{{txt}}}")
            } else {
                format!(r"\mathrm{{{txt}}}")
            }
        }
        Some("b") if !txt.is_empty() => format!(r"\mathbf{{{txt}}}"),
        _ => txt,
    }
}

fn omml_elem_to_latex(el: &XmlElemSpan, parent_xml: &str) -> String {
    let inner = el.inner_xml(parent_xml);
    match omml_local_name(&el.name) {
        "oMathPara" | "oMath" | "e" | "num" | "den" | "sub" | "sup" | "deg" | "fName" | "lim" => {
            omml_children_to_latex(inner)
        }
        "r" => omml_run_styled_latex(el, parent_xml, false),
        "t" => unescape_entities(inner),
        "f" => {
            let num = find_omml_child(inner, "num")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let den = find_omml_child(inner, "den")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            format!(r"\frac{{{num}}}{{{den}}}")
        }
        "sSup" => {
            let base = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let sup = find_omml_child(inner, "sup")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            if base.chars().count() <= 1 && !base.starts_with('\\') {
                if sup.chars().count() == 1 {
                    format!("{base}^{sup}")
                } else {
                    format!("{base}^{{{sup}}}")
                }
            } else {
                format!("{base}^{{{sup}}}")
            }
        }
        "sSub" => {
            let base = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let sub = find_omml_child(inner, "sub")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            if sub.chars().count() == 1 {
                format!("{base}_{sub}")
            } else {
                format!("{base}_{{{sub}}}")
            }
        }
        "sSubSup" => {
            let base = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let sub = find_omml_child(inner, "sub")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let sup = find_omml_child(inner, "sup")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            format!("{base}_{{{sub}}}^{{{sup}}}")
        }
        "rad" => {
            let deg = find_omml_child(inner, "deg")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let e = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            if deg.trim().is_empty() {
                format!(r"\sqrt{{{e}}}")
            } else {
                format!(r"\sqrt[{}]{{{e}}}", deg.trim())
            }
        }
        "nary" => {
            let chr = find_omml_child(inner, "naryPr")
                .and_then(|pr| {
                    find_omml_child(pr.inner_xml(inner), "chr").and_then(|ch| {
                        let open = ch.open_tag(pr.inner_xml(inner));
                        xml_attr(open, "m:val").or_else(|| xml_attr(open, "val"))
                    })
                })
                .unwrap_or_else(|| "∑".to_string());
            let cmd = match chr.as_str() {
                "∫" => r"\int",
                "∏" => r"\prod",
                "⋃" => r"\bigcup",
                "⋂" => r"\bigcap",
                _ => r"\sum",
            };
            let sub = find_omml_child(inner, "sub")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let sup = find_omml_child(inner, "sup")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let body = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let mut s = cmd.to_string();
            if !sub.trim().is_empty() {
                s.push_str(&format!("_{{{}}}", sub.trim()));
            }
            if !sup.trim().is_empty() {
                s.push_str(&format!("^{{{}}}", sup.trim()));
            }
            if !body.trim().is_empty() {
                s.push(' ');
                s.push_str(body.trim());
            }
            s
        }
        "d" => {
            let (beg, end) = find_omml_child(inner, "dPr")
                .map(|pr| {
                    let pi = pr.inner_xml(inner);
                    let b = find_omml_child(pi, "begChr")
                        .and_then(|c| {
                            let o = c.open_tag(pi);
                            xml_attr(o, "m:val").or_else(|| xml_attr(o, "val"))
                        })
                        .unwrap_or_else(|| "(".to_string());
                    let e = find_omml_child(pi, "endChr")
                        .and_then(|c| {
                            let o = c.open_tag(pi);
                            xml_attr(o, "m:val").or_else(|| xml_attr(o, "val"))
                        })
                        .unwrap_or_else(|| ")".to_string());
                    (b, e)
                })
                .unwrap_or_else(|| ("(".to_string(), ")".to_string()));
            let e_children: Vec<_> = direct_child_elements(inner)
                .into_iter()
                .filter(|c| omml_local_name(&c.name) == "e")
                .collect();
            if e_children.len() == 1 {
                let e_inner = e_children[0].inner_xml(inner);
                let grand = direct_child_elements(e_inner);
                if grand.len() == 1 && omml_local_name(&grand[0].name) == "m" {
                    let mat_env = match (beg.as_str(), end.as_str()) {
                        ("(", ")") => Some("pmatrix"),
                        ("[", "]") => Some("bmatrix"),
                        ("|", "|") => Some("vmatrix"),
                        _ => None,
                    };
                    if let Some(env_name) = mat_env {
                        let m_inner = grand[0].inner_xml(e_inner);
                        let mut rows = Vec::new();
                        for mr in direct_child_elements(m_inner) {
                            if omml_local_name(&mr.name) == "mr" {
                                let mr_inner = mr.inner_xml(m_inner);
                                let cells: Vec<String> = direct_child_elements(mr_inner)
                                    .into_iter()
                                    .filter(|c| omml_local_name(&c.name) == "e")
                                    .map(|c| omml_children_to_latex(c.inner_xml(mr_inner)))
                                    .collect();
                                rows.push(cells.join(" & "));
                            }
                        }
                        return format!(
                            r"\begin{{{env_name}}} {} \end{{{env_name}}}",
                            rows.join(r" \\ ")
                        );
                    }
                }
            }
            let parts: Vec<String> = e_children
                .into_iter()
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .collect();
            let joined = parts.join(", ");
            format!(r"\left{beg}{joined}\right{end}")
        }
        "acc" => {
            let chr = find_omml_child(inner, "accPr")
                .and_then(|pr| {
                    let pi = pr.inner_xml(inner);
                    find_omml_child(pi, "chr").and_then(|c| {
                        let o = c.open_tag(pi);
                        xml_attr(o, "m:val").or_else(|| xml_attr(o, "val"))
                    })
                })
                .unwrap_or_else(|| "^".to_string());
            let body = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let cmd = match chr.as_str() {
                "→" | "\u{20d7}" => r"\vec",
                "¯" | "\u{0304}" => r"\bar",
                "~" | "\u{0303}" => r"\tilde",
                _ => r"\hat",
            };
            format!("{cmd}{{{body}}}")
        }
        "bar" => {
            let body = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            format!(r"\overline{{{body}}}")
        }
        "m" => {
            let mut rows = Vec::new();
            for mr in direct_child_elements(inner) {
                if omml_local_name(&mr.name) == "mr" {
                    let mr_inner = mr.inner_xml(inner);
                    let cells: Vec<String> = direct_child_elements(mr_inner)
                        .into_iter()
                        .filter(|c| omml_local_name(&c.name) == "e")
                        .map(|c| omml_children_to_latex(c.inner_xml(mr_inner)))
                        .collect();
                    rows.push(cells.join(" & "));
                }
            }
            format!(r"\begin{{matrix}} {} \end{{matrix}}", rows.join(r" \\ "))
        }
        "func" => {
            let fname = find_omml_child(inner, "fName")
                .map(|c| {
                    let fi = c.inner_xml(inner);
                    let mut s = String::new();
                    for sub in direct_child_elements(fi) {
                        if omml_local_name(&sub.name) == "r" {
                            s.push_str(&omml_run_styled_latex(&sub, fi, true));
                        } else {
                            s.push_str(&omml_elem_to_latex(&sub, fi));
                        }
                    }
                    s
                })
                .unwrap_or_default();
            let body = find_omml_child(inner, "e")
                .map(|c| omml_children_to_latex(c.inner_xml(inner)))
                .unwrap_or_default();
            let fname_trim = fname.trim();
            let body_trim = body.trim();
            if fname_trim.is_empty() {
                body_trim.to_string()
            } else if body_trim.is_empty() {
                format!(r"\operatorname{{{fname_trim}}}")
            } else {
                format!(r"\operatorname{{{fname_trim}}} {body_trim}")
            }
        }
        other if other.ends_with("Pr") => String::new(),
        _ => omml_children_to_latex(inner),
    }
}

// Elements outside the converter's structural subset may display an approximation.
pub(super) fn omml_is_editable(xml: &str) -> bool {
    let mut pending = vec![xml];
    while let Some(xml) = pending.pop() {
        for element in direct_child_elements(xml) {
            match omml_local_name(&element.name) {
                "oMathPara" | "oMath" | "e" | "num" | "den" | "sub" | "sup" | "deg" | "fName"
                | "lim" | "r" | "t" | "f" | "sSup" | "sSub" | "sSubSup" | "rad" | "nary" | "d"
                | "acc" | "bar" | "m" | "mr" | "func" => {
                    pending.push(element.inner_xml(xml));
                }
                "fPr" => {
                    let properties = element.inner_xml(xml);
                    if let Some(kind) = find_omml_child(properties, "type") {
                        let tag = kind.open_tag(properties);
                        if xml_attr(tag, "m:val")
                            .or_else(|| xml_attr(tag, "val"))
                            .as_deref()
                            != Some("bar")
                        {
                            return false;
                        }
                    }
                }
                "oMathParaPr" | "rPr" | "ctrlPr" | "sSupPr" | "sSubPr" | "sSubSupPr" | "radPr"
                | "naryPr" | "dPr" | "accPr" | "barPr" | "mPr" | "funcPr" => {}
                _ => return false,
            }
        }
    }
    true
}

pub(super) struct FormulaProjection {
    pub(super) latex: String,
    pub(super) display: bool,
    pub(super) read_only: bool,
}

pub(super) fn project_formula(xml: &str, display: bool) -> FormulaProjection {
    FormulaProjection {
        latex: omml_to_latex(xml),
        display,
        read_only: !omml_is_editable(xml),
    }
}

pub(super) fn render_omml_html(xml: &str, display: bool) -> String {
    render_formula_html(project_formula(xml, display))
}

pub(super) fn render_formula_html(formula: FormulaProjection) -> String {
    let FormulaProjection { latex, display, read_only } = formula;
    let mode = if display { "block" } else { "inline" };
    let readonly = if read_only {
        r#" data-math-readonly="1""#
    } else {
        ""
    };
    format!(
        r#"<span data-type="math" data-latex="{}" data-display="{mode}"{readonly}>{}</span>"#,
        super::xml::escape_html_attr(&latex),
        super::xml::escape_html_text(&latex),
    )
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-007
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=ommlXml | out=latexExpression | consumer=render_paragraph_children_html
 */
pub(super) fn omml_to_latex(omml_xml: &str) -> String {
    let mut raw = String::new();
    for el in direct_child_elements(omml_xml) {
        raw.push_str(&omml_elem_to_latex(&el, omml_xml));
    }
    let normalized = raw
        .replace("×", r"\times ")
        .replace("÷", r"\div ")
        .replace("±", r"\pm ")
        .replace("≤", r"\le ")
        .replace("≥", r"\ge ")
        .replace("≠", r"\ne ")
        .replace("≈", r"\approx ")
        .replace("∞", r"\infty ")
        .replace("·", r"\cdot ")
        .replace("α", r"\alpha ")
        .replace("β", r"\beta ")
        .replace("γ", r"\gamma ")
        .replace("δ", r"\delta ")
        .replace("θ", r"\theta ")
        .replace("λ", r"\lambda ")
        .replace("μ", r"\mu ")
        .replace("π", r"\pi ")
        .replace("σ", r"\sigma ")
        .replace("φ", r"\phi ")
        .replace("ω", r"\omega ")
        .replace("Δ", r"\Delta ")
        .replace("Ω", r"\Omega ");
    let collapsed = normalized.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        extract_plain_text_from_w_t(omml_xml).trim().to_string()
    } else {
        collapsed
    }
}

fn latex_skip_ws(bytes: &[u8], pos: &mut usize) {
    while *pos < bytes.len() && bytes[*pos].is_ascii_whitespace() {
        *pos += 1;
    }
}

fn math_write_error(message: &str) -> IpcError {
    IpcError::new("DOCX_MATH_INPUT_UNSUPPORTED", message, true, false)
}

fn latex_parse_raw_arg(src: &str, pos: &mut usize) -> Result<String, IpcError> {
    let bytes = src.as_bytes();
    latex_skip_ws(bytes, pos);
    if *pos >= bytes.len() {
        return Err(math_write_error("公式命令缺少参数"));
    }
    if bytes[*pos] == b'{' {
        *pos += 1;
        let start = *pos;
        let mut depth = 1usize;
        while *pos < bytes.len() {
            if bytes[*pos] == b'{' {
                depth += 1;
            } else if bytes[*pos] == b'}' {
                depth -= 1;
                if depth == 0 {
                    let inner = &src[start..*pos];
                    *pos += 1;
                    return Ok(inner.to_string());
                }
            }
            *pos += 1;
        }
        return Err(math_write_error("公式的分组括号未闭合"));
    }
    let ch = src[*pos..].chars().next().unwrap_or(' ');
    *pos += ch.len_utf8();
    Ok(ch.to_string())
}

fn find_matching_right_delim(src: &str, start: usize) -> Option<(usize, usize)> {
    let mut depth = 1usize;
    let mut cursor = start;
    while cursor < src.len() {
        let rest = &src[cursor..];
        if rest.starts_with(r"\left") {
            let next_byte = rest.as_bytes().get(r"\left".len()).copied();
            if !next_byte.is_some_and(|b| b.is_ascii_alphabetic()) {
                depth += 1;
                cursor += r"\left".len();
                continue;
            }
        } else if rest.starts_with(r"\right") {
            let next_byte = rest.as_bytes().get(r"\right".len()).copied();
            if !next_byte.is_some_and(|b| b.is_ascii_alphabetic()) {
                depth -= 1;
                if depth == 0 {
                    return Some((cursor, cursor + r"\right".len()));
                }
                cursor += r"\right".len();
                continue;
            }
        }
        let ch = rest.chars().next()?;
        cursor += ch.len_utf8();
    }
    None
}

fn latex_parse_arg(src: &str, pos: &mut usize, depth: usize) -> Result<String, IpcError> {
    let bytes = src.as_bytes();
    latex_skip_ws(bytes, pos);
    if *pos >= bytes.len() {
        return Err(math_write_error("公式命令缺少参数"));
    }
    if bytes[*pos] == b'{' {
        *pos += 1;
        let start = *pos;
        let mut braces = 1usize;
        while *pos < bytes.len() {
            if bytes[*pos] == b'{' {
                braces += 1;
            } else if bytes[*pos] == b'}' {
                braces -= 1;
                if braces == 0 {
                    let inner = &src[start..*pos];
                    *pos += 1;
                    return latex_seq_to_omml(inner, depth + 1);
                }
            }
            *pos += 1;
        }
        return Err(math_write_error("公式的分组括号未闭合"));
    }
    // Single command token or char
    if bytes[*pos] == b'\\' {
        let start = *pos;
        *pos += 1;
        while *pos < bytes.len() && bytes[*pos].is_ascii_alphabetic() {
            *pos += 1;
        }
        if *pos == start + 1 && *pos < bytes.len() {
            *pos += src[*pos..].chars().next().unwrap().len_utf8();
        }
        return latex_seq_to_omml(&src[start..*pos], depth + 1);
    }
    let ch = src[*pos..].chars().next().unwrap_or(' ');
    *pos += ch.len_utf8();
    Ok(format!(
        "<m:r><m:t>{}</m:t></m:r>",
        escape_xml_text(&ch.to_string())
    ))
}

fn latex_parse_delimiter<'a>(src: &'a str, pos: &mut usize) -> Result<&'a str, IpcError> {
    latex_skip_ws(src.as_bytes(), pos);
    let start = *pos;
    let ch = src[start..]
        .chars()
        .next()
        .ok_or_else(|| math_write_error("公式缺少定界符"))?;
    *pos += ch.len_utf8();
    if "()[]|‖⟨⟩⌈⌉⌊⌋".contains(ch) {
        return Ok(&src[start..*pos]);
    }
    if ch == '\\' {
        let bytes = src.as_bytes();
        while *pos < bytes.len() && bytes[*pos].is_ascii_alphabetic() {
            *pos += 1;
        }
        if *pos == start + 1 && *pos < bytes.len() {
            *pos += src[*pos..].chars().next().unwrap().len_utf8();
        }
        match &src[start..*pos] {
            r"\{" | r"\lbrace" => return Ok("{"),
            r"\}" | r"\rbrace" => return Ok("}"),
            r"\langle" => return Ok("⟨"),
            r"\rangle" => return Ok("⟩"),
            r"\vert" | r"\lvert" | r"\rvert" => return Ok("|"),
            r"\|" | r"\Vert" | r"\lVert" | r"\rVert" => return Ok("‖"),
            _ => {}
        }
    }
    Err(math_write_error("DOCX 暂不支持写入该公式定界符"))
}

fn latex_symbol_text(cmd: &str) -> Option<&'static str> {
    match cmd {
        r"\alpha" => Some("α"),
        r"\beta" => Some("β"),
        r"\gamma" => Some("γ"),
        r"\delta" => Some("δ"),
        r"\epsilon" | r"\varepsilon" => Some("ε"),
        r"\theta" => Some("θ"),
        r"\lambda" => Some("λ"),
        r"\mu" => Some("μ"),
        r"\pi" => Some("π"),
        r"\sigma" => Some("σ"),
        r"\phi" | r"\varphi" => Some("φ"),
        r"\omega" => Some("ω"),
        r"\Delta" => Some("Δ"),
        r"\Omega" => Some("Ω"),
        r"\Sigma" => Some("Σ"),
        r"\times" => Some("×"),
        r"\div" => Some("÷"),
        r"\pm" => Some("±"),
        r"\le" | r"\leq" => Some("≤"),
        r"\ge" | r"\geq" => Some("≥"),
        r"\ne" | r"\neq" => Some("≠"),
        r"\approx" => Some("≈"),
        r"\infty" => Some("∞"),
        r"\to" | r"\rightarrow" => Some("→"),
        r"\cdot" => Some("·"),
        _ => None,
    }
}

fn latex_seq_to_omml(src: &str, depth: usize) -> Result<String, IpcError> {
    if depth > 64 {
        return Err(math_write_error("公式嵌套层数超出可保存范围"));
    }
    let bytes = src.as_bytes();
    let mut pos = 0usize;
    let mut atoms: Vec<String> = Vec::new();
    let mut text_buf = String::new();

    let flush_text = |buf: &mut String, out: &mut Vec<String>| {
        if !buf.is_empty() {
            out.push(format!("<m:r><m:t>{}</m:t></m:r>", escape_xml_text(buf)));
            buf.clear();
        }
    };

    while pos < bytes.len() {
        let ch = src[pos..].chars().next().unwrap();
        if ch.is_ascii_whitespace() {
            pos += ch.len_utf8();
            continue;
        }
        if ch == '{' {
            flush_text(&mut text_buf, &mut atoms);
            let inner_omml = latex_parse_arg(src, &mut pos, depth)?;
            atoms.push(inner_omml);
            continue;
        }
        if ch == '\\' {
            flush_text(&mut text_buf, &mut atoms);
            let cmd_start = pos;
            pos += 1;
            while pos < bytes.len() && bytes[pos].is_ascii_alphabetic() {
                pos += 1;
            }
            if pos == cmd_start + 1 && pos < bytes.len() {
                let next_c = src[pos..].chars().next().unwrap();
                pos += next_c.len_utf8();
            }
            let cmd = &src[cmd_start..pos];
            match cmd {
                r"\frac" | r"\dfrac" | r"\tfrac" => {
                    let num = latex_parse_arg(src, &mut pos, depth)?;
                    let den = latex_parse_arg(src, &mut pos, depth)?;
                    atoms.push(format!(
                        "<m:f><m:num>{num}</m:num><m:den>{den}</m:den></m:f>"
                    ));
                }
                r"\sqrt" => {
                    latex_skip_ws(bytes, &mut pos);
                    let mut deg = String::new();
                    if pos < bytes.len() && bytes[pos] == b'[' {
                        pos += 1;
                        let ds = pos;
                        while pos < bytes.len() && bytes[pos] != b']' {
                            pos += 1;
                        }
                        deg = latex_seq_to_omml(&src[ds..pos], depth + 1)?;
                        if pos < bytes.len() && bytes[pos] == b']' {
                            pos += 1;
                        }
                    }
                    let body = latex_parse_arg(src, &mut pos, depth)?;
                    let deg_xml = if deg.is_empty() {
                        r#"<m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>"#.to_string()
                    } else {
                        format!("<m:deg>{deg}</m:deg>")
                    };
                    atoms.push(format!("<m:rad>{deg_xml}<m:e>{body}</m:e></m:rad>"));
                }
                r"\sum" | r"\int" | r"\prod" | r"\bigcup" | r"\bigcap" => {
                    let nary_chr = match cmd {
                        r"\int" => "∫",
                        r"\prod" => "∏",
                        r"\bigcup" => "⋃",
                        r"\bigcap" => "⋂",
                        _ => "∑",
                    };
                    let mut sub = String::new();
                    let mut sup = String::new();
                    for _ in 0..2 {
                        latex_skip_ws(bytes, &mut pos);
                        if pos < bytes.len() && bytes[pos] == b'_' && sub.is_empty() {
                            pos += 1;
                            sub = latex_parse_arg(src, &mut pos, depth)?;
                        } else if pos < bytes.len() && bytes[pos] == b'^' && sup.is_empty() {
                            pos += 1;
                            sup = latex_parse_arg(src, &mut pos, depth)?;
                        }
                    }
                    atoms.push(format!(
                        r#"<m:nary><m:naryPr><m:chr m:val="{nary_chr}"/></m:naryPr><m:sub>{sub}</m:sub><m:sup>{sup}</m:sup><m:e/></m:nary>"#
                    ));
                }
                r"\hat" | r"\vec" | r"\bar" | r"\tilde" => {
                    let acc_chr = match cmd {
                        r"\vec" => "→",
                        r"\bar" => "¯",
                        r"\tilde" => "~",
                        _ => "^",
                    };
                    let body = latex_parse_arg(src, &mut pos, depth)?;
                    atoms.push(format!(
                        r#"<m:acc><m:accPr><m:chr m:val="{acc_chr}"/></m:accPr><m:e>{body}</m:e></m:acc>"#
                    ));
                }
                r"\overline" => {
                    let body = latex_parse_arg(src, &mut pos, depth)?;
                    atoms.push(format!("<m:bar><m:e>{body}</m:e></m:bar>"));
                }
                r"\left" => {
                    let beg = latex_parse_delimiter(src, &mut pos)?;
                    let inner_start = pos;
                    let (inner_end, after_right) = find_matching_right_delim(src, inner_start)
                        .ok_or_else(|| math_write_error("公式的左右定界符未配对"))?;
                    pos = after_right;
                    let end_chr = latex_parse_delimiter(src, &mut pos)?;
                    let inner_omml = latex_seq_to_omml(&src[inner_start..inner_end], depth + 1)?;
                    atoms.push(format!(
                        r#"<m:d><m:dPr><m:begChr m:val="{}"/><m:endChr m:val="{}"/></m:dPr><m:e>{inner_omml}</m:e></m:d>"#,
                        escape_xml_attr(&beg),
                        escape_xml_attr(&end_chr),
                    ));
                }
                r"\begin" => {
                    latex_skip_ws(bytes, &mut pos);
                    let env = if pos < bytes.len() && bytes[pos] == b'{' {
                        let start = pos + 1;
                        let end = src[start..].find('}').map_or(src.len(), |i| start + i);
                        pos = (end + 1).min(src.len());
                        &src[start..end]
                    } else {
                        "pmatrix"
                    };
                    if !matches!(env, "matrix" | "pmatrix" | "bmatrix" | "vmatrix") {
                        return Err(math_write_error(&format!(
                            "DOCX 暂不支持写入公式环境 {env}"
                        )));
                    }
                    let end_marker = format!(r"\end{{{env}}}");
                    let body_start = pos;
                    let body_end = src[body_start..]
                        .find(&end_marker)
                        .map(|r| {
                            pos = body_start + r + end_marker.len();
                            body_start + r
                        })
                        .ok_or_else(|| math_write_error("公式环境未闭合"))?;
                    let mut rows_xml = String::new();
                    for raw_row in src[body_start..body_end].split(r"\\") {
                        let mut cells_xml = String::new();
                        for raw_cell in raw_row.split('&') {
                            cells_xml.push_str(&format!(
                                "<m:e>{}</m:e>",
                                latex_seq_to_omml(raw_cell.trim(), depth + 1)?
                            ));
                        }
                        rows_xml.push_str(&format!("<m:mr>{cells_xml}</m:mr>"));
                    }
                    let mat_xml = format!("<m:m>{rows_xml}</m:m>");
                    let wrapped = match env {
                        "pmatrix" => format!(
                            r#"<m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e>{mat_xml}</m:e></m:d>"#
                        ),
                        "bmatrix" => format!(
                            r#"<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>{mat_xml}</m:e></m:d>"#
                        ),
                        "vmatrix" => format!(
                            r#"<m:d><m:dPr><m:begChr m:val="|"/><m:endChr m:val="|"/></m:dPr><m:e>{mat_xml}</m:e></m:d>"#
                        ),
                        _ => mat_xml,
                    };
                    atoms.push(wrapped);
                }
                r"\operatorname" => {
                    let op_name = latex_parse_raw_arg(src, &mut pos)?;
                    let esc = escape_xml_text(op_name.trim());
                    atoms.push(format!(
                        r#"<m:func><m:fName><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>{esc}</m:t></m:r></m:fName><m:e/></m:func>"#
                    ));
                }
                r"\text" | r"\mathrm" | r"\mathbf" => {
                    let raw = latex_parse_raw_arg(src, &mut pos)?;
                    let sty = if cmd == r"\mathbf" { "b" } else { "p" };
                    let space_attr = if raw.starts_with(char::is_whitespace)
                        || raw.ends_with(char::is_whitespace)
                    {
                        r#" xml:space="preserve""#
                    } else {
                        ""
                    };
                    atoms.push(format!(
                        r#"<m:r><m:rPr><m:sty m:val="{sty}"/></m:rPr><m:t{space_attr}>{}</m:t></m:r>"#,
                        escape_xml_text(&raw)
                    ));
                }
                _ => {
                    if let Some(sym) = latex_symbol_text(cmd) {
                        text_buf.push_str(sym);
                    } else {
                        return Err(math_write_error(&format!(
                            "DOCX 暂不支持写入公式命令 {cmd}"
                        )));
                    }
                }
            }
            continue;
        }
        if ch == '}' {
            return Err(math_write_error("公式含多余的右分组括号"));
        }
        if ch == '^' || ch == '_' {
            if !text_buf.is_empty() {
                if text_buf.chars().count() > 1 {
                    let last = text_buf.pop().unwrap();
                    flush_text(&mut text_buf, &mut atoms);
                    atoms.push(format!(
                        "<m:r><m:t>{}</m:t></m:r>",
                        escape_xml_text(&last.to_string())
                    ));
                } else {
                    flush_text(&mut text_buf, &mut atoms);
                }
            }
            let base = atoms.pop().unwrap_or_default();
            let mut sub_opt: Option<String> = None;
            let mut sup_opt: Option<String> = None;
            while pos < bytes.len() {
                latex_skip_ws(bytes, &mut pos);
                if pos < bytes.len() && bytes[pos] == b'^' && sup_opt.is_none() {
                    pos += 1;
                    sup_opt = Some(latex_parse_arg(src, &mut pos, depth)?);
                } else if pos < bytes.len() && bytes[pos] == b'_' && sub_opt.is_none() {
                    pos += 1;
                    sub_opt = Some(latex_parse_arg(src, &mut pos, depth)?);
                } else {
                    break;
                }
            }
            match (sub_opt, sup_opt) {
                (Some(sub), Some(sup)) => atoms.push(format!(
                    "<m:sSubSup><m:e>{base}</m:e><m:sub>{sub}</m:sub><m:sup>{sup}</m:sup></m:sSubSup>"
                )),
                (Some(sub), None) => atoms.push(format!(
                    "<m:sSub><m:e>{base}</m:e><m:sub>{sub}</m:sub></m:sSub>"
                )),
                (None, Some(sup)) => atoms.push(format!(
                    "<m:sSup><m:e>{base}</m:e><m:sup>{sup}</m:sup></m:sSup>"
                )),
                (None, None) => {}
            }
            continue;
        }
        text_buf.push(ch);
        pos += ch.len_utf8();
    }
    flush_text(&mut text_buf, &mut atoms);
    Ok(atoms.join(""))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-008
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=latexExpressionAndDisplayMode | out=ommlXml | consumer=generate_run_ooxml
 */
pub(super) fn latex_to_omml(latex: &str, display: bool) -> Result<String, IpcError> {
    let trimmed = latex.trim();
    let inner = latex_seq_to_omml(trimmed, 0)?;
    let omath = if inner.is_empty() {
        format!(
            "<m:oMath><m:r><m:t>{}</m:t></m:r></m:oMath>",
            escape_xml_text(trimmed)
        )
    } else {
        format!("<m:oMath>{inner}</m:oMath>")
    };
    if display {
        Ok(format!("<m:oMathPara>{omath}</m:oMathPara>"))
    } else {
        Ok(omath)
    }
}
