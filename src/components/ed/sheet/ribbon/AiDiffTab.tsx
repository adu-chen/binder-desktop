/**
 * ED-XLSX-WP2-5 · Ribbon「AI 提案（动态上下文）」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function AiDiffTab() {
  const {
    onAcceptAllProposals,
    onAcceptCurrentProposal,
    onAskAgentAboutProposal,
    onFocusProposal,
    onRejectAllProposals,
    onRejectCurrentProposal,
    pendingProposalsCount,
  } = useSheetRibbonContext();

  return (
    <>
      <SheetRibbonGroup label="提案定位">
        <button
          type="button"
          className="ed-rb-big"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onFocusProposal?.("current")}
        >
          <SheetIcon name="find" size={19} />
          <span>定位变更区</span>
        </button>
        <div className="ed-rb-stack">
          <button
            type="button"
            className="ed-rb-med"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onFocusProposal?.("prev")}
          >
            <SheetIcon name="pagePrev" size={14} />
            <span>上一条</span>
          </button>
          <button
            type="button"
            className="ed-rb-med"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onFocusProposal?.("next")}
          >
            <SheetIcon name="pageNext" size={14} />
            <span>下一条</span>
          </button>
        </div>
      </SheetRibbonGroup>

      <SheetRibbonGroup label="范围裁决">
        <div className="ed-rb-stack">
          {onAcceptCurrentProposal && (
            <button
              type="button"
              className="ed-rb-med active"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onAcceptCurrentProposal}
            >
              <SheetIcon name="check" size={14} />
              <span>接受当前</span>
            </button>
          )}
          {onRejectCurrentProposal && (
            <button
              type="button"
              className="ed-rb-med"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onRejectCurrentProposal}
            >
              <SheetIcon name="close" size={14} />
              <span>拒绝当前</span>
            </button>
          )}
        </div>
        <button
          type="button"
          className="ed-rb-big active"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onAcceptAllProposals?.()}
        >
          <SheetIcon name="check" size={20} />
          <span>接受全部 ({pendingProposalsCount})</span>
        </button>
        <button
          type="button"
          className="ed-rb-big"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onRejectAllProposals?.()}
        >
          <SheetIcon name="close" size={20} />
          <span>拒绝全部</span>
        </button>
      </SheetRibbonGroup>

      <SheetRibbonGroup label="Agent 协同">
        <button
          type="button"
          className="ed-rb-big"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onAskAgentAboutProposal?.()}
        >
          <SheetIcon name="citeAi" size={20} />
          <span>追问此提案</span>
        </button>
      </SheetRibbonGroup>
    </>
  );
}
