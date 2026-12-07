/**
 * ED-XLSX-WP2-5 · Ribbon「公式」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SHEET_FORMULA_CATEGORIES, SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function FormulasTab() {
  const {
    onCheckFormulaErrors,
    onInsertAutoSum,
    onInsertFormulaPrefix,
    onRecalculate,
    onToggleFormulas,
    showFormulas,
  } = useSheetRibbonContext();

  return (
    <>
      <SheetRibbonGroup label="函数库">
        <button
          type="button"
          className="ed-rb-big"
          title="对当前选区下方/右侧插入自动求和 =SUM(...)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onInsertAutoSum}
        >
          <SheetIcon name="autoSum" size={20} />
          <span>自动求和</span>
        </button>

        {SHEET_FORMULA_CATEGORIES.map((cat) => (
          <SheetGlassMenu
            key={cat.id}
            label={`${cat.label}函数`}
            title={`浏览并插入${cat.label}类函数`}
            triggerClassName="ed-rb-big"
            panelWidth={228}
            trigger={
              <>
                <SheetIcon name="fxPicker" size={19} />
                <span>{cat.label} ▾</span>
              </>
            }
          >
            {(close) => (
              <div>
                <div className="sheet-menu-head">{cat.label}函数（点击插入）</div>
                {cat.items.map((item) => (
                  <button
                    key={item.fn}
                    type="button"
                    className="sheet-menu-item"
                    onClick={() => {
                      onInsertFormulaPrefix(item.fn);
                      close();
                    }}
                  >
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600 }}>{item.fn}</span>
                    <span style={{ color: "var(--ink-4)", fontSize: "11px" }}>{item.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </SheetGlassMenu>
        ))}
      </SheetRibbonGroup>

      <SheetRibbonGroup label="公式审核">
        <div className="ed-rb-stack">
          <button
            type="button"
            className={"ed-rb-med" + (showFormulas ? " active" : "")}
            title="切换显示公式源码 / 计算结果"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleFormulas}
          >
            <SheetIcon name="code" size={14} />
            <span>显示公式</span>
          </button>
          {onCheckFormulaErrors && (
            <button
              type="button"
              className="ed-rb-med"
              title="扫描当前工作表中的 #REF!/#DIV/0!/#NAME? 等错误"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onCheckFormulaErrors}
            >
              <SheetIcon name="errorCheck" size={14} />
              <span>错误检查</span>
            </button>
          )}
        </div>
      </SheetRibbonGroup>

      {onRecalculate && (
        <SheetRibbonGroup label="计算">
          <button
            type="button"
            className="ed-rb-big"
            title="刷新工作簿公式重算"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRecalculate}
          >
            <SheetIcon name="recalc" size={19} />
            <span>立即重算</span>
          </button>
        </SheetRibbonGroup>
      )}
    </>
  );
}
