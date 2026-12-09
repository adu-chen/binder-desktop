/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-320
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * term_ref: TERM-ED-013
 * boundary: in=CapturedMultiPageSnapshotZoomAndHandlers | out=TwoColumnSpreadPreviewAndJumpToSinglePage | does_not=mutate_pm_document
 */
/** 多页并排只读总览视图（从 Editor.tsx 拆出，P2-4 模块化）。 */

export interface MultiPageSnapshot {
  html: string;
  pages: Array<{ index: number; top: number; height: number; width: number }>;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-351
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SpreadViewProps | out=MultiPageSpreadSurface | does_not=own_pagination_geometry
 */
export function MultiPageSpreadView({
  data,
  zoom,
  onReturnSingle,
  onSelectPage,
}: {
  data: MultiPageSnapshot;
  zoom: number;
  onReturnSingle: () => void;
  onSelectPage: (pageTop: number) => void;
}) {
  return (
    <div className="ed-multi-page-wrap" aria-label="多页并排视图">
      <div className="ed-multi-page-bar">
        <span>多页并排视图（共 {data.pages.length} 页）· 点击任意页面返回单页编辑</span>
        <button type="button" className="ed-styles-edit-btn" onClick={onReturnSingle}>
          返回单页
        </button>
      </div>
      <div className={`ed-multi-page-grid${data.pages.length === 1 ? " is-single-card" : ""}`}>
        {data.pages.map((pg) => {
          const scaledW = Math.round(pg.width * zoom);
          const scaledH = Math.round(pg.height * zoom);
          return (
            <div
              key={pg.index}
              className="ed-multi-page-card"
              role="button"
              tabIndex={0}
              title={`点击跳转到第 ${pg.index + 1} 页编辑`}
              onClick={() => onSelectPage(pg.top)}
            >
              <div
                className="ed-multi-page-viewport"
                style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
              >
                <div
                  className="ed-multi-page-clone"
                  style={{
                    width: `${pg.width}px`,
                    transform: `scale(${zoom}) translateY(${-pg.top}px)`,
                    transformOrigin: "top left",
                  }}
                  dangerouslySetInnerHTML={{ __html: data.html }}
                />
              </div>
              <div className="ed-multi-page-num">第 {pg.index + 1} 页</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
