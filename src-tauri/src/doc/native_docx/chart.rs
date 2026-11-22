//! Binder 单系列柱状图。仅识别本生成器拥有的独立图表部件。
use super::package::PackageBuilderState;
use super::styles::{DocxPackageContext, DocxRelationship};
use super::xml::{escape_xml_attr, escape_xml_text, xml_attr};
use super::{convert_fail, IpcError};
use serde::{Deserialize, Serialize};

const NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Column {
    pub label: String,
    pub value: String,
}

pub(super) type Columns = Vec<Column>;

fn valid(rows: &[Column]) -> bool {
    (1..=100).contains(&rows.len())
        && rows.iter().all(|r| {
            !r.label.trim().is_empty()
                && r.label.len() <= 512
                && !r.label.chars().any(char::is_control)
                && r.value.len() <= 64
                && r.value.parse::<f64>().is_ok_and(f64::is_finite)
        })
}

fn chart_part(rows: &[Column]) -> String {
    let points = |labels: bool| {
        let mut out = format!(r#"<c:ptCount val="{}"/>"#, rows.len());
        for (i, row) in rows.iter().enumerate() {
            let text = escape_xml_text(if labels { &row.label } else { &row.value });
            out.push_str(&format!(r#"<c:pt idx="{i}"><c:v>{text}</c:v></c:pt>"#));
        }
        out
    };
    let cats = points(true);
    let vals = points(false);
    format!(
        r#"<c:chartSpace xmlns:c="{NS}"><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:cat><c:strLit>{cats}</c:strLit></c:cat><c:val><c:numLit><c:formatCode>General</c:formatCode>{vals}</c:numLit></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>"#
    )
}

fn drawing(id: u32, rel: &str, rows: &[Column]) -> String {
    let data = escape_xml_attr(&serde_json::to_string(rows).expect("serializable columns"));
    format!(
        r#"<w:p><w:r><w:drawing><wp:inline xmlns:wp="{wp}"><wp:extent cx="4572000" cy="2743200"/><wp:docPr id="{id}" name="Binder Column Chart" descr="{data}"/><a:graphic xmlns:a="{a}"><a:graphicData uri="{NS}"><c:chart xmlns:c="{NS}" xmlns:r="{r}" r:id="{rel}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#,
        wp = super::NS_WP,
        a = super::NS_A,
        r = super::NS_R
    )
}

fn metadata(xml: &str) -> Option<(u32, String, Columns)> {
    let tag = xml.split("<wp:docPr ").nth(1)?.split('>').next()?;
    if xml_attr(tag, "name")?.as_str() != "Binder Column Chart" {
        return None;
    }
    let id = xml_attr(tag, "id")?.parse().ok()?;
    let rows: Columns = serde_json::from_str(&xml_attr(tag, "descr")?).ok()?;
    let rel = xml_attr(xml.split("<c:chart ").nth(1)?.split('>').next()?, "r:id")?;
    (valid(&rows) && xml == drawing(id, &rel, &rows)).then_some((id, rel, rows))
}

// Only an exclusive document relationship may be edited in place. A workbook
// relationship on the chart itself also places the part outside this format.
pub(super) fn editable_parts(
    document: &str,
    rels: &std::collections::BTreeMap<String, DocxRelationship>,
    other_rels: &[(String, String)],
    parts: &std::collections::BTreeMap<String, String>,
) -> std::collections::BTreeMap<String, String> {
    use std::collections::BTreeMap;
    let mut owned = BTreeMap::new();
    if !parts
        .keys()
        .any(|p| p.starts_with("word/charts/binder-column-"))
    {
        return owned;
    }
    let mut counts = BTreeMap::<String, usize>::new();
    let mut reader = quick_xml::Reader::from_str(document);
    loop {
        use quick_xml::events::Event;
        match reader.read_event() {
            Ok(Event::Start(tag) | Event::Empty(tag)) => {
                for attr in tag.attributes() {
                    let Ok(attr) = attr else { return owned };
                    if attr.key.local_name().as_ref() == b"id" {
                        let Ok(id) = attr.unescape_value() else {
                            return owned;
                        };
                        *counts.entry(id.into_owned()).or_default() += 1;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return owned,
            _ => {}
        }
    }
    for (rid, rel) in rels {
        if !rel.target.starts_with("charts/binder-column-") || counts.get(rid) != Some(&1) {
            continue;
        }
        let Some(name) = rel.target.strip_prefix("charts/") else {
            continue;
        };
        if rels
            .values()
            .filter(|r| r.target.rsplit('/').next() == Some(name))
            .count()
            > 1
            || other_rels.iter().any(|(part, xml)| {
                part == &format!("word/charts/_rels/{name}.rels") || xml.contains(name)
            })
        {
            continue;
        }
        if let Some(xml) = parts.get(&format!("word/{}", rel.target)) {
            owned.insert(rel.target.clone(), xml.clone());
        }
    }
    owned
}

pub(super) fn read(xml: &str, ctx: &DocxPackageContext) -> Option<Columns> {
    let (_, id, rows) = metadata(xml)?;
    let rel = ctx.relationships.get(&id)?;
    (rel.rel_type == REL
        && rel.target_mode.is_none()
        && ctx.chart_parts.get(&rel.target)? == &chart_part(&rows))
        .then_some(rows)
}

pub(super) fn write(
    rows: &[Column],
    original: Option<&str>,
    state: &mut PackageBuilderState,
) -> Result<String, IpcError> {
    if !valid(rows) {
        return Err(convert_fail("柱状图需要 1–100 个有效分类和有限数值"));
    }
    let (id, rel, target) = if let Some(xml) = original {
        let (id, rid, old) = metadata(xml).ok_or_else(|| convert_fail("来源图表受保护"))?;
        let rel = state
            .relationships
            .get(&rid)
            .ok_or_else(|| convert_fail("缺少图表关系"))?;
        if rel.rel_type != REL
            || rel.target_mode.is_some()
            || state.chart_parts.get(&rel.target) != Some(&chart_part(&old))
        {
            return Err(convert_fail("来源图表部件受保护"));
        }
        (id, rid, rel.target.clone())
    } else {
        let id = state.alloc_doc_pr_id();
        let rid = state.alloc_rel_id();
        let target = format!("charts/binder-column-{}.xml", uuid::Uuid::new_v4());
        state.relationships.insert(
            rid.clone(),
            DocxRelationship {
                id: rid.clone(),
                rel_type: REL.into(),
                target: target.clone(),
                target_mode: None,
            },
        );
        (id, rid, target)
    };
    state
        .chart_updates
        .insert(format!("word/{target}"), chart_part(rows).into_bytes());
    Ok(drawing(id, &rel, rows))
}
