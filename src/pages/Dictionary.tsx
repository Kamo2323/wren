// Dictionary in C2: a page header, then one panel. The panel's head holds the Words / Replacements / Learned
// tabs; under it sit that tab's add form (Learned has a short note instead) and its list. Words is an A-to-Z
// index in columns; Replacements and Learned share one column grid, so "heard → written" lines up down the
// list and under the add form's two fields. Typing something that's already there highlights its row.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import type { DictionaryEntry, EntryStatus } from "../lib/types";
import { dictionaryShown, isLearned, lower, type LearnedRow } from "../lib/dictionary";
import { dictionaryAddReplacement, dictionaryAddTerm, dictionaryDelete, dictionaryList, dictionarySetStatus } from "../lib/api";
import { formatNumber } from "../lib/format";
import { wordSpot } from "../lib/wordColumns";
import { Tabs } from "../components/Tabs";
import { Button, IconButton } from "../components/Button";
import { Toggle } from "../components/Toggle";
import { EmptyState, LoadError } from "../components/Empty";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { RowList } from "../components/ListRow";
import { Chip } from "../components/Chip";
import { useToast } from "../components/Toast";
import { ArrowLeftRight, ArrowRight, BookA, Check, Plus, RotateCcw, Sparkles, Trash2, Undo2 } from "../components/Icon";

type TabId = "words" | "replacements" | "learned";
type StatusChange = { id: number; status: EntryStatus };

const MAX_LEN = 80;

const TAB_KEY = "wren.dictionary.tab";
function savedTab(): TabId {
  try {
    const t = sessionStorage.getItem(TAB_KEY);
    if (t === "words" || t === "replacements" || t === "learned") return t;
  } catch {
    /* storage blocked */
  }
  return "words";
}

export function usedLabel(hits: number): string {
  if (hits === 0) return "Not used yet";
  if (hits === 1) return "Used once";
  return `Used ${formatNumber(hits)} times`;
}

/** How often an entry was used, the same on all three tabs: a bright number with a quiet unit, or a "New" chip
 *  until its first use. The tooltip says it in full. */
function Uses({ hits }: { hits: number }) {
  if (hits === 0)
    return (
      <span className="dict-new" title={usedLabel(0)}>
        New<span className="sr-only">, not used yet</span>
      </span>
    );
  return (
    <span className="dict-uses num" title={usedLabel(hits)}>
      <span className="dict-uses__n">{formatNumber(hits)}</span> {hits === 1 ? "use" : "uses"}
    </span>
  );
}

/** A word's place in the index, in three columns and in two (the stylesheet picks by the panel's width). */
function spotVars(index: number, total: number): CSSProperties {
  const [wide, narrow] = [wordSpot(index, total, 3), wordSpot(index, total, 2)];
  return { "--c3": wide.col, "--r3": wide.row, "--c2": narrow.col, "--r2": narrow.row } as CSSProperties;
}

// ---------------------------------------------------------------- add forms

/** Tells the page which row in this tab's list the typed text already matches (null for none), so it can
 *  highlight it. Learned entries live in another tab, so they never count. Clears on unmount (tab switch). */
function useReportMatch(match: DictionaryEntry | undefined, onMatch: (id: number | null) => void) {
  const id = match && !isLearned(match) ? match.id : null;
  useEffect(() => onMatch(id), [id, onMatch]);
  useEffect(() => () => onMatch(null), [onMatch]);
}

type AddProps<T extends unknown[]> = {
  existing: DictionaryEntry[];
  onAdd: (...args: T) => Promise<void>;
  onMatch: (id: number | null) => void;
};

function AddWord({ existing, onAdd, onMatch }: AddProps<[word: string]>) {
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const w = word.trim();
  const match = w === "" ? undefined : existing.find((e) => e.kind === "term" && lower(e.toText) === lower(w));
  const dupe = match !== undefined;
  const dupeText = !match ? "" : isLearned(match) ? "Wren has already learned that one. It's under Learned." : "That one is already in your words.";
  useReportMatch(match, onMatch);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!w || dupe || busy) return;
    setBusy(true);
    try {
      await onAdd(w);
      setWord("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="addbar addbar--word" onSubmit={submit}>
      {/* The hint sits beside the label, so the form is two lines and the list starts higher. */}
      <div className="addbar__top">
        <label className="field__label" htmlFor="add-word">
          Word or name
        </label>
        <p id="add-word-hint" className={`addbar__hint ${dupe ? "is-warn" : ""}`}>
          {dupe ? dupeText : "Give Wren the spellings of names and terms you use often."}
        </p>
      </div>
      <div className="addbar__line">
        <input
          id="add-word"
          className="input addbar__input"
          value={word}
          maxLength={MAX_LEN}
          placeholder="e.g. Siobhan, Kubernetes, WebView2"
          spellCheck={false}
          onChange={(e) => setWord(e.target.value)}
          aria-invalid={dupe}
          aria-describedby="add-word-hint"
        />
        <Button type="submit" variant="primary" className="addbar__submit" icon={<Plus size={15} strokeWidth={2} />} disabled={!w || dupe || busy}>
          Add word
        </Button>
      </div>
    </form>
  );
}

function AddReplacement({ existing, onAdd, onMatch }: AddProps<[from: string, to: string]>) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const fromRef = useRef<HTMLInputElement>(null);
  const f = from.trim();
  const t = to.trim();
  const same = f !== "" && f === t;
  const match =
    f === "" ? undefined : existing.find((e) => e.kind === "replacement" && e.status !== "disabled" && e.fromText != null && lower(e.fromText) === lower(f));
  const dupe = match !== undefined;
  const hint = same
    ? "Those are the same. Type what Wren should write instead."
    : match
      ? isLearned(match)
        ? `Wren has already learned “${match.fromText}” → “${match.toText}”. It's under Learned.`
        : `There's already a replacement for “${match.fromText}”, just below.`
      : "Whole words only, and it keeps your capitals at the start of a sentence.";
  useReportMatch(match, onMatch);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f || !t || same || dupe || busy) return;
    setBusy(true);
    try {
      await onAdd(f, t);
      setFrom("");
      setTo("");
      fromRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="addbar addbar--pair dict-grid" onSubmit={submit}>
      <label className="field">
        <span className="field__label">When Wren hears</span>
        <input
          ref={fromRef}
          className="input addbar__input"
          value={from}
          maxLength={MAX_LEN}
          placeholder="e.g. pie test"
          spellCheck={false}
          onChange={(e) => setFrom(e.target.value)}
          aria-invalid={dupe || same}
          aria-describedby="add-rep-hint"
        />
      </label>
      <ArrowRight className="addbar__arrow" size={15} strokeWidth={1.8} aria-hidden="true" />
      <div className="addbar__line">
        <label className="field">
          <span className="field__label">Write</span>
          <input
            className="input addbar__input"
            value={to}
            maxLength={MAX_LEN}
            placeholder="e.g. pytest"
            spellCheck={false}
            onChange={(e) => setTo(e.target.value)}
            aria-invalid={same}
            aria-describedby="add-rep-hint"
          />
        </label>
        <Button type="submit" variant="primary" className="addbar__submit" icon={<Plus size={15} strokeWidth={2} />} disabled={!f || !t || same || dupe || busy}>
          Add
        </Button>
      </div>
      <p id="add-rep-hint" className={`addbar__hint ${same || dupe ? "is-warn" : ""}`}>
        {hint}
      </p>
    </form>
  );
}

// ---------------------------------------------------------------- rows

function DeleteButton({ onDelete, label }: { onDelete: () => void; label: string }) {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(false), 3500);
    return () => window.clearTimeout(t);
  }, [confirm]);
  return confirm ? (
    <button type="button" className="tcard__confirm dict-confirm" onClick={onDelete}>
      Delete?
    </button>
  ) : (
    <IconButton label={label} tone="danger" className="dict-del" onClick={() => setConfirm(true)}>
      <Trash2 size={15} strokeWidth={1.7} />
    </IconButton>
  );
}

/** A Replacements or Learned row on the shared column grid: heard → written, then its use count and its actions
 *  at the right. A learned word has nothing heard, so the word takes the whole first stretch. `sub` is a second
 *  line. `del` shows on hover or keyboard focus, left of the actions; the count slides over to make room. */
function PairRow({
  entry,
  meta,
  actions,
  del,
  sub,
  muted,
  match,
}: {
  entry: DictionaryEntry;
  meta: ReactNode;
  actions: ReactNode;
  del: ReactNode;
  sub?: ReactNode;
  muted?: boolean;
  match?: boolean;
}) {
  return (
    <div className={`drow dict-grid ${sub ? "drow--sub" : ""} ${muted ? "is-muted" : ""} ${match ? "is-match" : ""}`}>
      {entry.kind === "replacement" ? (
        <>
          <span className="drow__from">{entry.fromText}</span>
          <ArrowRight className="drow__arrow" size={15} strokeWidth={1.8} aria-hidden="true" />
          <span className="drow__to">
            <span className="sr-only">becomes </span>
            {entry.toText}
          </span>
        </>
      ) : (
        <span className="drow__to drow__to--word">{entry.toText}</span>
      )}
      {sub && <span className="drow__sub">{sub}</span>}
      <span className="drow__end">
        {meta && <span className="dict-count">{meta}</span>}
        <span className="drow__actions">
          <span className="drow__del">{del}</span>
          {actions}
        </span>
      </span>
    </div>
  );
}

/** The quiet second line of a learned row: plain parts joined with dots, then any chips. */
function SubLine({ parts, chips }: { parts: string[]; chips: ReactNode[] }) {
  return (
    <>
      {parts.map((p, i) => (
        <span key={p} className="drow__part">
          {i > 0 && (
            <span className="drow__sep" aria-hidden="true">
              ·
            </span>
          )}
          {p}
        </span>
      ))}
      {chips}
    </>
  );
}

// ---------------------------------------------------------------- page

export default function Dictionary() {
  const [entries, setEntries] = useState<DictionaryEntry[] | null>(null);
  const [tab, setTabState] = useState<TabId>(savedTab);
  /** The row the add form's text already matches, highlighted in the list. */
  const [matchId, setMatchId] = useState<number | null>(null);
  const toast = useToast();

  const setTab = (t: TabId) => {
    setTabState(t);
    try {
      sessionStorage.setItem(TAB_KEY, t);
    } catch {
      /* storage blocked */
    }
  };

  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setEntries(await dictionaryList());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const all = entries ?? [];
  // The same derivation the sidebar counts with (lib/dictionary.ts), so its count matches these tabs.
  const { words, replacements, learned } = useMemo(() => dictionaryShown(all), [all]);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const statusOf = (e: DictionaryEntry) => entriesRef.current?.find((x) => x.id === e.id)?.status ?? e.status;

  const patch = (id: number, change: Partial<DictionaryEntry>) =>
    setEntries((es) => (es ?? []).map((e) => (e.id === id ? { ...e, ...change } : e)));
  const drop = (ids: number[]) => setEntries((es) => (es ?? []).filter((e) => !ids.includes(e.id)));
  const fail = (what: string) => toast.show(`Couldn't ${what}. Try again.`, { tone: "danger" });

  async function addWord(word: string) {
    try {
      const e = await dictionaryAddTerm(word);
      setEntries((es) => [...(es ?? []).filter((x) => x.id !== e.id), e]);
      toast.show(`Added “${e.toText}”`, { tone: "success", icon: <Check size={15} strokeWidth={2.5} /> });
    } catch {
      fail("add that word");
      throw new Error("add failed");
    }
  }

  async function removeWord(e: DictionaryEntry) {
    try {
      await dictionaryDelete(e.id);
      drop([e.id]);
      toast.show(`Removed “${e.toText}”`, {
        action: { label: "Undo", onClick: () => void addWord(e.toText).catch(() => {}) },
      });
    } catch {
      fail("remove that word");
    }
  }

  async function addReplacement(from: string, to: string) {
    try {
      const e = await dictionaryAddReplacement(from, to);
      setEntries((es) => [...(es ?? []).filter((x) => x.id !== e.id), e]);
      toast.show(`Wren will write “${to}” for “${from}”`, { tone: "success", icon: <Check size={15} strokeWidth={2.5} /> });
      void load();
    } catch {
      fail("add that replacement");
      throw new Error("add failed");
    }
  }

  async function setOn(e: DictionaryEntry, on: boolean) {
    const ok = await applyStatuses([{ id: e.id, status: on ? "active" : "disabled" }], [{ id: e.id, status: statusOf(e) }]);
    if (!ok) fail(on ? "turn that on" : "turn that off");
  }

  async function applyStatuses(changes: StatusChange[], previous: StatusChange[]): Promise<boolean> {
    changes.forEach((c) => patch(c.id, { status: c.status }));
    try {
      await Promise.all(changes.map((c) => dictionarySetStatus(c.id, c.status)));
      if (changes.some((c) => c.status === "active")) void load();
      return true;
    } catch {
      previous.forEach((p) => patch(p.id, { status: p.status }));
      void load();
      return false;
    }
  }

  async function removeReplacement(e: DictionaryEntry) {
    try {
      await dictionaryDelete(e.id);
      drop([e.id]);
      toast.show(`Removed “${e.fromText}” → “${e.toText}”`, {
        action: { label: "Undo", onClick: () => void addReplacement(e.fromText ?? "", e.toText).catch(() => {}) },
      });
    } catch {
      fail("remove that replacement");
    }
  }

  function termGoesWith(row: LearnedRow): DictionaryEntry | null {
    if (!row.term) return null;
    const shared = all.some(
      (e) => e.id !== row.main.id && isLearned(e) && e.kind === "replacement" && e.status === "active" && lower(e.toText) === lower(row.term!.toText),
    );
    return shared ? null : row.term;
  }

  async function setLearned(row: LearnedRow, status: "active" | "disabled") {
    const targets = [row.main, termGoesWith(row)].filter((x): x is DictionaryEntry => x !== null);
    const before: StatusChange[] = targets.map((t) => ({ id: t.id, status: statusOf(t) }));
    const wasCandidate = before[0].status === "candidate";
    const ok = await applyStatuses(
      targets.map((t) => ({ id: t.id, status })),
      before,
    );
    if (!ok) return fail("change that");
    const what = row.main.kind === "replacement" ? `“${row.main.fromText}” → “${row.main.toText}”` : `“${row.main.toText}”`;
    if (status === "disabled") {
      toast.show(`Undone. Wren won't learn ${what} again.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void applyStatuses(before, targets.map((t) => ({ id: t.id, status }))).then((back) => back || fail("put that back")),
        },
      });
    } else {
      toast.show(wasCandidate ? `Kept: ${what}` : `Back on: ${what}`);
    }
  }

  async function removeLearned(row: LearnedRow) {
    const targets = [row.main, termGoesWith(row)].filter((x): x is DictionaryEntry => x !== null);
    try {
      await Promise.all(targets.map((t) => dictionaryDelete(t.id)));
      drop(targets.map((t) => t.id));
      toast.show("Deleted. Wren may learn it again if you make the same fix.");
    } catch {
      fail("delete that");
      void load();
    }
  }

  const loaded = entries !== null;
  // Like the sidebar's counts: none before the list loads, and none for an empty list.
  const count = (n: number) => (loaded && n > 0 ? n : undefined);
  const tabs = [
    { id: "words" as const, label: "Words", count: count(words.length), icon: <BookA size={14} strokeWidth={1.8} /> },
    { id: "replacements" as const, label: "Replacements", count: count(replacements.length), icon: <ArrowLeftRight size={14} strokeWidth={1.8} /> },
    { id: "learned" as const, label: "Learned", count: count(learned.length), icon: <Sparkles size={14} strokeWidth={1.8} /> },
  ];
  const shown = { words: words.length, replacements: replacements.length, learned: learned.length }[tab];
  const order = tab === "learned" ? "Sorted newest first" : "Sorted A to Z";

  function body(): ReactNode {
    if (tab === "words")
      return (
        <>
          <AddWord existing={all} onAdd={addWord} onMatch={setMatchId} />
          {words.length === 0 ? (
            <EmptyState plain icon={<BookA size={20} strokeWidth={1.6} />} title="No words yet">
              Add names, product names and jargon you say often. Wren will listen out for them and spell them your way.
            </EmptyState>
          ) : (
            <ul className="dict-words" aria-label="Words">
              {words.map((w, i) => (
                <li
                  key={w.id}
                  className={`wordchip ${w.status === "disabled" ? "is-muted" : ""} ${w.id === matchId ? "is-match" : ""}`}
                  style={spotVars(i, words.length)}
                  title={usedLabel(w.hits)}
                >
                  <span className="wordchip__text">{w.toText}</span>
                  <span className="dict-count">
                    <Uses hits={w.hits} />
                  </span>
                  <IconButton label={`Remove ${w.toText}`} tone="danger" className="dict-del" onClick={() => void removeWord(w)}>
                    <Trash2 size={15} strokeWidth={1.7} />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </>
      );

    if (tab === "replacements")
      return (
        <>
          <AddReplacement existing={all} onAdd={addReplacement} onMatch={setMatchId} />
          {replacements.length === 0 ? (
            <EmptyState plain icon={<ArrowLeftRight size={20} strokeWidth={1.6} />} title="No replacements yet">
              When Wren hears one thing and you want another, add it above. For example{" "}
              <span className="dict-example">
                pie test
                <ArrowRight size={13} strokeWidth={1.8} aria-hidden="true" />
                <b>pytest</b>
              </span>
            </EmptyState>
          ) : (
            <RowList label="Replacements" className="dict-rows">
              {replacements.map((r) => (
                <PairRow
                  key={r.id}
                  entry={r}
                  muted={r.status === "disabled"}
                  match={r.id === matchId}
                  meta={r.status === "disabled" ? <Chip>Off</Chip> : <Uses hits={r.hits} />}
                  del={<DeleteButton label={`Delete ${r.fromText} → ${r.toText}`} onDelete={() => void removeReplacement(r)} />}
                  actions={<Toggle checked={r.status !== "disabled"} onChange={(on) => void setOn(r, on)} label={`Use ${r.fromText} → ${r.toText}`} />}
                />
              ))}
            </RowList>
          )}
        </>
      );

    // With nothing learned yet the empty state explains it all, so the note only sits above a list.
    return (
      <>
        {learned.length > 0 && (
          <p className="dict-intro">
            Wren learns when you fix a word in History, and when you correct a word right after it pastes.
            <br />
            <b>Undo</b> stops it for good. <b>Delete</b> lets Wren learn it again.
          </p>
        )}
        {learned.length === 0 ? (
          <EmptyState plain icon={<Sparkles size={20} strokeWidth={1.6} />} title="Nothing learned yet">
            Fix a word in History, or correct one straight after Wren pastes it, and it will show up here.
          </EmptyState>
        ) : (
          <RowList label="Learned" className="dict-rows">
            {learned.map((row) => {
              const e = row.main;
              const off = e.status === "disabled";
              const waiting = e.status === "candidate";
              const parts = [
                e.source === "learnedHistory" ? "Fixed in History" : "From your edit",
                ...(e.kind === "term" ? ["Word"] : []),
                ...(row.term && e.kind === "replacement" ? ["Added to Words too"] : []),
              ];
              const chips = [
                waiting && (
                  <Chip key="waiting" tone="accent">
                    Seen once · needs one more
                  </Chip>
                ),
                off && <Chip key="off">Undone</Chip>,
              ].filter(Boolean);
              return (
                <PairRow
                  key={e.id}
                  entry={e}
                  muted={off}
                  sub={<SubLine parts={parts} chips={chips} />}
                  meta={waiting || off ? null : <Uses hits={e.hits} />}
                  del={
                    <DeleteButton
                      label={e.kind === "replacement" ? `Delete ${e.fromText} → ${e.toText}` : `Delete ${e.toText}`}
                      onDelete={() => void removeLearned(row)}
                    />
                  }
                  actions={
                    <>
                      {off ? (
                        <Button size="sm" variant="quiet" icon={<RotateCcw size={14} strokeWidth={1.9} />} onClick={() => void setLearned(row, "active")}>
                          Turn back on
                        </Button>
                      ) : waiting ? (
                        <>
                          <Button size="sm" variant="secondary" icon={<Check size={14} strokeWidth={2} />} onClick={() => void setLearned(row, "active")}>
                            Keep
                          </Button>
                          <Button size="sm" variant="quiet" icon={<Undo2 size={14} strokeWidth={1.9} />} onClick={() => void setLearned(row, "disabled")}>
                            Undo
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" variant="quiet" icon={<Undo2 size={14} strokeWidth={1.9} />} onClick={() => void setLearned(row, "disabled")}>
                          Undo
                        </Button>
                      )}
                    </>
                  }
                />
              );
            })}
          </RowList>
        )}
      </>
    );
  }

  return (
    <div className="page page--dictionary">
      <PageHeader title="Dictionary" description="Keep the names, phrases and spellings you use. Wren learns from your fixes too." />

      {failed && !loaded ? (
        <LoadError what="your dictionary" onRetry={() => void load()} />
      ) : (
        <Panel as="div" className="dict-panel">
          <div className="panel__head dict-panel__head">
            <Tabs items={tabs} value={tab} onChange={setTab} label="Dictionary lists" idPrefix="dict" />
            {loaded && shown > 0 && <span className="panel__note">{order}</span>}
          </div>
          <div className="dict-tabpanel" data-tab={tab} role="tabpanel" id={`dict-panel-${tab}`} aria-labelledby={`dict-tab-${tab}`} key={tab}>
            {loaded && body()}
          </div>
        </Panel>
      )}
    </div>
  );
}
