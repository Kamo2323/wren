// Stat tile sparklines in C2 (direction A's style): thin bars with the latest value (or a chosen one) in
// the accent, and a row of round dots for a streak. Any number of values: when the box is narrower than
// the bars, the oldest are cropped, as in the mock-up.
import type { CSSProperties } from "react";
import { sparkHeights } from "../lib/dots";

export interface SparklineProps {
  values: number[];
  /** The bar drawn in the accent. Defaults to the last (today); null for none. */
  hi?: number | null;
  /** Bottom and top of the scale. Defaults: 0 and the highest value. */
  min?: number;
  max?: number;
  /** 1 px gaps instead of 2, for many bars (hours of the day). */
  tight?: boolean;
  /** "lg" is the stats row's lead sparkline: taller, 3 px bars. */
  size?: "sm" | "lg";
  /** Accessible description, e.g. "Minutes saved per day, last 14 days". Without it the sparkline is hidden from screen readers. */
  label?: string;
  className?: string;
}

export function Sparkline({ values, hi, min, max, tight, size = "sm", label, className = "" }: SparklineProps) {
  const heights = sparkHeights(values, { min, max });
  const accent = hi === undefined ? values.length - 1 : hi;
  return (
    <span
      className={`spark spark--${size} ${tight ? "spark--tight" : ""} ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {heights.map((h, i) => (
        <i
          key={i}
          className={h === 0 ? "is-zero" : i === accent ? "is-hi" : undefined}
          style={{ "--h": h.toFixed(3) } as CSSProperties}
        />
      ))}
    </span>
  );
}

export interface DotRowProps {
  /** Dots in the row, e.g. the best streak. */
  total: number;
  /** Dots lit in the accent, from the start, e.g. the current streak. */
  on: number;
  /** Dots per line before wrapping (default 7, a week). */
  columns?: number;
  label?: string;
  className?: string;
}

/** Round dots, `on` of `total` lit: the day streak's "9 of your best 14 days". */
export function DotRow({ total, on, columns = 7, label, className = "" }: DotRowProps) {
  const n = Math.max(0, Math.floor(total));
  return (
    <span
      className={`dotrow ${className}`}
      style={{ "--cols": Math.max(1, Math.min(columns, n)) } as CSSProperties}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < on ? "is-on" : undefined} />
      ))}
    </span>
  );
}
