import { useEffect, useState } from "react";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-175
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=PromptTitleLabelInitialValueAndError | out=SubmittedInputOrCancelEvent | does_not=use_native_browser_prompt
 */

export interface HtmlInlinePromptProps {
  title: string;
  label: string;
  placeholder?: string;
  initialValue: string;
  error: string | null;
  confirmLabel?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-RB-ED-ED-EDIT-353
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=InlinePromptRequest | out=InlinePromptSurface | does_not=own_html_source_truth
 */
export function HtmlInlinePrompt(props: HtmlInlinePromptProps) {
  const [value, setValue] = useState(props.initialValue);

  useEffect(() => {
    setValue(props.initialValue);
  }, [props.initialValue, props.title]);

  return (
    <div
      role="presentation"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 70,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: 96,
        background: "rgba(15, 23, 42, 0.24)",
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onCancel();
      }}
    >
      <div
        role="dialog"
        aria-label={props.title}
        style={{
          width: 420,
          padding: 16,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          boxShadow: "0 16px 40px rgba(15, 23, 42, 0.24)",
          display: "grid",
          gap: 10,
          fontSize: 13,
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === "Enter") {
            event.preventDefault();
            props.onSubmit(value);
          }
        }}
      >
        <strong>{props.title}</strong>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={{ color: "#475569" }}>{props.label}</span>
          <input
            aria-label={props.label}
            autoFocus
            value={value}
            placeholder={props.placeholder}
            onChange={(event) => setValue(event.target.value)}
            style={{ padding: "6px 8px", border: "1px solid #cbd5e1", borderRadius: 6 }}
          />
        </label>
        {props.error && (
          <span role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>
            {props.error}
          </span>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" onClick={props.onCancel}>
            取消
          </button>
          <button
            type="button"
            onClick={() => props.onSubmit(value)}
            style={{ background: "#0f766e", color: "#ffffff", border: 0, borderRadius: 6, padding: "4px 12px" }}
          >
            {props.confirmLabel ?? "确定"}
          </button>
        </div>
      </div>
    </div>
  );
}
