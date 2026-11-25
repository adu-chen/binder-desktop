//! DOC in-memory PPTX editing core shared by background proposals and file round-trip tests.
use quick_xml::{
    events::Event,
    name::{LocalName, ResolveResult},
    reader::NsReader,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    error::Error,
    io::{Cursor, Read, Write},
    ops::Range,
    path::{Component, Path},
    sync::Arc,
};
use zip::{write::FileOptions, ZipArchive, ZipWriter};

pub type Result<T> = std::result::Result<T, Box<dyn Error>>;
const OFFICE_RELS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn canonical((ns, local): (ResolveResult, LocalName)) -> Result<String> {
    let name = std::str::from_utf8(local.as_ref())?;
    let prefix = match ns {
        ResolveResult::Unknown(_) => return Err("undeclared XML prefix".into()),
        ResolveResult::Unbound => return Ok(name.into()),
        ResolveResult::Bound(uri) => match std::str::from_utf8(uri.as_ref())? {
            "http://schemas.openxmlformats.org/presentationml/2006/main" => "p",
            "http://schemas.openxmlformats.org/drawingml/2006/main" => "a",
            "http://schemas.openxmlformats.org/drawingml/2006/chart" => "c",
            "http://schemas.openxmlformats.org/spreadsheetml/2006/main" => "x",
            "http://schemas.openxmlformats.org/package/2006/relationships" => "rel",
            OFFICE_RELS => "r",
            other => return Ok(format!("{{{other}}}{name}")),
        },
    };
    Ok(format!("{prefix}:{name}"))
}

// An archive clone shares compressed source bytes and the ZIP directory; a batch
// stages only part replacements. Embedded workbooks use the same overlay.
#[derive(Clone)]
struct Package {
    source: Arc<[u8]>,
    archive: ZipArchive<Cursor<Arc<[u8]>>>,
    changes: BTreeMap<String, Arc<[u8]>>,
    books: BTreeMap<String, Package>,
    base_total: u64,
}

const MAX_PART: u64 = 64 * 1024 * 1024;
const MAX_TOTAL: u64 = 256 * 1024 * 1024;
impl Package {
    fn open(source: Arc<[u8]>) -> Result<Self> {
        let mut archive = ZipArchive::new(Cursor::new(source.clone()))?;
        if archive.len() > 10_000 {
            return Err("ZIP entry count limit".into());
        }
        let mut names = BTreeSet::new();
        let mut total = 0u64;
        for i in 0..archive.len() {
            let f = archive.by_index_raw(i)?;
            if !names.insert(f.name().to_owned()) || f.enclosed_name().is_none() {
                return Err("ambiguous or invalid ZIP name".into());
            }
            if f.size() > MAX_PART {
                return Err("ZIP part size limit".into());
            }
            total += f.size();
            if total > MAX_TOTAL {
                return Err("ZIP total size limit".into());
            }
        }
        Ok(Self {
            source,
            archive,
            changes: BTreeMap::new(),
            books: BTreeMap::new(),
            base_total: total,
        })
    }
    fn read(&self, name: &str) -> Result<Arc<[u8]>> {
        if let Some(bytes) = self.changes.get(name) {
            return Ok(bytes.clone());
        }
        let mut archive = self.archive.clone();
        let f = archive.by_name(name)?;
        let expected = f.size();
        let mut bytes = Vec::new();
        f.take(expected + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != expected {
            return Err("ZIP part length mismatch".into());
        }
        Ok(bytes.into())
    }
    fn set(&mut self, name: String, value: Vec<u8>) -> Result<()> {
        if value.len() as u64 > MAX_PART {
            return Err("edited part size limit".into());
        }
        self.changes.insert(name, value.into());
        Ok(())
    }
    fn office_part(&self) -> Result<String> {
        let xml = self.read("_rels/.rels")?;
        let root = parse(&xml)?;
        let rel = one(root
            .path(&["rel:Relationship"])
            .into_iter()
            .filter(|r| {
                r.attr("Type").ok()
                    == Some(concat!(
                        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                        "/officeDocument"
                    ))
            })
            .collect())?;
        let path = rel.attr("Target")?.trim_start_matches('/');
        if rel.attrs.get("TargetMode").is_some_and(|v| v != "Internal")
            || path.is_empty()
            || !Path::new(path)
                .components()
                .all(|c| matches!(c, Component::Normal(_)))
        {
            return Err("invalid main part target".into());
        }
        Ok(path.into())
    }
    fn embedded(&self, name: &str) -> Result<Self> {
        if let Some(book) = self.books.get(name) {
            return Ok(book.clone());
        }
        Self::open(self.read(name)?)
    }
    fn render(&self) -> Result<Vec<u8>> {
        if self.changes.is_empty() && self.books.is_empty() {
            return Ok(self.source.to_vec());
        }
        let mut changes = self.changes.clone();
        for (name, book) in &self.books {
            changes.insert(name.clone(), book.render()?.into());
        }
        let mut total = self.base_total;
        let mut archive = self.archive.clone();
        for (name, bytes) in &changes {
            if bytes.len() as u64 > MAX_PART {
                return Err("saved part size limit".into());
            }
            total = total - archive.by_name(name)?.size() + bytes.len() as u64;
        }
        if total > MAX_TOTAL {
            return Err("saved package size limit".into());
        }
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..archive.len() {
            let f = archive.by_index(i)?;
            if let Some(bytes) = changes.get(f.name()) {
                let mut opts = FileOptions::default()
                    .compression_method(f.compression())
                    .last_modified_time(f.last_modified());
                if let Some(mode) = f.unix_mode() {
                    opts = opts.unix_permissions(mode);
                }
                out.start_file(f.name(), opts)?;
                out.write_all(bytes)?;
            } else {
                out.raw_copy_file(f)?;
            }
        }
        Ok(out.finish()?.into_inner())
    }
}

pub enum Edit<'a> {
    Title {
        page: usize,
        id: &'a str,
        old: &'a str,
        new: &'a str,
    },
    ChartValue {
        page: usize,
        id: &'a str,
        old: i32,
        new: i32,
    },
}
pub struct Session {
    live: Package,
    revision: u64,
}
impl Session {
    pub fn open(bytes: Vec<u8>) -> Result<Self> {
        let live = Package::open(bytes.into())?;
        let main = live.office_part()?;
        if parse(&live.read(&main)?)?.name != "p:presentation" {
            return Err("not a presentation".into());
        }
        Ok(Self { live, revision: 0 })
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn title_text(&self, page: usize, id: &str) -> Result<String> {
        let path = slide(&self.live, page)?;
        let xml = self.live.read(&path)?;
        let root = parse(&xml)?;
        let span = title_run(&root, id)?.span()?;
        Ok(quick_xml::escape::unescape(std::str::from_utf8(&xml[span])?)?.into_owned())
    }
    /**
     * @GOV
     * codes:    BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031
     * type:     GUARD
     * chain:    DE-DIFF
     * rules:    BR-DE-DATA-001
     * boundary: in=PresentationObjectOperationsAndExpectedRevision | out=AtomicPresentationRevisionWithLocatedObjects
     */
    pub fn apply(&mut self, expected: u64, edits: &[Edit]) -> Result<u64> {
        if expected != self.revision {
            return Err("stale session revision".into());
        }
        if edits.is_empty() {
            return Ok(self.revision);
        }
        let mut stage = self.live.clone();
        for edit in edits {
            match *edit {
                Edit::Title { page, id, old, new } => title(&mut stage, page, id, old, new)?,
                Edit::ChartValue { page, id, old, new } => {
                    chart_value(&mut stage, page, id, old, new)?
                }
            }
        }
        self.live = stage;
        self.revision += 1;
        Ok(self.revision)
    }
    pub fn save_snapshot(&self) -> Result<(u64, Vec<u8>)> {
        Ok((self.revision, self.live.render()?))
    }
}
#[derive(Default)]
struct Node {
    name: String,
    attrs: BTreeMap<String, String>,
    children: Vec<Node>,
    text: Vec<Range<usize>>,
}
impl Node {
    fn attr(&self, name: &str) -> Result<&str> {
        self.attrs
            .get(name)
            .map(String::as_str)
            .ok_or_else(|| format!("missing {} on {}", name, self.name).into())
    }
    fn path(&self, path: &[&str]) -> Vec<&Node> {
        let mut current = vec![self];
        for name in path {
            current = current
                .into_iter()
                .flat_map(|n| n.children.iter())
                .filter(|n| n.name == *name)
                .collect();
        }
        current
    }
    fn graphic_frames(&self) -> Vec<&Node> {
        let mut frames = Vec::new();
        for child in &self.children {
            match child.name.as_str() {
                "p:graphicFrame" => frames.push(child),
                "p:grpSp" => frames.extend(child.graphic_frames()),
                _ => {}
            }
        }
        frames
    }
    fn span(&self) -> Result<Range<usize>> {
        if self.children.is_empty() && self.text.len() == 1 {
            Ok(self.text[0].clone())
        } else {
            Err("expected simple XML text".into())
        }
    }
}

fn one<T>(mut items: Vec<T>) -> Result<T> {
    if items.len() != 1 {
        return Err(format!("expected one match, got {}", items.len()).into());
    }
    Ok(items.pop().unwrap())
}
fn parse(xml: &[u8]) -> Result<Node> {
    let mut reader = NsReader::from_reader(xml);
    reader.expand_empty_elements(true);
    let mut stack = vec![Node::default()];
    loop {
        let start = reader.buffer_position();
        match reader.read_event()? {
            Event::Start(tag) => {
                if stack.len() >= 128 {
                    return Err("XML nesting exceeds session budget".into());
                }
                let mut n = Node {
                    name: canonical(reader.resolve_element(tag.name()))?,
                    ..Node::default()
                };
                for a in tag.attributes() {
                    let a = a?;
                    if a.key.as_ref() == b"xmlns" || a.key.as_ref().starts_with(b"xmlns:") {
                        continue;
                    }
                    let name = canonical(reader.resolve_attribute(a.key))?;
                    if n.attrs
                        .insert(name, a.unescape_value()?.into_owned())
                        .is_some()
                    {
                        return Err("duplicate expanded attribute".into());
                    }
                }
                stack.push(n);
            }
            Event::Text(_) => stack
                .last_mut()
                .ok_or("missing parent")?
                .text
                .push(start..reader.buffer_position()),
            Event::End(_) => {
                let n = stack.pop().ok_or("missing element")?;
                stack.last_mut().ok_or("missing parent")?.children.push(n);
            }
            Event::Eof => break,
            Event::DocType(_) | Event::CData(_) => return Err("unsupported XML fixture".into()),
            _ => {}
        }
    }
    if stack.len() != 1 {
        return Err("incomplete XML".into());
    }
    one(stack.pop().unwrap().children)
}

fn target(package: &Package, owner: &str, id: &str, kind: &str) -> Result<String> {
    let file = Path::new(owner);
    let dir = file.parent().ok_or("missing parent")?;
    let rel = dir.join("_rels").join(format!(
        "{}.rels",
        file.file_name().ok_or("missing part")?.to_string_lossy()
    ));
    let root = parse(&package.read(rel.to_str().ok_or("invalid relationship name")?)?)?;
    let link = one(root
        .path(&["rel:Relationship"])
        .into_iter()
        .filter(|r| r.attr("Id").ok() == Some(id))
        .collect())?;
    if link
        .attrs
        .get("TargetMode")
        .is_some_and(|mode| mode != "Internal")
        || link.attr("Type")? != format!("{OFFICE_RELS}/{kind}")
    {
        return Err("unsupported relationship".into());
    }
    let mut normalized = dir.to_path_buf();
    for component in Path::new(link.attr("Target")?).components() {
        match component {
            Component::Normal(p) => normalized.push(p),
            Component::ParentDir if normalized.pop() => {}
            _ => return Err("invalid part path".into()),
        }
    }
    Ok(normalized.to_str().ok_or("invalid part name")?.into())
}

fn slide(package: &Package, page: usize) -> Result<String> {
    let main = package.office_part()?;
    let owner = main.as_str();
    let root = parse(&package.read(owner)?)?;
    let order = root.path(&["p:sldIdLst", "p:sldId"]);
    target(
        package,
        owner,
        order.get(page).ok_or("page out of range")?.attr("r:id")?,
        "slide",
    )
}

fn patch(xml: &[u8], node: &Node, expected: &str, new: &str) -> Result<Vec<u8>> {
    let span = node.span()?;
    if quick_xml::escape::unescape(std::str::from_utf8(&xml[span.clone()])?)? != expected {
        return Err("stale value".into());
    }
    if !new.chars().all(|c| matches!(c, '\t'|'\r'|'\n'|'\u{20}'..='\u{d7ff}'|'\u{e000}'..='\u{fffd}'|'\u{10000}'..='\u{10ffff}')) { return Err("invalid XML text".into()); }
    let mut out = xml.to_vec();
    out.splice(
        span,
        quick_xml::escape::escape(new).as_bytes().iter().copied(),
    );
    Ok(out)
}

fn title(package: &mut Package, page: usize, id: &str, old: &str, new: &str) -> Result<()> {
    let path = slide(package, page)?;
    let xml = package.read(&path)?;
    let root = parse(&xml)?;
    package.set(path, patch(&xml, title_run(&root, id)?, old, new)?)
}

fn title_run<'a>(root: &'a Node, id: &str) -> Result<&'a Node> {
    let shape = one(root
        .path(&["p:cSld", "p:spTree", "p:sp"])
        .into_iter()
        .filter(|s| {
            s.path(&["p:nvSpPr", "p:cNvPr"])
                .iter()
                .any(|n| n.attr("id").ok() == Some(id))
                && s.path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                    .iter()
                    .any(|n| matches!(n.attr("type").ok(), Some("title" | "ctrTitle")))
        })
        .collect())?;
    one(shape.path(&["p:txBody", "a:p", "a:r", "a:t"]))
}

// Narrow experiment: first value of one numeric series, in a simple absolute A1 range.
fn chart_value(package: &mut Package, page: usize, id: &str, old: i32, new: i32) -> Result<()> {
    let slide_path = slide(package, page)?;
    let root = parse(&package.read(&slide_path)?)?;
    let frame = one(one(root.path(&["p:cSld", "p:spTree"]))?
        .graphic_frames()
        .into_iter()
        .filter(|s| {
            s.path(&["p:nvGraphicFramePr", "p:cNvPr"])
                .iter()
                .any(|n| n.attr("id").ok() == Some(id))
        })
        .collect())?;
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
    let point = one(series
        .path(&["c:numCache", "c:pt"])
        .into_iter()
        .filter(|n| n.attr("idx").ok() == Some("0"))
        .collect())?;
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
    let sheet = one(wb
        .path(&["x:sheets", "x:sheet"])
        .into_iter()
        .filter(|s| s.attr("name").ok() == Some(sheet_name))
        .collect())?;
    let sheet_path = target(&book, owner, sheet.attr("r:id")?, "worksheet")?;
    let cells = book.read(&sheet_path)?;
    let ws = parse(&cells)?;
    let cell = one(ws
        .path(&["x:sheetData", "x:row", "x:c"])
        .into_iter()
        .filter(|c| c.attr("r").ok() == Some(first.as_str()))
        .collect())?;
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
    package.books.insert(book_path, book);
    Ok(())
}
