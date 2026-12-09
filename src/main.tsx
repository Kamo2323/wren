import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter/opsz.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/frame.css";
import "./styles/load-in.css";
import "./styles/starfield.css";
// One stylesheet per page, after the shared styles so a page's rules win ties with them.
// Each page's rules touch only that page; this order keeps the cascade the old single files had.
import "./styles/pages/home.css";
import "./styles/pages/history.css";
import "./styles/pages/dictionary.css";
import "./styles/pages/stats.css";
import "./styles/pages/settings.css";
import "./styles/pages/setup.css";
import "./styles/pages/welcome.css";
import "./styles/pages/meetings.css";
import App from "./App";
import { inTauri, onMainShown } from "./lib/api";
import { galleryPage } from "./lib/gallery";
import { armLoadIn, markWindowShown } from "./lib/loadIn";

// Browser mock mode's stand-ins (the Mac traffic lights in screenshots): never loaded inside Tauri (code
// review #11), and in before the first render, so a screenshot never catches the page without them.
if (!inTauri) await import("./styles/mock.css");

// The shared-parts gallery: browser mock mode only (`?gallery`), loaded on demand, never inside Tauri.
const gallery = galleryPage(inTauri, location.search);
const Gallery = React.lazy(() => import("./gallery/Gallery"));

// The load-in plays when the main window first opens after Wren starts (lib/loadIn.ts). A browser tab is on
// screen already; Wren's window is shown by Rust, which says so (`main_ready`'s answer, or `main://shown`).
if (!gallery) {
  armLoadIn({ shown: !inTauri });
  if (inTauri) void onMainShown(markWindowShown);
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {gallery ? (
      <React.Suspense fallback={null}>
        <Gallery section={gallery} />
      </React.Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
