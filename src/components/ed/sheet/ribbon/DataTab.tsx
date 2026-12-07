/**
 * ED-XLSX-WP2-5 · Ribbon「数据」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function DataTab() {
  const {
    autoFilterActive,
    hasActiveFilters,
    onClearDataValidations,
    onClearFilters,
    onCopyMarkdown,
    onExportCsv,
    onRemoveDuplicates,
    onSetDataValidation,
    onOpenSortDialog,
    onSortAsc,
    onSortDesc,
    onToggleAutoFilter,
  } = useSheetRibbonContext();

  return (
    <>
      <SheetRibbonGroup label="排序和筛选">
        <button
          type="button"
          className="ed-rb-big"
          title="按当前列升序排列（自动保留表头）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSortAsc}
        >
          <SheetIcon name="sortAsc" size={20} />
          <span>升序</span>
        </button>
        <button
          type="button"
          className="ed-rb-big"
          title="按当前列降序排列（自动保留表头）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSortDesc}
        >
          <SheetIcon name="sortDesc" size={20} />
          <span>降序</span>
        </button>
        <button
          type="button"
          className="ed-rb-med"
          title="按多个排序列排序（自定义排序）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpenSortDialog}
        >
          <SheetIcon name="sortAsc" size={14} />
          <span>自定义排序</span>
        </button>
        <button
          type="button"
          className={"ed-rb-big" + (autoFilterActive ? " active" : "")}
          title="智能跳过合并标题行开启/关闭自动筛选"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleAutoFilter}
        >
          <SheetIcon name="filter" size={20} />
          <span>自动筛选</span>
        </button>
        <button
          type="button"
          className="ed-rb-med"
          disabled={!hasActiveFilters}
          title="清除全部列筛选条件"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClearFilters}
        >
          <SheetIcon name="filterClear" size={14} />
          <span>清除筛选</span>
        </button>
      </SheetRibbonGroup>

      <SheetRibbonGroup label="数据工具">
        {onSetDataValidation && (
          <SheetGlassMenu
            label="数据验证"
            title="设置或清除下拉列表数据验证"
            triggerClassName="ed-rb-big"
            panelWidth={168}
            trigger={
              <>
                <SheetIcon name="dataValidation" size={20} />
                <span>数据验证 ▾</span>
              </>
            }
          >
            {(close) => (
              <div>
                <button
                  type="button"
                  className="sheet-menu-item"
                  onClick={() => {
                    onSetDataValidation();
                    close();
                  }}
                >
                  <span>设置下拉列表…</span>
                </button>
                {onClearDataValidations && (
                  <button
                    type="button"
                    className="sheet-menu-item"
                    onClick={() => {
                      onClearDataValidations();
                      close();
                    }}
                  >
                    <span>清除本表验证规则</span>
                  </button>
                )}
              </div>
            )}
          </SheetGlassMenu>
        )}
        {onRemoveDuplicates && (
          <button
            type="button"
            className="ed-rb-big"
            title="删除当前选区中重复的数据行（单次事务可撤销）"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRemoveDuplicates}
          >
            <SheetIcon name="dedupe" size={20} />
            <span>删除重复</span>
          </button>
        )}
      </SheetRibbonGroup>

      <SheetRibbonGroup label="导出与协作">
        <button
          type="button"
          className="ed-rb-big"
          title="导出当前工作表为 UTF-8 CSV"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onExportCsv}
        >
          <SheetIcon name="export" size={20} />
          <span>导出 CSV</span>
        </button>
        {onCopyMarkdown && (
          <button
            type="button"
            className="ed-rb-big"
            title="将当前选区复制为 Markdown 表格"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCopyMarkdown}
          >
            <SheetIcon name="markdown" size={20} />
            <span>复制 MD</span>
          </button>
        )}
      </SheetRibbonGroup>
    </>
  );
}
