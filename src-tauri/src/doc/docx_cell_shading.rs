//! DOCX TableCellShading 恢复统计模型（TERM-DOC-005）。
//!
//! 统计 `native_docx` 直接面向对象 `word/document.xml` 中 `w:tcPr/w:shd` 与 HTML
//! `data-binder-cell-shading` / `background-color` 映射时的恢复率与未恢复项，供样式报告明示。

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-008
 * type:     DATA
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * term_ref: TERM-DOC-005
 * boundary: in=DocxTableCellShadingScan | out=CellShadingRecoveryCounts
 */
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct CellShadingRecovery {
    pub detected_shaded_cells: usize,
    pub restored_cells: usize,
    pub unrecovered_cells: usize,
}
