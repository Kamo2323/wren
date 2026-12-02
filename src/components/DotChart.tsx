// The round-dot chart (GLOSSARY "Dot chart", direction A's dots in C2): grey stacks, one stack in the
// accent (today, or the busiest hour). No axis, and no labels under the dots unless `ticks` asks for a few: a
// label with one value shows on hover, and on keyboard focus the arrow keys walk the values. Dot size and rows
// follow the plot's measured size (src/lib/dots.ts), so any number of values sits in any width.
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { dotFill, dotLayout, dotReference, homeDotLayout, refLabelLeft } from "../lib/dots";
import { formatNumber } from "../lib/format";

export interface DotChartProps {
  values: number[];
  /** The stack drawn in the accent. Defaults to the last value (today); null for none. */
  highlight?: number | null;
  /** The label's second line for value i, e.g. "Wed 2 Dec" or "3 pm". */
  label: (i: number) => string;
  /** The label's first line for value i. Defaults to "1,234 words", or "No dictations" for 0. */
  valueText?: (i: number) => string;
  /** Accessible name, e.g. "Words per day, last 30 days. Today 1,160 words." The arrow-key hint is added. */
  ariaLabel: string;
  /** What one value is, for the arrow-key hint: "day" (default), "hour". */
  step?: string;
  /** Shown over the dots when every value is 0. */
  emptyText?: ReactNode;
  /** A dashed line across the stacks at this value (Stats' daily average, the typing speed), with a short
   *  label over it, or under it near the plot's top. `bare` leaves the label off the plot, for a line that the panel's
   *  own text explains: it's then only the line's accessible name. Not drawn when the value falls outside the chart's
   *  scale (lib/dots.ts dotReference). */
  reference?: { value: number; label: string; bare?: boolean } | null;
  /** The widest a dot gets, in px (lib/dots.ts). Home's chart keeps one fine grid in every window. */
  maxDot?: number;
  /** The least room between two values' stacks, in px (lib/dots.ts): a tighter chart gets smaller dots. */
  dayGap?: number;
  /** Home's Words per day dots, the same size and gaps as on Home in the same window, whatever this plot's width
   *  (lib/dots.ts homeDotLayout). `maxDot` and `dayGap` are then ignored. Off by default. */
  homeDots?: boolean;
  /** With `homeDots`: the most values that this chart or the one beside it has, so that both get the same dots. */
  peers?: number;
  /** A few quiet labels under the dots, each centred on its value's column (off by default). Keep them sparse: they
   *  aren't kept apart. The dots give up 23 px of the chart's height for them. */
  ticks?: { index: number; text: string }[];
  /** Quiet 12 px labels for the plot's two ends (off by default): its top value on a line of its own over the dots,
   *  its starting value on a baseline under them, e.g. `{ top: "146 wpm", base: "115 wpm" }`. They take 18 px each of
   *  the chart's height (a base over ticks 13), so charts side by side need the same ones for their dot rows to line up. */
  scale?: { top?: string; base?: string };
  className?: string;
}

/** A reference label's height with the 4 px between it and its line, and the least room over it to the plot's top. */
const REF_LABEL = { height: 18, gap: 4, clear: 6 };

const defaultText = (v: number) => (v > 0 ? `${formatNumber(v)} ${v === 1 ? "word" : "words"}` : "No dictations");

const Column = memo(function Column({ i, lit, rows, k, hi, active }: { i: number; lit: number; rows: number; k: number; hi: boolean; active: boolean }) {
  const dots = [];
  for (let row = rows - 1; row >= 0; row--) {
    const cls = row < lit ? "dotchart__dot is-on" : "dotchart__dot";
    for (let x = 0; x < k; x++) dots.push(<i key={row * k + x} className={cls} />);
  }
  return (
    <div className={`dotchart__col${hi ? " is-hi" : ""}${active ? " is-active" : ""}`} data-i={i}>
      {dots}
    </div>
  );
});

export function DotChart({ values, highlight, label, valueText, ariaLabel, step = "day", emptyText, reference, maxDot, dayGap, homeDots = false, peers, ticks, scale, className = "" }: DotChartProps) {
  const plotRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const refLabelRef = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, homeDot: 5 });
  const [hover, setHover] = useState(-1);
  const [sel, setSel] = useState(-1);
  const [said, setSaid] = useState("");

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight, homeDot: Number(getComputedStyle(el).getPropertyValue("--home-dot")) || 5 };
      setBox((b) => (b.w === next.w && b.h === next.h && b.homeDot === next.homeDot ? b : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = values.length;
  const last = n - 1;
  const layout =
    box.w > 0 && box.h > 0 && n > 0
      ? homeDots
        ? homeDotLayout(box.w, box.h, n, box.homeDot, peers)
        : dotLayout(box.w, box.h, n, maxDot, dayGap)
      : null;
  const start = layout?.start ?? 0;
  const rows = layout?.rows ?? 0;
  const fill = useMemo(() => (rows ? dotFill(values.slice(start), rows) : []), [values, start, rows]);
  // Stacks sit on the plot's bottom edge, so a line over `refRows` rows sits half a gap above that row's top.
  const refRows = layout && reference ? dotReference(values.slice(start), rows, reference.value) : null;
  const refBottom = layout && refRows !== null ? refRows * (layout.size + layout.gap) - layout.gap / 2 : null;
  // A line this high has its label under it: over it, it would crowd the scale's top label or leave the plot.
  const refBelow = refBottom !== null && refBottom + REF_LABEL.gap + REF_LABEL.height + REF_LABEL.clear > box.h;
  const hiIndex = highlight === undefined ? last : highlight;

  // The label goes where it covers the fewest dots. Measured after render, since that depends on its own width.
  useLayoutEffect(() => {
    const el = refLabelRef.current;
    if (!el || !layout || refBottom === null) return;
    const bottom = refBottom + (refBelow ? -REF_LABEL.gap - REF_LABEL.height : REF_LABEL.gap);
    el.style.left = `${Math.round(refLabelLeft(box.w, layout, fill, el.offsetWidth, [bottom, bottom + REF_LABEL.height], (hiIndex ?? -1) - start))}px`;
  }, [reference?.label, refBottom, refBelow, fill, box, hiIndex, start, layout?.size]);

  const empty = !values.some((v) => v > 0);
  const text = (i: number) => (valueText ? valueText(i) : defaultText(values[i]));
  const clampIndex = (i: number) => Math.max(start, Math.min(last, i));
  const active = hover >= 0 ? hover : sel;
  const showTip = layout !== null && active >= start && active <= last;
  // Keep the last label's text while it fades out.
  const lastTip = useRef(-1);
  if (showTip) lastTip.current = active;
  const tipIndex = lastTip.current >= 0 && lastTip.current < n ? lastTip.current : -1;

  // The label sits above the stack; a stack that reaches the top gets it beside it instead, so the label
  // never covers the panel's head. Measured after render, since it depends on the label's own size.
  useLayoutEffect(() => {
    const tip = tipRef.current;
    const plot = plotRef.current;
    const dots = dotsRef.current;
    const col = dots?.children[active - start] as HTMLElement | undefined;
    if (!showTip || !tip || !plot || !dots || !col) return;
    const topDot = col.querySelector<HTMLElement>(".is-on");
    const cx = dots.offsetLeft + col.offsetLeft + col.offsetWidth / 2;
    const y = topDot ? topDot.offsetTop : col.offsetTop + col.offsetHeight;
    const tw = tip.offsetWidth;
    const pw = plot.clientWidth;
    let left = cx - tw / 2;
    let top = y - tip.offsetHeight - 8;
    if (top < 0) {
      const half = col.offsetWidth / 2;
      top = Math.max(0, y);
      left = cx + half + 6;
      if (left + tw > pw) left = cx - half - 6 - tw;
    }
    tip.style.left = `${Math.round(Math.max(0, Math.min(pw - tw, left)))}px`;
    tip.style.top = `${Math.round(top)}px`;
  }, [showTip, active, start, fill, box, layout?.size]);

  function select(i: number) {
    setSel(i);
    setSaid(`${label(i)}, ${text(i)}`);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const cur = sel >= 0 ? sel : clampIndex(hiIndex ?? last);
    const next = ({ ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: start, End: last } as Record<string, number>)[e.key];
    if (next === undefined || n === 0) return;
    e.preventDefault();
    select(clampIndex(next));
  }

  function onFocus() {
    let keyboard = true;
    try {
      keyboard = !!plotRef.current?.matches(":focus-visible");
    } catch {
      // no :focus-visible support: treat every focus as keyboard focus
    }
    if (keyboard && n > 0) select(sel >= 0 ? sel : clampIndex(hiIndex ?? last));
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const col = (e.target as Element).closest?.(".dotchart__col");
    if (!col) return;
    const i = Number(col.getAttribute("data-i"));
    if (i !== hover) setHover(i);
  }

  const vars = layout
    ? ({
        "--n": n - start,
        "--k": layout.k,
        "--s": `${layout.size}px`,
        "--g": `${layout.gap}px`,
        "--pair": `${layout.pairGap}px`,
        "--r": `${layout.radius}px`,
        "--bleed": `${layout.bleed}px`,
      } as CSSProperties)
    : undefined;
  /** The middle of value i's column, in px from the plot's left edge. */
  const middle = (i: number) => (layout ? ((i - start + 0.5) * (box.w + 2 * layout.bleed)) / (n - start) - layout.bleed : 0);

  return (
    <div className={`dotchart ${empty ? "is-empty" : ""} ${ticks ? "has-ticks" : ""} ${scale?.top ? "has-top" : ""} ${scale?.base ? "has-base" : ""} ${className}`}>
      {scale?.top && (
        <div className="dotchart__scale dotchart__scale--top num" aria-hidden="true">
          {scale.top}
        </div>
      )}
      <div
        ref={plotRef}
        className="dotchart__plot"
        tabIndex={0}
        role="group"
        aria-label={`${ariaLabel} Use the left and right arrow keys to read each ${step}.`}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={() => setSel(-1)}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHover(-1)}
      >
        <div ref={dotsRef} className="dotchart__dots" style={vars}>
          {layout &&
            fill.map((lit, j) => {
              const i = start + j;
              return <Column key={i} i={i} lit={lit} rows={layout.rows} k={layout.k} hi={i === hiIndex} active={i === active} />;
            })}
        </div>
        {reference && refBottom !== null && (
          <div className="dotchart__ref" style={{ bottom: `${refBottom}px` }} role="img" aria-label={reference.label}>
            {!reference.bare && (
              <span ref={refLabelRef} className={`dotchart__ref-label num ${refBelow ? "is-below" : ""}`}>
                {reference.label}
              </span>
            )}
          </div>
        )}
        {empty && emptyText && (
          <div className="dotchart__empty">
            <span>{emptyText}</span>
          </div>
        )}
        <div ref={tipRef} className={`dotchart__tip ${showTip ? "is-on" : ""}`} aria-hidden="true">
          {tipIndex >= 0 && (
            <>
              <b className="num">{text(tipIndex)}</b>
              <span>{label(tipIndex)}</span>
            </>
          )}
        </div>
      </div>
      {scale?.base && (
        <div className="dotchart__scale dotchart__scale--base num" aria-hidden="true">
          {scale.base}
        </div>
      )}
      {ticks && (
        <div className="dotchart__ticks num" aria-hidden="true" style={{ "--w": `${box.w}px` } as CSSProperties}>
          {layout &&
            ticks
              .filter((t) => t.index >= start && t.index <= last)
              .map((t) => (
                <span key={t.index} style={{ "--x": `${middle(t.index)}px` } as CSSProperties}>
                  {t.text}
                </span>
              ))}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {values.map((_, i) => (
            <tr key={i}>
              <th scope="row">{label(i)}</th>
              <td>{text(i)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
