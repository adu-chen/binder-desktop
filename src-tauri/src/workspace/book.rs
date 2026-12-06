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
    use crate::ipc::CommandRequest;
    use crate::workspace::routes::{route_book_read, route_book_save};
    use std::sync::{Arc, Mutex};

    fn temp_root(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "binder_book_{name}_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn state_for(root: &Path) -> crate::AppState {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        crate::workspace::lifecycle::open_workspace(
            &mut conn,
            root.to_str().expect("temporary path must be UTF-8"),
        )
        .unwrap();
        crate::AppState {
            db: Arc::new(Mutex::new(conn)),
            registry: crate::build_registry(),
            assist_terminals: Arc::new(Mutex::new(std::collections::HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(std::collections::HashMap::new())),
        }
    }

    fn valid_manifest() -> BookManifest {
        BookManifest {
            schema_version: 1,
            title: "书名".into(),
            author: "作者".into(),
            language: "zh".into(),
            cover: None,
            chapters: vec!["a.md".into()],
        }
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

    // covers: BR-WS-DATA-005
    // 非法 JSON、缺少必填字段、非法 schemaVersion 必须统一拒绝，且不得静默重置损坏清单。
    #[test]
    fn manifest_read_rejects_invalid_json_missing_field_and_schema() {
        let root = temp_root("invalid_read");
        std::fs::create_dir_all(root.join(".binder")).unwrap();
        std::fs::write(root.join("a.md"), "# a").unwrap();
        let manifest_path = root.join(BOOK_MANIFEST_REL);

        std::fs::write(&manifest_path, b"{ not-json").unwrap();
        let err = read_manifest(&root).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID", "非法 JSON 必须拒绝");

        // 缺少必填 schemaVersion / chapters：serde 缺字段错误也必须映射为统一错误码。
        std::fs::write(
            &manifest_path,
            r#"{"title":"缺字段","language":"zh","chapters":["a.md"]}"#.as_bytes(),
        )
        .unwrap();
        let err = read_manifest(&root).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID", "缺少 schemaVersion 必须拒绝");

        std::fs::write(
            &manifest_path,
            r#"{"schemaVersion":1,"title":"缺章节","language":"zh"}"#.as_bytes(),
        )
        .unwrap();
        let err = read_manifest(&root).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID", "缺少 chapters 必须拒绝");

        let mut manifest = valid_manifest();
        manifest.schema_version = 2;
        std::fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let err = read_manifest(&root).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID", "非法 schemaVersion 必须拒绝");

        assert!(manifest_path.is_file(), "读取失败不得删除原清单");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-WS-DATA-005
    // 章节路径越界必须拒绝：父目录穿越、嵌套穿越与绝对路径都不得解析到工作区外。
    #[test]
    fn manifest_validation_rejects_absolute_and_traversal_chapter_paths() {
        let root = temp_root("chapter_paths");
        std::fs::write(root.join("a.md"), "# a").unwrap();
        let base = valid_manifest();

        for chapter in ["../outside.md", "nested/../../outside.md", "/tmp/binder-outside.md"] {
            let mut manifest = base.clone();
            manifest.chapters = vec![chapter.into()];
            let err = validate_manifest(&root, &manifest, true).unwrap_err();
            assert_eq!(err.code, "WS_BOOK_INVALID", "越界章节必须拒绝: {chapter}");
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-WS-DATA-005
    // 路由级 book_read / book_save 往返：保存后立即可读、无临时半成品；
    // 校验失败不得覆盖上一份合法清单。
    #[test]
    fn book_read_save_route_roundtrip_is_atomic_and_rejects_bad_manifest() {
        let root = temp_root("route_roundtrip");
        std::fs::write(root.join("a.md"), "# a").unwrap();
        std::fs::write(root.join("b.md"), "# b").unwrap();
        let state = state_for(&root);

        let absent = route_book_read(&state).unwrap();
        assert!(absent["manifest"].is_null(), "清单不存在时应返回 null");

        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "title": "原子书",
            "author": "作者",
            "language": "zh",
            "cover": null,
            "chapters": ["a.md", "b.md"]
        });
        let save = CommandRequest {
            command: "ws.book_save".into(),
            correlation_id: "book-test-save".into(),
            params: serde_json::json!({ "manifest": manifest }),
        };
        let saved = route_book_save(&save, &state).unwrap();
        assert_eq!(saved["saved"], true);

        let manifest_path = root.join(BOOK_MANIFEST_REL);
        assert!(manifest_path.is_file(), "book_save 必须原子落盘 book.json");
        let entries: Vec<_> = std::fs::read_dir(root.join(".binder"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(entries, vec![std::ffi::OsString::from("book.json")], "不得残留 .tmp 半成品");

        let read = route_book_read(&state).unwrap();
        assert_eq!(read["manifest"]["title"], "原子书");
        assert_eq!(read["manifest"]["chapters"], serde_json::json!(["a.md", "b.md"]));

        let before = std::fs::read(&manifest_path).unwrap();
        let bad = CommandRequest {
            command: "ws.book_save".into(),
            correlation_id: "book-test-bad".into(),
            params: serde_json::json!({
                "manifest": {
                    "schemaVersion": 1,
                    "title": "坏书",
                    "author": "",
                    "language": "zh",
                    "cover": null,
                    "chapters": ["missing.md"]
                }
            }),
        };
        let err = route_book_save(&bad, &state).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID");
        assert_eq!(
            std::fs::read(&manifest_path).unwrap(),
            before,
            "校验失败不得覆盖上一份合法清单"
        );

        let missing_param = CommandRequest {
            command: "ws.book_save".into(),
            correlation_id: "book-test-missing".into(),
            params: serde_json::json!({}),
        };
        let err = route_book_save(&missing_param, &state).unwrap_err();
        assert_eq!(err.code, "WS_BOOK_INVALID");

        let _ = std::fs::remove_dir_all(&root);
    }
}
