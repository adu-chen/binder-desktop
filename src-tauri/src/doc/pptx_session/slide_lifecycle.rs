//! PPTX session submodule: slide_lifecycle (mechanical extraction from the 8k-line monolith).
use super::*;

pub(crate) fn next_slide_number(package: &Package) -> usize {
    let mut max_n = 0usize;
    for name in package.all_part_names() {
        if let Some(rest) = name.strip_prefix("ppt/slides/slide") {
            if let Some(num_s) = rest.strip_suffix(".xml") {
                if let Ok(n) = num_s.parse::<usize>() {
                    max_n = max_n.max(n);
                }
            }
        }
    }
    max_n + 1
}

pub(crate) fn next_rel_id(rels_root: &Node) -> String {
    let mut max_n = 0usize;
    for r in rels_root.path(&["rel:Relationship"]) {
        if let Ok(id) = r.attr("Id") {
            if let Some(num_s) = id.strip_prefix("rId") {
                if let Ok(n) = num_s.parse::<usize>() {
                    max_n = max_n.max(n);
                }
            }
        }
    }
    format!("rId{}", max_n + 1)
}

pub(crate) fn next_sld_id(pres_root: &Node) -> u32 {
    let mut max_id = 255u32;
    for s in pres_root.path(&["p:sldIdLst", "p:sldId"]) {
        if let Ok(id) = s.attr("id").and_then(|v| Ok(v.parse::<u32>().unwrap_or(0))) {
            max_id = max_id.max(id);
        }
    }
    max_id + 1
}

pub(crate) fn register_slide_in_package(
    package: &mut Package,
    new_slide_part: &str,
    insert_after_slide_part: Option<&str>,
) -> Result<()> {
    let main = package.office_part()?;
    let pres_rels_path = rels_path_for(&main)?;
    let pres_rels_xml = package.read(&pres_rels_path)?;
    let pres_rels_root = parse(&pres_rels_xml)?;
    let new_rid = next_rel_id(&pres_rels_root);
    let rel_target = new_slide_part
        .strip_prefix("ppt/")
        .unwrap_or(new_slide_part);
    let new_rel_xml = format!(
        "<Relationship Id=\"{new_rid}\" Type=\"{OFFICE_RELS}/slide\" Target=\"{rel_target}\"/>"
    );
    let mut out_rels = pres_rels_xml.to_vec();
    let rels_end = pres_rels_root.inner_span.end;
    out_rels.splice(rels_end..rels_end, new_rel_xml.into_bytes());
    package.set(pres_rels_path, out_rels)?;

    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let new_sid = next_sld_id(&pres_root);
    let new_sld_tag = format!("<p:sldId id=\"{new_sid}\" r:id=\"{new_rid}\"/>");
    let sld_id_lst = one(pres_root.path(&["p:sldIdLst"]))?;
    let insert_pos = if let Some(after_part) = insert_after_slide_part {
        let mut pos = sld_id_lst.inner_span.end;
        for sld_node in sld_id_lst.path(&["p:sldId"]) {
            if let Ok(rid) = sld_node.attr("r:id") {
                if let Ok(p) = target(package, &main, rid, "slide") {
                    if p == after_part {
                        pos = sld_node.outer_span.end;
                        break;
                    }
                }
            }
        }
        pos
    } else {
        sld_id_lst.inner_span.end
    };
    let mut out_pres = pres_xml.to_vec();
    out_pres.splice(insert_pos..insert_pos, new_sld_tag.into_bytes());
    package.set(main, out_pres)?;

    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let part_name = format!("/{new_slide_part}");
    let already = ct_root
        .path(&["ct:Override"])
        .iter()
        .any(|o| o.attr("PartName").ok() == Some(part_name.as_str()));
    if !already {
        let override_tag = format!(
            "<Override PartName=\"{part_name}\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>"
        );
        let mut out_ct = ct_xml.to_vec();
        let ct_end = ct_root.inner_span.end;
        out_ct.splice(ct_end..ct_end, override_tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out_ct)?;
    }
    Ok(())
}

pub(crate) fn op_add_slide(package: &mut Package, insert_after: Option<&str>) -> Result<String> {
    let ref_slide = match insert_after {
        Some(p) => p.to_owned(),
        None => slide(package, 0)?,
    };
    let ref_rels_path = rels_path_for(&ref_slide)?;
    let layout_rel = if package.has_part(&ref_rels_path) {
        let r_root = parse(&package.read(&ref_rels_path)?)?;
        r_root
            .path(&["rel:Relationship"])
            .into_iter()
            .find(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/slideLayout")))
            .and_then(|r| r.attr("Target").ok())
            .map(ToOwned::to_owned)
    } else {
        None
    }
    .unwrap_or_else(|| "../slideLayouts/slideLayout1.xml".to_owned());

    let n = next_slide_number(package);
    let new_part = format!("ppt/slides/slide{n}.xml");
    let new_rels = format!("ppt/slides/_rels/slide{n}.xml.rels");
    let blank_slide_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#;
    let slide_rels_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/slideLayout" Target="{layout_rel}"/></Relationships>"#
    );
    package.set(new_part.clone(), blank_slide_xml.as_bytes().to_vec())?;
    package.set(new_rels, slide_rels_xml.into_bytes())?;
    register_slide_in_package(package, &new_part, insert_after)?;
    Ok(new_part)
}

pub(crate) fn op_duplicate_slide(package: &mut Package, source_slide_part: &str) -> Result<String> {
    let src_xml = package.read(source_slide_part)?.to_vec();
    let src_rels_path = rels_path_for(source_slide_part)?;
    let n = next_slide_number(package);
    let new_part = format!("ppt/slides/slide{n}.xml");
    let new_rels = format!("ppt/slides/_rels/slide{n}.xml.rels");
    package.set(new_part.clone(), src_xml)?;

    // Never blind-copy the source `.rels`: the duplicate must own its notes slide and chart data,
    // otherwise editing the copy mutates the original page (B3).
    let mut rebuilt = rels_header();
    let mut used_ids: BTreeSet<String> = BTreeSet::new();
    let mut notes_src: Option<String> = None;
    let mut notes_type: Option<String> = None;
    if package.has_part(&src_rels_path) {
        let rels_root = parse(&package.read(&src_rels_path)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            used_ids.insert(id.to_owned());
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            let Ok(resolved) = resolve_rel_target(source_slide_part, tgt) else {
                continue;
            };
            if ty.ends_with("/notesSlide") {
                notes_src = Some(resolved);
                notes_type = Some(ty.to_owned());
                continue;
            }
            if ty.ends_with("/chart") && package.has_part(&resolved) {
                let dst_chart = duplicate_chart_part(package, &resolved)?;
                let target = relative_target_between(&new_part, &dst_chart);
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                ));
                continue;
            }
            // Layout / master / media / hyperlinks are read-only through the op surface and can
            // stay shared; keep the original rId so slide XML references stay valid.
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    if let (Some(notes), Some(notes_ty)) = (notes_src, notes_type) {
        if let Some(dst_notes) = duplicate_notes_slide(package, &notes, &new_part)? {
            let rid = next_rel_id_after(&used_ids);
            let target = relative_target_between(&new_part, &dst_notes);
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{rid}\" Type=\"{notes_ty}\" Target=\"{target}\"/>"
            ));
        }
    }
    rebuilt.push_str("</Relationships>");
    package.set(new_rels, rebuilt.into_bytes())?;
    register_slide_in_package(package, &new_part, Some(source_slide_part))?;
    Ok(new_part)
}

pub(crate) fn op_delete_slide(package: &mut Package, slide_part: &str) -> Result<()> {
    let main = package.office_part()?;
    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let sld_nodes = pres_root.path(&["p:sldIdLst", "p:sldId"]);
    if sld_nodes.len() <= 1 {
        return Err("cannot delete the last remaining slide".into());
    }
    let mut target_span = None;
    let mut target_rid: Option<String> = None;
    for node in sld_nodes {
        let rid = node.attr("r:id")?;
        if target(package, &main, rid, "slide")? == slide_part {
            target_span = Some(node.outer_span.clone());
            target_rid = Some(rid.to_owned());
            break;
        }
    }
    let span = target_span.ok_or("slide not found in presentation")?;
    let notes_part = find_internal_rel(package, slide_part, "/notesSlide").map(|(_, part)| part);
    // Collect GC candidates reachable from the deleted slide before its rels disappear.
    let mut gc_candidates: Vec<String> = Vec::new();
    let slide_rels = rels_path_for(slide_part)?;
    if package.has_part(&slide_rels) {
        let rels_root = parse(&package.read(&slide_rels)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                continue;
            }
            let (Ok(ty), Ok(tgt)) = (rel.attr("Type"), rel.attr("Target")) else {
                continue;
            };
            let Ok(resolved) = resolve_rel_target(slide_part, tgt) else {
                continue;
            };
            let candidate = resolved.starts_with("ppt/media/")
                || resolved.starts_with("ppt/charts/")
                || resolved.starts_with("ppt/embeddings/");
            if !candidate {
                continue;
            }
            gc_candidates.push(resolved.clone());
            if ty.ends_with("/chart") && package.has_part(&resolved) {
                if let Ok(chart_rels) = rels_path_for(&resolved) {
                    if package.has_part(&chart_rels) {
                        if let Ok(chart_root) = parse(&package.read(&chart_rels)?) {
                            for child in chart_root.path(&["rel:Relationship"]) {
                                if child
                                    .attrs
                                    .get("TargetMode")
                                    .is_some_and(|mode| mode != "Internal")
                                {
                                    continue;
                                }
                                if let Ok(child_target) = child.attr("Target") {
                                    if let Ok(child_part) =
                                        resolve_rel_target(&resolved, child_target)
                                    {
                                        gc_candidates.push(child_part);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    let mut out_pres = pres_xml.to_vec();
    out_pres.splice(span, std::iter::empty());
    package.set(main.clone(), out_pres)?;
    package.remove_part(slide_part);
    let rels_p = rels_path_for(slide_part)?;
    if package.has_part(&rels_p) {
        package.remove_part(&rels_p);
    }
    // Drop the presentation relationship that pointed at the removed slide, otherwise the
    // package keeps a dangling internal target (B2).
    if let Some(rid) = target_rid.as_deref() {
        remove_relationship(package, &main, rid)?;
    }
    // Remove the notes slide only when this slide was its sole owner.
    if let Some(notes) = notes_part {
        if !part_referenced_by_rels(package, &notes) {
            package.remove_part(&notes);
            let notes_rels = rels_path_for(&notes)?;
            if package.has_part(&notes_rels) {
                package.remove_part(&notes_rels);
            }
            remove_content_type_override(package, &notes)?;
        }
    }
    // Reclaim media/chart/embedding parts that only the deleted slide referenced.
    for candidate in gc_candidates {
        if !package.has_part(&candidate) || part_referenced_by_rels(package, &candidate) {
            continue;
        }
        package.remove_part(&candidate);
        if let Ok(rels) = rels_path_for(&candidate) {
            if package.has_part(&rels) {
                package.remove_part(&rels);
            }
        }
        if candidate.ends_with(".xml") {
            remove_content_type_override(package, &candidate)?;
        }
    }
    Ok(())
}

pub(crate) fn op_reorder_slides(package: &mut Package, ordered_parts: &[String]) -> Result<()> {
    let main = package.office_part()?;
    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let sld_id_lst = one(pres_root.path(&["p:sldIdLst"]))?;
    let sld_nodes = sld_id_lst.path(&["p:sldId"]);
    if sld_nodes.len() != ordered_parts.len() {
        return Err("ordered slide count mismatch".into());
    }
    let mut by_part: BTreeMap<String, String> = BTreeMap::new();
    for node in sld_nodes {
        let rid = node.attr("r:id")?;
        let p = target(package, &main, rid, "slide")?;
        let raw = std::str::from_utf8(&pres_xml[node.outer_span.clone()])?.to_owned();
        by_part.insert(p, raw);
    }
    let mut rebuilt = String::new();
    let mut seen = BTreeSet::new();
    for part in ordered_parts {
        if !seen.insert(part) {
            return Err("duplicate slide in reorder list".into());
        }
        let raw = by_part.get(part).ok_or("unknown slide in reorder list")?;
        rebuilt.push_str(raw);
    }
    let mut out = pres_xml.to_vec();
    out.splice(sld_id_lst.inner_span.clone(), rebuilt.into_bytes());
    package.set(main, out)
}

pub(crate) fn op_set_slide_notes(package: &mut Package, slide_part: &str, text: &str) -> Result<()> {
    validate_xml_text(text)?;
    let rel_path = rels_path_for(slide_part)?;
    if !package.has_part(&rel_path) {
        return Err("slide has no relationship part".into());
    }
    let notes_path = find_internal_rel(package, slide_part, "/notesSlide").map(|(_, part)| part);
    match notes_path {
        // No notes slide yet: build one (plus notes master when the package has none) so the
        // op is create-or-update instead of "only existing notes can be edited" (C1).
        None => create_notes_slide(package, slide_part, text).map(|_| ()),
        Some(notes_part) => write_notes_text(package, &notes_part, text),
    }
}

pub(crate) const NOTES_SLIDE_CT: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
pub(crate) const NOTES_MASTER_CT: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";

pub(crate) fn notes_master_xml() -> String {
    format!(
        r#"{}<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    )
}

pub(crate) fn notes_slide_xml(text: &str) -> String {
    let escaped = quick_xml::escape::escape(text);
    format!(
        r#"{}<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="备注占位符 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN"/><a:t>{escaped}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    )
}

pub(crate) fn ensure_presentation_rel(package: &mut Package, part: &str, kind: &str) -> Result<()> {
    let main = package.office_part()?;
    let rels_path = rels_path_for(&main)?;
    if !package.has_part(&rels_path) {
        return Ok(());
    }
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let already = rels_root.path(&["rel:Relationship"]).into_iter().any(|rel| {
        rel.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/{kind}"))
    });
    if already {
        return Ok(());
    }
    let target = relative_target_between(&main, part);
    let rid = next_rel_id(&rels_root);
    let tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/{kind}\" Target=\"{target}\"/>"
    );
    let mut out = rels_xml.to_vec();
    out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
    package.set(rels_path, out)
}

pub(crate) fn ensure_notes_master(package: &mut Package) -> Result<Option<String>> {
    if let Some(existing) = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/notesMasters/") && n.ends_with(".xml"))
    {
        ensure_presentation_rel(package, &existing, "notesMaster")?;
        return Ok(Some(existing));
    }
    let part = "ppt/notesMasters/notesMaster1.xml";
    package.set(part.to_owned(), notes_master_xml().into_bytes())?;
    ensure_content_type_override(package, part, NOTES_MASTER_CT)?;
    ensure_presentation_rel(package, part, "notesMaster")?;
    Ok(Some(part.to_owned()))
}

pub(crate) fn create_notes_slide(package: &mut Package, slide_part: &str, text: &str) -> Result<String> {
    let master = ensure_notes_master(package)?;
    let notes_part = next_numbered_part(package, "ppt/notesSlides/notesSlide", "xml");
    package.set(notes_part.clone(), notes_slide_xml(text).into_bytes())?;
    ensure_content_type_override(package, &notes_part, NOTES_SLIDE_CT)?;

    if let Some(master) = master {
        let target = relative_target_between(&notes_part, &master);
        let slide_target = relative_target_between(&notes_part, slide_part);
        let rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/notesMaster" Target="{target}"/><Relationship Id="rId2" Type="{OFFICE_RELS}/slide" Target="{slide_target}"/></Relationships>"#,
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        );
        package.set(rels_path_for(&notes_part)?, rels.into_bytes())?;
    }

    let slide_rels = rels_path_for(slide_part)?;
    let rels_xml = package.read(&slide_rels)?;
    let rels_root = parse(&rels_xml)?;
    let rid = next_rel_id(&rels_root);
    let target = relative_target_between(slide_part, &notes_part);
    let tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/notesSlide\" Target=\"{target}\"/>"
    );
    let mut out = rels_xml.to_vec();
    out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
    package.set(slide_rels, out)?;
    Ok(notes_part)
}

pub(crate) fn write_notes_text(package: &mut Package, notes_path: &str, text: &str) -> Result<()> {
    validate_xml_text(text)?;
    let notes_xml = package.read(notes_path)?;
    let notes_root = parse(&notes_xml)?;
    let body_sp = one(
        notes_root
            .path(&["p:cSld", "p:spTree", "p:sp"])
            .into_iter()
            .filter(|sp| {
                sp.path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                    .iter()
                    .any(|ph| ph.attr("type").ok() == Some("body"))
            })
            .collect(),
    )?;
    let tx_body = one(body_sp.path(&["p:txBody"]))?;
    let escaped = quick_xml::escape::escape(text);
    let replacement = format!(
        "<a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p>"
    );
    let mut out = notes_xml.to_vec();
    out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
    package.set(notes_path.to_owned(), out)
}

pub(crate) fn copy_embedded_workbook(package: &mut Package, src_book: &str) -> Result<String> {
    let ext = src_book
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_owned());
    let dst_book = next_numbered_part(package, "ppt/embeddings/embedded", &ext);
    let bytes = package.read(src_book)?.to_vec();
    package.set(dst_book.clone(), bytes)?;
    if ext == "xlsx" {
        ensure_content_type_default(
            package,
            "xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )?;
    }
    Ok(dst_book)
}

/// Deep-copy a chart part (and its embedded workbook) so a duplicated slide owns its own data.
pub(crate) fn duplicate_chart_part(package: &mut Package, src_chart: &str) -> Result<String> {
    let chart_xml = package.read(src_chart)?.to_vec();
    let dst_chart = next_numbered_part(package, "ppt/charts/chart", "xml");
    package.set(dst_chart.clone(), chart_xml)?;
    ensure_content_type_override(
        package,
        &dst_chart,
        "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
    )?;
    let src_rels = rels_path_for(src_chart)?;
    let mut rebuilt = rels_header();
    if package.has_part(&src_rels) {
        let rels_root = parse(&package.read(&src_rels)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/package") {
                if let Ok(resolved) = resolve_rel_target(src_chart, tgt) {
                    if package.has_part(&resolved) {
                        let dst_book = copy_embedded_workbook(package, &resolved)?;
                        let target = relative_target_between(&dst_chart, &dst_book);
                        rebuilt.push_str(&format!(
                            "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                        ));
                        continue;
                    }
                }
            }
            // Colors/style and other read-only companions stay shared.
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    package.set(rels_path_for(&dst_chart)?, rebuilt.into_bytes())?;
    Ok(dst_chart)
}

/// Copy a notes slide so the duplicate owns independent notes text. Returns `None` when the
/// destination package has no notes master (a notes slide would then be invalid).
pub(crate) fn duplicate_notes_slide(
    package: &mut Package,
    src_notes: &str,
    new_slide_part: &str,
) -> Result<Option<String>> {
    let Some(dst_master) = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/notesMasters/") && n.ends_with(".xml"))
    else {
        return Ok(None);
    };
    if !package.has_part(src_notes) {
        return Ok(None);
    }
    let notes_xml = package.read(src_notes)?.to_vec();
    let dst_notes = next_numbered_part(package, "ppt/notesSlides/notesSlide", "xml");
    package.set(dst_notes.clone(), notes_xml)?;
    ensure_content_type_override(
        package,
        &dst_notes,
        "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
    )?;
    let src_rels = rels_path_for(src_notes)?;
    let mut rebuilt = rels_header();
    let mut reused_ids: BTreeSet<String> = BTreeSet::new();
    let mut has_slide_backrel = false;
    if package.has_part(&src_rels) {
        let rels_root = parse(&package.read(&src_rels)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            reused_ids.insert(id.to_owned());
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/notesMaster") {
                let target = relative_target_between(&dst_notes, &dst_master);
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                ));
                continue;
            }
            // The copied notes slide must point back at the *new* slide, not the source slide.
            if ty.ends_with("/slide") {
                let target = relative_target_between(&dst_notes, new_slide_part);
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                ));
                has_slide_backrel = true;
                continue;
            }
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    if !has_slide_backrel {
        let id = next_rel_id_after(&reused_ids);
        let target = relative_target_between(&dst_notes, new_slide_part);
        rebuilt.push_str(&format!(
            "<Relationship Id=\"{id}\" Type=\"{OFFICE_RELS}/slide\" Target=\"{target}\"/>"
        ));
    }
    rebuilt.push_str("</Relationships>");
    package.set(rels_path_for(&dst_notes)?, rebuilt.into_bytes())?;
    Ok(Some(dst_notes))
}

pub(crate) fn relative_target_between(from_part: &str, to_part: &str) -> String {
    let from_dirs: Vec<&str> = from_part
        .rsplit_once('/')
        .map(|(d, _)| d.split('/').filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let to_segs: Vec<&str> = to_part.split('/').filter(|s| !s.is_empty()).collect();
    let mut common = 0usize;
    while common < from_dirs.len() && common + 1 < to_segs.len() && from_dirs[common] == to_segs[common]
    {
        common += 1;
    }
    let mut out = Vec::new();
    for _ in common..from_dirs.len() {
        out.push("..");
    }
    for seg in &to_segs[common..] {
        out.push(seg);
    }
    out.join("/")
}

pub(crate) fn copy_part_closure(
    src_pkg: &Package,
    dst_pkg: &mut Package,
    src_part: &str,
    rel_type: &str,
    copied: &mut BTreeMap<String, String>,
) -> Result<String> {
    if let Some(existing) = copied.get(src_part) {
        return Ok(existing.clone());
    }
    let ext = src_part
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_owned());
    let dst_part = if rel_type.ends_with("/image") || src_part.starts_with("ppt/media/") {
        let m = next_media_number(dst_pkg);
        let p = format!("ppt/media/image{m}.{ext}");
        let ct = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            _ => "application/octet-stream",
        };
        ensure_content_type_default(dst_pkg, &ext, ct)?;
        p
    } else if rel_type.ends_with("/chart") || src_part.starts_with("ppt/charts/") {
        let p = next_numbered_part(dst_pkg, "ppt/charts/chart", "xml");
        ensure_content_type_override(
            dst_pkg,
            &p,
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        )?;
        p
    } else if src_part.starts_with("ppt/embeddings/") || ext == "xlsx" {
        let p = next_numbered_part(dst_pkg, "ppt/embeddings/embedded", &ext);
        if ext == "xlsx" {
            ensure_content_type_default(
                dst_pkg,
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )?;
        }
        p
    } else {
        next_numbered_part(dst_pkg, "ppt/imported/part", &ext)
    };

    let bytes = src_pkg.read(src_part)?.to_vec();
    dst_pkg.set(dst_part.clone(), bytes)?;
    copied.insert(src_part.to_owned(), dst_part.clone());

    let src_rels = rels_path_for(src_part)?;
    if src_pkg.has_part(&src_rels) {
        let rels_xml = src_pkg.read(&src_rels)?;
        let rels_root = parse(&rels_xml)?;
        let mut rebuilt = String::from(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        );
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            let is_ext = rel.attr("TargetMode").ok() == Some("External");
            if is_ext {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if let Ok(resolved) = resolve_rel_target(src_part, tgt) {
                if src_pkg.has_part(&resolved) {
                    let child_dst = copy_part_closure(src_pkg, dst_pkg, &resolved, ty, copied)?;
                    let rel_tgt = relative_target_between(&dst_part, &child_dst);
                    rebuilt.push_str(&format!(
                        "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{rel_tgt}\"/>"
                    ));
                }
            }
        }
        rebuilt.push_str("</Relationships>");
        let dst_rels = rels_path_for(&dst_part)?;
        dst_pkg.set(dst_rels, rebuilt.into_bytes())?;
    }
    Ok(dst_part)
}

pub(crate) fn op_import_slide_from_bytes(
    package: &mut Package,
    source_pptx_bytes: &[u8],
    source_slide_index: usize,
    insert_after: Option<&str>,
) -> Result<String> {
    let src_pkg = Package::open(Arc::from(source_pptx_bytes.to_vec()))?;
    let src_slide_part = slide(&src_pkg, source_slide_index)?;
    let src_slide_xml = src_pkg.read(&src_slide_part)?.to_vec();

    // Determine a valid slideLayout target in the destination package.
    let dst_ref_slide = match insert_after {
        Some(p) => p.to_owned(),
        None => slide(package, 0)?,
    };
    let dst_ref_rels = rels_path_for(&dst_ref_slide)?;
    let dst_layout_rel = if package.has_part(&dst_ref_rels) {
        let r_root = parse(&package.read(&dst_ref_rels)?)?;
        r_root
            .path(&["rel:Relationship"])
            .into_iter()
            .find(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/slideLayout")))
            .and_then(|r| r.attr("Target").ok())
            .map(ToOwned::to_owned)
    } else {
        None
    }
    .unwrap_or_else(|| "../slideLayouts/slideLayout1.xml".to_owned());

    let n = next_slide_number(package);
    let dst_slide_part = format!("ppt/slides/slide{n}.xml");
    let dst_rels_path = format!("ppt/slides/_rels/slide{n}.xml.rels");
    package.set(dst_slide_part.clone(), src_slide_xml)?;

    let mut copied = BTreeMap::new();
    let mut rebuilt_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    let mut has_layout = false;
    let src_rels_path = rels_path_for(&src_slide_part)?;
    if src_pkg.has_part(&src_rels_path) {
        let rels_xml = src_pkg.read(&src_rels_path)?;
        let rels_root = parse(&rels_xml)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            let is_ext = rel.attr("TargetMode").ok() == Some("External");
            if is_ext {
                rebuilt_rels.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/slideLayout") {
                has_layout = true;
                rebuilt_rels.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{dst_layout_rel}\"/>"
                ));
                continue;
            }
            // Skip notesSlide during cross-deck import to avoid dangling notesMaster refs
            if ty.ends_with("/notesSlide") {
                continue;
            }
            if let Ok(resolved) = resolve_rel_target(&src_slide_part, tgt) {
                if src_pkg.has_part(&resolved) {
                    let dst_child =
                        copy_part_closure(&src_pkg, package, &resolved, ty, &mut copied)?;
                    let rel_tgt = relative_target_between(&dst_slide_part, &dst_child);
                    rebuilt_rels.push_str(&format!(
                        "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{rel_tgt}\"/>"
                    ));
                }
            }
        }
    }
    if !has_layout {
        let used: BTreeSet<String> = parse(&rebuilt_rels.as_bytes().to_vec())
            .map(|root| {
                root.path(&["rel:Relationship"])
                    .into_iter()
                    .filter_map(|rel| rel.attr("Id").ok().map(ToOwned::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let layout_rid = next_rel_id_after(&used);
        rebuilt_rels.push_str(&format!(
            "<Relationship Id=\"{layout_rid}\" Type=\"{OFFICE_RELS}/slideLayout\" Target=\"{dst_layout_rel}\"/>"
        ));
    }
    rebuilt_rels.push_str("</Relationships>");
    package.set(dst_rels_path, rebuilt_rels.into_bytes())?;
    register_slide_in_package(package, &dst_slide_part, insert_after)?;
    Ok(dst_slide_part)
}

pub(crate) fn op_set_slide_hidden(package: &mut Package, slide_part: &str, hidden: bool) -> Result<()> {
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    // Only patch the `show` attribute in place. Rebuilding `<p:sld ...>` would drop the
    // namespace declarations that `parse()` intentionally ignores (B1).
    let updated = set_start_tag_attr(&xml, &root, "show", if hidden { Some("0") } else { None })?;
    package.set(slide_part.to_owned(), updated)
}

pub(crate) fn node_contains_shape_target(node: &Node, spid: &str) -> bool {
    if node.name == "p:spTgt" && node.attr("spid").ok() == Some(spid) {
        return true;
    }
    node.children
        .iter()
        .any(|child| node_contains_shape_target(child, spid))
}

/// Innermost `p:par` inside `node` that still contains the target `spid`.
pub(crate) fn innermost_animation_par<'a>(node: &'a Node, spid: &str) -> Option<&'a Node> {
    for child in &node.children {
        if child.name == "p:par" {
            if node_contains_shape_target(child, spid) {
                return Some(innermost_animation_par(child, spid).unwrap_or(child));
            }
        } else if node_contains_shape_target(child, spid) {
            if let Some(found) = innermost_animation_par(child, spid) {
                return Some(found);
            }
        }
    }
    None
}

pub(crate) fn collect_animation_pars(node: &Node, spid: &str, out: &mut Vec<Range<usize>>) {
    for child in &node.children {
        if child.name == "p:par" {
            if !node_contains_shape_target(child, spid) {
                continue;
            }
            let span = innermost_animation_par(child, spid)
                .map(|p| p.outer_span.clone())
                .unwrap_or_else(|| child.outer_span.clone());
            out.push(span);
        } else {
            collect_animation_pars(child, spid, out);
        }
    }
}

pub(crate) fn max_timing_node_id(node: &Node) -> u32 {
    let mut max_id = 0u32;
    if node.name == "p:cTn" {
        if let Ok(id) = node.attr("id").and_then(|s| Ok(s.parse::<u32>().unwrap_or(0))) {
            max_id = max_id.max(id);
        }
    }
    for child in &node.children {
        max_id = max_id.max(max_timing_node_id(child));
    }
    max_id
}

pub(crate) fn animation_effect_par(pid: u32, spid: &str, par_id: u32, effect_id: u32, set_id: u32) -> String {
    let spid = quick_xml::escape::escape(spid);
    format!(
        "<p:par><p:cTn id=\"{par_id}\" fill=\"hold\"><p:stCondLst><p:cond delay=\"indefinite\"/></p:stCondLst><p:childTnLst><p:par><p:cTn id=\"{effect_id}\" presetID=\"{pid}\" presetClass=\"entr\" presetSubtype=\"0\" fill=\"hold\" nodeType=\"clickEffect\"><p:stCondLst><p:cond delay=\"0\"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id=\"{set_id}\" dur=\"1\" fill=\"hold\"><p:stCondLst><p:cond delay=\"0\"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid=\"{spid}\"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val=\"visible\"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>"
    )
}

pub(crate) fn animation_timing_wrapper(effect_par: &str) -> String {
    format!(
        "<p:timing><p:tnLst><p:par><p:cTn id=\"1\" dur=\"indefinite\" restart=\"never\" nodeType=\"tmRoot\"><p:childTnLst><p:seq concurrent=\"1\" nextAc=\"seek\"><p:cTn id=\"2\" dur=\"indefinite\" nodeType=\"mainSeq\"><p:childTnLst>{effect_par}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>"
    )
}

/// Byte position where a new effect par may be appended inside the main sequence.
pub(crate) fn animation_insert_pos(root: &Node) -> Result<usize> {
    if let Some(seq) = root
        .path(&["p:timing", "p:tnLst", "p:par", "p:cTn", "p:childTnLst", "p:seq"])
        .into_iter()
        .next()
    {
        if let Some(ctn) = seq.path(&["p:cTn"]).into_iter().next() {
            if let Some(list) = ctn.path(&["p:childTnLst"]).into_iter().next() {
                return Ok(list.inner_span.end);
            }
        }
        return Ok(seq.inner_span.end);
    }
    if let Some(list) = root
        .path(&["p:timing", "p:tnLst", "p:par", "p:cTn", "p:childTnLst"])
        .into_iter()
        .next()
    {
        return Ok(list.inner_span.end);
    }
    Err("unsupported p:timing structure".into())
}

pub(crate) fn op_set_object_animation(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    effect: &str,
) -> Result<()> {
    let preset_id = match effect {
        "none" => None,
        "appear" => Some(1),
        "fly" => Some(2),
        "fade" => Some(10),
        "zoom" => Some(23),
        _ => return Err("unsupported object animation effect".into()),
    };
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let _ = find_target_node(&root, target_ref)?;
    let spid = target_ref.shape_id.clone();
    let has_timing = root.path(&["p:timing"]).into_iter().next().is_some();

    if !has_timing {
        let Some(pid) = preset_id else {
            // Nothing to remove: leave the slide untouched.
            return Ok(());
        };
        let effect_par = animation_effect_par(pid, &spid, 3, 4, 5);
        let timing_xml = animation_timing_wrapper(&effect_par);
        let insert_pos = root
            .path(&["p:extLst"])
            .into_iter()
            .next()
            .map(|n| n.outer_span.start)
            .unwrap_or(root.inner_span.end);
        let mut out = xml.to_vec();
        out.splice(insert_pos..insert_pos, timing_xml.into_bytes());
        return package.set(target_ref.slide_part.clone(), out);
    }

    // Timing already exists: only touch the nodes that target this shape, never the whole block.
    let mut spans: Vec<Range<usize>> = Vec::new();
    if let Some(timing) = root.path(&["p:timing"]).into_iter().next() {
        collect_animation_pars(timing, &spid, &mut spans);
    }
    let mut out = xml.to_vec();
    if !spans.is_empty() {
        spans.sort_by(|a, b| b.start.cmp(&a.start));
        for span in spans {
            out.splice(span, std::iter::empty());
        }
        package.set(target_ref.slide_part.clone(), out)?;
    }
    let Some(pid) = preset_id else {
        return Ok(());
    };

    // Re-parse the trimmed part so insertion offsets are fresh.
    let current = package.read(&target_ref.slide_part)?;
    let current_root = parse(&current)?;
    let base = max_timing_node_id(&current_root) + 1;
    let effect_par = animation_effect_par(pid, &spid, base, base + 1, base + 2);
    let insert_pos = animation_insert_pos(&current_root)?;
    let mut next = current.to_vec();
    next.splice(insert_pos..insert_pos, effect_par.into_bytes());
    package.set(target_ref.slide_part.clone(), next)
}

pub(crate) fn op_set_slide_background(
    package: &mut Package,
    slide_part: &str,
    color_hex: Option<&str>,
) -> Result<()> {
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let c_sld = one(root.path(&["p:cSld"]))?;
    let existing_bg = c_sld.path(&["p:bg"]).into_iter().next();
    let mut out = xml.to_vec();
    match color_hex {
        None => {
            if let Some(bg) = existing_bg {
                out.splice(bg.outer_span.clone(), std::iter::empty());
            }
        }
        Some(raw) => {
            let rgb = parse_rgb_hex(raw)?;
            let bg_xml = format!(
                "<p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"{rgb}\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"
            );
            if let Some(bg) = existing_bg {
                out.splice(bg.outer_span.clone(), bg_xml.into_bytes());
            } else {
                let sp_tree = one(c_sld.path(&["p:spTree"]))?;
                let pos = sp_tree.outer_span.start;
                out.splice(pos..pos, bg_xml.into_bytes());
            }
        }
    }
    package.set(slide_part.to_owned(), out)
}

pub(crate) fn op_set_theme_accent_color(
    package: &mut Package,
    slot: &str,
    color_hex: &str,
) -> Result<()> {
    let allowed = [
        "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5",
        "accent6", "hlink", "folHlink",
    ];
    if !allowed.contains(&slot) {
        return Err("unsupported theme color slot".into());
    }
    let rgb = parse_rgb_hex(color_hex)?;
    let theme_part = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/theme/theme") && n.ends_with(".xml"))
        .ok_or("no theme XML part found in package")?;
    let xml = package.read(&theme_part)?;
    let root = parse(&xml)?;
    let slot_tag = format!("a:{slot}");
    let slot_node = one(root.path(&["a:themeElements", "a:clrScheme", &slot_tag]))?;
    let replacement = format!("<a:srgbClr val=\"{rgb}\"/>");
    let mut out = xml.to_vec();
    out.splice(slot_node.inner_span.clone(), replacement.into_bytes());
    package.set(theme_part, out)
}

pub(crate) fn op_set_slide_transition(
    package: &mut Package,
    slide_part: &str,
    effect: &str,
    speed: Option<&str>,
) -> Result<()> {
    let spd = match speed.unwrap_or("med") {
        "slow" => "slow",
        "fast" => "fast",
        _ => "med",
    };
    let effect_tag = match effect {
        "none" => None,
        "fade" => Some("<p:fade/>"),
        "push" => Some("<p:push dir=\"l\"/>"),
        "wipe" => Some("<p:wipe dir=\"l\"/>"),
        "cut" => Some("<p:cut/>"),
        "cover" => Some("<p:cover dir=\"l\"/>"),
        _ => return Err("unsupported slide transition effect".into()),
    };
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let existing = root.path(&["p:transition"]).into_iter().next();
    let mut out = xml.to_vec();
    match effect_tag {
        None => {
            if let Some(tr) = existing {
                out.splice(tr.outer_span.clone(), std::iter::empty());
            }
        }
        Some(inner) => {
            let tr_xml = format!("<p:transition spd=\"{spd}\">{inner}</p:transition>");
            if let Some(tr) = existing {
                out.splice(tr.outer_span.clone(), tr_xml.into_bytes());
            } else {
                // Schema order in p:sld: cSld, clrMapOvr, transition, timing, extLst
                let insert_pos = root
                    .path(&["p:timing"])
                    .into_iter()
                    .next()
                    .or_else(|| root.path(&["p:extLst"]).into_iter().next())
                    .map(|n| n.outer_span.start)
                    .unwrap_or(root.inner_span.end);
                out.splice(insert_pos..insert_pos, tr_xml.into_bytes());
            }
        }
    }
    package.set(slide_part.to_owned(), out)
}

pub(crate) fn op_generate_outline_slides(
    package: &mut Package,
    specs: &[OutlineSlideSpec],
    insert_after: Option<&str>,
) -> Result<Vec<String>> {
    if specs.is_empty() || specs.len() > 50 {
        return Err("outline slide count must be between 1 and 50".into());
    }
    let mut created = Vec::with_capacity(specs.len());
    let mut cursor: Option<String> = insert_after.map(ToOwned::to_owned);
    for spec in specs {
        validate_xml_text(&spec.title)?;
        for b in &spec.bullets {
            validate_xml_text(b)?;
        }
        let new_part = op_add_slide(package, cursor.as_deref())?;
        let slide_xml = package.read(&new_part)?;
        let slide_root = parse(&slide_xml)?;
        let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;

        let esc_title = quick_xml::escape::escape(&spec.title);
        let mut shapes_xml = format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Title\"/><p:cNvSpPr/><p:nvPr><p:ph type=\"title\"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"457200\"/><a:ext cx=\"10820400\" cy=\"1000000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor=\"ctr\"/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"3200\" b=\"1\"><a:solidFill><a:srgbClr val=\"0F172A\"/></a:solidFill></a:rPr><a:t>{esc_title}</a:t></a:r></a:p></p:txBody></p:sp>"
        );
        if !spec.bullets.is_empty() {
            let mut paras = String::new();
            for b in &spec.bullets {
                let esc_b = quick_xml::escape::escape(b);
                paras.push_str(&format!(
                    "<a:p><a:pPr marL=\"228600\" indent=\"-228600\"><a:buChar char=\"•\"/></a:pPr><a:r><a:rPr lang=\"zh-CN\" sz=\"1800\"><a:solidFill><a:srgbClr val=\"334155\"/></a:solidFill></a:rPr><a:t>{esc_b}</a:t></a:r></a:p>"
                ));
            }
            shapes_xml.push_str(&format!(
                "<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Content\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"1650000\"/><a:ext cx=\"10820400\" cy=\"4500000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap=\"square\"/><a:lstStyle/>{paras}</p:txBody></p:sp>"
            ));
        }

        let mut out_slide = slide_xml.to_vec();
        let pos = sp_tree.inner_span.end;
        out_slide.splice(pos..pos, shapes_xml.into_bytes());
        package.set(new_part.clone(), out_slide)?;

        if let Some(bg) = spec.background_hex.as_deref() {
            op_set_slide_background(package, &new_part, Some(bg))?;
        }
        cursor = Some(new_part.clone());
        created.push(new_part);
    }
    Ok(created)
}

pub(crate) fn op_apply_deck_uniform_style(
    package: &mut Package,
    title_font_size_pt: Option<f32>,
    body_font_size_pt: Option<f32>,
    title_color_hex: Option<&str>,
    body_color_hex: Option<&str>,
    background_hex: Option<&str>,
    transition_effect: Option<&str>,
) -> Result<Vec<String>> {
    let slide_parts: Vec<String> = package
        .all_part_names()
        .into_iter()
        .filter(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"))
        .collect();
    let mut touched = Vec::new();
    for slide_part in slide_parts {
        let mut changed_this = false;
        if let Some(bg) = background_hex {
            op_set_slide_background(package, &slide_part, Some(bg))?;
            changed_this = true;
        }
        if let Some(eff) = transition_effect {
            op_set_slide_transition(package, &slide_part, eff, Some("med"))?;
            changed_this = true;
        }
        if title_font_size_pt.is_some()
            || body_font_size_pt.is_some()
            || title_color_hex.is_some()
            || body_color_hex.is_some()
        {
            let slide_xml = package.read(&slide_part)?;
            let slide_root = parse(&slide_xml)?;
            let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
            let mut objs = Vec::new();
            collect_objects(
                &slide_part,
                &slide_xml,
                sp_tree,
                &[],
                Affine2D::identity(),
                &mut objs,
            );
            for obj in objs {
                if !obj.capabilities.iter().any(|c| c == "edit_text") {
                    continue;
                }
                let is_title = obj.ref_id.kind == "title";
                let sz = if is_title { title_font_size_pt } else { body_font_size_pt };
                let clr = if is_title { title_color_hex } else { body_color_hex };
                if sz.is_some() || clr.is_some() {
                    op_set_text_style(
                        package,
                        &obj.ref_id,
                        sz,
                        None,
                        clr,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                    )?;
                    changed_this = true;
                }
            }
        }
        if changed_this {
            touched.push(slide_part);
        }
    }
    Ok(touched)
}

// Legacy W1 helpers preserved verbatim for `Edit::Title` and `Edit::ChartValue`.
pub(crate) fn title(package: &mut Package, page: usize, id: &str, old: &str, new: &str) -> Result<()> {
    let path = slide(package, page)?;
    let xml = package.read(&path)?;
    let root = parse(&xml)?;
    package.set(path, patch(&xml, title_run(&root, id)?, old, new)?)
}

pub(crate) fn title_run<'a>(root: &'a Node, id: &str) -> Result<&'a Node> {
    let shape = one(
        root.path(&["p:cSld", "p:spTree", "p:sp"])
            .into_iter()
            .filter(|s| {
                s.path(&["p:nvSpPr", "p:cNvPr"])
                    .iter()
                    .any(|n| n.attr("id").ok() == Some(id))
                    && s.path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                        .iter()
                        .any(|n| matches!(n.attr("type").ok(), Some("title" | "ctrTitle")))
            })
            .collect(),
    )?;
    one(shape.path(&["p:txBody", "a:p", "a:r", "a:t"]))
}

pub(crate) fn chart_value(package: &mut Package, page: usize, id: &str, old: i32, new: i32) -> Result<()> {
    let slide_path = slide(package, page)?;
    let root = parse(&package.read(&slide_path)?)?;
    let frame = one(
        one(root.path(&["p:cSld", "p:spTree"]))?
            .graphic_frames()
            .into_iter()
            .filter(|s| {
                s.path(&["p:nvGraphicFramePr", "p:cNvPr"])
                    .iter()
                    .any(|n| n.attr("id").ok() == Some(id))
            })
            .collect(),
    )?;
    let chart = one(frame.path(&["a:graphic", "a:graphicData", "c:chart"]))?;
    let chart_path = target(package, &slide_path, chart.attr("r:id")?, "chart")?;
    let xml = package.read(&chart_path)?;
    let root = parse(&xml)?;
    let series = one(root.path(&[
        "c:chart",
        "c:plotArea",
        "c:doughnutChart",
        "c:ser",
        "c:val",
        "c:numRef",
    ]))?;
    let formula = std::str::from_utf8(&xml[one(series.path(&["c:f"]))?.span()?])?;
    let (sheet_name, range) = formula
        .split_once('!')
        .ok_or("expected sheet-qualified range")?;
    let first = range
        .split_once(':')
        .ok_or("expected range")?
        .0
        .replace('$', "");
    let point = one(
        series
            .path(&["c:numCache", "c:pt"])
            .into_iter()
            .filter(|n| n.attr("idx").ok() == Some("0"))
            .collect(),
    )?;
    let updated = patch(
        &xml,
        one(point.path(&["c:v"]))?,
        &old.to_string(),
        &new.to_string(),
    )?;
    let book_path = target(
        package,
        &chart_path,
        one(root.path(&["c:externalData"]))?.attr("r:id")?,
        "package",
    )?;
    let mut book = package.embedded(&book_path)?;
    let main = book.office_part()?;
    let owner = main.as_str();
    let wb = parse(&book.read(owner)?)?;
    let sheet = one(
        wb.path(&["x:sheets", "x:sheet"])
            .into_iter()
            .filter(|s| s.attr("name").ok() == Some(sheet_name))
            .collect(),
    )?;
    let sheet_path = target(&book, owner, sheet.attr("r:id")?, "worksheet")?;
    let cells = book.read(&sheet_path)?;
    let ws = parse(&cells)?;
    let cell = one(
        ws.path(&["x:sheetData", "x:row", "x:c"])
            .into_iter()
            .filter(|c| c.attr("r").ok() == Some(first.as_str()))
            .collect(),
    )?;
    if !cell.path(&["x:f"]).is_empty() || !matches!(cell.attr("t").ok(), None | Some("n")) {
        return Err("expected plain numeric workbook cell".into());
    }
    let sheet_bytes = patch(
        &cells,
        one(cell.path(&["x:v"]))?,
        &old.to_string(),
        &new.to_string(),
    )?;
    book.set(sheet_path, sheet_bytes)?;
    package.set(chart_path, updated)?;
    package.insert_book(book_path, book);
    Ok(())
}

pub use crate::doc::pptx_template::create_blank_pptx_bytes;


/// Validate that a layout part exists and lives under `ppt/slideLayouts/`.
pub(crate) fn ensure_layout_part(package: &Package, layout_part: &str) -> Result<()> {
    if !layout_part.starts_with("ppt/slideLayouts/") || !layout_part.ends_with(".xml") {
        return Err("layout part must be ppt/slideLayouts/*.xml".into());
    }
    if !package.has_part(layout_part) {
        return Err(format!("slide layout not found: {layout_part}").into());
    }
    Ok(())
}

/// Build the placeholder skeleton for a new slide from its layout.
fn layout_placeholder_skeleton(package: &Package, layout_part: &str) -> Result<String> {
    let xml = package.read(layout_part)?;
    let root = parse(&xml)?;
    let mut out = String::new();
    for (index, sp) in root.path(&["p:cSld", "p:spTree", "p:sp"]).iter().enumerate() {
        let Some(ph) = sp.path(&["p:nvSpPr", "p:nvPr", "p:ph"]).into_iter().next() else {
            continue;
        };
        let ph_type = ph.attrs.get("type").cloned().unwrap_or_else(|| "obj".to_owned());
        let ph_idx = ph.attrs.get("idx").cloned();
        let name = sp
            .path(&["p:nvSpPr", "p:cNvPr"])
            .first()
            .and_then(|n| n.attr("name").ok())
            .unwrap_or("Placeholder")
            .to_owned();
        let xfrm = sp
            .path(&["p:spPr", "a:xfrm"])
            .into_iter()
            .next()
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_else(|| {
                "<a:xfrm><a:off x=\"914400\" y=\"914400\"/><a:ext cx=\"4572000\" cy=\"914400\"/></a:xfrm>"
                    .to_owned()
            });
        let idx_attr = ph_idx
            .map(|idx| format!(" idx=\"{idx}\""))
            .unwrap_or_default();
        out.push_str(&format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{}\" name=\"{}\"/><p:cNvSpPr/><p:nvPr><p:ph type=\"{}\"{}/></p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>",
            2 + index,
            quick_xml::escape::escape(&name),
            quick_xml::escape::escape(&ph_type),
            idx_attr,
            xfrm
        ));
    }
    Ok(out)
}

/// Add a slide bound to `layout_part` with a placeholder skeleton cloned from the layout.
pub(crate) fn op_add_slide_with_layout(
    package: &mut Package,
    layout_part: &str,
    insert_after: Option<&str>,
) -> Result<String> {
    ensure_layout_part(package, layout_part)?;
    let skeleton = layout_placeholder_skeleton(package, layout_part)?;
    let n = next_slide_number(package);
    let new_part = format!("ppt/slides/slide{n}.xml");
    let new_rels = format!("ppt/slides/_rels/slide{n}.xml.rels");
    let slide_xml = format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>",
            "<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" ",
            "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" ",
            "xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\">",
            "<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>",
            "<p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>",
            "{skeleton}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"
        ),
        skeleton = skeleton
    );
    let layout_rel = relative_target_between(&new_part, layout_part);
    let slide_rels_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/slideLayout" Target="{layout_rel}"/></Relationships>"#
    );
    package.set(new_part.clone(), slide_xml.into_bytes())?;
    package.set(new_rels, slide_rels_xml.into_bytes())?;
    register_slide_in_package(package, &new_part, insert_after)?;
    Ok(new_part)
}

/// Repoint a slide's `slideLayout` relationship to another existing layout.
pub(crate) fn op_set_slide_layout(
    package: &mut Package,
    slide_part: &str,
    layout_part: &str,
) -> Result<()> {
    if !package.has_part(slide_part) {
        return Err(format!("slide not found: {slide_part}").into());
    }
    ensure_layout_part(package, layout_part)?;
    let rels_path = rels_path_for(slide_part)?;
    if !package.has_part(&rels_path) {
        return Err(format!("slide has no relationships part: {rels_path}").into());
    }
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let new_target = relative_target_between(slide_part, layout_part);
    let layout_type = format!("{OFFICE_RELS}/slideLayout");
    let existing = rels_root.path(&["rel:Relationship"]).into_iter().find(|rel| {
        rel.attr("Type").ok() == Some(layout_type.as_str())
    });
    let mut out = rels_xml.to_vec();
    if let Some(rel) = existing {
        let id = rel.attr("Id")?;
        let tag = format!(
            "<Relationship Id=\"{id}\" Type=\"{layout_type}\" Target=\"{new_target}\"/>"
        );
        out.splice(rel.outer_span.clone(), tag.into_bytes());
    } else {
        let rid = next_rel_id(&rels_root);
        let tag = format!(
            "<Relationship Id=\"{rid}\" Type=\"{layout_type}\" Target=\"{new_target}\"/>"
        );
        let end = rels_root.inner_span.end;
        out.splice(end..end, tag.into_bytes());
    }
    package.set(rels_path, out)
}
