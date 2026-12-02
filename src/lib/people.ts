// The people in a meeting, drawn the same way on every page (Home's Recent meetings, the Meetings list and the
// open meeting): one initials rule and one "is this me?" rule. Pure helpers, unit-tested in scripts/unit-tests.mjs.

/** One letter as a capital. A letter whose capital is two ("ß" → "SS") gives the first. */
const capital = (letter: string) => [...letter.toUpperCase()][0];

/** The first letter or digit of the first two words, in capitals: "Sarah Lee" → "SL", "(Guest) Ben" → "GB". A name
 *  with one word gives its first two: "Lars" → "LA". "?" with none. */
export function initials(name: string): string {
  const words = name
    .split(/\s+/)
    .map((p) => p.match(/[\p{L}\p{N}]/gu) ?? [])
    .filter((letters) => letters.length > 0);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0].slice(0, 2) : [words[0][0], words[1][0]];
  return letters.map(capital).join("");
}

const key = (name: string) => name.trim().toLowerCase();

/** Whether a name Teams gave is the user's own meeting name (Settings): case and surrounding spaces don't count.
 *  With no meeting name set, nobody is the user. */
export function isMe(name: string, me: string): boolean {
  const self = key(me);
  return self !== "" && key(name) === self;
}

/** The people in a meeting other than the user, each once (Teams can list a name twice), in Teams' order. */
export function otherPeople(participants: string[], me: string): string[] {
  const seen = new Set<string>();
  return participants.filter((p) => {
    const k = key(p);
    if (!k || seen.has(k) || isMe(p, me)) return false;
    seen.add(k);
    return true;
  });
}
