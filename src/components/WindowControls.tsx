// Windows: minimise, maximise / restore and close, at the window's top right, in the top row's height.
// The window has no title bar there (src-tauri/src/win_frame.rs), so these are the only window buttons.
// They sit above every dialog's scrim, so they still work while the quit question is open.
//
// The maximise button has an invisible native window over it that answers Windows' hit test with
// "maximise button", so hovering it shows Snap Layouts. That window takes the mouse, so its hover and
// press arrive as `main://max-button` events and show as is-hover / is-pressed. The keyboard still
// reaches the button itself.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  onMaxState,
  onWindowResized,
  setMaxButtonRect,
  subscribe,
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowToggleMaximize,
  type MaxState,
} from "../lib/api";

// Windows 11's caption glyphs, drawn on a 10 x 10 grid with a 1 px line.
const glyph = { width: 10, height: 10, viewBox: "0 0 10 10", fill: "none", stroke: "currentColor", strokeWidth: 1, "aria-hidden": true } as const;
const MinimiseIcon = () => (
  <svg {...glyph}>
    <path d="M0 5.5h10" />
  </svg>
);
const MaximiseIcon = () => (
  <svg {...glyph}>
    <rect x="0.5" y="0.5" width="9" height="9" rx="1" />
  </svg>
);
const RestoreIcon = () => (
  <svg {...glyph}>
    <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
    <path d="M2.5 2.5v-0.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-0.5" />
  </svg>
);
const CloseIcon = () => (
  <svg {...glyph}>
    <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
  </svg>
);

export function WindowControls() {
  const [maximised, setMaximised] = useState(false);
  const [native, setNative] = useState<MaxState>({ hover: false, pressed: false });
  const maxRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const refresh = () => void windowIsMaximized().then(setMaximised).catch(() => {});
    refresh();
    return subscribe([onWindowResized(refresh), onMaxState(setNative)]);
  }, []);

  // Tell Rust where the maximise button is, whenever it moves or resizes.
  useLayoutEffect(() => {
    const button = maxRef.current;
    if (!button) return;
    const send = () => {
      const r = button.getBoundingClientRect();
      void setMaxButtonRect({ x: r.left, y: r.top, w: r.width, h: r.height }).catch(() => {});
    };
    send();
    // The page's layout moves it; the window's resize event also covers a restore from minimised (the
    // hit area hides while the window has no size) and a change of display scaling (same box, other pixels).
    const observer = new ResizeObserver(send);
    observer.observe(button);
    observer.observe(document.documentElement);
    const offResized = subscribe(onWindowResized(send));
    return () => {
      observer.disconnect();
      offResized();
      void setMaxButtonRect(null).catch(() => {});
    };
  }, []);

  const maxLabel = maximised ? "Restore" : "Maximise";
  return (
    <div className="win-controls" role="group" aria-label="Window">
      <button type="button" className="win-controls__btn" aria-label="Minimise" title="Minimise" onClick={() => void windowMinimize()}>
        <MinimiseIcon />
      </button>
      <button
        ref={maxRef}
        type="button"
        className={`win-controls__btn${native.hover ? " is-hover" : ""}${native.pressed ? " is-pressed" : ""}`}
        aria-label={maxLabel}
        title={maxLabel}
        data-maximised={maximised || undefined}
        onClick={() => void windowToggleMaximize()}
      >
        {maximised ? <RestoreIcon /> : <MaximiseIcon />}
      </button>
      <button
        type="button"
        className="win-controls__btn win-controls__btn--close"
        aria-label="Close"
        title="Close"
        onClick={() => void windowClose()}
      >
        <CloseIcon />
      </button>
    </div>
  );
}
