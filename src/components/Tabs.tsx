// Tabs in C2: a pill track with a raised pill on the chosen tab (the theme switch's look). Arrow keys move
// between tabs and skip disabled ones; Home and End go to the first and last.
import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  disabled?: boolean;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  idPrefix,
}: {
  items: Array<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  label: string;
  idPrefix: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function move(to: number) {
    onChange(items[to].id);
    refs.current[to]?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const enabled = items.map((t, j) => (t.disabled ? -1 : j)).filter((j) => j >= 0);
    if (!enabled.length) return;
    const at = enabled.indexOf(i);
    let to: number | undefined;
    if (e.key === "ArrowRight") to = enabled[(at + 1) % enabled.length];
    else if (e.key === "ArrowLeft") to = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") to = enabled[0];
    else if (e.key === "End") to = enabled[enabled.length - 1];
    if (to === undefined) return;
    e.preventDefault();
    move(to);
  }

  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((t, i) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={active}
            aria-controls={`${idPrefix}-panel-${t.id}`}
            tabIndex={active ? 0 : -1}
            disabled={t.disabled}
            className={`tabs__tab ${active ? "is-active" : ""}`}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.icon && <span className="tabs__icon">{t.icon}</span>}
            {t.label}
            {t.count !== undefined && <span className="tabs__count num">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
