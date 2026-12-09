import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export interface StructuredQuestionOption {
  label: string;
  displayLabel: string;
  description?: string | null;
  recommended?: boolean;
}

export interface StructuredQuestionPayload {
  question: string;
  context?: string | null;
  allowFreeform?: boolean;
  options: StructuredQuestionOption[];
}

export interface QuestionDecisionAnswer {
  selectedLabel?: string;
  freeformText?: string;
}

/** 从 DecisionRequest.payload 安全解析 ask_user_question 生成的 questionPayload。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-026
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=QuestionPayload | out=ParsedQuestionPayload | does_not=own_decision
 */
export function parseQuestionPayload(payload: unknown): StructuredQuestionPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const qp = (payload as Record<string, unknown>).questionPayload;
  if (!qp || typeof qp !== "object") return null;
  const record = qp as Record<string, unknown>;
  if (typeof record.question !== "string" || !record.question.trim()) return null;
  if (!Array.isArray(record.options) || record.options.length === 0) return null;
  const options: StructuredQuestionOption[] = [];
  for (const item of record.options) {
    if (!item || typeof item !== "object") continue;
    const opt = item as Record<string, unknown>;
    if (typeof opt.label !== "string" || !opt.label.trim()) continue;
    options.push({
      label: opt.label.trim(),
      displayLabel: typeof opt.displayLabel === "string" && opt.displayLabel.trim()
        ? opt.displayLabel.trim()
        : opt.label.trim(),
      description: typeof opt.description === "string" ? opt.description.trim() : null,
      recommended: opt.recommended === true,
    });
  }
  if (options.length === 0) return null;
  return {
    question: record.question.trim(),
    context: typeof record.context === "string" && record.context.trim() ? record.context.trim() : null,
    allowFreeform: record.allowFreeform !== false,
    options,
  };
}

/**
 * 结构化澄清卡片（接管 Composer 上方裁决区）：
 * 消费后端 ask_user_question 编译的 questionPayload，提供单选、推荐预选、自由补充与三层 IME 防护。
 */
export function QuestionDecisionCard({
  question,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  question: StructuredQuestionPayload;
  busy: boolean;
  error: string;
  onSubmit: (answer: QuestionDecisionAnswer) => void;
  onCancel: () => void;
}) {
  const recommendedIndex = Math.max(
    0,
    question.options.findIndex((opt) => opt.recommended),
  );
  const [selectedIndex, setSelectedIndex] = useState<number>(recommendedIndex);
  const [freeform, setFreeform] = useState("");
  const lastCompositionEndRef = useRef(0);

  useEffect(() => {
    setSelectedIndex(recommendedIndex);
    setFreeform("");
  }, [question.question, recommendedIndex]);

  const isImeGuarded = (e: KeyboardEvent): boolean =>
    e.nativeEvent.isComposing
    || e.keyCode === 229
    || (performance.now() - lastCompositionEndRef.current < 10);

  const submitCurrent = () => {
    if (busy) return;
    const trimmed = freeform.trim();
    const chosen = question.options[selectedIndex];
    onSubmit({
      selectedLabel: chosen?.label,
      ...(trimmed ? { freeformText: trimmed } : {}),
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isImeGuarded(e)) return;
    const target = e.target as HTMLElement | null;
    const inInput = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

    if (e.key === "Escape") {
      e.preventDefault();
      if (!busy) onCancel();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      if (target?.tagName === "BUTTON") return;
      e.preventDefault();
      submitCurrent();
      return;
    }
    if (!inInput) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % question.options.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + question.options.length) % question.options.length);
      } else if (/^[1-6]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < question.options.length) {
          e.preventDefault();
          setSelectedIndex(idx);
        }
      }
    }
  };

  return (
    <div
      className="decisionbar decisionbar-plan_choice qcard"
      role="region"
      aria-label="结构化澄清"
      onKeyDown={handleKeyDown}
    >
      <div className="decisionbar-head">
        <span className="decisionbar-title">需要你明确一项选择</span>
        <span className="decisionbar-kind">澄清</span>
      </div>
      <div className="qcard-question">{question.question}</div>
      {question.context && <div className="decisionbar-note">{question.context}</div>}

      <div className="qcard-options" role="radiogroup" aria-label={question.question}>
        {question.options.map((opt, idx) => {
          const active = idx === selectedIndex;
          return (
            <button
              key={`${opt.label}-${idx}`}
              type="button"
              role="radio"
              aria-checked={active}
              className={`qcard-option${active ? " is-selected" : ""}`}
              disabled={busy}
              onClick={() => setSelectedIndex(idx)}
            >
              <span className="qcard-option-idx">{idx + 1}</span>
              <span className="qcard-option-main">
                <span className="qcard-option-label">
                  {opt.label}
                  {opt.recommended && <span className="qcard-rec-badge">推荐</span>}
                </span>
                {opt.description && <span className="qcard-option-desc">{opt.description}</span>}
              </span>
            </button>
          );
        })}
      </div>

      {question.allowFreeform && (
        <input
          type="text"
          className="qcard-freeform"
          aria-label="补充其他要求"
          placeholder="可选：补充其他具体要求…"
          disabled={busy}
          value={freeform}
          onChange={(e) => setFreeform(e.target.value)}
          onCompositionEnd={() => {
            lastCompositionEndRef.current = performance.now();
          }}
        />
      )}

      {error && <div className="decisionbar-error">{error}</div>}

      <div className="decisionbar-actions">
        <button type="button" className="decisionbar-primary" disabled={busy} onClick={submitCurrent}>
          {busy ? "提交中…" : "确认选择并继续"}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
      <div className="decisionbar-note">数字键 1–{question.options.length} 快速切换 · Enter 提交 · Esc 取消</div>
    </div>
  );
}
