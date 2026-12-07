//! WP-2.2 · 活跃基线包围盒读取的会话级加速层（ED-EDIT / BR-ED-DATA-011）。
//!
//! 事务提交、撤销/重做、草稿暂存与单卡回滚在锁外都要读取「活跃基线对应包围盒」以构造精确
//! `inverse_patches` 与 `before` 样本。历史实现对每次调用都 `active_base.load_bytes()` 整份解压
//! `.xlsx`（万行工作簿是数十至数百毫秒级开销，且每次编辑都要付一次）。
//!
//! 本模块统一走 `XlsxSession::archive_cache`（工作表 XML + 稀疏行锚点 + 共享字符串表）做定点切片，
//! 仅当会话没有缓存（原始文件 > 50 MB 等）或缓存缺表时才回退到基线字节读取。
//!
//! 语义保真约束：
//! - 单表范围读取失败与历史实现一致按「跳过该表」处理，不改变任何逆操作构造结果；
//! - 需要字节回退时 `load_bytes()` 的错误仍然上抛，调用方可据此整批拒绝（绝不带着空
//!   `disk_cells` 去构造 `Clear` 逆操作，避免撤销时误清空真实值）。

use super::*;
use crate::doc::native_xlsx::{
    read_range_from_bytes, read_range_from_sheet_cache, XlsxCell,
};
use crate::ipc::IpcError;
use std::collections::HashMap;
use std::sync::Arc;

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-345
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetCellCoord | out=SheetBoundsMapForBaseRead | effect=memory | does_not=readDiskOrMutateSessionState
 */
/// 把单个坐标累加进「工作表 -> 包围盒」映射（`(min_row, max_row, min_col, max_col)`）。
pub(super) fn accumulate_bounds(
    bounds_by_sheet: &mut HashMap<String, (u32, u32, u32, u32)>,
    sheet_id: &str,
    row: u32,
    col: u32,
) {
    bounds_by_sheet
        .entry(sheet_id.to_string())
        .and_modify(|b| {
            b.0 = b.0.min(row);
            b.1 = b.1.max(row);
            b.2 = b.2.min(col);
            b.3 = b.3.max(col);
        })
        .or_insert((row, row, col, col));
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-346
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetCellBoundsAndSessionArchiveCache | out=BaseCellMapForInverseConstruction | effect=memory | does_not=writeDiskOrMutateSessionState
 */
/// 读取多工作表包围盒内的活跃基线单元格（缓存优先，字节回退兜底）。
///
/// - 所有目标表都能被会话归档缓存覆盖时，完全不解压基线字节；
/// - 存在缓存缺失的表时才 `load_bytes()`（失败一律上抛，由调用方整批拒绝）；
/// - `strict_reads = true` 时单表范围读取错误上抛（用于必须拿到真实 before 值才能构造逆操作的
///   写入路径）；`false` 时与历史实现一致跳过该表（用于展示性补齐的读路径）。
pub(super) fn read_base_cells_for_bounds(
    cache: Option<&SessionArchiveCache>,
    active_base: &BaseBytesRef,
    bounds_by_sheet: &HashMap<String, (u32, u32, u32, u32)>,
    max_cells: usize,
    strict_reads: bool,
) -> Result<HashMap<(String, u32, u32), XlsxCell>, IpcError> {
    let mut cells: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    if bounds_by_sheet.is_empty() {
        return Ok(cells);
    }
    let cache_covers_all = cache
        .map(|cache| {
            bounds_by_sheet
                .keys()
                .all(|sheet_id| cache.sheet(sheet_id).is_some())
        })
        .unwrap_or(false);
    // 仅在缓存无法完全覆盖时才付一次解压成本；回退路径的可读性错误保持上抛。
    let fallback_bytes: Option<Arc<Vec<u8>>> = if cache_covers_all {
        None
    } else {
        Some(active_base.load_bytes()?)
    };

    for (sheet_id, (r0, r1, c0, c1)) in bounds_by_sheet {
        let cached = cache.and_then(|cache| cache.sheet(sheet_id));
        let range = if let Some(sheet) = cached {
            let shared_strings = cache.map(|cache| cache.shared_strings.as_ref());
            read_range_from_sheet_cache(
                &sheet.xml,
                &sheet.anchors,
                shared_strings.map(Vec::as_slice).unwrap_or(&[]),
                &sheet.sheet_id,
                &sheet.name,
                sheet.total_rows,
                sheet.total_cols,
                *r0,
                *r1,
                *c0,
                *c1,
                max_cells,
            )
        } else {
            match fallback_bytes.as_deref() {
                Some(bytes) => read_range_from_bytes(bytes, sheet_id, *r0, *r1, *c0, *c1, max_cells),
                None => continue,
            }
        };
        match range {
            Ok(range) => {
                for cell in range.cells {
                    cells.insert((sheet_id.clone(), cell.row, cell.col), cell);
                }
            }
            Err(error) => {
                if strict_reads {
                    return Err(error);
                }
            }
        }
    }
    Ok(cells)
}
