//! PI-WS-02 · save 原子落盘 · WS-SAVE / BR-WS-PERSIST-001
//!
//! - 原子落盘（写临时文件 + rename）：写入中断不产生半落盘副作用，失败原文件保持（BR-WS-PERSIST-001）。

use crate::ipc::IpcError;
use std::path::Path;

/// 内容指纹（FNV-1a 64，**已定档**，G-5）。用途限非对抗性内容寻址与去重；
/// 不承诺抗对抗碰撞，不得挪用为完整性/安全校验。
pub fn content_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// 读取文档内容 + 内容哈希。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct DocRead {
    pub content: String,
    /// 读取时点的内容哈希。
    pub baseline: u64,
}

/// 读文档内容并附加内容哈希；非 UTF-8（二进制）按错误回报。路径守界由调用方
/// resolve_in_workspace 保证（X-FORBID-004）。
pub fn read_doc(abs_path: &Path) -> Result<DocRead, IpcError> {
    let bytes = std::fs::read(abs_path)
        .map_err(|e| IpcError::new("WS_READ_FAILED", &format!("读取文档失败: {e}"), true, false))?;
    let baseline = content_hash(&bytes);
    let content = String::from_utf8(bytes).map_err(|_| {
        IpcError::new(
            "WS_NOT_UTF8",
            "文档非 UTF-8 文本，无法以文本打开",
            false,
            false,
        )
    })?;
    Ok(DocRead { content, baseline })
}

/// save 结果：成功返回新内容哈希。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Saved {
    pub baseline: u64,
}

/// 二进制工作簿原子保存结果（BR-WS-DATA-004）。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinarySaved {
    pub sha256: String,
    pub baseline: u64,
    pub already_committed: bool,
}

fn is_same_file_inode(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (std::fs::metadata(a), std::fs::metadata(b)) {
            return ma.dev() == mb.dev() && ma.ino() == mb.ino();
        }
        false
    }
    #[cfg(not(unix))]
    {
        a == b
    }
}

fn reject_symlink_or_source_alias(target: &Path, protected_source: Option<&Path>) -> Result<(), IpcError> {
    if let Ok(meta) = std::fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() {
            return Err(IpcError::new(
                "WS_XLSX_SYMLINK_FORBIDDEN",
                "目标工作簿为符号链接，拒绝写入以防覆盖原件或逃逸工作区",
                false,
                false,
            ));
        }
    }
    if let Some(src) = protected_source {
        if src == target || is_same_file_inode(src, target) {
            return Err(IpcError::new(
                "WS_XLSX_ORIGINAL_PROTECTED",
                "目标与只读原件指向同一物理文件（或硬链接），拒绝写入",
                false,
                false,
            ));
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-WS-DATA-004-EFFECT-WS-WS-SAVE-302
 * type:     EFFECT
 * chain:    WS-SAVE
 * rules:    BR-WS-DATA-004
 * boundary: in=TargetPathAndNewXlsxBytes | out=BinarySavedExclusiveCreatedWithoutOverwrite | effect=fs | does_not=overwriteExistingFileOrLeaveTempResidual
 */
/// 排他原子创建新二进制文件（BR-WS-DATA-004）：写同目录唯一临时文件并 sync_all，
/// 再以硬链接排他发布（同名已存在必拒绝，不静默覆盖）。
pub fn create_exclusive_atomic(path: &Path, content: &[u8]) -> Result<BinarySaved, IpcError> {
    if path.try_exists().unwrap_or(false) {
        return Err(IpcError::new(
            "WS_ALREADY_EXISTS",
            "目标文件已存在，拒绝覆盖",
            false,
            false,
        ));
    }
    let dir = path
        .parent()
        .ok_or_else(|| IpcError::new("WS_PATH_INVALID", "目标路径无父目录", false, false))?;
    std::fs::create_dir_all(dir).map_err(|e| {
        IpcError::new("WS_IO_ERROR", &format!("创建父目录失败: {e}"), true, false)
    })?;
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("xlsx"),
        uuid::Uuid::new_v4()
    ));
    let io_err =
        |e: std::io::Error| IpcError::new("WS_IO_ERROR", &format!("写入失败: {e}"), true, false);
    let write_res = (|| -> Result<(), IpcError> {
        use std::io::Write;
        let mut f = std::fs::File::options()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(io_err)?;
        f.write_all(content).map_err(io_err)?;
        f.sync_all().map_err(io_err)?;
        std::fs::hard_link(&tmp, path).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                IpcError::new("WS_ALREADY_EXISTS", "目标文件已存在，拒绝覆盖", false, false)
            } else {
                io_err(e)
            }
        })?;
        Ok(())
    })();
    let _ = std::fs::remove_file(&tmp);
    write_res?;
    Ok(BinarySaved {
        sha256: crate::doc::native_xlsx::sha256_hex(content),
        baseline: content_hash(content),
        already_committed: false,
    })
}

/**
 * @GOV
 * codes:    BR-WS-DATA-004-EFFECT-WS-WS-SAVE-303
 * type:     EFFECT
 * chain:    WS-SAVE
 * rules:    BR-WS-DATA-004
 * boundary: in=TargetPathExpectedSha256ContentOverrideAndProtectedSource | out=BinarySavedOrConflictWithoutOverwritingOriginal | effect=fs | does_not=clobberExternalModificationOrOriginalFile
 */
/// 带基线校验、原件防护与提交幂等的二进制原子保存（BR-WS-DATA-004）。
/// - 拒绝符号链接或与原件同 inode 的硬链接；
/// - 若磁盘当前 SHA-256 等于新内容 SHA-256（相同提交重试），直接幂等返回 `already_committed: true`；
/// - 若外部修改导致磁盘 SHA-256 偏离 `expected_sha256` 且未显式 `allow_override`，返回 `WS_SAVE_CONFLICT` 并保留原文件。
pub fn save_atomic_checked(
    path: &Path,
    expected_sha256: Option<&str>,
    content: &[u8],
    allow_override: bool,
    protected_source: Option<&Path>,
) -> Result<BinarySaved, IpcError> {
    reject_symlink_or_source_alias(path, protected_source)?;
    let new_sha = crate::doc::native_xlsx::sha256_hex(content);

    if path.exists() {
        let disk_bytes = std::fs::read(path).map_err(|e| {
            IpcError::new("WS_READ_FAILED", &format!("复核目标磁盘版本失败: {e}"), true, false)
        })?;
        let disk_sha = crate::doc::native_xlsx::sha256_hex(&disk_bytes);
        if disk_sha == new_sha {
            return Ok(BinarySaved {
                sha256: new_sha,
                baseline: content_hash(content),
                already_committed: true,
            });
        }
        if let Some(exp) = expected_sha256 {
            if !allow_override && disk_sha != exp {
                return Err(IpcError::new(
                    "WS_SAVE_CONFLICT",
                    "工作簿已被外部程序修改，已保留本地编辑；请选择另存副本或放弃本地修改并重载",
                    false,
                    false,
                ));
            }
        }
    }

    let dir = path
        .parent()
        .ok_or_else(|| IpcError::new("WS_PATH_INVALID", "目标路径无父目录", false, false))?;
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("xlsx"),
        uuid::Uuid::new_v4()
    ));
    let io_err =
        |e: std::io::Error| IpcError::new("WS_IO_ERROR", &format!("写入失败: {e}"), true, false);
    let res = (|| -> Result<(), IpcError> {
        use std::io::Write;
        let mut f = std::fs::File::options()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(io_err)?;
        f.write_all(content).map_err(io_err)?;
        f.sync_all().map_err(io_err)?;
        std::fs::rename(&tmp, path).map_err(io_err)?;
        Ok(())
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res?;

    Ok(BinarySaved {
        sha256: new_sha,
        baseline: content_hash(content),
        already_committed: false,
    })
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-001-EFFECT-WS-WS-SAVE-001
 * type:     EFFECT
 * chain:    WS-SAVE
 * rules:    BR-WS-PERSIST-001
 * boundary: in=absolutePathAndContent | out=Saved(atomicNoHalfWrite)
 */
/// 原子保存（BR-WS-PERSIST-001）：写临时文件 + 持久化重命名；
/// 写入中断不产生半落盘副作用，失败时原文件保持 save 前内容。返回新内容哈希。
pub fn save_atomic(path: &Path, content: &[u8]) -> Result<Saved, IpcError> {
    let dir = path
        .parent()
        .ok_or_else(|| IpcError::new("WS_PATH_INVALID", "目标路径无父目录", false, false))?;
    let tmp = dir.join(format!(
        ".{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("save")
    ));

    let io_err =
        |e: std::io::Error| IpcError::new("WS_IO_ERROR", &format!("写入失败: {e}"), true, false);
    std::fs::write(&tmp, content).map_err(io_err)?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io_err(e)
    })?;

    Ok(Saved {
        baseline: content_hash(content),
    })
}

/// SM-WS-01 状态（A-WS-M-S-01 §2 save 保存机）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveState {
    Idle,
    Dirty,
    Saving,
    Saved,
    SaveError,
}

/// SM-WS-01 事件。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveEvent {
    Edit,
    Save,
    SaveOk,
    SaveFail,
    Retry,
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-001-RB-WS-WS-SAVE-002
 * type:     RB
 * chain:    WS-SAVE
 * rules:    BR-WS-PERSIST-001
 * boundary: in=SaveEvent | out=SaveState(noneWhenForbidden)
 */
/// SM-WS-01 转移引擎（enforcer of BR-WS-PERSIST-001）：
/// 返回 `None` = 无合法转移（含 forbidden：未经 Saving 不得直接 Saved）。
pub fn transition(state: SaveState, event: SaveEvent) -> Option<SaveState> {
    use SaveEvent::*;
    use SaveState::*;
    let next = match (state, event) {
        (Idle, Edit) => Dirty,
        (Dirty, Save) => Saving,
        (Saving, SaveOk) => Saved,
        (Saving, SaveFail) => SaveError,
        (SaveError, Retry) => Saving,
        (Saved, Edit) => Dirty,
        _ => return None,
    };
    Some(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_path(tag: &str) -> std::path::PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "binder_save_{}_{}.txt",
            tag,
            content_hash(tag.as_bytes())
        ));
        let _ = std::fs::remove_file(&p);
        p
    }

    // read_doc 回内容 + 哈希；非 UTF-8 报错。
    #[test]
    fn read_doc_returns_content_and_matching_baseline() {
        let path = tmp_path("readdoc");
        std::fs::write(&path, "标题\n正文").unwrap();
        let r = read_doc(&path).unwrap();
        assert_eq!(r.content, "标题\n正文");
        assert_eq!(r.baseline, content_hash("标题\n正文".as_bytes()));
        assert!(save_atomic(&path, "标题\n正文".as_bytes()).is_ok());
        std::fs::write(&path, [0xff, 0xfe, 0x00]).unwrap();
        let err = read_doc(&path).unwrap_err();
        assert_eq!(err.code, "WS_NOT_UTF8");
        let _ = std::fs::remove_file(&path);
    }

    // covers: BR-WS-PERSIST-001
    // 原子保存成功写入并返回内容哈希。
    #[test]
    fn atomic_save_writes_and_returns_baseline() {
        let path = tmp_path("atomic");
        let saved = save_atomic(&path, b"hello").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hello");
        assert_eq!(saved.baseline, content_hash(b"hello"));
        let saved2 = save_atomic(&path, b"hello world").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");
        assert_eq!(saved2.baseline, content_hash(b"hello world"));
        let _ = std::fs::remove_file(&path);
    }

    // covers: BR-WS-PERSIST-001
    // SM-WS-01 强制转移矩阵：正路 + forbidden。
    #[test]
    fn sm_ws01_transition_matrix() {
        use SaveEvent::*;
        use SaveState::*;
        assert_eq!(transition(Idle, Edit), Some(Dirty));
        assert_eq!(transition(Dirty, Save), Some(Saving));
        assert_eq!(transition(Saving, SaveOk), Some(Saved));
        assert_eq!(transition(Saved, Edit), Some(Dirty));
        assert_eq!(transition(Saving, SaveFail), Some(SaveError));
        assert_eq!(transition(SaveError, Retry), Some(Saving));
        assert_eq!(
            transition(Dirty, SaveOk),
            None,
            "未经 Saving 不得直接 Saved"
        );
        assert_eq!(transition(Saving, Edit), None, "落盘中不得静默丢弃");
        assert_eq!(transition(Saved, SaveOk), None);
        assert_eq!(transition(Idle, Save), None);
    }

    // covers: BR-WS-DATA-004
    #[test]
    fn binary_save_enforces_exclusive_create_conflict_idempotency_and_original_protection() {
        let dir = std::env::temp_dir().join(format!("binder_ws_xlsx_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let orig = dir.join("orig.xlsx");
        let copy = dir.join("orig.draft.xlsx");
        let hard = dir.join("hardlink.draft.xlsx");
        std::fs::write(&orig, b"original-bytes").unwrap();

        let s1 = create_exclusive_atomic(&copy, b"v1-bytes").unwrap();
        assert!(!s1.already_committed);
        let dup_err = create_exclusive_atomic(&copy, b"v2-bytes").unwrap_err();
        assert_eq!(dup_err.code, "WS_ALREADY_EXISTS");
        assert_eq!(std::fs::read(&copy).unwrap(), b"v1-bytes");

        let s2 = save_atomic_checked(&copy, Some(&s1.sha256), b"v2-bytes", false, Some(&orig))
            .unwrap();
        assert!(!s2.already_committed);
        assert_eq!(std::fs::read(&copy).unwrap(), b"v2-bytes");

        let s2_retry =
            save_atomic_checked(&copy, Some(&s1.sha256), b"v2-bytes", false, Some(&orig)).unwrap();
        assert!(s2_retry.already_committed);

        std::fs::write(&copy, b"external-edit").unwrap();
        let conflict =
            save_atomic_checked(&copy, Some(&s2.sha256), b"v3-bytes", false, Some(&orig))
                .unwrap_err();
        assert_eq!(conflict.code, "WS_SAVE_CONFLICT");
        assert_eq!(std::fs::read(&copy).unwrap(), b"external-edit");

        std::fs::hard_link(&orig, &hard).unwrap();
        let link_err =
            save_atomic_checked(&hard, None, b"evil", true, Some(&orig)).unwrap_err();
        assert_eq!(link_err.code, "WS_XLSX_ORIGINAL_PROTECTED");
        assert_eq!(std::fs::read(&orig).unwrap(), b"original-bytes");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
