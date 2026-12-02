// The shared-parts gallery (ticket 05): every C2 part in its states, with the C2 mock-up's data, so the page
// tickets can see what they're putting together. Browser mock mode only (`?gallery` or `?gallery=<section>`,
// src/lib/gallery.ts); `npm run shots` shoots each section in both themes and sizes. Never in Tauri.
//
// Hover, focus and pressed cells carry data-force: the screenshot tool forces those states through the
// browser's DevTools protocol, so the shots show the real :hover / :focus-visible / :active rules. In a plain
// browser those cells look like the default until you point at them.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { GALLERY_SECTIONS, type GallerySection } from "../lib/gallery";
import { C2_NAME, C2_NOW, c2Stats, c2Transcriptions } from "../lib/mockC2";
import { formatNumber, hourLabel } from "../lib/format";
import { useConstants } from "../lib/useConstants";
import { Panel, PanelBody, PanelTotal } from "../components/Panel";
import { StatsRow, StatTile, StatTiles } from "../components/StatsRow";
import { DotChart } from "../components/DotChart";
import { DotRow, Sparkline } from "../components/Sparkline";
import { DitherBand } from "../components/DitherBand";
import { PageHeader } from "../components/PageHeader";
import { Avatars, ListRow, RowList } from "../components/ListRow";
import { Button, IconButton, LinkButton } from "../components/Button";
import { Tabs } from "../components/Tabs";
import { Toggle } from "../components/Toggle";
import { Chip, Kbd, KeyChord, dictationKeys } from "../components/Chip";
import { SearchBox } from "../components/SearchBox";
import { ChordKeys, EmptyState, LoadError } from "../components/Empty";
import { ToastView } from "../components/Toast";
import { TranscriptCard } from "../components/TranscriptCard";
import {
  BookA,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Copy,
  FileText,
  Flame,
  Gauge,
  Mic,
  Plus,
  Search,
  Settings,
  Sparkles,
  Timer,
  Trash2,
  Undo2,
} from "../components/Icon";
import "./gallery.css";

// ---------------------------------------------------------------- the C2 mock-up's data

const stats = c2Stats(C2_NOW);
const words30 = stats.daily.map((d) => d.words);
const wpm30 = stats.daily.map((d) => (d.speakingMs > 0 ? Math.round((d.words * 60_000) / d.speakingMs) : 0));
/** Minutes saved per day against typing at 52 wpm (the mock-up's data.js). */
const minutesSaved30 = words30.map((w) => Math.round((w / 52 - w / 141) * 10) / 10);
const byHour = stats.hourly;
const BEST_STREAK = 14;
const BUSIEST = stats.busiestHour ?? 15;
const dayName = (i: number) => {
  const d = new Date(C2_NOW);
  d.setDate(d.getDate() - (29 - i));
  const s = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  return i === 29 ? `Today, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : s;
};
const MEETINGS = [
  { title: "Weekly sync with Sarah", when: "Today, 09:30", duration: "32 min", people: ["Sarah Lee", "Tom Ng"], enhanced: true },
  { title: "Design review: Wren Home", when: "Yesterday, 16:00", duration: "47 min", people: ["Priya Shah"], enhanced: true },
  { title: "Call with the Mac beta testers", when: "Mon 30 Nov, 19:15", duration: "58 min", people: ["Laura", "Lord", "Ben"], enhanced: false },
  { title: "1:1 with Tom", when: "Fri 27 Nov, 11:00", duration: "24 min", people: ["Tom Ng"], enhanced: true },
];
const noop = () => {};
const copied = () => Promise.resolve(true);
const done = () => Promise.resolve();

const leadStat = (
  <StatsRow
    lead={{
      label: "Time saved",
      value: [
        { value: 9, unit: "h" },
        { value: 42, unit: "m" },
      ],
      context: "2h 18m this week",
      viz: <Sparkline values={minutesSaved30.slice(-14)} size="lg" label="Minutes saved per day, last 14 days" />,
    }}
    items={[
      { label: "Speed", value: [{ value: 141, unit: "wpm" }] },
      { label: "Day streak", value: [{ value: 9, unit: "days" }] },
      { label: "Busiest hour", value: [{ value: 3, unit: "pm" }] },
    ]}
  />
);

// ---------------------------------------------------------------- layout helpers

/** A state column. `force` names the pseudo-classes the screenshot tool forces on the part. */
const STATES: Array<{ label: string; force?: string; disabled?: boolean }> = [
  { label: "Default" },
  { label: "Hover", force: "hover" },
  { label: "Focus", force: "focus focus-visible" },
  { label: "Pressed", force: "hover active" },
  { label: "Disabled", disabled: true },
];

/**
 * Marks one element inside for a forced state: the first child, or `sel` inside. The gallery copies it onto
 * that element as data-force (see useForcedStates), because most parts don't pass unknown props through.
 */
function Force({ states, sel, children }: { states?: string; sel?: string; children: ReactNode }) {
  if (!states) return <>{children}</>;
  return (
    <span className="gal-force" data-force-child={states} data-force-sel={sel}>
      {children}
    </span>
  );
}

function useForcedStates(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      root.current?.querySelectorAll<HTMLElement>("[data-force-child]").forEach((w) => {
        const sel = w.dataset.forceSel;
        const target = sel ? w.querySelector(sel) : w.firstElementChild;
        target?.setAttribute("data-force", w.dataset.forceChild ?? "");
      });
    });
    return () => cancelAnimationFrame(id);
  }, [root]);
}

function StateGrid({ rows }: { rows: Array<{ label: string; render: (s: (typeof STATES)[number]) => ReactNode }> }) {
  return (
    <div className="gal-states">
      <span />
      {STATES.map((s) => (
        <span key={s.label} className="gal-states__head">
          {s.label}
        </span>
      ))}
      {rows.map((r) => (
        <div className="gal-states__row" key={r.label}>
          <span className="gal-states__label">{r.label}</span>
          {STATES.map((s) => (
            <div className="gal-states__cell" key={s.label}>
              {r.render(s)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="gal-caption">{children}</p>;
}

// ---------------------------------------------------------------- sections

function HomeParts() {
  const { platform } = useConstants();
  const keys = dictationKeys(platform === "macos");
  const chartRef = useRef<HTMLDivElement>(null);
  // Show the hover label on one day (20 Nov's stack, as in the mock-up's hover shot).
  useEffect(() => {
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => {
        chartRef.current?.querySelector('.dotchart__col[data-i="20"]')?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
      });
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const rows = c2Transcriptions(C2_NOW).slice(0, 2);
  return (
    <>
      <Panel className="gal-hero" label="Greeting">
        <DitherBand className="gal-hero__band">
          <div className="gal-hero__text">
            <p className="gal-hero__date">Wednesday 2 December</p>
            <h1 className="gal-hero__title">Good morning, {C2_NAME}</h1>
            <p className="gal-hero__sub">
              <b>1,160 words</b> across <b>23 dictations</b> so far today, about 14 minutes saved.
            </p>
          </div>
          <div className="gal-hotkey">
            <span>Hold</span>
            <KeyChord keys={keys} />
            <span>to dictate</span>
          </div>
        </DitherBand>
        {leadStat}
      </Panel>

      <div className="gal-row2">
        <Panel title="Words per day" note="Last 30 days" aside={<PanelTotal value={formatNumber(stats.wordsAll)} unit="words" />} className="gal-chart">
          <PanelBody className="gal-chart__body">
            <div ref={chartRef} className="gal-chart__plot">
              <DotChart
                values={words30}
                label={dayName}
                ariaLabel={`Words per day, last 30 days. Today ${formatNumber(words30[29])} words, ${formatNumber(stats.wordsAll)} in total.`}
              />
            </div>
          </PanelBody>
        </Panel>
        <Panel title="Recent meetings" aside={<LinkButton>All meetings</LinkButton>}>
          <PanelBody flush>
            <RowList>
              {MEETINGS.map((m) => (
                <ListRow
                  key={m.title}
                  title={m.title}
                  titleAside={<Avatars names={m.people} />}
                  meta={[m.when, m.duration]}
                  metaAside={
                    m.enhanced ? (
                      <Chip tone="soft" icon={<Sparkles strokeWidth={1.5} />}>
                        Enhanced notes ready
                      </Chip>
                    ) : (
                      <Chip icon={<FileText strokeWidth={1.5} />}>Transcript only</Chip>
                    )
                  }
                  onClick={noop}
                />
              ))}
            </RowList>
          </PanelBody>
        </Panel>
      </div>

      <Panel title="Recent dictations" note="Click one to copy it" aside={<LinkButton>Open History</LinkButton>}>
        <PanelBody flush>
          <p className="day__label gal-day">Today</p>
          <RowList>
            {rows.map((r) => (
              <TranscriptCard key={r.id} row={r} now={C2_NOW} onCopy={copied} onDelete={done} onFix={done} />
            ))}
          </RowList>
        </PanelBody>
      </Panel>
    </>
  );
}

function Charts() {
  const hourRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => {
        hourRef.current?.querySelector('.dotchart__col[data-i="15"]')?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
      });
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const week = words30.slice(-7);
  const quarter = Array.from({ length: 90 }, (_, i) => words30[(i * 7) % 30]);
  const year = Array.from({ length: 365 }, (_, i) => Math.round(words30[(i * 11) % 30] * (0.7 + 0.3 * Math.sin(i / 45))));
  return (
    <>
      <div className="gal-grid">
        <Panel title="Dictations by hour" note="Last 30 days" aside={<PanelTotal value="3 pm" unit="busiest" />}>
          <PanelBody>
            <div ref={hourRef} className="gal-plot">
              <DotChart
                values={byHour}
                highlight={BUSIEST}
                label={(h) => `${hourLabel(h)} to ${hourLabel((h + 1) % 24)}`}
                ariaLabel="Words by hour of day, last 30 days. Busiest at 3 pm."
                step="hour"
              />
            </div>
          </PanelBody>
          <Caption>24 values, the busiest hour in the accent, its label showing.</Caption>
        </Panel>
        <Panel title="This week" aside={<PanelTotal value={formatNumber(week.reduce((a, b) => a + b, 0))} unit="words" />}>
          <PanelBody>
            <div className="gal-plot">
              <DotChart values={week} label={(i) => dayName(23 + i)} ariaLabel="Words per day, this week." />
            </div>
          </PanelBody>
          <Caption>7 values: the same dots, centred in wide columns.</Caption>
        </Panel>
        {[30, 24, 7].map((n) => (
          <Panel key={n} title={`Home's dots, ${n} values`}>
            <PanelBody>
              <div className="gal-plot">
                <DotChart
                  values={words30.slice(-n)}
                  label={(i) => dayName(30 - n + i)}
                  ariaLabel={`Words per day, last ${n} days.`}
                  homeDots
                  scale={{ top: `${formatNumber(Math.max(...words30))} words`, base: "0 words" }}
                  reference={n === 24 ? { value: Math.max(...words30) * 0.95, label: "A high line" } : { value: 794, label: "Average 794" }}
                  ticks={[
                    { index: 0, text: "First" },
                    { index: n - 1, text: "Today" },
                  ]}
                />
              </div>
            </PanelBody>
            <Caption>homeDots, with the scale's two ends labelled, a reference line and ticks.</Caption>
          </Panel>
        ))}
        <Panel title="Last 90 days">
          <PanelBody>
            <div className="gal-plot">
              <DotChart values={quarter} label={(i) => `Day ${i + 1}`} ariaLabel="Words per day, last 90 days." />
            </div>
          </PanelBody>
          <Caption>90 values: one dot across, smaller dots.</Caption>
        </Panel>
        <Panel title="Last 365 days">
          <PanelBody>
            <div className="gal-plot">
              <DotChart values={year} label={(i) => `Day ${i + 1}`} ariaLabel="Words per day, last year." />
            </div>
          </PanelBody>
          <Caption>365 values: 1 to 2 px dots; past one per 2 px the oldest are left out.</Caption>
        </Panel>
      </div>
      <Panel title="Words per day" note="Last 30 days" aside={<PanelTotal value="0" unit="words" />}>
        <PanelBody>
          <div className="gal-plot gal-plot--short">
            <DotChart values={Array(30).fill(0)} label={dayName} ariaLabel="Words per day, last 30 days. No dictations yet." emptyText="Your words per day show here after your first dictation." />
          </div>
        </PanelBody>
        <Caption>Empty: every value 0, with emptyText.</Caption>
      </Panel>
      <Panel title="Sparklines and dot rows">
        <PanelBody>
          <div className="gal-sparks">
            <figure>
              <Sparkline values={minutesSaved30.slice(-14)} size="lg" label="Minutes saved, 14 days" />
              <figcaption>lg, 14 values (stats row D)</figcaption>
            </figure>
            <figure>
              <Sparkline values={minutesSaved30.slice(-14)} label="Minutes saved, 14 days" />
              <figcaption>sm, 14 values (tile)</figcaption>
            </figure>
            <figure>
              <Sparkline values={wpm30.slice(-14)} min={118} max={148} label="Speed, 14 days" />
              <figcaption>fixed 118 to 148 scale</figcaption>
            </figure>
            <figure>
              <Sparkline values={byHour.slice(6)} hi={BUSIEST - 6} tight label="By hour" />
              <figcaption>tight, busiest in the accent</figcaption>
            </figure>
            <figure>
              <Sparkline values={words30} label="Words, 30 days" />
              <figcaption>30 values</figcaption>
            </figure>
            <figure>
              <span className="gal-crop">
                <Sparkline values={words30} label="Words, 30 days, cropped" />
              </span>
              <figcaption>30 in a 40 px box: oldest cropped</figcaption>
            </figure>
            <figure>
              <Sparkline values={[3, 7, 5]} label="Three values" />
              <figcaption>3 values</figcaption>
            </figure>
            <figure>
              <Sparkline values={[0, 0, 0, 0, 0, 0, 0]} label="No data" />
              <figcaption>all empty</figcaption>
            </figure>
            <figure>
              <DotRow total={BEST_STREAK} on={9} label="9 of your best 14 days" />
              <figcaption>dot row, 9 of 14</figcaption>
            </figure>
            <figure>
              <DotRow total={7} on={3} label="3 of 7" />
              <figcaption>3 of 7</figcaption>
            </figure>
            <figure>
              <DotRow total={30} on={21} label="21 of 30" />
              <figcaption>21 of 30</figcaption>
            </figure>
            <figure>
              <DotRow total={7} on={0} label="0 of 7" />
              <figcaption>none yet</figcaption>
            </figure>
          </div>
        </PanelBody>
      </Panel>
    </>
  );
}

function TilesAndHeaders() {
  return (
    <>
      <PageHeader
        title="Stats"
        description="Your activity totals stay here after individual dictations are deleted."
        actions={
          <>
            <Button size="sm" variant="quiet" icon={<Settings size={14} strokeWidth={1.7} />}>
              Typing speed
            </Button>
            <Button size="sm" variant="secondary">
              Export
            </Button>
          </>
        }
      />
      <Caption>Page header: title, a line under it, actions on the right.</Caption>
      <Panel label="Stats row D">{leadStat}</Panel>
      <Caption>Stats row D on its own (no band above, so no top divider).</Caption>
      <Panel label="Stat tiles">
        <StatTiles label="Your stats">
          <StatTile
            icon={<Timer strokeWidth={1.5} />}
            label="Time saved"
            value={[
              { value: 9, unit: "h" },
              { value: 42, unit: "m" },
            ]}
            viz={<Sparkline values={minutesSaved30.slice(-14)} label="Minutes saved per day, last 14 days" />}
            context="2h 18m this week"
          />
          <StatTile
            icon={<Gauge strokeWidth={1.5} />}
            label="Speed"
            delta="+6 wpm"
            deltaTitle="+6 wpm vs last week"
            value={[{ value: 141, unit: "wpm" }]}
            viz={<Sparkline values={wpm30.slice(-14)} min={118} max={148} label="Words per minute, last 14 days" />}
            context="2.7× your typing speed"
          />
          <StatTile
            icon={<Flame strokeWidth={1.5} />}
            label="Day streak"
            value={[{ value: 9, unit: "days" }]}
            viz={<DotRow total={BEST_STREAK} on={9} label="9 of your best 14 days" />}
            context="Best is 14 days"
          />
          <StatTile
            icon={<Clock strokeWidth={1.5} />}
            label="Busiest hour"
            value={[{ value: 3, unit: "pm" }]}
            viz={<Sparkline values={byHour.slice(6)} hi={BUSIEST - 6} tight label="Dictations by hour, 6 am to 11 pm" />}
            context="Last 30 days"
          />
        </StatTiles>
      </Panel>
      <Caption>A-style stat tiles: four across, dividers between, the change chip hides in a narrow window.</Caption>
      <Panel label="Totals">
        <StatTiles label="Totals">
          <StatTile label="All time" value={[{ value: formatNumber(stats.wordsAll), unit: "words" }]} context="412 dictations" />
          <StatTile label="This week" value={[{ value: formatNumber(stats.wordsWeek), unit: "words" }]} context="Since Monday" />
          <StatTile label="Today" value={[{ value: formatNumber(stats.wordsToday), unit: "words" }]} viz={<Sparkline values={words30.slice(-14)} label="Words per day" />} context="23 dictations" />
        </StatTiles>
      </Panel>
      <Caption>Three tiles, no icons: the columns follow the count.</Caption>
    </>
  );
}

function Controls() {
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"notes" | "transcript" | "enhanced">("notes");
  const [on, setOn] = useState(true);
  useForcedStates(root);
  const buttonRow = (variant: "primary" | "secondary" | "quiet" | "danger", label: string, icon?: ReactNode) => ({
    label: variant,
    render: (s: (typeof STATES)[number]) => (
      <Button variant={variant} disabled={s.disabled} data-force={s.force} icon={icon}>
        {label}
      </Button>
    ),
  });
  return (
    <div ref={root} className="gal-stack">
      <Panel title="Buttons" note="primary, secondary, quiet, danger · md (32 px) and sm (28 px)">
        <PanelBody>
          <StateGrid
            rows={[
              buttonRow("primary", "Start meeting", <Mic size={15} strokeWidth={1.7} />),
              buttonRow("secondary", "Export"),
              buttonRow("quiet", "Cancel"),
              buttonRow("danger", "Delete", <Trash2 size={15} strokeWidth={1.7} />),
              {
                label: "sm",
                render: (s) => (
                  <Button size="sm" variant="secondary" disabled={s.disabled} data-force={s.force}>
                    Small
                  </Button>
                ),
              },
              {
                label: "icon",
                render: (s) => (
                  <span className="gal-inline">
                    <IconButton label="Copy" disabled={s.disabled} data-force={s.force}>
                      <Copy size={15} strokeWidth={1.7} />
                    </IconButton>
                    <IconButton label="Delete" tone="danger" disabled={s.disabled} data-force={s.force}>
                      <Trash2 size={15} strokeWidth={1.7} />
                    </IconButton>
                  </span>
                ),
              },
              {
                label: "link",
                render: (s) => (
                  <LinkButton disabled={s.disabled} data-force={s.force}>
                    All meetings
                  </LinkButton>
                ),
              },
            ]}
          />
        </PanelBody>
      </Panel>
      <Panel title="Tabs and toggles">
        <PanelBody>
          <StateGrid
            rows={[
              {
                label: "tab",
                render: (s) => (
                  <Force states={s.force} sel=".tabs__tab:nth-child(2)">
                    <Tabs
                      label="Example"
                      idPrefix={`gal-tabs-${s.label}`}
                      value="a"
                      onChange={noop}
                      items={[
                        { id: "a", label: "On" },
                        { id: "b", label: "Off", disabled: s.disabled },
                      ]}
                    />
                  </Force>
                ),
              },
              {
                label: "off",
                render: (s) => (
                  <Force states={s.force}>
                    <Toggle checked={false} onChange={noop} label="Example" disabled={s.disabled} />
                  </Force>
                ),
              },
              {
                label: "on",
                render: (s) => (
                  <Force states={s.force}>
                    <Toggle checked onChange={noop} label="Example" disabled={s.disabled} />
                  </Force>
                ),
              },
            ]}
          />
          <div className="gal-inline gal-inline--spaced">
            <Tabs
              label="Meeting"
              idPrefix="gal-meeting"
              value={tab}
              onChange={setTab}
              items={[
                { id: "notes", label: "My notes" },
                { id: "transcript", label: "Transcript", count: 16 },
                { id: "enhanced", label: "Enhanced", icon: <Sparkles size={14} strokeWidth={1.6} /> },
              ]}
            />
            <Tabs
              label="Dictionary"
              idPrefix="gal-dict"
              value="words"
              onChange={noop}
              items={[
                { id: "words", label: "Words", count: 21 },
                { id: "replacements", label: "Replacements", count: 9 },
                { id: "learned", label: "Learned", count: 8 },
              ]}
            />
            <label className="gal-inline">
              <Toggle checked={on} onChange={setOn} label="Correction watcher" />
              <span className="gal-caption gal-caption--inline">Live toggle</span>
            </label>
          </div>
        </PanelBody>
      </Panel>
      <Panel title="Chips and keys">
        <PanelBody>
          <div className="gal-inline gal-inline--wrap">
            <Chip>Plain</Chip>
            <Chip icon={<FileText strokeWidth={1.5} />}>Transcript only</Chip>
            <Chip tone="app" icon={<Sparkles strokeWidth={1.5} />}>
              Claude
            </Chip>
            <Chip tone="soft" icon={<Sparkles strokeWidth={1.5} />}>
              Enhanced notes ready
            </Chip>
            <Chip tone="soft" icon={<Mic strokeWidth={1.5} />}>
              Hands-free
            </Chip>
            <Chip tone="accent" icon={<Check strokeWidth={1.8} />}>
              Up to date
            </Chip>
            <Chip tone="warn" icon={<CircleAlert strokeWidth={1.6} />}>
              Not pasted
            </Chip>
            <Chip tone="danger">Recording</Chip>
          </div>
          <div className="gal-inline gal-inline--wrap gal-inline--spaced">
            <Kbd>Esc</Kbd>
            <KeyChord keys={["Ctrl", "Win"]} />
            <KeyChord keys={["fn", "Control"]} />
            <KeyChord keys={["⌘", "F"]} />
            <ChordKeys />
          </div>
        </PanelBody>
      </Panel>
    </div>
  );
}

function Inputs() {
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("settings loader");
  const [empty, setEmpty] = useState("");
  useForcedStates(root);
  return (
    <div ref={root} className="gal-stack">
      <Panel title="Text fields and select">
        <PanelBody>
          <StateGrid
            rows={[
              {
                label: "empty",
                render: (s) => <input className="input gal-field" placeholder="Word or name" disabled={s.disabled} data-force={s.force} aria-label="Example" />,
              },
              {
                label: "filled",
                render: (s) => <input className="input gal-field" defaultValue="Kraków" disabled={s.disabled} data-force={s.force} aria-label="Example" />,
              },
              {
                label: "select",
                render: (s) => (
                  <select className="select gal-field" disabled={s.disabled} data-force={s.force} aria-label="Example" defaultValue="all">
                    <option value="all">All days</option>
                    <option value="today">Today</option>
                  </select>
                ),
              },
            ]}
          />
        </PanelBody>
      </Panel>
      <Panel title="Search box">
        <PanelBody>
          <StateGrid
            rows={[
              {
                label: "empty",
                render: (s) => (
                  <Force states={s.force?.replace("focus focus-visible", "focus-within")} sel=".searchbox">
                    <SearchBox value="" onChange={noop} placeholder="Search" shortcut="Ctrl F" disabled={s.disabled} aria-label="Example" />
                  </Force>
                ),
              },
              {
                label: "typed",
                render: (s) => (
                  <Force states={s.force?.replace("focus focus-visible", "focus-within")} sel=".searchbox">
                    <SearchBox value="loader" onChange={noop} placeholder="Search" disabled={s.disabled} aria-label="Example" />
                  </Force>
                ),
              },
            ]}
          />
          <div className="gal-wide">
            <SearchBox value={query} onChange={setQuery} placeholder="Search what you said" aria-label="Search history" />
            <SearchBox value={empty} onChange={setEmpty} placeholder="Search what you said" shortcut="Ctrl F" aria-label="Search history" />
          </div>
          <Caption>Live boxes: type, clear with ×, and the key hint comes back when empty.</Caption>
        </PanelBody>
      </Panel>
    </div>
  );
}

function Lists() {
  const root = useRef<HTMLDivElement>(null);
  useForcedStates(root);
  const rows = c2Transcriptions(C2_NOW);
  const handsFree = rows.find((r) => r.mode === "handsFree") ?? rows[2];
  return (
    <div ref={root} className="gal-stack">
      <div className="gal-row2">
        <Panel title="List rows" aside={<LinkButton>All meetings</LinkButton>}>
          <PanelBody flush>
            <RowList>
              <ListRow title="Default" titleAside={<Avatars names={["Sarah Lee", "Tom Ng"]} />} meta={["Today, 09:30", "32 min"]} metaAside={<Chip tone="soft">Enhanced notes ready</Chip>} onClick={noop} />
              <Force states="hover" sel=".row">
                <ListRow title="Hover" meta={["Yesterday, 16:00", "47 min"]} metaAside={<Chip>Transcript only</Chip>} onClick={noop} />
              </Force>
              <Force states="focus focus-visible" sel=".row">
                <ListRow title="Keyboard focus" meta={["Mon 30 Nov, 19:15", "58 min"]} onClick={noop} />
              </Force>
              <Force states="hover active" sel=".row">
                <ListRow title="Pressed" meta={["Fri 27 Nov, 11:00", "24 min"]} onClick={noop} />
              </Force>
              <ListRow title="Selected (open)" meta={["Thu 26 Nov", "12 min"]} selected onClick={noop} />
              <ListRow title="Disabled" meta={["Still processing"]} disabled onClick={noop} />
            </RowList>
          </PanelBody>
        </Panel>
        <Panel title="Rows with an icon">
          <PanelBody flush>
            <RowList>
              <ListRow leading={<BookA size={16} strokeWidth={1.6} />} title="Kraków" meta={["Word", "used 14 times"]} trailing={<ChevronRight size={16} strokeWidth={1.5} />} onClick={noop} />
              <ListRow leading={<Undo2 size={16} strokeWidth={1.6} />} title="cash → cache" meta={["Learned from your fix", "3 hits"]} metaAside={<Chip tone="accent">New</Chip>} onClick={noop} />
              <ListRow leading={<Search size={16} strokeWidth={1.6} />} title="A row that isn't a button" meta="Plain text, no hover" />
            </RowList>
          </PanelBody>
        </Panel>
      </div>

      <Panel title="Dictation rows" note="TranscriptCard: click to copy, actions on hover">
        <PanelBody flush>
          <RowList>
            <TranscriptCard row={rows[0]} now={C2_NOW} onCopy={copied} onDelete={done} onFix={done} />
            <Force states="hover" sel=".tcard">
              <TranscriptCard row={rows[1]} now={C2_NOW} onCopy={copied} onDelete={done} onFix={done} hasAudio />
            </Force>
            <TranscriptCard row={handsFree} now={C2_NOW} onCopy={copied} onDelete={done} onFix={done} />
          </RowList>
        </PanelBody>
        <Caption>Second row hovered: play, copy, Fix a word and Delete. Click a row for "Copied".</Caption>
      </Panel>

      <div className="gal-row2">
        <EmptyState art={<ChordKeys />} title="Your dictations show up here" note="They're kept for 3 days.">
          Hold the keys, speak, and let go. Wren types it where your cursor is.
        </EmptyState>
        <Panel title="Inside a panel">
          <EmptyState plain icon={<Search size={20} strokeWidth={1.6} />} title="Nothing matches “klode”" action={<Button variant="secondary" size="sm">Clear search</Button>}>
            Try another word, or check the spelling.
          </EmptyState>
        </Panel>
      </div>
      <LoadError what="your history" onRetry={noop} compact />

      <Panel title="Toasts">
        <PanelBody>
          <div className="gal-toasts">
            <ToastView text="Copied" tone="success" icon={<Check size={15} strokeWidth={2} />} />
            <ToastView text="Learned: cash → cache" tone="success" icon={<Check size={15} strokeWidth={2} />} action={{ label: "Undo", onClick: noop }} />
            <ToastView
              text="Deleted the dictation from Claude and its recording. It can't be brought back after the undo window closes."
              icon={<Trash2 size={15} strokeWidth={1.8} />}
              action={{ label: "Undo", onClick: noop }}
            />
            <ToastView text="Couldn't save the word. Check the dictionary file isn't open in another app." tone="danger" icon={<CircleAlert size={15} strokeWidth={1.8} />} />
            <ToastView text="Added Kraków" icon={<Plus size={15} strokeWidth={1.8} />} />
          </div>
          <Caption>A long message wraps; "Undo" stays on one line.</Caption>
        </PanelBody>
      </Panel>
    </div>
  );
}

const RENDER: Record<GallerySection, () => ReactNode> = {
  home: () => <HomeParts />,
  charts: () => <Charts />,
  tiles: () => <TilesAndHeaders />,
  controls: () => <Controls />,
  inputs: () => <Inputs />,
  lists: () => <Lists />,
};

export default function Gallery({ section }: { section: GallerySection | "all" }) {
  const shown = section === "all" ? GALLERY_SECTIONS : GALLERY_SECTIONS.filter((s) => s.id === section);
  useEffect(() => {
    document.title = `${section === "all" ? "Shared parts" : GALLERY_SECTIONS.find((s) => s.id === section)?.label} · Wren gallery`;
  }, [section]);
  const href = (id: string) => {
    const p = new URLSearchParams(location.search);
    p.set("gallery", id);
    return `?${p.toString()}`;
  };
  return (
    <div className="gallery">
      <nav className="gallery__rail" aria-label="Gallery sections">
        <p className="gallery__brand">Shared parts</p>
        <p className="gallery__note">Mock mode only. Never in the app.</p>
        <a className="gallery__link" href={href("all")} aria-current={section === "all" ? "page" : undefined}>
          Everything
        </a>
        {GALLERY_SECTIONS.map((s) => (
          <a key={s.id} className="gallery__link" href={href(s.id)} aria-current={section === s.id ? "page" : undefined}>
            {s.label}
          </a>
        ))}
      </nav>
      <main className="gallery__main">
        <div className="gallery__page">
          {shown.map((s) => (
            <section key={s.id} className="gallery__section" aria-label={s.label}>
              {section === "all" && <h2 className="gallery__section-title">{s.label}</h2>}
              {RENDER[s.id]()}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
