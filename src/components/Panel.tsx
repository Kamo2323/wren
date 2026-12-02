// Panel: the rounded, bordered container everything on a C2 page sits in (GLOSSARY "Panel"). An optional
// head carries the title, a quiet note after it, and something on the right (a total or a link button).
import { useId, type ReactNode } from "react";

export interface PanelProps {
  title?: ReactNode;
  /** Quiet text after the title, e.g. "Last 30 days". */
  note?: ReactNode;
  /** Right of the head: a PanelTotal, a LinkButton or a control. */
  aside?: ReactNode;
  /** Heading level of the title (default 2). */
  level?: 2 | 3;
  /** Accessible name when there's no visible title. */
  label?: string;
  as?: "section" | "div" | "article";
  className?: string;
  children?: ReactNode;
}

export function Panel({ title, note, aside, level = 2, label, as: Tag = "section", className = "", children }: PanelProps) {
  const id = useId();
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <Tag className={`panel ${className}`} aria-labelledby={title ? id : undefined} aria-label={title ? undefined : label}>
      {(title || aside) && (
        <div className="panel__head">
          {title && (
            <div className="panel__titles">
              <Heading className="panel__title" id={id}>
                {title}
              </Heading>
              {note && <span className="panel__note">{note}</span>}
            </div>
          )}
          {aside}
        </div>
      )}
      {children}
    </Tag>
  );
}

/** A panel's padded content area. `flush` is for lists of rows, which carry their own padding. */
export function PanelBody({ flush, className = "", children }: { flush?: boolean; className?: string; children?: ReactNode }) {
  return <div className={`panel__body ${flush ? "panel__body--flush" : ""} ${className}`}>{children}</div>;
}

/** A total in a panel head, e.g. "23,820 words". */
export function PanelTotal({ value, unit }: { value: ReactNode; unit?: string }) {
  return (
    <span className="panel__total">
      <span className="panel__total-num num">{value}</span>
      {unit && <span className="panel__total-unit">{unit}</span>}
    </span>
  );
}
