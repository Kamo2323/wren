// Pill chips and keys in C2. A chip labels a state ("Enhanced notes ready", "Hands-free"), names an app,
// or warns. Keys draw a shortcut: <KeyChord keys={["fn", "Control"]} /> is "fn + Control".
import { Fragment, type ReactNode } from "react";
import type { DictationShortcut } from "../lib/types";
import { dictationKeysFor } from "../lib/shortcut";

/** plain: grey. app: an app's name with its icon. soft: soft lavender (secondary states).
 *  accent: lavender (what's new or on). warn and danger: problems only. */
export type ChipTone = "plain" | "app" | "soft" | "accent" | "warn" | "danger";

export function Chip({
  tone = "plain",
  icon,
  title,
  className = "",
  children,
}: {
  tone?: ChipTone;
  icon?: ReactNode;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`chip chip--${tone} ${className}`} title={title}>
      {icon}
      {children}
    </span>
  );
}

export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <kbd className={`kbd ${className}`}>{children}</kbd>;
}

/** The Dictation shortcut's keycap labels, drawn by every hint and empty state.
 *  Uses the user's configured shortcut when given, falling back to the platform default. */
export function dictationKeys(isMac: boolean, shortcut?: DictationShortcut | null): string[] {
  return dictationKeysFor(isMac, shortcut);
}

export function KeyChord({ keys, className = "" }: { keys: ReactNode[]; className?: string }) {
  return (
    <span className={`keychord ${className}`}>
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span className="keychord__plus" aria-hidden="true">
              +
            </span>
          )}
          <Kbd>{k}</Kbd>
        </Fragment>
      ))}
    </span>
  );
}
