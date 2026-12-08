// The progress bar drawn as two rows of round dots that fill with the accent (C2's dot charts). Setup's
// install, the Model picker's download and the Cohere banner's download all use it (components.css .dot-bar).
import type { CSSProperties } from "react";

export function DotProgress({ fraction, label, live, className = "" }: { fraction: number; label: string; live?: boolean; className?: string }) {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const pct = Math.round(f * 100);
  return (
    <div
      className={`dot-bar ${live && f < 1 ? "is-live" : ""} ${className}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      style={{ "--p": f } as CSSProperties}
    >
      <span className="dot-bar__fill" />
    </div>
  );
}
