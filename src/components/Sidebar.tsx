// The sidebar of the window frame (C2): logo and name, the pages with their counts, Settings, and the
// speech engine's status at the bottom. On the Mac its top strip holds the traffic lights and drags the
// window; on Windows the logo row drags it. Styles: styles/frame.css.
import type { CSSProperties, ReactNode } from "react";
import type { EngineStatus, SetupStatus, UpdateStatus } from "../lib/types";
import { inTauri } from "../lib/api";
import { engineLine, engineWords, navCountLabel, setupActive } from "../lib/sidebar";
import type { NavCounts } from "../lib/useNavCounts";
import { useConstants } from "../lib/useConstants";
import { BookA, ChartColumn, Download, History, House, RotateCw, Settings, Users, WrenTile } from "./Icon";
import { Starfield } from "./Starfield";

export { engineWords };

export type PageId = "home" | "meetings" | "history" | "dictionary" | "stats" | "settings" | "setup";

/** Icons at the C2 mock-up's size: 16 px, 1.5 stroke. */
const ICON = { size: 16, strokeWidth: 1.5 } as const;

const MAIN: Array<{ id: PageId; label: string; icon: ReactNode; count?: keyof NavCounts }> = [
  { id: "home", label: "Home", icon: <House {...ICON} /> },
  { id: "meetings", label: "Meetings", icon: <Users {...ICON} />, count: "meetings" },
  { id: "history", label: "History", icon: <History {...ICON} />, count: "history" },
  { id: "dictionary", label: "Dictionary", icon: <BookA {...ICON} />, count: "dictionary" },
  { id: "stats", label: "Stats", icon: <ChartColumn {...ICON} /> },
];

function NavItem({
  id,
  label,
  icon,
  active,
  onSelect,
  count,
  live,
}: {
  id: PageId;
  label: string;
  icon: ReactNode;
  active: boolean;
  onSelect: (p: PageId) => void;
  count?: string | null;
  live?: boolean;
}) {
  return (
    <button
      type="button"
      data-page={id}
      className={`nav-item ${active ? "is-active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={() => onSelect(id)}
    >
      <span className="nav-item__icon">{icon}</span>
      {label}
      {count && <span className="nav-item__count">{count}</span>}
      {live && <span className="nav-item__live" title="Recording meeting notes" aria-label="Recording" />}
    </button>
  );
}

/** Non-intrusive sidebar button shown only when an update can be installed or is in progress. */
function UpdatePill({ update, onInstall }: { update: UpdateStatus; onInstall: () => void }) {
  if (update.state === "available") {
    const tip = update.notes
      ? `Wren v${update.version} is available.\n\n${update.notes}\n\nClick to download and install.`
      : `Wren v${update.version} is available. Click to download and install.`;
    return (
      <button type="button" className="update-pill update-pill--available" onClick={onInstall} title={tip}>
        <span className="update-pill__icon">
          <Download size={14} strokeWidth={2.2} />
        </span>
        <span className="update-pill__text">Update · v{update.version}</span>
        <span className="update-pill__dot" aria-hidden="true" />
      </button>
    );
  }
  if (update.state === "downloading") {
    const pct = update.percent ?? null;
    return (
      <button
        type="button"
        className="update-pill update-pill--busy"
        disabled
        aria-label={`Downloading Wren v${update.version}`}
        style={{ "--update-pct": `${pct ?? 100}%` } as CSSProperties}
      >
        <span className={`update-pill__fill ${pct == null ? "is-indeterminate" : ""}`} aria-hidden="true" />
        <span className="update-pill__icon">
          <span className="spinner spinner--indigo" aria-hidden="true" />
        </span>
        <span className="update-pill__text num">{pct != null ? `Updating · ${pct}%` : "Downloading…"}</span>
      </button>
    );
  }
  if (update.state === "installing") {
    return (
      <button type="button" className="update-pill update-pill--busy" disabled style={{ "--update-pct": "100%" } as CSSProperties}>
        <span className="update-pill__fill" aria-hidden="true" />
        <span className="update-pill__icon">
          <span className="spinner spinner--indigo" aria-hidden="true" />
        </span>
        <span className="update-pill__text">Restarting…</span>
      </button>
    );
  }
  if (update.state === "error" && update.version) {
    return (
      <button type="button" className="update-pill update-pill--error" onClick={onInstall} title={`${update.message} Click to try again.`}>
        <span className="update-pill__icon">
          <RotateCw size={14} strokeWidth={2.2} />
        </span>
        <span className="update-pill__text">Retry update</span>
      </button>
    );
  }
  return null;
}

export function Sidebar({
  page,
  onSelect,
  engine,
  onOpenEngine,
  update,
  onInstallUpdate,
  meetingLive = false,
  setup,
  counts = {},
  starfield = false,
}: {
  page: PageId;
  onSelect: (p: PageId) => void;
  engine: EngineStatus;
  onOpenEngine: () => void;
  update: UpdateStatus;
  onInstallUpdate: () => void;
  /** A meeting is recording: a red dot on the Meetings item. */
  meetingLive?: boolean;
  /** First-run speech setup: while it runs, the footer shows its progress instead of the engine. */
  setup?: SetupStatus;
  /** Counts beside Meetings, History and Dictionary (useNavCounts). */
  counts?: NavCounts;
  /** Settings → Appearance → Starfield: the patch of stars behind the logo. */
  starfield?: boolean;
}) {
  const settingUp = setup?.state === "running" || setup?.state === "starting";
  const status =
    setup?.state === "running"
      ? { tone: "busy" as const, text: `Setting up · ${Math.round(setup.fraction * 100)}%`, detail: setup.stepLabel }
      : setup?.state === "starting"
        ? { tone: "busy" as const, text: "Starting speech", detail: "The speech engine is warming up" }
        : engineWords(engine);
  const line = settingUp ? null : engineLine(engine);
  const actionable = status.tone === "setup" || status.tone === "warn" || status.tone === "bad" || settingUp;
  /** Setup is the open page, and it's where the footer's line leads (App's openEngine). */
  const onSetup = page === "setup" && (engine.state === "needsSetup" || (!!setup && setupActive(setup)));
  const { platform } = useConstants();
  const mac = platform === "macos";
  // A browser has no macOS window buttons, so mock mode (screenshots) draws stand-ins where they sit.
  // Never in the real app: there macOS draws them itself.
  const mockMac = mac && !inTauri;
  const body = (
    <>
      <span className="engine__dot" />
      <span className="engine__body">
        <span className="engine__text">{status.text}</span>
        {line && <span className="engine__model">{line}</span>}
      </span>
    </>
  );
  return (
    <aside className="sidebar" aria-label="Wren sidebar">
      {starfield && <Starfield nativeLights={mac && inTauri} />}
      {mac && <div className="sidebar__drag" data-tauri-drag-region="" aria-hidden="true" />}
      {mockMac && (
        <div className="mock-traffic" aria-hidden="true">
          <span className="mock-traffic__l mock-traffic__l--close" />
          <span className="mock-traffic__l mock-traffic__l--min" />
          <span className="mock-traffic__l mock-traffic__l--zoom" />
        </div>
      )}
      {/* Windows has no title bar: the logo row drags the window, as the strip above it does on the Mac. */}
      <div className="sidebar__brand" data-tauri-drag-region={mac ? undefined : "deep"}>
        <WrenTile size={26} />
        <span className="sidebar__name">Wren</span>
      </div>
      <nav className="sidebar__nav" aria-label="Pages">
        {MAIN.map(({ count, ...item }) => (
          <NavItem
            key={item.id}
            {...item}
            active={page === item.id}
            onSelect={onSelect}
            count={count ? navCountLabel(counts[count]) : null}
            live={item.id === "meetings" && meetingLive}
          />
        ))}
      </nav>
      <div className="sidebar__foot">
        <UpdatePill update={update} onInstall={onInstallUpdate} />
        <NavItem id="settings" label="Settings" icon={<Settings {...ICON} />} active={page === "settings"} onSelect={onSelect} />
        {/* One height for any status, so Settings never moves. */}
        <div className="sidebar__status">
          {actionable ? (
            <button
              type="button"
              className={`engine engine--${status.tone} engine--action ${onSetup ? "is-active" : ""}`}
              aria-current={onSetup ? "page" : undefined}
              title={`${status.detail ?? status.text}. ${engine.state === "needsSetup" || setup?.state === "running" ? "Open speech setup." : "Open the speech settings."}`}
              onClick={onOpenEngine}
            >
              {body}
            </button>
          ) : (
            <div className={`engine engine--${status.tone}`} title={status.detail}>
              {body}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
