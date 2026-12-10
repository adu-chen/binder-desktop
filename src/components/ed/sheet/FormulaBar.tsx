import { useEffect, useRef, useState, type Ref } from "react";

export interface FormulaBarProps {
  addressLabel: string;
  value: string;
  editing: boolean;
  onValueChange: (next: string) => void;
  onCommit: (nextValue: string) => void;
  onCancel: () => void;
  onJumpToAddress: (rawAddress: string) => boolean;
  /** 名称框跳转完成且 blur 后回调（宿主用于把焦点归还网格）。 */
  onAfterJump?: () => void;
  onFocusEdit: () => void;
  /** WP-2.4B-5：跨表 Point Mode 时由编辑器接管焦点，继续在公式栏输入。 */
  textareaRef?: Ref<HTMLTextAreaElement>;
  /** WP-2.4B-5：回传公式光标位，供 Point Mode 在光标处插入引用。 */
  onCaretChange?: (caret: number) => void;
}

/**
 * M1 · Excel / WPS 风格名称框 + fx 公式编辑栏（支持输入地址回车跳转 + 三层中文 IME 守卫）。
 */
export function FormulaBar({
  addressLabel,
  value,
  editing,
  onValueChange,
  onCommit,
  onCancel,
  onJumpToAddress,
  onAfterJump,
  onFocusEdit,
  textareaRef,
  onCaretChange,
}: FormulaBarProps) {
  const [nameInput, setNameInput] = useState(addressLabel);
  const [nameEditing, setNameEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const composingRef = useRef(false);

  useEffect(() => {
    if (!nameEditing) setNameInput(addressLabel);
  }, [addressLabel, nameEditing]);

  return (
    <div
      className="sheet-formula-bar"
      style={{
        display: "flex",
        alignItems: expanded ? "flex-start" : "center",
        gap: "4px",
        padding: "3px 10px",
        background: "var(--bg-elevated, #F8F5EC)",
        borderBottom: "1px solid var(--rule, rgba(14,12,10,0.10))",
        flexShrink: 0,
      }}
    >
      {/* 名称框：支持输入 A1 / C10 回车跳转 */}
      <input
        type="text"
        aria-label="名称框（输入单元格地址回车跳转）"
        value={nameInput}
        onFocus={(e) => {
          setNameEditing(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          setNameEditing(false);
          setNameInput(addressLabel);
        }}
        onChange={(e) => setNameInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const ok = onJumpToAddress(nameInput);
            if (!ok) setNameInput(addressLabel);
            setNameEditing(false);
            e.currentTarget.blur();
            onAfterJump?.();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setNameInput(addressLabel);
            setNameEditing(false);
            e.currentTarget.blur();
          }
        }}
        style={{
          width: "84px",
          height: "24px",
          padding: "0 6px",
          fontSize: "12px",
          fontFamily: "var(--font-mono)",
          fontWeight: 500,
          textAlign: "center",
          color: "var(--ink, #0E0C0A)",
          background: "var(--bg-card, #FFFFFF)",
          border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
          borderRadius: "2px",
          outline: "none",
          boxSizing: "border-box",
        }}
      />

      {/* 取消 / 确认 / fx 按钮组 */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          border: "1px solid var(--rule, rgba(14,12,10,0.10))",
          borderRadius: "2px",
          background: "var(--bg-card, #FFFFFF)",
          height: "24px",
        }}
      >
        <button
          type="button"
          title="取消当前输入 (Esc)"
          disabled={!editing}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCancel}
          style={{
            width: "22px",
            height: "22px",
            border: "none",
            background: "transparent",
            color: editing ? "var(--rust, #C24A2A)" : "var(--ink-5, rgba(14,12,10,0.30))",
            cursor: editing ? "pointer" : "default",
            fontSize: "11px",
          }}
        >
          ✕
        </button>
        <button
          type="button"
          title="确认输入 (Enter)"
          disabled={!editing}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onCommit(value)}
          style={{
            width: "22px",
            height: "22px",
            border: "none",
            borderLeft: "1px solid var(--rule-faint, rgba(14,12,10,0.06))",
            background: "transparent",
            color: editing ? "var(--forest, #2E6F4A)" : "var(--ink-5, rgba(14,12,10,0.30))",
            cursor: editing ? "pointer" : "default",
            fontSize: "11px",
          }}
        >
          ✓
        </button>
        <span
          title="公式编辑栏"
          style={{
            width: "26px",
            height: "22px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            borderLeft: "1px solid var(--rule-faint, rgba(14,12,10,0.06))",
            fontSize: "12px",
            fontStyle: "italic",
            fontWeight: 600,
            color: "var(--ink-3, rgba(14,12,10,0.70))",
            userSelect: "none",
          }}
        >
          fx
        </span>
      </div>

      {/* S4 · 可展开多行公式输入框 */}
      <textarea
        ref={textareaRef}
        rows={expanded ? 3 : 1}
        aria-label="公式与单元格编辑栏"
        value={value}
        placeholder="输入文本、数字或以 = 开头的公式（如 =SUM(B2:B10)，编辑公式时可点击单元格插入坐标）"
        onFocus={onFocusEdit}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          onValueChange(e.currentTarget.value);
        }}
        onChange={(e) => {
          onValueChange(e.target.value);
          onCaretChange?.(e.currentTarget.selectionStart ?? e.target.value.length);
        }}
        onSelect={(e) => onCaretChange?.(e.currentTarget.selectionStart ?? value.length)}
        onKeyDown={(e) => {
          if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.altKey) {
            e.preventDefault();
            onCommit(e.currentTarget.value);
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
            e.currentTarget.blur();
          }
        }}
        style={{
          flex: 1,
          height: expanded ? "66px" : "24px",
          lineHeight: "20px",
          padding: "2px 8px",
          fontSize: "12px",
          fontFamily: value.startsWith("=") ? "var(--font-mono)" : "var(--font-sans)",
          color: "var(--ink, #0E0C0A)",
          background: "var(--bg-card, #FFFFFF)",
          border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
          borderRadius: "2px",
          outline: "none",
          resize: "none",
          overflowY: expanded ? "auto" : "hidden",
          boxSizing: "border-box",
        }}
      />
      <button
        type="button"
        title={expanded ? "收起公式编辑栏" : "展开多行公式编辑栏"}
        aria-label={expanded ? "收起公式编辑栏" : "展开多行公式编辑栏"}
        onClick={() => setExpanded((v) => !v)}
        style={{
          width: "22px",
          height: "24px",
          border: "1px solid var(--rule-strong, rgba(14,12,10,0.2))",
          borderRadius: "2px",
          background: "var(--bg-card, #FFFFFF)",
          color: "var(--ink-3)",
          fontSize: "11px",
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        {expanded ? "▴" : "▾"}
      </button>
    </div>
  );
}
