// Empty states for every list: the OS dictation chord keycaps, or an icon in a soft disc, then a title and a line.
// On its own an empty state is a panel; `plain` drops the panel for one that sits inside a Panel.
import { Fragment, type ReactNode } from "react";
import type { DictationShortcut } from "../lib/types";
import { useConstants } from "../lib/useConstants";
import { useDictationShortcut } from "../lib/useDictationShortcut";
import { dictationKeys } from "./Chip";

const WIN_GLYPH = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
    <rect x="1" y="1" width="6.5" height="6.5" rx="1" />
    <rect x="8.5" y="1" width="6.5" height="6.5" rx="1" />
    <rect x="1" y="8.5" width="6.5" height="6.5" rx="1" />
    <rect x="8.5" y="8.5" width="6.5" height="6.5" rx="1" />
  </svg>
);

/** The glyph drawn before a key's name on the big keycaps: the Mac's globe on fn, the Windows logo on Win. */
const KEY_ICON: Record<string, ReactNode> = {
  fn: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <circle cx="8" cy="8" r="6.2" />
      <ellipse cx="8" cy="8" rx="3" ry="6.2" />
      <line x1="2" y1="8" x2="14" y2="8" />
    </svg>
  ),
  Win: WIN_GLYPH,
  "Left Win": WIN_GLYPH,
  "Right Win": WIN_GLYPH,
};

/** The configured Dictation shortcut drawn as big keycaps for empty states and try-it prompts;
 *  matches the small KeyChord hints (Chip.tsx dictationKeys). */
export function ChordKeys({ shortcut }: { shortcut?: DictationShortcut | null } = {}) {
  const active = useDictationShortcut(shortcut);
  const keys = dictationKeys(useConstants().platform === "macos", active);
  return (
    <div className="empty__keys" aria-hidden="true">
      {keys.map((k, i) => (
        <Fragment key={`${k}-${i}`}>
          {i > 0 && <span className="empty__plus">+</span>}
          <kbd className="key">
            {KEY_ICON[k]}
            {k}
          </kbd>
        </Fragment>
      ))}
    </div>
  );
}

export function EmptyState({
  art,
  icon,
  title,
  children,
  note,
  action,
  compact,
  plain,
}: {
  art?: ReactNode;
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  /** Inside a Panel: no panel of its own. */
  plain?: boolean;
}) {
  return (
    <div className={`empty ${compact ? "empty--compact" : ""} ${plain ? "empty--plain" : ""}`}>
      {art}
      {icon && (
        <div className="empty__icon" aria-hidden="true">
          {icon}
        </div>
      )}
      <h3 className="empty__title">{title}</h3>
      {children && <p className="empty__text">{children}</p>}
      {action && <div className="empty__action">{action}</div>}
      {note && <p className="empty__note">{note}</p>}
    </div>
  );
}

/** A read failed: say so plainly and offer another go (never a misleading empty state). */
export function LoadError({ what, onRetry, compact }: { what: string; onRetry: () => void; compact?: boolean }) {
  return (
    <div className={`empty empty--error ${compact ? "empty--compact" : ""}`} role="alert">
      <div className="empty__icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" x2="12" y1="8" y2="12" />
          <line x1="12" x2="12.01" y1="16" y2="16" />
        </svg>
      </div>
      <h3 className="empty__title">Couldn't load {what}</h3>
      <p className="empty__text">Something went wrong reading it. Nothing has been lost.</p>
      <div className="empty__action">
        <button type="button" className="btn btn--secondary btn--md" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}
