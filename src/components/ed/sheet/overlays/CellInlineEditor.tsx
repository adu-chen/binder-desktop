import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from "react";
import type { XlsxStyleDef } from "../../../../services/xlsxService";
import type { CellRect } from "../../../../sheet/model/LayoutIndex";

export interface CellInlineEditorProps {
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  rect: CellRect | null;
  visible: boolean;
  value: string;
  address: string;
  style?: XlsxStyleDef;
  zoom: number;
  onStartEditFromInput: (initialText: string) => void;
  onChange: (next: string) => void;
  /** WP-2.4B-5：回传光标位，供公式 Point Mode 在光标处插入引用。 */
  onCaretChange?: (caret: number) => void;
  onCommit: (move: "down" | "right" | "left" | "none") => void;
  onCancel: () => void;
  onGridKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onGridPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
}

/**
 * M3 · 常驻同节点 IME 安全格内编辑器（Google Sheets / Univer 范式）：
 * - 选中单元格未编辑时：作为 1×1 透明可编辑 <textarea> 驻留于活动单元格坐标，承接 macOS WKWebView 原生中文拼音 IME 首键；
 * - 一旦触发中文合成（onCompositionStart）、直接键入（onChange）、双击或 F2/Enter：同一 DOM 节点原地显形为完整单元格编辑器，零焦点切换、零首字母脱落、零重复字符。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-405
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=CellInlineEditorProps | out=CellInlineEditorSurface | does_not=own_db_truth
 */
export function CellInlineEditor({
  inputRef,
  rect,
  visible,
  value,
  address,
  style,
  zoom,
  onStartEditFromInput,
  onChange,
  onCaretChange,
  onCommit,
  onCancel,
  onGridKeyDown,
  onGridPaste,
}: CellInlineEditorProps) {
  const composingRef = useRef(false);
  const prevVisibleRef = useRef(false);

  // 仅在由双击 / Enter / F2 显式进入编辑态（非 IME 合成中）时将光标置尾
  useEffect(() => {
    const el = inputRef.current;
    if (visible && !prevVisibleRef.current && el) {
      if (document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
      if (!composingRef.current) {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
    prevVisibleRef.current = visible;
  }, [visible, inputRef]);

  const fontSize = Math.max(8, Math.min(56, Math.round((style?.fontSize ?? 11) * 1.22 * zoom)));
  const x = Math.max(0, rect?.x ?? 0);
  const y = Math.max(0, rect?.y ?? 0);
  const w = Math.max(64, rect?.width ?? 100);
  const h = Math.max(24, rect?.height ?? 24);

  return (
    <textarea
      ref={inputRef}
      aria-label={visible ? `编辑单元格 ${address}` : `单元格输入代理 ${address}`}
      value={visible ? value : ""}
      onCompositionStart={() => {
        composingRef.current = true;
        if (!visible) {
          onStartEditFromInput("");
        }
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        const nextVal = e.currentTarget.value;
        if (!visible) {
          onStartEditFromInput(nextVal);
        } else {
          onChange(nextVal);
        }
      }}
      onChange={(e) => {
        const nextVal = e.target.value;
        if (!visible) {
          onStartEditFromInput(nextVal);
        } else {
          onChange(nextVal);
        }
        if (visible) onCaretChange?.(e.currentTarget.selectionStart ?? nextVal.length);
      }}
      onSelect={(e) => {
        if (visible) onCaretChange?.(e.currentTarget.selectionStart ?? value.length);
      }}
      onBlur={() => {
        if (visible && !composingRef.current) {
          onCommit("none");
        }
      }}
      onPaste={(e) => {
        if (!visible) {
          onGridPaste(e);
        }
      }}
      onKeyDown={(e) => {
        // 三层中文 IME 守卫
        if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229 || e.key === "Process") {
          return;
        }
        if (!visible) {
          onGridKeyDown(e);
          return;
        }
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
      style={
        visible
          ? {
              position: "absolute",
              left: `${x}px`,
              top: `${y}px`,
              width: `${w}px`,
              height: `${h}px`,
              minWidth: `${w}px`,
              minHeight: `${h}px`,
              zIndex: 20,
              padding: "2px 6px",
              margin: 0,
              border: "2px solid var(--rust, #C24A2A)",
              borderRadius: "0px",
              outline: "none",
              resize: "none",
              overflowY: value.includes("\n") || h >= 40 ? "auto" : "hidden",
              overflowX: "hidden",
              boxSizing: "border-box",
              background: style?.bgColor ?? "var(--bg-card, #FFFFFF)",
              color: style?.textColor ?? "var(--ink, #0E0C0A)",
              fontFamily: value.startsWith("=") ? "var(--font-mono)" : style?.fontFamily ?? "var(--font-sans)",
              fontSize: `${fontSize}px`,
              fontWeight: style?.bold ? 600 : 400,
              fontStyle: style?.italic ? "italic" : "normal",
              textAlign:
                style?.hAlign === "center"
                  ? "center"
                  : style?.hAlign === "right"
                    ? "right"
                    : "left",
              lineHeight: 1.25,
              boxShadow: "none",
            }
          : {
              position: "absolute",
              left: `${x}px`,
              top: `${y}px`,
              width: "1px",
              height: "1px",
              padding: 0,
              margin: 0,
              border: "none",
              outline: "none",
              opacity: 0,
              pointerEvents: "none",
              resize: "none",
              overflow: "hidden",
              zIndex: 1,
            }
      }
    />
  );
}
