// What the Dictionary page lists in its three tabs (Words, Replacements, Learned), worked out in one place so
// the sidebar's Dictionary count is the number of rows the page shows. Pure, unit-tested in scripts/unit-tests.mjs.
import type { DictionaryEntry, EntrySource } from "./types";

const LEARNED: EntrySource[] = ["learnedHistory", "learnedPaste"];

/** Wren learned it from a fix (History, or a pasted text corrected afterwards): it belongs under Learned. */
export const isLearned = (e: DictionaryEntry): boolean => LEARNED.includes(e.source);

/** Matching for the dictionary's own text: case and surrounding spaces don't count. */
export const lower = (s: string): string => s.trim().toLocaleLowerCase("en-GB");

/** A Learned row: a learned replacement with the word learned alongside it, or a learned word on its own. */
export interface LearnedRow {
  main: DictionaryEntry;
  term: DictionaryEntry | null;
}

/** Learned entries, newest first, each learned replacement merged with its matching learned word. */
export function learnedRows(entries: DictionaryEntry[]): LearnedRow[] {
  const learned = entries.filter(isLearned).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const reps = learned.filter((e) => e.kind === "replacement");
  const terms = learned.filter((e) => e.kind === "term");
  const used = new Set<number>();
  const rows: LearnedRow[] = reps.map((r) => {
    const t = terms.find((t) => !used.has(t.id) && lower(t.toText) === lower(r.toText)) ?? null;
    if (t) used.add(t.id);
    return { main: r, term: t };
  });
  for (const t of terms) if (!used.has(t.id)) rows.push({ main: t, term: null });
  return rows.sort((a, b) => b.main.createdAt.localeCompare(a.main.createdAt) || b.main.id - a.main.id);
}

export interface DictionaryShown {
  /** The user's own words, A to Z. */
  words: DictionaryEntry[];
  /** The user's own replacements, A to Z by what Wren hears. */
  replacements: DictionaryEntry[];
  learned: LearnedRow[];
  /** Rows across the three tabs: the sidebar's Dictionary count. */
  count: number;
}

export function dictionaryShown(entries: DictionaryEntry[]): DictionaryShown {
  const az = (a: string, b: string) => a.localeCompare(b, "en-GB", { sensitivity: "base" });
  const words = entries.filter((e) => e.kind === "term" && !isLearned(e)).sort((a, b) => az(a.toText, b.toText));
  const replacements = entries.filter((e) => e.kind === "replacement" && !isLearned(e)).sort((a, b) => az(a.fromText ?? "", b.fromText ?? ""));
  const learned = learnedRows(entries);
  return { words, replacements, learned, count: words.length + replacements.length + learned.length };
}
