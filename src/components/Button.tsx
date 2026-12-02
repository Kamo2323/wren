// C2 buttons: pills. primary (the accent, one per view), secondary, quiet (no fill until hovered) and danger.
// "ghost" is quiet's old name and still works. Every kind has hover, focus-visible, pressed and disabled.
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { ChevronRight } from "./Icon";

type Variant = "primary" | "secondary" | "quiet" | "danger" | "ghost";
type Size = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>; // React 19: a plain prop, passed through to the <button>
}

export function Button({ variant = "secondary", size = "md", icon, className = "", children, type = "button", ...rest }: ButtonProps) {
  const kind = variant === "ghost" ? "quiet" : variant;
  return (
    <button type={type} className={`btn btn--${kind} btn--${size} ${className}`} {...rest}>
      {icon && <span className="btn__icon">{icon}</span>}
      {children}
    </button>
  );
}

/** Round icon-only button. `label` is required: it becomes the tooltip and the accessible name. */
export function IconButton({
  label,
  children,
  tone = "default",
  className = "",
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: "default" | "danger" }) {
  return (
    <button type={type} className={`icon-btn icon-btn--${tone} ${className}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

/** A panel head's link to the full page, with a chevron: "All meetings ›". */
export function LinkButton({ children, className = "", type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={`link-btn ${className}`} {...rest}>
      {children}
      <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
