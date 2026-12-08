//! PPTX session submodule: package (mechanical extraction from the 8k-line monolith).
use super::*;

#[derive(Clone)]
pub(crate) struct Package {
    source: Arc<[u8]>,
    archive: ZipArchive<Cursor<Arc<[u8]>>>,
    changes: BTreeMap<String, Arc<[u8]>>,
    added: BTreeMap<String, Arc<[u8]>>,
    removed: BTreeSet<String>,
    books: BTreeMap<String, Package>,
    base_total: u64,
}

impl Package {
    pub(crate) fn open(source: Arc<[u8]>) -> Result<Self> {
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
            added: BTreeMap::new(),
            removed: BTreeSet::new(),
            books: BTreeMap::new(),
            base_total: total,
        })
    }

    pub(crate) fn has_part(&self, name: &str) -> bool {
        if self.removed.contains(name) {
            return false;
        }
        if self.added.contains_key(name) || self.changes.contains_key(name) {
            return true;
        }
        let mut archive = self.archive.clone();
        let found = archive.by_name(name).is_ok();
        found
    }

    pub(crate) fn all_part_names(&self) -> Vec<String> {
        let mut names = BTreeSet::new();
        let mut archive = self.archive.clone();
        for i in 0..archive.len() {
            if let Ok(f) = archive.by_index_raw(i) {
                if !self.removed.contains(f.name()) {
                    names.insert(f.name().to_owned());
                }
            }
        }
        for name in self.added.keys() {
            if !self.removed.contains(name) {
                names.insert(name.clone());
            }
        }
        names.into_iter().collect()
    }

    pub(crate) fn read(&self, name: &str) -> Result<Arc<[u8]>> {
        if self.removed.contains(name) {
            return Err(format!("ZIP part removed: {name}").into());
        }
        // Embedded workbooks live in their own overlay; read must reflect their rendered bytes.
        if let Some(book) = self.books.get(name) {
            return Ok(book.render()?.into());
        }
        if let Some(bytes) = self.added.get(name) {
            return Ok(bytes.clone());
        }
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

    pub(crate) fn set(&mut self, name: String, value: Vec<u8>) -> Result<()> {
        if value.len() as u64 > MAX_PART {
            return Err("edited part size limit".into());
        }
        self.removed.remove(&name);
        let in_source = {
            let mut archive = self.archive.clone();
            let found = archive.by_name(&name).is_ok();
            found
        };
        if in_source {
            self.changes.insert(name, value.into());
        } else {
            self.added.insert(name, value.into());
        }
        Ok(())
    }

    pub(crate) fn remove_part(&mut self, name: &str) {
        self.changes.remove(name);
        self.added.remove(name);
        self.removed.insert(name.to_owned());
    }

    pub(crate) fn office_part(&self) -> Result<String> {
        let xml = self.read("_rels/.rels")?;
        let root = parse(&xml)?;
        let rel = one(
            root.path(&["rel:Relationship"])
                .into_iter()
                .filter(|r| {
                    r.attr("Type").ok()
                        == Some(concat!(
                            "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                            "/officeDocument"
                        ))
                })
                .collect(),
        )?;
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

    /// Insert an already-materialized embedded workbook overlay.
    pub(crate) fn insert_book(&mut self, name: String, book: Package) {
        self.books.insert(name, book);
    }

    pub(crate) fn embedded(&self, name: &str) -> Result<Self> {
        if let Some(book) = self.books.get(name) {
            return Ok(book.clone());
        }
        Self::open(self.read(name)?)
    }

    pub(crate) fn render(&self) -> Result<Vec<u8>> {
        if self.changes.is_empty()
            && self.added.is_empty()
            && self.removed.is_empty()
            && self.books.is_empty()
        {
            return Ok(self.source.to_vec());
        }
        let mut changes = self.changes.clone();
        let mut added = self.added.clone();
        for (name, book) in &self.books {
            let rendered: Arc<[u8]> = book.render()?.into();
            if added.contains_key(name) {
                added.insert(name.clone(), rendered);
            } else {
                changes.insert(name.clone(), rendered);
            }
        }
        let mut total = self.base_total;
        let mut archive = self.archive.clone();
        for (name, bytes) in &changes {
            if bytes.len() as u64 > MAX_PART {
                return Err("saved part size limit".into());
            }
            let old_size = archive.by_name(name)?.size();
            total = total.saturating_sub(old_size) + bytes.len() as u64;
        }
        for bytes in added.values() {
            if bytes.len() as u64 > MAX_PART {
                return Err("saved added part size limit".into());
            }
            total += bytes.len() as u64;
        }
        if total > MAX_TOTAL {
            return Err("saved package size limit".into());
        }
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..archive.len() {
            let f = archive.by_index(i)?;
            if self.removed.contains(f.name()) {
                continue;
            }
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
        for (name, bytes) in &added {
            if self.removed.contains(name) {
                continue;
            }
            let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);
            out.start_file(name, opts)?;
            out.write_all(bytes)?;
        }
        Ok(out.finish()?.into_inner())
    }
}

