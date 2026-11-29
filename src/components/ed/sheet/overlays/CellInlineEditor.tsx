import { useEffect, useRef } from "react";
import type { XlsxStyleDef } from "../../../../services/xlsxService";
import type { CellRect } from "../../../../sheet/model/LayoutIndex";

export interface CellInlineEditorProps {
  rect: CellRect;
  value: string;
  address: string;
  style?: XlsxStyleDef;
  zoom: number;
  onChange: (next: string) => void;
  onCommit: (move: "down" | "right" | "left" | "none") => void;
  onCancel: () => void;
}

/**
 * M3 · Canvas 网格之上的轻量绝对定位格内编辑器（三层中文 IME 合成守卫 + ⌥Enter 格内换行）。
 */
export function CellInlineEditor({
  rect,
  value,
  address,
  style,
  zoom,
  onChange,
  onCommit,
  onCancel,
}: CellInlineEditorProps) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  const fontSize = Math.max(10, Math.min(28, Math.round((style?.fontSize ?? 11) * 1.22 * zoom)));

  return (
    <textarea
      ref={inputRef}
      aria-label={`编辑单元格 ${address}`}
      value={value}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        onChange(e.currentTarget.value);
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => {
        if (!composingRef.current) onCommit("none");
      }}
      onKeyDown={(e) => {
        // 三层中文 IME 守卫
        if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && e.altKey) {
          // ⌥Enter / Alt+Enter 格内换行
          e.preventDefault();
          const el = e.currentTarget;
          const start = el.selectionStart ?? value.length;
          const end = el.selectionEnd ?? value.length;
          onChange(`${value.slice(0, start)}\n${value.slice(end)}`);
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit("down");
        } else if (e.key === "Tab") {
          e.preventDefault();
          onCommit(e.shiftKey ? "left" : "right");
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      style={{
        position: "absolute",
        left: `${Math.max(0, rect.x)}px`,
        top: `${Math.max(0, rect.y)}px`,
        minWidth: `${Math.max(64, rect.width)}px`,
        minHeight: `${Math.max(24, rect.height)}px`,
        zIndex: 20,
        padding: "3px 6px",
        margin: 0,
        border: "2px solid var(--rust, #C24A2A)",
        borderRadius: "1px",
        outline: "none",
        resize: "none",
        overflow: "hidden",
        boxSizing: "border-box",
        background: style?.bgColor ?? "var(--bg-card, #FFFFFF)",
        color: style?.textColor ?? "var(--ink, #0E0C0A)",
        fontFamily: value.startsWith("=") ? "var(--font-mono)" : style?.fontFamily ?? "var(--font-sans)",
        fontSize: `${fontSize}px`,
        fontWeight: style?.bold ? 600 : 400,
        fontStyle: style?.italic ? "italic" : "normal",
        lineHeight: 1.35,
        boxShadow: "0 4px 12px rgba(14, 12, 10, 0.14)",
      }}
    />
  );
}
