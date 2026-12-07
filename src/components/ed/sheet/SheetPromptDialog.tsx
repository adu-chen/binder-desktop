import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

/**
 * WP-2.4a · 表格内联输入弹窗（替代 `window.prompt()`）。
 *
 * 受控、可校验、可多字段、Enter 提交 / Esc 取消；校验失败时保持打开并就地报错，
 * 视觉与 Ribbon/状态栏一致（暖纸感卡片 + 锈红主按钮）。
 */
export interface SheetPromptField {
  key: string;
  label: string;
  value: string;
  placeholder?: string;
  type?: "text" | "number" | "url";
}

export interface SheetPromptSpec {
  title: string;
  hint?: string;
  fields: SheetPromptField[];
  submitLabel?: string;
  /** 返回字符串表示校验失败（显示为错误并保持打开）；返回空表示成功并关闭。 */
  onSubmit: (values: Record<string, string>) => string | null | void;
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 3200,
  background: "rgba(14, 12, 10, 0.28)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const cardStyle: CSSProperties = {
  width: "min(420px, calc(100vw - 48px))",
  background: "var(--bg-elevated, #FFFFFF)",
  border: "1px solid var(--rule, #D9D2C3)",
  borderRadius: 10,
  boxShadow: "0 18px 48px rgba(14, 12, 10, 0.22)",
  padding: "16px 18px",
  fontSize: 12,
  color: "var(--ink, #0E0C0A)",
};

const labelStyle: CSSProperties = { display: "block", marginBottom: 10 };

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  marginTop: 4,
  padding: "6px 8px",
  fontSize: 12,
  border: "1px solid var(--rule, #CFC7B6)",
  borderRadius: 6,
  background: "#FFFFFF",
  color: "inherit",
  outline: "none",
};

const primaryButtonStyle: CSSProperties = {
  padding: "6px 14px",
  borderRadius: 6,
  border: "1px solid #C24A2A",
  background: "#C24A2A",
  color: "#FFFFFF",
  fontSize: 12,
  cursor: "pointer",
};

const secondaryButtonStyle: CSSProperties = {
  padding: "6px 14px",
  borderRadius: 6,
  border: "1px solid var(--rule, #CFC7B6)",
  background: "transparent",
  color: "inherit",
  fontSize: 12,
  cursor: "pointer",
};

export function SheetPromptDialog({
  spec,
  onClose,
}: {
  spec: SheetPromptSpec | null;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  // spec 由父组件以 state 持有，单次打开期间引用稳定；变更即重置草稿与错误。
  useEffect(() => {
    if (!spec) return;
    const initial: Record<string, string> = {};
    for (const field of spec.fields) initial[field.key] = field.value;
    setValues(initial);
    setError(null);
    const timer = window.setTimeout(() => firstInputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [spec]);

  if (!spec) return null;

  const submit = () => {
    const message = spec.onSubmit(values);
    if (typeof message === "string" && message) {
      setError(message);
      return;
    }
    onClose();
  };

  return createPortal(
    <div
      style={overlayStyle}
      data-sheet-prompt="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        role="dialog"
        aria-label={spec.title}
        style={cardStyle}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: spec.hint ? 4 : 12 }}>
          {spec.title}
        </div>
        {spec.hint ? (
          <div style={{ fontSize: 11, color: "var(--ink-3, #6B6255)", marginBottom: 12 }}>
            {spec.hint}
          </div>
        ) : null}
        {spec.fields.map((field, index) => (
          <label key={field.key} style={labelStyle}>
            <span style={{ fontSize: 11, color: "var(--ink-3, #6B6255)" }}>{field.label}</span>
            <input
              ref={index === 0 ? firstInputRef : undefined}
              type={field.type ?? "text"}
              value={values[field.key] ?? ""}
              placeholder={field.placeholder}
              aria-label={field.label}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, [field.key]: event.target.value }))
              }
              style={inputStyle}
            />
          </label>
        ))}
        {error ? (
          <div role="alert" style={{ color: "#B91C1C", fontSize: 11, marginBottom: 8 }}>
            {error}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <button type="button" style={secondaryButtonStyle} onClick={onClose}>
            取消
          </button>
          <button type="submit" style={primaryButtonStyle}>
            {spec.submitLabel ?? "确定"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
