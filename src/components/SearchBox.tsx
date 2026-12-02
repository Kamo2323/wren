// The C2 search box: a pill with a search icon, a clear button once something is typed, and the
// shortcut's key hint while it's empty. History uses it; any page with a list can.
import { useRef, type InputHTMLAttributes, type Ref } from "react";
import { Search, X } from "./Icon";

export interface SearchBoxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "ref"> {
  value: string;
  onChange: (value: string) => void;
  /** The shortcut that focuses the box, shown as a key while it's empty, e.g. "Ctrl F". */
  shortcut?: string;
  /** Called after the clear button empties the box. */
  onClear?: () => void;
  ref?: Ref<HTMLInputElement>;
  className?: string;
}

export function SearchBox({ value, onChange, shortcut, onClear, ref, className = "", disabled, ...rest }: SearchBoxProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  const setRef = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  return (
    <div className={`searchbox ${disabled ? "is-disabled" : ""} ${className}`}>
      <Search className="searchbox__icon" size={15} strokeWidth={1.8} aria-hidden="true" />
      <input
        ref={setRef}
        className="searchbox__input"
        type="search"
        value={value}
        disabled={disabled}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
      {value ? (
        <button
          type="button"
          className="searchbox__clear"
          aria-label="Clear search"
          title="Clear search"
          disabled={disabled}
          onClick={() => {
            onChange("");
            onClear?.();
            inner.current?.focus();
          }}
        >
          <X size={14} strokeWidth={2} />
        </button>
      ) : (
        shortcut && (
          <kbd className="kbd searchbox__kbd" aria-hidden="true">
            {shortcut}
          </kbd>
        )
      )}
    </div>
  );
}
