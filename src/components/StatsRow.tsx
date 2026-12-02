// Stats row D (the locked one) and the A-style stat tile (GLOSSARY "Stats row", "Stat tile").
// Stats row D: one lead stat with a large number, its label and context line, and a sparkline; the other
// stats as small label / value pairs behind one divider. Stat tiles: icon, label, optional change chip,
// a number with its sparkline or dot row, and a context line, in equal columns with dividers.
import { Children, type CSSProperties, type ReactNode } from "react";

/** One number and its unit. A value is one or more parts: "9h 42m" is [{9, "h"}, {42, "m"}]. */
export interface StatPart {
  value: ReactNode;
  unit?: string;
}

function Value({ parts, block }: { parts: StatPart[]; block: string }) {
  return (
    <>
      {parts.map((p, i) => (
        <span key={i} className={`${block}__part`}>
          <span className={`${block}__n`}>{p.value}</span>
          {p.unit && <span className={`${block}__unit`}>{p.unit}</span>}
        </span>
      ))}
    </>
  );
}

export interface LeadStat {
  label: string;
  value: StatPart[];
  /** The line under the label, e.g. "2h 18m this week". */
  context?: ReactNode;
  /** A Sparkline with size="lg". */
  viz?: ReactNode;
}

export interface MinorStat {
  label: string;
  value: StatPart[];
}

/** Stats row D. Put it under the dither band in a panel; it draws its own top divider after other content. */
export function StatsRow({ lead, items, label = "Your stats", className = "" }: { lead: LeadStat; items: MinorStat[]; label?: string; className?: string }) {
  return (
    <div className={`statrow ${className}`} role="group" aria-label={label}>
      <div className="statrow__lead">
        <div className="statrow__value num">
          <Value parts={lead.value} block="statrow" />
        </div>
        <div className="statrow__text">
          <span className="statrow__label">{lead.label}</span>
          {lead.context && <span className="statrow__ctx">{lead.context}</span>}
        </div>
        {lead.viz && <span className="statrow__viz">{lead.viz}</span>}
      </div>
      <dl className="statrow__minor" style={{ "--n": Math.max(1, items.length) } as CSSProperties}>
        {items.map((it) => (
          <div className="statrow__item" key={it.label}>
            <dt>{it.label}</dt>
            <dd className="num">
              <Value parts={it.value} block="statrow" />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export interface StatTileProps {
  icon?: ReactNode;
  label: string;
  /** A small change chip on the label line, e.g. "+4%". Hidden in a narrow window. */
  delta?: string;
  /** The chip's full meaning for its tooltip, e.g. "+4% vs last week". */
  deltaTitle?: string;
  value: StatPart[];
  /** A Sparkline or DotRow, right-aligned beside the number (60 × 24, 40 wide in a narrow window). */
  viz?: ReactNode;
  context?: ReactNode;
}

export function StatTile({ icon, label, delta, deltaTitle, value, viz, context }: StatTileProps) {
  return (
    <div className="stat-tile">
      <div className="stat-tile__label">
        {icon}
        <span>{label}</span>
        {delta && (
          <span className="stat-tile__delta num" title={deltaTitle}>
            {delta}
          </span>
        )}
      </div>
      <div className="stat-tile__row">
        <div className="stat-tile__value num">
          <Value parts={value} block="stat-tile" />
        </div>
        {viz && <span className="stat-tile__viz">{viz}</span>}
      </div>
      {context && <div className="stat-tile__ctx">{context}</div>}
    </div>
  );
}

/** Stat tiles in equal columns with dividers between them. */
export function StatTiles({ label, className = "", children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div className={`stat-tiles ${className}`} role="group" aria-label={label} style={{ "--n": Math.max(1, Children.count(children)) } as CSSProperties}>
      {children}
    </div>
  );
}
