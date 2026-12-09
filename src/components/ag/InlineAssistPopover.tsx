import { useEffect, useRef, useState } from "react";
import { useAssistStore } from "../../store/assistStore";

/**
 * ⌘K InlineAssist 弹窗（TERM-AG-003 · AG-ASSIST / BR-AG-STATE-003）。
 * 选区上方对话弹窗：输入指令 → 生成 → 预览 → Apply 直接替换选区。
 * **不产出 DiffCard、不进入 Diff 链路**——与 Chat Diff 严格区分。
 */
interface Props {
  onGenerate: (instruction: string) => void;
  onApply: (text: string) => void;
  onDismiss: () => void;
}

const IME_POST_COMPOSITION_GUARD_MS = 10;

const QUICK_CHIPS: ReadonlyArray<{ label: string; prompt: string }> = [
  { label: "润色", prompt: "润色文字，使表达更流畅自然，保留原意" },
  { label: "精简", prompt: "精简冗长表述，保留核心信息" },
  { label: "扩写", prompt: "适度扩写细节，使论述更充实完整" },
  { label: "纠错", prompt: "修正错别字、语法与标点问题，尽量不改原意" },
];

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-026
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=InlineAssistPopoverProps | out=InlineAssistPopoverSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function InlineAssistPopover({ onGenerate, onApply, onDismiss }: Props) {
  const { kind, anchor, selectionText, inlinePreview, inlineError, generating, target } = useAssistStore();
  const [instruction, setInstruction] = useState("");
  const composingRef = useRef(false);
  const compositionEndUntilRef = useRef(0);
  useEffect(() => {
    if (kind !== "inline") {
      setInstruction("");
      composingRef.current = false;
      compositionEndUntilRef.current = 0;
    }
  }, [kind]);
  if (kind !== "inline" || !anchor) return null;
  const cursorMode = target?.mode === "cursor";

  const isImeEvent = (e: React.KeyboardEvent): boolean =>
    composingRef.current ||
    e.nativeEvent.isComposing ||
    e.keyCode === 229 ||
    Date.now() < compositionEndUntilRef.current;

  return (
    <div
      className="assist-pop"
      data-placement={anchor.placement}
      style={{ left: anchor.x, top: anchor.y, width: anchor.width }}
      role="dialog"
      onKeyDown={(e) => {
        if (isImeEvent(e)) return;
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && inlinePreview && !generating) {
          e.preventDefault();
          onApply(inlinePreview);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="assist-pop-head">
        <span className="label">⌘K 局部修改</span>
        <span className="assist-pop-sel">
          {cursorMode ? "光标处插入" : `“${selectionText.slice(0, 24)}${selectionText.length > 24 ? "…" : ""}”`}
        </span>
      </div>
      <input
        className="assist-pop-input"
        autoFocus
        placeholder={cursorMode ? "要在光标处插入什么…" : "如何修改选中内容…"}
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
          compositionEndUntilRef.current = Date.now() + IME_POST_COMPOSITION_GUARD_MS;
        }}
        onKeyDown={(e) => {
          if (isImeEvent(e)) return;
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && inlinePreview && !generating) {
            e.preventDefault();
            e.stopPropagation();
            onApply(inlinePreview);
          } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !generating && instruction.trim()) {
            e.preventDefault();
            e.stopPropagation();
            onGenerate(instruction.trim());
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onDismiss();
          }
        }}
      />
      {!cursorMode && !generating && !inlinePreview && (
        <div className="assist-pop-chips" role="group" aria-label="快捷写作指令">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="assist-pop-chip"
              onClick={() => {
                setInstruction(chip.prompt);
                onGenerate(chip.prompt);
              }}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}
      {generating && (
        <div className="assist-pop-hint-row">
          <span className="assist-pop-hint">生成中…</span>
          <button type="button" className="assist-pop-cancel" onClick={onDismiss}>
            取消
          </button>
        </div>
      )}
      {inlineError && !generating && (
        <div className="assist-pop-error" role="alert">
          {inlineError}
        </div>
      )}
      {inlinePreview && (
        <>
          <div className="assist-pop-preview">{inlinePreview}</div>
          {!generating && (
            <div className="assist-pop-actions">
              <button type="button" onClick={() => onApply(inlinePreview)}>
                {cursorMode ? "Apply（插入 · ⌘↩）" : "Apply（替换选区 · ⌘↩）"}
              </button>
              <span className="label">不进 Diff 链路</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
