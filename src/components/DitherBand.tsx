// The purple dither band (GLOSSARY "Dither band"): a pixel-dithered glow behind the content at the top of a
// panel, as on Home's greeting. It sizes itself to its box and follows the theme (a short crossfade when the
// theme switches, none with reduced motion). During the load-in its light comes up from dark (src/lib/loadIn.ts).
// The pixels come from src/lib/dither.ts.
import { useEffect, useRef, type ReactNode } from "react";
import { DITHER_GLOW, DITHER_PX, ditherField, ditherPixels, type DitherField, type DitherGlow } from "../lib/dither";
import { bandLevel, loadInElapsed, subscribeLoadIn } from "../lib/loadIn";
import type { ResolvedTheme } from "../lib/theme";

const themeNow = (): ResolvedTheme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

export interface DitherBandProps {
  className?: string;
  /** Where the glow sits (the top right by default), or a function of the band's width that says so. Pass a module
   *  constant or function: a new one redraws the band. */
  glow?: DitherGlow | ((width: number) => DitherGlow);
  children?: ReactNode;
}

export function DitherBand({ className = "", glow = DITHER_GLOW, children }: DitherBandProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const aRef = useRef<HTMLCanvasElement>(null);
  const bRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvases = [aRef.current, bRef.current];
    if (!box || !canvases[0] || !canvases[1]) return;
    const [a, b] = canvases as HTMLCanvasElement[];
    let field: DitherField | null = null;
    let front = a;
    let theme = themeNow();
    let level = bandLevel(loadInElapsed());

    const paint = (canvas: HTMLCanvasElement) => {
      const ctx = canvas.getContext("2d");
      if (!ctx || !field) return;
      const img = ctx.createImageData(field.cols, field.rows);
      img.data.set(ditherPixels(field, theme, level));
      ctx.putImageData(img, 0, 0);
    };
    const show = () => {
      a.classList.toggle("is-hidden", front !== a);
      b.classList.toggle("is-hidden", front !== b);
    };
    const resize = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (!w || !h) return;
      const next = ditherField(w, h, typeof glow === "function" ? glow(w) : glow);
      if (field && next.cols === field.cols && next.rows === field.rows) return;
      field = next;
      for (const c of [a, b]) {
        c.width = next.cols;
        c.height = next.rows;
        c.style.width = `${next.cols * DITHER_PX}px`;
        c.style.height = `${next.rows * DITHER_PX}px`;
      }
      paint(front);
      show();
    };
    // A new theme draws on the hidden canvas, then the two swap: a crossfade (CSS), instant with reduced motion.
    const retheme = () => {
      const t = themeNow();
      if (t === theme) return;
      theme = t;
      if (!field) return;
      front = front === a ? b : a;
      paint(front);
      show();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    const mo = new MutationObserver(retheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    // The load-in: repaint the shown canvas as the light comes up (ends on full strength).
    const offLoadIn = subscribeLoadIn(() => {
      const next = bandLevel(loadInElapsed());
      if (next === level) return;
      level = next;
      paint(front);
    });
    return () => {
      ro.disconnect();
      mo.disconnect();
      offLoadIn();
    };
  }, [glow]);

  return (
    <div ref={boxRef} className={`dither-band ${className}`}>
      <canvas ref={aRef} className="dither-band__canvas" aria-hidden="true" />
      <canvas ref={bRef} className="dither-band__canvas is-hidden" aria-hidden="true" />
      {children}
    </div>
  );
}
