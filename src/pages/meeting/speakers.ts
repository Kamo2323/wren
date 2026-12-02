// Who a transcript run shows (ticket 07). C2 has one accent, so speakers aren't told apart by colour: each
// run carries an avatar with the speaker's initials and their name, and only "you" take the accent.
// Pure helpers, unit-tested in scripts/unit-tests.mjs.
// The ".ts" lets Node load this file straight from the unit tests (type stripping keeps paths as written).
import { displayName, type Run } from "../../lib/meetingText.ts";

export type SpeakerKind = "me" | "them" | "unknown";

/** Below this confidence the name is shown greyed with "?" (spec §5.3). */
const LOW_CONFIDENCE = 0.6;

export interface SpeakerLook {
  name: string;
  initials: string;
  kind: SpeakerKind;
  /** A name Wren guessed with low confidence: shown greyed with "?". */
  unsure: boolean;
  /** Teams speakers' names can be fixed; yours comes from Settings. */
  editable: boolean;
}

/** The first letter of the first two words: "Sarah Lee" → "SL", "(Guest) Ben" → "GB"; "?" with no letters. */
export function initials(name: string): string {
  const out = name
    .split(/\s+/)
    .map((p) => p.match(/[\p{L}\p{N}]/u)?.[0])
    .filter(Boolean)
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return out || "?";
}

export function speakerLook(run: Pick<Run, "source" | "speaker" | "lines">, meName: string): SpeakerLook {
  const name = displayName(run.lines[0], meName);
  const me = run.source === "me";
  if (!me && !run.speaker?.trim()) return { name, initials: "?", kind: "unknown", unsure: false, editable: true };
  const first = run.lines[0];
  const unsure = !me && !first.renamed && first.confidence < LOW_CONFIDENCE;
  return { name, initials: initials(name), kind: me ? "me" : "them", unsure, editable: !me };
}

/** The header's people: everyone Teams named, then you; nobody twice (Teams can list you too). */
export function meetingPeople(participants: string[], meName: string): Array<{ name: string; initials: string; me: boolean }> {
  const others = [...new Set(participants)].filter((n) => n !== meName);
  return [...others.map((name) => ({ name, initials: initials(name), me: false })), { name: meName, initials: initials(meName), me: true }];
}
