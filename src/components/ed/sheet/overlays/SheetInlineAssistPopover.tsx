import { useEffect, useRef, useState } from "react";

/**
 * WP-3.4 · XLSX ⌘K 局部 AI 辅助弹窗（AG-ASSIST / BR-AG-STATE-003）。
 * 选区上方浮层：快捷指令 → 流式生成预览 → 应用到选区左上角（经 ED 受控事务，不产 DiffCard）。
 * 「解释公式」为只读模式：只展示模型解释，不提供应用按钮。
 */

export interface SheetInlineAssistAnchor {
  x: number;
  y: number;
  width: number;
  placement: "bottom" | "top";
}

interface Props {
  anchor: SheetInlineAssistAnchor;
  rangeLabel: string;
  selectionPreview: string;
  mode: "edit" | "explain";
  preview: string | null;
  generating: boolean;
  error: string | null;
  onGenerate: (instruction: string, mode: "edit" | "explain") => void;
  onApply: (text: string) => void;
  onSwitchMode: (mode: "edit" | "explain") => void;
  onDismiss: () => void;
}

const QUICK_CHIPS: ReadonlyArray<{
  label: string;
  prompt: string;
  mode: "edit" | "explain";
}> = [
  { label: "润色", prompt: "润色选中单元格的文字，保持表格行列与数值不变", mode: "edit" },
  { label: "清洗", prompt: "清洗选中数据：去掉多余空格、统一日期/数字格式、保留行列结构", mode: "edit" },
  { label: "改公式", prompt: "把选中区域改为合适公式（相对引用当前行列），只返回公式或结果表", mode: "edit" },
  { label: "解释公式", prompt: "解释选中区域内公式的含义、引用关系与潜在错误", mode: "explain" },
];

const IME_POST_COMPOSITION_GUARD_MS = 10;

export function SheetInlineAssistPopover({
  anchor,
  rangeLabel,
  selectionPreview,
  mode,
  preview,
  generating,
  error,
  onGenerate,
  onApply,
  onSwitchMode,
  onDismiss,
}: Props) {
  const [instruction, setInstruction] = useState("");
  const composingRef = useRef(false);
  const compositionEndUntilRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const isImeEvent = (e: React.KeyboardEvent): boolean =>
    composingRef.current ||
    e.nativeEvent.isComposing ||
    e.keyCode === 229 ||
    Date.now() < compositionEndUntilRef.current;

  const canApply = mode === "edit" && Boolean(preview && preview.trim()) && !generating;

  return (
    <div
      className="assist-pop"
      data-testid="sheet-inline-assist"
      data-placement={anchor.placement}
      style={{
        left: anchor.x,
        top: anchor.y,
        width: anchor.width,
        position: "fixed",
      }}
      role="dialog"
      aria-label="表格局部 AI 修改"
      onKeyDown={(e) => {
        if (isImeEvent(e)) return;
        if (e.key === "Escape") {
          e.preventDefault();
          onDismiss();
        } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canApply) {
          e.preventDefault();
          onApply(preview as string);
        }
      }}
    >
      <div className="assist-pop-head">
        <span className="label">⌘K 表格局部修改</span>
        <span className="assist-pop-sel">{rangeLabel}</span>
      </div>
      <div className="assist-pop-sel" style={{ marginBottom: "6px" }}>
        {mode === "explain" ? "解释模式（只读，不写回）" : "编辑模式（应用到选区左上角）"}
        {selectionPreview ? ` · 选区 ${selectionPreview}` : ""}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            className="ghost"
            disabled={generating}
            onClick={() => {
              onSwitchMode(chip.mode);
              onGenerate(chip.prompt, chip.mode);
            }}
            style={{ fontSize: "11px", padding: "2px 8px" }}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <input
        ref={inputRef}
        className="assist-pop-input"
        placeholder={mode === "explain" ? "要解释什么（默认整段选区公式）…" : "如何修改选中内容…"}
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
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (!generating && instruction.trim()) {
              onGenerate(instruction.trim(), mode);
            }
          }
        }}
      />
      {generating && !preview && <div className="assist-pop-hint">正在生成…</div>}
      {preview && (
        <div className="assist-pop-preview" data-testid="sheet-inline-assist-preview">
          {preview}
        </div>
      )}
      {error && <div className="assist-pop-hint">{error}</div>}
      <div className="assist-pop-actions">
        <button type="button" className="ghost" onClick={onDismiss}>
          关闭
        </button>
        <span style={{ display: "flex", gap: "6px" }}>
          <button
            type="button"
            disabled={generating || (!instruction.trim() && !preview)}
            onClick={() => {
              if (instruction.trim()) onGenerate(instruction.trim(), mode);
            }}
          >
            {generating ? "生成中…" : "生成"}
          </button>
          {mode === "edit" && (
            <button
              type="button"
              data-testid="sheet-inline-assist-apply"
              disabled={!canApply}
              onClick={() => preview && onApply(preview)}
            >
              应用到选区
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
