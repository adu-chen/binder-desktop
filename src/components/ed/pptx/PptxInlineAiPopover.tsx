/**
 * PPTX · ⌘K 内联 AI 改写浮窗。
 *
 * 只负责收集指令与展示作用域/状态；真正的改写必须经 AG 回合的
 * `propose_edit(operation="slide_ops")` 进入 PendingDiff 审阅卡，绝不直接写盘。
 */

import { useEffect, useRef, useState } from "react";
import type {
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";

export type PptxAiScope =
  | {
      kind: "object";
      refId: SlideObjectProjection["refId"];
      name: string;
      objectKind: string;
      text: string | null;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | {
      kind: "slide";
      slidePart: string;
      slideIndex: number;
      title: string;
      notesText: string;
    };

export interface PptxAiPreset {
  id: string;
  label: string;
  instruction: string;
}

export const PPTX_AI_PRESETS: readonly PptxAiPreset[] = [
  { id: "concise", label: "精简要点", instruction: "精简该对象文字，保留关键信息，删去重复与冗词" },
  { id: "report", label: "润色为汇报口吻", instruction: "润色为正式汇报口吻，保持原意与段落结构" },
  { id: "expand", label: "分条扩写", instruction: "将内容分条扩写为 3–5 个要点，不新增事实" },
  { id: "vertical", label: "改为竖排文本框", instruction: "把该文本框改为中文竖排（eaVert），并按竖排自动互换宽高" },
];

/** 作用域判定：有选中对象锁对象，否则锁当前页；两者皆无则不可发起。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-435
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PptxSelectionState | out=PptxAiScope | does_not=own_decision
 */
export function resolvePptxAiScope(
  selectedObj: SlideObjectProjection | null,
  activeProjSlide: SlideProjection | null,
): PptxAiScope | null {
  if (selectedObj) {
    return {
      kind: "object",
      refId: selectedObj.refId,
      name: selectedObj.name || selectedObj.refId.shapeId,
      objectKind: selectedObj.refId.kind,
      text: selectedObj.text,
      x: selectedObj.x,
      y: selectedObj.y,
      cx: selectedObj.cx,
      cy: selectedObj.cy,
    };
  }
  if (activeProjSlide) {
    return {
      kind: "slide",
      slidePart: activeProjSlide.slidePart,
      slideIndex: activeProjSlide.slideIndex,
      title: activeProjSlide.title,
      notesText: activeProjSlide.notesText,
    };
  }
  return null;
}

interface Props {
  scope: PptxAiScope;
  busy?: boolean;
  status?: string | null;
  error?: string | null;
  onSubmit: (instruction: string) => void;
  onClose: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-402
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=PptxInlineAiPopoverProps | out=PptxInlineAiPopoverSurface | does_not=own_db_truth
 */
export function PptxInlineAiPopover({
  scope,
  busy = false,
  status = null,
  error = null,
  onSubmit,
  onClose,
}: Props) {
  const [instruction, setInstruction] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = () => {
    const text = instruction.trim();
    if (!text || busy) return;
    onSubmit(text);
  };

  const scopeLabel =
    scope.kind === "object"
      ? `对象：${scope.name}（${scope.objectKind}）`
      : `当前页：第 ${scope.slideIndex} 页 · ${scope.title}`;

  return (
    <div
      role="dialog"
      aria-label="AI 改写"
      data-testid="pptx-ai-inline"
      data-scope-kind={scope.kind}
      onKeyDown={(ev) => {
        if (composingRef.current || ev.nativeEvent.isComposing) return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          onClose();
        }
      }}
      style={{
        position: "fixed",
        top: "96px",
        left: "50%",
        transform: "translateX(-50%)",
        width: "380px",
        zIndex: 80,
        padding: "10px 12px",
        borderRadius: "8px",
        border: "0.5px solid var(--rule-strong, #cbd5e1)",
        background: "var(--bg-card, #ffffff)",
        boxShadow: "0 10px 30px rgba(15, 23, 42, 0.18)",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        fontSize: "12px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontWeight: 600 }}>✦ AI 改写</span>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid="pptx-ai-inline-close"
          onClick={onClose}
          style={{ fontSize: "11px" }}
        >
          关闭
        </button>
      </div>
      <p
        data-testid="pptx-ai-inline-scope"
        style={{ margin: 0, fontSize: "11px", color: "var(--ink-2, #475569)" }}
      >
        {scopeLabel}
        <span style={{ color: "var(--ink-3, #64748b)" }}>
          {scope.kind === "object" ? " · 仅改该对象" : " · 仅改该页"}
        </span>
      </p>
      <input
        ref={inputRef}
        data-testid="pptx-ai-inline-input"
        aria-label="AI 改写指令"
        placeholder="说明要怎么改…"
        value={instruction}
        disabled={busy}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onChange={(ev) => setInstruction(ev.target.value)}
        onKeyDown={(ev) => {
          if (composingRef.current || ev.nativeEvent.isComposing) return;
          if (ev.key === "Enter") {
            ev.preventDefault();
            submit();
          }
        }}
        style={{
          height: "30px",
          padding: "0 8px",
          borderRadius: "4px",
          border: "0.5px solid var(--rule, #d1d5db)",
          fontSize: "12px",
        }}
      />
      <div role="group" aria-label="快捷指令" style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {PPTX_AI_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="ed-tb-btn"
            data-testid={`pptx-ai-preset-${preset.id}`}
            onClick={() => setInstruction(preset.instruction)}
            style={{ fontSize: "11px", padding: "1px 6px" }}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid="pptx-ai-inline-submit"
          disabled={busy || instruction.trim().length === 0}
          onClick={submit}
          style={{ fontSize: "11px", padding: "3px 10px" }}
        >
          {busy ? "提交中…" : "提交给 AG"}
        </button>
        <span
          role="status"
          data-testid="pptx-ai-inline-status"
          style={{ fontSize: "10px", color: error ? "var(--rust-2, #b91c1c)" : "var(--ink-3, #64748b)" }}
        >
          {error ?? status ?? "只走审阅卡，接受前不写盘"}
        </span>
      </div>
    </div>
  );
}
