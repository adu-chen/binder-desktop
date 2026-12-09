import type { PptxOp, SlideProjection } from "../../../services/docServicePptx";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-391
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SlideNotesDrawerProps | out=SlideNotesDrawerSurface | does_not=own_db_truth
 */
export function SlideNotesDrawer({
  open,
  activeProjSlide,
  onToggle,
  onCommitOps,
}: {
  open: boolean;
  activeProjSlide: SlideProjection | null;
  onToggle: () => void;
  onCommitOps: (ops: PptxOp[]) => void;
}) {
  if (!open || !activeProjSlide) return null;
  const notesText = activeProjSlide.notesText ?? "";

  return (
    <div
      data-testid="pptx-notes-drawer"
      style={{
        borderTop: "0.5px solid var(--rule, #e5e7eb)",
        background: "var(--bg-card, #ffffff)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 12px",
          background: "var(--bg-subtle, #f8f6f2)",
          borderBottom: open ? "0.5px solid var(--rule-faint, #ebe7e0)" : "none",
          fontSize: "11px",
          color: "var(--ink-2, #475569)",
        }}
      >
        <span style={{ fontWeight: 600 }}>
          演讲者备注{notesText.trim().length > 0 ? `（${notesText.trim().length} 字）` : ""}
        </span>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid="pptx-notes-drawer-toggle"
          onClick={onToggle}
          style={{ fontSize: "11px", padding: "1px 6px" }}
        >
          关闭
        </button>
      </div>
      {open && (
        <div style={{ padding: "8px 12px" }}>
          <textarea
            aria-label="演讲者备注"
            data-testid="pptx-notes-input"
            rows={3}
            placeholder="点击此处输入当前幻灯片的演讲者备注…"
            defaultValue={notesText}
            // Reset only when the slide changes: a bumped revision (any committed op) must not
            // discard notes the user is still typing (S7).
            key={`notes-${activeProjSlide.slidePart}`}
            onBlur={(e) => {
              if (e.target.value !== notesText) {
                onCommitOps([
                  {
                    kind: "set_slide_notes",
                    slidePart: activeProjSlide.slidePart,
                    text: e.target.value,
                  },
                ]);
              }
            }}
            style={{
              width: "100%",
              resize: "vertical",
              padding: "6px 8px",
              fontFamily: "inherit",
              fontSize: "12px",
              borderRadius: "4px",
              border: "0.5px solid var(--rule, #d1d5db)",
              background: "var(--bg-page, #fcfbf9)",
            }}
          />
        </div>
      )}
    </div>
  );
}
