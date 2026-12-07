//! WP-1.1 · XLSX ZIP 安全与解压炸弹硬门禁（DOC-CONVERT / BR-DOC-DATA-004）
//!
//! 在将任何条目解压入内存之前，仅凭 ZIP 中央目录元信息拦截：
//! - 加密/旧版 OLE2 复合文档（`DOC_XLSX_ENCRYPTED_OR_LEGACY`）
//! - 数字签名包（`DOC_XLSX_SIGNED_UNSUPPORTED`）
//! - 含 VBA 宏工程 `xl/vbaProject.bin` 的 `.xlsm`/伪装 `.xlsx`（`DOC_XLSX_MACRO_UNSUPPORTED`）
//! - 超条目数/超包体积/超单部件体积/超总解压体积/异常高压缩比炸弹（`DOC_XLSX_ZIP_LIMIT_EXCEEDED`）
//! 并在实际流式读取阶段使用 `take(limit + 1)` 二次封顶，防御伪造中央目录 `uncompressed_size`。

use crate::ipc::IpcError;
use std::collections::HashSet;
use std::io::{Cursor, Read};
use zip::ZipArchive;

/// XLSX ZIP 安全与解压炸弹硬上限（对齐 DOCX / PPTX 安全红线）。
#[derive(Debug, Clone, Copy)]
pub struct ZipSafetyLimits {
    pub max_entries: usize,
    pub max_file_bytes: u64,
    pub max_part_uncompressed_bytes: u64,
    pub max_total_uncompressed_bytes: u64,
    /// 仅对解压体积 > 1 MB 的条目检压缩比，防合法小空白 XML 误杀。
    pub max_compression_ratio: f64,
}

impl Default for ZipSafetyLimits {
    fn default() -> Self {
        Self {
            max_entries: 10_000,
            max_file_bytes: 100 * 1024 * 1024,
            max_part_uncompressed_bytes: 64 * 1024 * 1024,
            max_total_uncompressed_bytes: 256 * 1024 * 1024,
            max_compression_ratio: 100.0,
        }
    }
}

/// 工作簿包安全预检分类。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackageSecurityKind {
    CleanXlsx,
    EncryptedOrLegacyOle2,
    SignedPackage,
    MacroEnabledVba,
    ZipBombExceeded(String),
}

const RATIO_CHECK_MIN_UNCOMPRESSED_BYTES: u64 = 1024 * 1024;

/// 在解压任何条目入内存之前，仅凭魔数与 ZIP 中央目录完成安全与炸弹预检（BR-DOC-DATA-004）。
pub fn preflight_validate_zip(
    bytes: &[u8],
    limits: &ZipSafetyLimits,
) -> Result<PackageSecurityKind, IpcError> {
    // 1. 识别 OLE2 复合文档（加密 XLSX 或旧版 .xls）
    if bytes.len() >= 8 && bytes[..8] == [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Ok(PackageSecurityKind::EncryptedOrLegacyOle2);
    }

    // 2. 压缩包总字节硬上限
    if (bytes.len() as u64) > limits.max_file_bytes {
        return Ok(PackageSecurityKind::ZipBombExceeded(format!(
            "压缩包体积 {} 字节超过安全上限 {} 字节",
            bytes.len(),
            limits.max_file_bytes
        )));
    }

    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("无法解析标准 XLSX 压缩包: {e}"),
            false,
            false,
        )
    })?;

    if archive.len() > limits.max_entries {
        return Ok(PackageSecurityKind::ZipBombExceeded(format!(
            "ZIP 条目数 {} 超过安全上限 {}",
            archive.len(),
            limits.max_entries
        )));
    }

    let mut total_uncompressed: u64 = 0;
    let mut seen_names: HashSet<String> = HashSet::with_capacity(archive.len());

    for i in 0..archive.len() {
        let entry = archive.by_index_raw(i).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_INVALID_ARCHIVE",
                &format!("读取 XLSX 条目元信息失败: {e}"),
                false,
                false,
            )
        })?;
        let name = entry.name().to_string();
        if !seen_names.insert(name.clone()) {
            return Ok(PackageSecurityKind::ZipBombExceeded(format!(
                "ZIP 包含重复条目: {name}"
            )));
        }
        let name_lower = name.to_ascii_lowercase();
        if name_lower.starts_with("_xmlsignatures/") || name_lower.ends_with(".psig") {
            return Ok(PackageSecurityKind::SignedPackage);
        }
        if name_lower == "encryptioninfo" || name_lower == "encryptedpackage" {
            return Ok(PackageSecurityKind::EncryptedOrLegacyOle2);
        }
        if name_lower == "xl/vbaproject.bin" || name_lower.ends_with("/vbaproject.bin") {
            return Ok(PackageSecurityKind::MacroEnabledVba);
        }

        let uncomp = entry.size();
        let comp = entry.compressed_size();
        if uncomp > limits.max_part_uncompressed_bytes {
            return Ok(PackageSecurityKind::ZipBombExceeded(format!(
                "部件 {name} 解压体积 {uncomp} 字节超过单部件上限 {} 字节",
                limits.max_part_uncompressed_bytes
            )));
        }
        total_uncompressed = total_uncompressed.saturating_add(uncomp);
        if total_uncompressed > limits.max_total_uncompressed_bytes {
            return Ok(PackageSecurityKind::ZipBombExceeded(format!(
                "工作簿总解压体积 {total_uncompressed} 字节超过上限 {} 字节",
                limits.max_total_uncompressed_bytes
            )));
        }
        if uncomp > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES {
            let ratio = if comp == 0 {
                f64::INFINITY
            } else {
                (uncomp as f64) / (comp as f64)
            };
            if ratio > limits.max_compression_ratio {
                return Ok(PackageSecurityKind::ZipBombExceeded(format!(
                    "部件 {name} 压缩比 {ratio:.1}x 超过安全上限 {:.1}x（疑似 ZIP 炸弹）",
                    limits.max_compression_ratio
                )));
            }
        }
    }

    Ok(PackageSecurityKind::CleanXlsx)
}

/// 将预检分类转为统一安全错误（`CleanXlsx` 返回 `Ok(())`）。
pub(crate) fn enforce_package_security(kind: PackageSecurityKind) -> Result<(), IpcError> {
    match kind {
        PackageSecurityKind::CleanXlsx => Ok(()),
        PackageSecurityKind::EncryptedOrLegacyOle2 => Err(IpcError::new(
            "DOC_XLSX_ENCRYPTED_OR_LEGACY",
            "该文件为加密工作簿或旧版二进制格式，不支持进入可编辑工作簿链",
            false,
            false,
        )),
        PackageSecurityKind::SignedPackage => Err(IpcError::new(
            "DOC_XLSX_SIGNED_UNSUPPORTED",
            "已数字签名的工作簿不支持直接编辑",
            false,
            false,
        )),
        PackageSecurityKind::MacroEnabledVba => Err(IpcError::new(
            "DOC_XLSX_MACRO_UNSUPPORTED",
            "检测到 VBA 宏工程（xl/vbaProject.bin），暂不支持直接编辑带宏工作簿",
            false,
            false,
        )),
        PackageSecurityKind::ZipBombExceeded(reason) => Err(IpcError::new(
            "DOC_XLSX_ZIP_LIMIT_EXCEEDED",
            &format!("工作簿安全预检拦截：{reason}"),
            false,
            false,
        )),
    }
}

/// 受限字节流读取（实际读取阶段以 `take(max_bytes + 1)` 二次封顶，防御伪造中央目录 `uncompressed_size`）。
pub fn read_zip_part_bounded(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    part_name: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, IpcError> {
    let entry = archive.by_name(part_name).map_err(|_| {
        IpcError::new(
            "DOC_XLSX_PART_MISSING",
            &format!("工作簿缺少必需部件: {part_name}"),
            false,
            false,
        )
    })?;
    read_entry_bounded(entry, part_name, max_bytes)
}

pub(crate) fn read_entry_bounded<R: Read>(
    entry: R,
    part_name: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, IpcError> {
    let mut out = Vec::new();
    let mut limited = entry.take(max_bytes.saturating_add(1));
    limited.read_to_end(&mut out).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("读取工作簿部件 {part_name} 失败: {e}"),
            false,
            false,
        )
    })?;
    if (out.len() as u64) > max_bytes {
        return Err(IpcError::new(
            "DOC_XLSX_ZIP_LIMIT_EXCEEDED",
            &format!(
                "部件 {part_name} 实际解压体积超过安全上限 {max_bytes} 字节（疑似伪造中央目录头）"
            ),
            false,
            false,
        ));
    }
    Ok(out)
}

pub(super) fn open_and_validate_zip(bytes: &[u8]) -> Result<ZipArchive<Cursor<&[u8]>>, IpcError> {
    let limits = ZipSafetyLimits::default();
    let kind = preflight_validate_zip(bytes, &limits)?;
    enforce_package_security(kind)?;
    ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("无法解析标准 XLSX 压缩包: {e}"),
            false,
            false,
        )
    })
}

pub(super) fn read_zip_part(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    name: &str,
) -> Result<Vec<u8>, IpcError> {
    let limits = ZipSafetyLimits::default();
    read_zip_part_bounded(archive, name, limits.max_part_uncompressed_bytes)
}

pub(super) fn read_zip_part_optional(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    name: &str,
) -> Result<Option<Vec<u8>>, IpcError> {
    let limits = ZipSafetyLimits::default();
    match archive.by_name(name) {
        Ok(entry) => Ok(Some(read_entry_bounded(
            entry,
            name,
            limits.max_part_uncompressed_bytes,
        )?)),
        Err(zip::result::ZipError::FileNotFound) => Ok(None),
        Err(e) => Err(IpcError::new(
            "DOC_XLSX_INVALID_ARCHIVE",
            &format!("访问工作簿部件 {name} 失败: {e}"),
            false,
            false,
        )),
    }
}
