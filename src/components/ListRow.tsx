// List rows in C2 (the mock-up's Recent meetings): rows inside a panel with a hairline between them that
// hides next to a hovered or focused row. A row has a title line and a quiet meta line, each with an
// optional item on the right; clickable rows are buttons with hover, focus, pressed and disabled states.
import { Children, Fragment, type ReactNode } from "react";

/** A list of rows. Each child (a ListRow, a TranscriptCard, anything) becomes one list item. */
export function RowList({ label, className = "", children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <ul className={`rows ${className}`} aria-label={label}>
      {Children.map(children, (child) =>
        child === null || child === undefined || typeof child === "boolean" ? null : <li className="rows__item">{child}</li>,
      )}
    </ul>
  );
}

export interface ListRowProps {
  title: ReactNode;
  /** Right of the title, e.g. Avatars. */
  titleAside?: ReactNode;
  /** The quiet second line. An array is joined with dots: ["Today, 09:30", "32 min"]. */
  meta?: ReactNode | ReactNode[];
  /** Right of the meta line, e.g. a Chip. */
  metaAside?: ReactNode;
  /** An icon at the left, in a soft square. */
  leading?: ReactNode;
  /** At the far right, centred on the row. Not interactive when the row has onClick (a button can't hold one). */
  trailing?: ReactNode;
  /** Makes the row a button. */
  onClick?: () => void;
  disabled?: boolean;
  /** The row that's open or chosen. */
  selected?: boolean;
  /** Accessible name when the visible text isn't enough. */
  label?: string;
  /** Tooltip, e.g. a meeting's summary. */
  hint?: string;
  className?: string;
}

function Meta({ meta }: { meta: ReactNode | ReactNode[] }) {
  if (!Array.isArray(meta)) return <>{meta}</>;
  return (
    <>
      {meta.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span className="row__sep" aria-hidden="true">
              ·
            </span>
          )}
          <span className="row__part">{part}</span>
        </Fragment>
      ))}
    </>
  );
}

export function ListRow({ title, titleAside, meta, metaAside, leading, trailing, onClick, disabled, selected, label, hint, className = "" }: ListRowProps) {
  const body = (
    <>
      {leading && (
        <span className="row__lead" aria-hidden="true">
          {leading}
        </span>
      )}
      <span className="row__body">
        <span className="row__top">
          <span className="row__title">{title}</span>
          {titleAside}
        </span>
        {(meta !== undefined || metaAside) && (
          <span className="row__meta">
            {meta !== undefined && <Meta meta={meta} />}
            {metaAside && <span className="row__meta-aside">{metaAside}</span>}
          </span>
        )}
      </span>
      {trailing && <span className="row__trail">{trailing}</span>}
    </>
  );
  const cls = `row ${selected ? "is-selected" : ""} ${className}`;
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-label={label} aria-current={selected || undefined} title={hint}>
        {body}
      </button>
    );
  return (
    <div className={cls} aria-label={label} title={hint}>
      {body}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** Overlapping initials for the people in a meeting (up to `max`). */
export function Avatars({ names, max = 3 }: { names: string[]; max?: number }) {
  if (!names.length) return null;
  return (
    <span className="avatars" role="img" aria-label={`With ${names.join(", ")}`}>
      {names.slice(0, max).map((n, i) => (
        <span key={i} className="avatar" title={n} aria-hidden="true">
          {initials(n)}
        </span>
      ))}
    </span>
  );
}
