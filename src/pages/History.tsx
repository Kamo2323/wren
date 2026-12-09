// History in C2: the page header with the retention rule and, on its right, the totals (or the search's
// matches) and the time they cover, the search box and day filter over everything said in the retention window (72 h), then one panel
// per day holding the same dictation rows as Home (real app icons, click to copy, inline audio playback, Fix a
// word and Delete).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { TranscriptionRow } from "../lib/types";
import { historyAudioIds, historyRecent, historySearch, onHistoryChanged, subscribe } from "../lib/api";
import { formatNumber, retentionLabel } from "../lib/format";
import { ALL_DAYS, HISTORY_ALL, daySummary, historyDays, historySpan, rowsOnDay } from "../lib/history";
import { useConstants } from "../lib/useConstants";
import { useDictationShortcut } from "../lib/useDictationShortcut";
import { shortcutProse } from "../lib/shortcut";
import { useDayGroups, useNewIds, useTranscriptActions } from "../lib/useTranscriptActions";
import { TranscriptCard } from "../components/TranscriptCard";
import { ChordKeys, EmptyState, LoadError } from "../components/Empty";
import { Button } from "../components/Button";
import { RowList } from "../components/ListRow";
import { PageHeader } from "../components/PageHeader";
import { Panel, PanelBody } from "../components/Panel";
import { SearchBox } from "../components/SearchBox";
import { Search } from "../components/Icon";

const SEARCH_DEBOUNCE_MS = 140;

let lastAll: TranscriptionRow[] | null = null;

export default function History() {
  const constants = useConstants();
  const isMac = constants.platform === "macos";
  const shortcut = useDictationShortcut();
  const { hold } = shortcutProse(isMac, shortcut);
  const kept = retentionLabel(constants.retentionHours);
  const [query, setQuery] = useState("");
  const [dayFilter, setDayFilter] = useState(ALL_DAYS);
  const [rows, setRows] = useState<TranscriptionRow[] | null>(lastAll);
  const [audioIds, setAudioIds] = useState<ReadonlySet<string>>(() => new Set());
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [searchedFor, setSearchedFor] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const { onCopy, onDelete, onFix } = useTranscriptActions(setRows);
  const newIds = useNewIds(rows, "history");

  useEffect(() => {
    if (rows && !failed && searchedFor === "") lastAll = rows;
  }, [rows, failed, searchedFor]);

  const load = useCallback(async (q: string) => {
    const id = ++requestId.current;
    const trimmed = q.trim();
    let result: TranscriptionRow[];
    try {
      result = await (trimmed ? historySearch(trimmed) : historyRecent(HISTORY_ALL));
    } catch {
      if (id !== requestId.current) return;
      setFailed(true);
      setRows(null);
      setSearchedFor(trimmed);
      return;
    }
    if (id !== requestId.current) return;
    setFailed(false);
    setRows(result);
    setSearchedFor(trimmed);
    setNow(Date.now());
    if (result.length > 0) {
      void historyAudioIds(result.map((r) => r.id))
        .then((ids) => {
          if (id === requestId.current) setAudioIds(new Set(ids));
        })
        .catch(() => {});
    } else {
      setAudioIds(new Set());
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(query), query.trim() ? SEARCH_DEBOUNCE_MS : 0);
    return () => window.clearTimeout(t);
  }, [query, load]);

  const queryRef = useRef(query);
  queryRef.current = query;
  useEffect(() => {
    const reload = () => void load(queryRef.current);
    const unlisten = subscribe(onHistoryChanged(reload));
    window.addEventListener("focus", reload);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      unlisten();
      window.removeEventListener("focus", reload);
      window.clearInterval(tick);
    };
  }, [load]);

  // ⌘F / Ctrl+F or "/" jumps to the search box
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") || (e.key === "/" && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onSearchKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape" && query) {
      e.preventDefault();
      setQuery("");
    }
  }

  const availableDays = useMemo(() => historyDays(rows, now), [rows, now]);

  const effectiveDay = dayFilter === ALL_DAYS || availableDays.includes(dayFilter) ? dayFilter : ALL_DAYS;

  const visibleRows = useMemo(() => (rows ? rowsOnDay(rows, effectiveDay, now) : null), [rows, effectiveDay, now]);

  const groups = useDayGroups(visibleRows, now);
  const searching = searchedFor.length > 0;
  const span = historySpan(effectiveDay, kept);
  const words = (visibleRows ?? []).reduce((a, r) => a + r.words, 0);

  return (
    <div className="page page--history">
      <PageHeader
        title="History"
        description={`Dictations and their recordings are kept on ${isMac ? "this Mac" : "this PC"} for ${kept}, then deleted. Click one to copy it.`}
        actions={
          visibleRows !== null &&
          visibleRows.length > 0 && (
            <p className="history-results" aria-live="polite">
              {searching ? (
                <>
                  <strong className="num">{formatNumber(visibleRows.length)}</strong> {visibleRows.length === 1 ? "match" : "matches"} {span} for{" "}
                  <span className="history-results__query">“{searchedFor}”</span>
                </>
              ) : (
                <>
                  <strong className="num">{formatNumber(visibleRows.length)}</strong> {visibleRows.length === 1 ? "dictation" : "dictations"} ·{" "}
                  <strong className="num">{formatNumber(words)}</strong> {words === 1 ? "word" : "words"} {span}
                </>
              )}
            </p>
          )
        }
      />

      <div className="history-tools">
        <SearchBox
          ref={inputRef}
          className="history-search"
          value={query}
          placeholder="Search what you said"
          aria-label="Search history"
          shortcut={isMac ? "⌘F" : "Ctrl F"}
          onChange={(value) => {
            setPlayingId(null);
            setQuery(value);
          }}
          onKeyDown={onSearchKey}
        />

        <select
          className="select history-day-select"
          aria-label="Filter by day"
          value={effectiveDay}
          onChange={(e) => {
            setPlayingId(null);
            setDayFilter(e.target.value);
          }}
        >
          <option value={ALL_DAYS}>All days</option>
          {availableDays.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {failed ? (
        <LoadError what={searchedFor ? "search results" : "your history"} onRetry={() => void load(query)} />
      ) : visibleRows === null ? null : visibleRows.length === 0 ? (
        searching || effectiveDay !== ALL_DAYS ? (
          <EmptyState
            icon={<Search size={20} strokeWidth={2} />}
            title={searching ? `Nothing matches “${searchedFor}”` : "No dictations on this day"}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  setDayFilter(ALL_DAYS);
                  inputRef.current?.focus();
                }}
              >
                {searching ? "Clear search" : "Show all days"}
              </Button>
            }
          >
            Search looks through everything you said in the last {kept}. Older dictations are already gone.
          </EmptyState>
        ) : (
          <EmptyState
            art={<ChordKeys shortcut={shortcut} />}
            title={`Nothing from the last ${kept}`}
            note="Your stats are kept for good, even after dictations are deleted."
          >
            Hold {hold} and speak. Everything you dictate is kept here for {kept}, so you can search it and copy it again.
          </EmptyState>
        )
      ) : (
        <div className="history-days">
          {groups.map((g) => (
            <Panel key={g.label} title={g.label} note={daySummary(g.rows, searching)} className="history-day">
              <PanelBody flush>
                <RowList>
                  {g.rows.map((r) => (
                    <TranscriptCard
                      key={r.id}
                      row={r}
                      now={now}
                      highlight={searching ? searchedFor : undefined}
                      onCopy={onCopy}
                      onDelete={onDelete}
                      onFix={onFix}
                      isNew={newIds.has(r.id)}
                      hasAudio={audioIds.has(r.id)}
                      playingId={playingId}
                      onPlayToggle={setPlayingId}
                    />
                  ))}
                </RowList>
              </PanelBody>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
