import { forwardRef, useId, type ReactNode, type SelectHTMLAttributes } from "react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  options?: readonly SelectOption[];
}

/** UI Phase 2 · 统一原生选择框（原生键盘可用；错误态/描述与 Input 一致）。 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, options, id, className = "", children, ...rest },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? `ui-select-${autoId}`;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  const describedBy = [rest["aria-describedby"], hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`ui-field${error ? " is-invalid" : ""}${className ? ` ${className}` : ""}`}>
      {label ? <label className="ui-field__label" htmlFor={selectId}>{label}</label> : null}
      <select
        {...rest}
        ref={ref}
        id={selectId}
        className="ui-select"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      >
        {options
          ? options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))
          : children}
      </select>
      {hint && !error ? <span className="ui-field__hint" id={hintId}>{hint}</span> : null}
      {error ? <span className="ui-field__error" id={errorId} role="alert">{error}</span> : null}
    </div>
  );
});
