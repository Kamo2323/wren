import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter/opsz.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/frame.css";
// One stylesheet per page, after the shared styles so a page's rules win ties with them.
// Each page's rules touch only that page; this order keeps the cascade the old single files had.
import "./styles/pages/home.css";
import "./styles/pages/history.css";
import "./styles/pages/dictionary.css";
import "./styles/pages/stats.css";
import "./styles/pages/settings.css";
import "./styles/pages/setup.css";
import "./styles/pages/meetings.css";
import "./styles/mock.css";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
