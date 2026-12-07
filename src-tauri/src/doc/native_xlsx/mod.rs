//! W2 · 纯 Rust 原生标准 XLSX 读写与字节级局部补丁引擎（DOC-CONVERT / BR-DOC-DATA-004 / X-SEQ-004）
//!
//! WP-1.1 模块化拆分：对外 100% 兼容 re-export 全部公开符号与常量。

mod charts;
mod reader;
mod structure;
mod types;
mod writer_parts;
mod writer_sheet;
pub mod zip_safety;

#[cfg(test)]
mod tests;

pub use reader::*;
pub use structure::*;
pub use types::*;
pub use writer_parts::*;
pub use writer_sheet::{WorksheetChildSlot, WorksheetOrderedPatcher};
pub use zip_safety::{
    preflight_validate_zip, read_zip_part_bounded, PackageSecurityKind, ZipSafetyLimits,
};

use charts::*;
use writer_sheet::*;
use zip_safety::{open_and_validate_zip, read_zip_part, read_zip_part_optional};
