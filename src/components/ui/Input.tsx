import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  hint?: ReactNode;
  /** 非空字符串即进入错误态：aria-invalid=true + aria-describedby 指向错误文本。 */
  error?: string | null;
}

/** UI Phase 2 · 统一输入框（token 颜色/错误态/可访问描述）。 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, id, className = "", ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? `ui-input-${autoId}`;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [rest["aria-describedby"], hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`ui-field${error ? " is-invalid" : ""}${className ? ` ${className}` : ""}`}>
      {label ? <label className="ui-field__label" htmlFor={inputId}>{label}</label> : null}
      <input
        {...rest}
        ref={ref}
        id={inputId}
        className="ui-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        data-invalid={error ? "true" : undefined}
      />
      {hint && !error ? <span className="ui-field__hint" id={hintId}>{hint}</span> : null}
      {error ? <span className="ui-field__error" id={errorId} role="alert">{error}</span> : null}
    </div>
  );
});
