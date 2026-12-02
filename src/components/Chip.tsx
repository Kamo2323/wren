// Pill chips and keys in C2. A chip labels a state ("Enhanced notes ready", "Hands-free"), names an app,
// or warns. Keys draw a shortcut: <KeyChord keys={["fn", "Control"]} /> is "fn + Control".
import { Fragment, type ReactNode } from "react";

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

/** The dictation hotkey's keys, the one list every hint and empty state draws (Rust's hotkey: left Ctrl + Win
 *  on Windows, fn + Control on the Mac). */
export function dictationKeys(isMac: boolean): string[] {
  return isMac ? ["fn", "Control"] : ["Ctrl", "Win"];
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
