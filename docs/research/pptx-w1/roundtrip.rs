//! Offline experiment on two known, local fixture packages; no Binder runtime or source-file writes.
use std::{
    collections::BTreeMap,
    error::Error,
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
};
use zip::{write::FileOptions, ZipArchive, ZipWriter};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
type Parts = BTreeMap<String, Vec<u8>>;

fn fixture(path: &str) -> Result<Vec<u8>> {
    Ok(fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../..")
            .join(path),
    )?)
}

fn part(package: &[u8], name: &str) -> Result<Vec<u8>> {
    let mut zip = ZipArchive::new(Cursor::new(package))?;
    let mut out = Vec::new();
    zip.by_name(name)?.read_to_end(&mut out)?;
    Ok(out)
}

fn rewrite(package: &[u8], mut changes: Parts) -> Result<Vec<u8>> {
    if changes.is_empty() {
        return Ok(package.to_vec());
    }
    let mut zip = ZipArchive::new(Cursor::new(package))?;
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let file = zip.by_index(i)?;
        if let Some(bytes) = changes.remove(file.name()) {
            let options = FileOptions::default()
                .compression_method(file.compression())
                .last_modified_time(file.last_modified());
            out.start_file(file.name(), options)?;
            out.write_all(&bytes)?;
        } else {
            out.raw_copy_file(file)?;
        }
    }
    if !changes.is_empty() {
        return Err("missing package target".into());
    }
    Ok(out.finish()?.into_inner())
}

use binder_pptx_w1_probe::{Edit, Session};
fn title(source: &[u8], page: usize, id: &str, old: &str, new: &str) -> Result<Vec<u8>> {
    let mut session = Session::open(source.to_vec())?;
    session.apply(0, &[Edit::Title { page, id, old, new }])?;
    Ok(session.save_snapshot()?.1)
}
fn chart_value(source: &[u8], page: usize, id: &str, old: i32, new: i32) -> Result<Vec<u8>> {
    let mut session = Session::open(source.to_vec())?;
    session.apply(0, &[Edit::ChartValue { page, id, old, new }])?;
    Ok(session.save_snapshot()?.1)
}
fn one<T>(mut matches: Vec<T>) -> Result<T> {
    if matches.len() != 1 {
        return Err("expected one matching part".into());
    }
    Ok(matches.pop().unwrap())
}

fn changed_parts(a: &[u8], b: &[u8]) -> Result<Vec<String>> {
    let left = ZipArchive::new(Cursor::new(a))?;
    let right = ZipArchive::new(Cursor::new(b))?;
    let mut names: Vec<_> = left.file_names().collect();
    names.sort();
    let mut other: Vec<_> = right.file_names().collect();
    other.sort();
    if names != other {
        return Err("part set changed".into());
    }
    let mut changed = Vec::new();
    for n in names {
        if part(a, n)? != part(b, n)? {
            changed.push(n.into());
        }
    }
    Ok(changed)
}

const BUSINESS: &str = "pptx-preview-samples/商务汇报.pptx";
const TEMPLATE: &str = "genoffice/packages/pptx-engine/tests/fixtures/01_standard_business.pptx";

#[test]
fn title_roundtrip_and_no_edit() -> Result<()> {
    let src = fixture(TEMPLATE)?;
    assert_eq!(Session::open(src.clone())?.save_snapshot()?.1, src);
    let out = title(&src, 0, "2", "Q3 Business Review", "季度 <回顾> & 总结")?;
    assert_eq!(changed_parts(&src, &out)?, ["ppt/slides/slide1.xml"]);
    let restored = title(&out, 0, "2", "季度 <回顾> & 总结", "Q3 Business Review")?;
    assert!(changed_parts(&src, &restored)?.is_empty());
    assert!(title(&src, 0, "3", "Q3 Business Review", "wrong").is_err());
    Ok(())
}

#[test]
fn chart_roundtrip() -> Result<()> {
    let src = fixture(BUSINESS)?;
    let out = chart_value(&src, 13, "54", 5, 8)?;
    let changes = changed_parts(&src, &out)?;
    assert_eq!(changes.len(), 2);
    let book = changes
        .iter()
        .find(|n| n.ends_with(".xlsx"))
        .ok_or("missing workbook change")?;
    assert_eq!(
        changed_parts(&part(&src, book)?, &part(&out, book)?)?,
        ["xl/worksheets/sheet1.xml"]
    );
    let restored = chart_value(&out, 13, "54", 8, 5)?;
    assert!(changed_parts(&part(&src, book)?, &part(&restored, book)?)?.is_empty());
    let chart = changes
        .iter()
        .find(|n| n.ends_with(".xml"))
        .ok_or("missing chart change")?;
    assert_eq!(part(&src, chart)?, part(&restored, chart)?);
    if let Some(dir) = std::env::var_os("BINDER_PPTX_PROBE_OUTPUT_DIR") {
        let mut f = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(PathBuf::from(dir).join("chart-roundtrip.pptx"))?;
        f.write_all(&out)?;
    }
    Ok(())
}

fn apply_chart_batch(live: &mut Vec<u8>, edits: &[(&str, i32, i32)]) -> Result<()> {
    let mut session = Session::open(live.clone())?;
    let batch: Vec<_> = edits
        .iter()
        .map(|&(id, old, new)| Edit::ChartValue {
            page: 13,
            id,
            old,
            new,
        })
        .collect();
    session.apply(0, &batch)?;
    *live = session.save_snapshot()?.1;
    Ok(())
}

#[test]
fn failed_second_operation_discards_successful_first() -> Result<()> {
    let src = fixture(BUSINESS)?;
    let mut live = src.clone();
    assert!(apply_chart_batch(&mut live, &[("54", 5, 8), ("34", 99, 17)]).is_err());
    assert_eq!(live, src);
    apply_chart_batch(&mut live, &[("54", 5, 8), ("34", 5, 17)])?;
    assert_eq!(changed_parts(&src, &live)?.len(), 4);
    Ok(())
}

#[test]
fn stale_workbook_rejects_cache_only_candidate() -> Result<()> {
    let src = fixture(BUSINESS)?;
    let consistent = chart_value(&src, 13, "54", 5, 8)?;
    let chart = one(changed_parts(&src, &consistent)?
        .into_iter()
        .filter(|path| path.ends_with(".xml"))
        .collect())?;
    let cache_only = rewrite(
        &src,
        Parts::from([(chart.clone(), part(&consistent, &chart)?)]),
    )?;
    let mut live = cache_only.clone();
    let failure = apply_chart_batch(&mut live, &[("54", 8, 9)]).unwrap_err();
    assert_eq!(failure.to_string(), "stale value");
    assert_eq!(live, cache_only);
    Ok(())
}

#[test]
fn candidate_title_visible_with_alternate_prefix_before_save() -> Result<()> {
    let src = fixture(TEMPLATE)?;
    let path = "ppt/slides/slide1.xml";
    let xml = String::from_utf8(part(&src, path)?)?
        .replace("xmlns:a=", "xmlns:drawing=")
        .replace("<a:", "<drawing:")
        .replace("</a:", "</drawing:");
    let alias = rewrite(&src, Parts::from([(path.into(), xml.clone().into_bytes())]))?;
    let mut session = Session::open(alias)?;
    session.apply(
        0,
        &[Edit::Title {
            page: 0,
            id: "2",
            old: "Q3 Business Review",
            new: "候选 & 标题",
        }],
    )?;
    assert_eq!(session.title_text(0, "2")?, "候选 & 标题");
    let invalid = xml.replace(
        "http://schemas.openxmlformats.org/drawingml/2006/main",
        "urn:other",
    );
    let invalid = rewrite(&src, Parts::from([(path.into(), invalid.into_bytes())]))?;
    assert!(Session::open(invalid)?.title_text(0, "2").is_err());
    Ok(())
}

#[test]
fn chart_overlay_survives_stale_and_failed_batches() -> Result<()> {
    let mut session = Session::open(fixture(BUSINESS)?)?;
    let edit = |id, old, new| Edit::ChartValue {
        page: 13,
        id,
        old,
        new,
    };
    assert_eq!(session.apply(0, &[edit("54", 5, 8)])?, 1);
    assert!(session.apply(0, &[edit("54", 8, 9)]).is_err());
    assert!(session
        .apply(1, &[edit("54", 8, 9), edit("34", 99, 17)])
        .is_err());
    assert_eq!(session.revision(), 1);
    assert_eq!(session.apply(1, &[edit("54", 8, 11)])?, 2);
    let (revision, bytes) = session.save_snapshot()?;
    assert_eq!(revision, 2);
    chart_value(&bytes, 13, "54", 11, 5)?;
    Ok(())
}

#[test]
fn duplicate_zip_names_block_session_open() -> Result<()> {
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    for _ in 0..2 {
        out.start_file("_rels/.rels", FileOptions::default())?;
        out.write_all(b"<ignored/>")?;
    }
    let failure = Session::open(out.finish()?.into_inner())
        .err()
        .ok_or("duplicate accepted")?;
    assert_eq!(failure.to_string(), "ambiguous or invalid ZIP name");
    Ok(())
}
