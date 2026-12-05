//! WS-BOOK-MANIFEST-01 · 工作区书籍清单 `.binder/book.json`（BR-WS-DATA-005）
//!
//! 清单是导出编排的元数据，不是文档：不进入时间轴、不产生 pending diff、不建立编辑会话。
//! 读写经 `ws.book_read` / `ws.book_save`；保存前做 schema/路径/扩展名/存在性校验，原子落盘。

use crate::ipc::IpcError;
use crate::workspace::save::save_atomic;
use crate::workspace::resolve_in_workspace;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const BOOK_MANIFEST_REL: &str = ".binder/book.json";
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAX_CHAPTERS: usize = 200;
const MAX_TEXT_CHARS: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookManifest {
    pub schema_version: u32,
    pub title: String,
    #[serde(default)]
    pub author: String,
    pub language: String,
    #[serde(default)]
    pub cover: Option<String>,
    pub chapters: Vec<String>,
}

fn invalid(message: &str) -> IpcError {
    IpcError::new("WS_BOOK_INVALID", message, false, false)
}

fn chapter_ext_allowed(ext: &str) -> bool {
    matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "txt" | "docx")
}

fn cover_ext_allowed(ext: &str) -> bool {
    matches!(ext.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg")
}

fn ext_of(rel_path: &str) -> String {
    Path::new(rel_path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

/**
 * @GOV
 * codes:    BR-WS-DATA-005-GUARD-WS-WS-FS-020
 * type:     GUARD
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: out=boolean（true 当清单字段、章节路径与封面均合法）
 */
/// 清单校验：schema/文本长度/章节非空且去重/路径不越界且文件存在/扩展名合法/封面类型合法。
pub fn validate_manifest(root: &Path, manifest: &BookManifest, require_files: bool) -> Result<(), IpcError> {
    if manifest.schema_version != 1 {
        return Err(invalid("schemaVersion 必须为 1"));
    }
    let title = manifest.title.trim();
    if title.is_empty() || title.chars().count() > MAX_TEXT_CHARS {
        return Err(invalid("书名不能为空且不超过 200 字"));
    }
    if manifest.author.chars().count() > MAX_TEXT_CHARS {
        return Err(invalid("作者名不超过 200 字"));
    }
    let language = manifest.language.trim();
    if language.len() < 2
        || language.len() > 16
        || !language
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
    {
        return Err(invalid("language 需为 BCP 47 风格标签（如 zh / en-US）"));
    }
    if manifest.chapters.is_empty() || manifest.chapters.len() > MAX_CHAPTERS {
        return Err(invalid("章节数量必须在 1..=200 之间"));
    }
    let mut seen = std::collections::HashSet::new();
    for chapter in &manifest.chapters {
        let rel = chapter.trim();
        if rel.is_empty() {
            return Err(invalid("章节路径不能为空"));
        }
        if !chapter_ext_allowed(&ext_of(rel)) {
            return Err(invalid(&format!("不支持的章节格式: {rel}（仅 md/markdown/txt/docx）")));
        }
        if !seen.insert(rel.replace('\\', "/")) {
            return Err(invalid(&format!("章节重复: {rel}")));
        }
        if require_files {
            let abs = resolve_in_workspace(root, rel)
                .map_err(|_| invalid(&format!("章节路径越出工作区或非法: {rel}")))?;
            if !abs.is_file() {
                return Err(invalid(&format!("章节文件不存在: {rel}")));
            }
        }
    }
    if let Some(cover) = manifest.cover.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        if !cover_ext_allowed(&ext_of(cover)) {
            return Err(invalid("封面仅支持 PNG/JPEG"));
        }
        if require_files {
            let abs = resolve_in_workspace(root, cover)
                .map_err(|_| invalid("封面路径越出工作区或非法"))?;
            if !abs.is_file() {
                return Err(invalid(&format!("封面文件不存在: {cover}")));
            }
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-WS-DATA-005-IO-WS-WS-FS-021
 * type:     IO
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: in=WorkspaceRoot | out=BookManifestOrNull(absentAllowed)
 */
/// 读取清单；不存在返回 None，存在但非法/损坏返回统一错误（不静默重置）。
pub fn read_manifest(root: &Path) -> Result<Option<BookManifest>, IpcError> {
    let abs = root.join(BOOK_MANIFEST_REL);
    if !abs.is_file() {
        return Ok(None);
    }
    if abs.metadata().map(|m| m.len() > MAX_MANIFEST_BYTES).unwrap_or(false) {
        return Err(invalid("书籍清单超过 1MB"));
    }
    let bytes = std::fs::read(&abs)
        .map_err(|e| IpcError::new("WS_BOOK_IO", &format!("读取书籍清单失败: {e}"), true, false))?;
    let manifest: BookManifest = serde_json::from_slice(&bytes)
        .map_err(|e| invalid(&format!("书籍清单 JSON 非法: {e}")))?;
    validate_manifest(root, &manifest, false)?;
    Ok(Some(manifest))
}

/**
 * @GOV
 * codes:    BR-WS-DATA-005-IO-WS-WS-FS-022
 * type:     IO
 * chain:    WS-FS
 * rules:    BR-WS-DATA-005
 * boundary: in=ValidatedBookManifest | out=AtomicBookManifestFileWrite(noHalfWrittenFile)
 */
/// 校验后原子写入 `.binder/book.json`（自动创建 `.binder`；失败不留半成品）。
pub fn save_manifest(root: &Path, manifest: &BookManifest) -> Result<(), IpcError> {
    validate_manifest(root, manifest, true)?;
    let dir = root.join(".binder");
    std::fs::create_dir_all(&dir)
        .map_err(|e| IpcError::new("WS_BOOK_IO", &format!("创建 .binder 失败: {e}"), true, false))?;
    let bytes = serde_json::to_vec_pretty(manifest)
        .map_err(|e| invalid(&format!("序列化书籍清单失败: {e}")))?;
    save_atomic(&dir.join("book.json"), &bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("binder_book_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    // covers: BR-WS-DATA-005
    #[test]
    fn manifest_roundtrip_and_validation() {
        let root = temp_root("roundtrip");
        std::fs::write(root.join("a.md"), "# a").unwrap();
        std::fs::write(root.join("b.docx"), "fake").unwrap();
        std::fs::write(root.join("cover.jpg"), "fake").unwrap();
        let manifest = BookManifest {
            schema_version: 1,
            title: "书名".into(),
            author: "作者".into(),
            language: "zh".into(),
            cover: Some("cover.jpg".into()),
            chapters: vec!["a.md".into(), "b.docx".into()],
        };
        save_manifest(&root, &manifest).unwrap();
        let read = read_manifest(&root).unwrap().unwrap();
        assert_eq!(read.chapters, vec!["a.md", "b.docx"]);
        assert_eq!(read.title, "书名");

        let mut bad = manifest.clone();
        bad.chapters = vec!["missing.md".into()];
        assert_eq!(validate_manifest(&root, &bad, true).unwrap_err().code, "WS_BOOK_INVALID");

        let mut dup = manifest.clone();
        dup.chapters = vec!["a.md".into(), "a.md".into()];
        assert_eq!(validate_manifest(&root, &dup, true).unwrap_err().code, "WS_BOOK_INVALID");

        let mut escape = manifest.clone();
        escape.chapters = vec!["../a.md".into()];
        assert_eq!(validate_manifest(&root, &escape, true).unwrap_err().code, "WS_BOOK_INVALID");

        let mut bad_cover = manifest.clone();
        bad_cover.cover = Some("a.md".into());
        assert_eq!(validate_manifest(&root, &bad_cover, true).unwrap_err().code, "WS_BOOK_INVALID");

        let _ = std::fs::remove_dir_all(&root);
    }
}
