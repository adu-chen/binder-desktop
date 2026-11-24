import { useEffect, useRef, useState } from "react";
import { useAssistStore } from "../../store/assistStore";

/**
 * ⌘J Autocomplete 浮层（TERM-AG-004 · AG-ASSIST / BR-AG-STATE-003）。
 * 光标处低权重浮层，3 条续写建议，↑/↓ 切换高亮，Tab/↩ 采纳高亮项，数字键 1-3 直选。
 * **不产出 DiffCard、不进入 Diff 链路**。
 */
interface Props {
  onPick: (text: string) => void;
  onDismiss: () => void;
  isKeyboardScope?: (event: KeyboardEvent) => boolean;
}

const IME_POST_COMPOSITION_GUARD_MS = 10;

/**
 * @GOV
 * codes:    BR-AG-STATE-003-RB-AG-AG-ASSIST-009
 * type:     RB
 * chain:    AG-ASSIST
 * rules:    BR-AG-STATE-003
 * term_ref: TERM-AG-004
 * boundary: in=AutocompleteAssistViewState | consumer=BR-AG-STATE-003
 *           | out=AutocompleteOverlay(threeCandidatesOrEmptyStateWithDiagnosticReason)
 *           | does_not=expose_internal_failure_as_user_error_or_drop_diagnostic_reason
 */
export function AutocompleteOverlay({ onPick, onDismiss, isKeyboardScope }: Props) {
  const { kind, anchor, suggestions, generating, autocompleteFailureReason } = useAssistStore();
  const [activeIndex, setActiveIndex] = useState(0);
  const compositionEndUntilRef = useRef(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [kind, suggestions]);

  useEffect(() => {
    if (kind !== "autocomplete") return;
    const onCompositionEnd = () => {
      compositionEndUntilRef.current = Date.now() + IME_POST_COMPOSITION_GUARD_MS;
    };
    const handler = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        Date.now() < compositionEndUntilRef.current ||
        (isKeyboardScope && !isKeyboardScope(e))
      ) {
        return;
      }
      if (e.key === "ArrowDown" && suggestions.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
      } else if (e.key === "ArrowUp" && suggestions.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
      } else if (e.key === "Tab" || e.key === "Enter") {
        const picked = suggestions[activeIndex] ?? suggestions[0];
        if (picked) {
          e.preventDefault();
          e.stopPropagation();
          onPick(picked);
        } else if (e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (/^[1-3]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (suggestions[idx]) {
          e.preventDefault();
          e.stopPropagation();
          onPick(suggestions[idx]);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener("compositionend", onCompositionEnd, true);
    // 捕获阶段拦截，避免 ProseMirror 先一步消费方向键/回车/数字键而误改文档并关闭浮层。
    window.addEventListener("keydown", handler, true);
    return () => {
      window.removeEventListener("compositionend", onCompositionEnd, true);
      window.removeEventListener("keydown", handler, true);
    };
  }, [kind, suggestions, activeIndex, onPick, onDismiss, isKeyboardScope]);

  if (kind !== "autocomplete" || !anchor) return null;

  return (
    <div
      className="assist-ac"
      data-placement={anchor.placement}
      data-failure-reason={autocompleteFailureReason ?? undefined}
      style={{ left: anchor.x, top: anchor.y, width: anchor.width }}
    >
      <div className="label assist-ac-head">⌘J 续写 · ↑↓/Tab/↩/1-3 采纳</div>
      {generating && suggestions.length === 0 && <div className="assist-ac-item">生成中…</div>}
      {!generating && suggestions.length === 0 && <div className="assist-ac-item assist-ac-empty">暂无可用续写</div>}
      {suggestions.map((s, i) => (
        <button
          key={i}
          className="assist-ac-item"
          data-active={i === activeIndex ? "true" : undefined}
          aria-selected={i === activeIndex}
          onMouseEnter={() => setActiveIndex(i)}
          onClick={() => onPick(s)}
        >
          <span className="assist-ac-num">{i + 1}</span>
          <span className="assist-ac-text">{s}</span>
        </button>
      ))}
    </div>
  );
}
