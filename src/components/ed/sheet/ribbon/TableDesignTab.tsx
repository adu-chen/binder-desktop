/**
 * ED-XLSX-WP2-5 · Ribbon「筛选表（动态上下文）」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function TableDesignTab() {
  const {
    hasActiveFilters,
    onApplyZebraStripes,
    onClearFilters,
    onCopyMarkdown,
    onExportCsv,
    onFreezeFilterHeader,
    onInsertTotalRow,
    onToggleAutoFilter,
  } = useSheetRibbonContext();

  return (
    <>
      <SheetRibbonGroup label="筛选控制">
        <button
          type="button"
          className="ed-rb-big"
          disabled={!hasActiveFilters}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClearFilters}
        >
          <SheetIcon name="filterClear" size={20} />
          <span>清除筛选</span>
        </button>
        <button
          type="button"
          className="ed-rb-big"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleAutoFilter}
        >
          <SheetIcon name="close" size={20} />
          <span>关闭筛选</span>
        </button>
      </SheetRibbonGroup>

      <SheetRibbonGroup label="表结构">
        <div className="ed-rb-stack">
          {onFreezeFilterHeader && (
            <button
              type="button"
              className="ed-rb-med"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onFreezeFilterHeader}
            >
              <SheetIcon name="freeze" size={14} />
              <span>冻结表头行</span>
            </button>
          )}
          {onApplyZebraStripes && (
            <button
              type="button"
              className="ed-rb-med"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onApplyZebraStripes}
            >
              <SheetIcon name="tableBandedRows" size={14} />
              <span>应用暖纸斑马纹</span>
            </button>
          )}
        </div>
        {onInsertTotalRow && (
          <button
            type="button"
            className="ed-rb-big"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onInsertTotalRow}
          >
            <SheetIcon name="autoSum" size={19} />
            <span>插入汇总行</span>
          </button>
        )}
      </SheetRibbonGroup>

      <SheetRibbonGroup label="区域输出">
        <button
          type="button"
          className="ed-rb-big"
          title="仅导出当前可见筛选行至 UTF-8 CSV"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onExportCsv}
        >
          <SheetIcon name="export" size={19} />
          <span>导出筛选 CSV</span>
        </button>
        {onCopyMarkdown && (
          <button
            type="button"
            className="ed-rb-big"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCopyMarkdown}
          >
            <SheetIcon name="markdown" size={19} />
            <span>复制 MD</span>
          </button>
        )}
      </SheetRibbonGroup>
    </>
  );
}
