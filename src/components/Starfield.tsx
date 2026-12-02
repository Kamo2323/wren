// The starfield (GLOSSARY "Starfield"): the small patch of stars and purple glow behind the logo at the top
// left of the sidebar, shown when Settings → Appearance → Starfield is on (off by default). The glow and its
// fades are CSS (styles/starfield.css); the stars come from src/lib/starfield.ts, laid out to the patch's
// size and kept off the logo, the name and the Mac's traffic lights. It sits first in the sidebar, under
// everything else there, and never takes the mouse.
import { useLayoutEffect, useRef, useState } from "react";
import { MAC_LIGHTS, starfieldStars, type Cross, type StarfieldBox, type Star } from "../lib/starfield";

interface Drawing {
  width: number;
  height: number;
  stars: Star[];
  crosses: Cross[];
}

/**
 * The boxes to keep clear, in the patch's own units (its viewBox). Measured from layout, not from where
 * things are drawn this instant, so a load-in sliding the logo in doesn't move the gaps.
 */
function keepOutBoxes(patch: HTMLElement, nativeLights: boolean): { width: number; height: number; boxes: StarfieldBox[] } {
  const width = Math.round(patch.offsetWidth);
  const height = Math.round(patch.offsetHeight);
  const shown = patch.getBoundingClientRect().width;
  const sx = shown ? width / shown : 1; // the viewBox is whole px; the sidebar may be a fraction wider or narrower
  const sidebar = patch.offsetParent as HTMLElement | null;
  const boxes: StarfieldBox[] = [];
  // x, y, w, h in the sidebar's coordinates → the patch's.
  const add = (x: number, y: number, w: number, h: number) => {
    if (!w || !h) return;
    const left = (x - patch.offsetLeft) * sx;
    const top = (y - patch.offsetTop) * sx;
    boxes.push({ left, top, right: left + w * sx, bottom: top + h * sx });
  };
  if (sidebar) {
    const brand = sidebar.querySelector<HTMLElement>(".sidebar__brand");
    if (brand) {
      const b = brand.getBoundingClientRect();
      for (const part of brand.querySelectorAll(":scope > svg, .sidebar__name")) {
        const r = part.getBoundingClientRect();
        add(brand.offsetLeft + r.left - b.left, brand.offsetTop + r.top - b.top, r.width, r.height);
      }
    }
    // Mock mode's stand-in traffic lights (screenshots); the real ones are native, so they get a fixed box.
    const mock = sidebar.querySelector<HTMLElement>(".mock-traffic");
    if (mock) add(mock.offsetLeft, mock.offsetTop, mock.offsetWidth, mock.offsetHeight);
  }
  if (nativeLights) add(MAC_LIGHTS.left, MAC_LIGHTS.top, MAC_LIGHTS.right - MAC_LIGHTS.left, MAC_LIGHTS.bottom - MAC_LIGHTS.top);
  return { width, height, boxes };
}

/** `nativeLights`: the real Mac window, whose traffic lights macOS draws over the patch's top left. */
export function Starfield({ nativeLights = false }: { nativeLights?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);

  useLayoutEffect(() => {
    const patch = ref.current;
    if (!patch) return;
    let alive = true;
    const draw = () => {
      if (!alive) return;
      const { width, height, boxes } = keepOutBoxes(patch, nativeLights);
      if (!width || !height) return;
      const next = { width, height, ...starfieldStars(width, height, boxes) };
      // Same drawing (a resize that didn't change the width, a font that was already in): no re-render.
      setDrawing((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    draw();
    // The sidebar's width follows the window's; the name's width settles once Inter has loaded.
    const ro = new ResizeObserver(draw);
    ro.observe(patch);
    void document.fonts?.ready.then(draw);
    document.fonts?.addEventListener("loadingdone", draw);
    return () => {
      alive = false;
      ro.disconnect();
      document.fonts?.removeEventListener("loadingdone", draw);
    };
  }, [nativeLights]);

  return (
    <div ref={ref} className="starfield" aria-hidden="true">
      {drawing && (
        <svg viewBox={`0 0 ${drawing.width} ${drawing.height}`} preserveAspectRatio="none">
          {drawing.stars.map((s, i) => (
            <circle key={i} cx={s.x.toFixed(1)} cy={s.y.toFixed(1)} r={s.r.toFixed(2)} opacity={s.opacity.toFixed(2)} />
          ))}
          {drawing.crosses.map((c, i) => (
            <path
              key={`c${i}`}
              d={`M${c.x - c.arm} ${c.y}h${c.arm * 2}M${c.x} ${c.y - c.arm}v${c.arm * 2}`}
              strokeWidth={0.7}
              opacity={0.75}
            />
          ))}
        </svg>
      )}
    </div>
  );
}
