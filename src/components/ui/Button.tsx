import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

/**
 * UI Phase 2 · 统一按钮。
 * 视觉由 ui-primitives.css 的 token 承接；业务 class / data-* / aria-* 原样透传。
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading = false, icon, className = "", children, disabled, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={rest.type ?? "button"}
      className={`ui-btn ui-btn--${variant} ui-btn--${size}${className ? ` ${className}` : ""}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {icon ? <span className="ui-btn__icon" aria-hidden="true">{icon}</span> : null}
      {children ? <span className="ui-btn__label">{children}</span> : null}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** 必填：图标按钮没有可见文字，必须提供可访问名。 */
  label: string;
  size?: ButtonSize;
  active?: boolean;
  tone?: "default" | "danger";
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size = "md", active = false, tone = "default", className = "", children, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={rest.type ?? "button"}
      className={`ui-icon-btn ui-icon-btn--${size}${tone === "danger" ? " is-danger" : ""}${active ? " is-active" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-pressed={active || undefined}
    >
      <span aria-hidden="true">{children}</span>
    </button>
  );
});
