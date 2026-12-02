// The C2 mock-up's fake data (docs/design/redesign/directions/shared/data.js) in the app's own shapes, so
// the real pages and the mock-up can be compared side by side. Browser mock mode only: add `?mock=c2` to the
// URL (scripts/shots.mjs always does). Made up, never real transcripts.
//
// Every time is an offset from `now`. The screenshot tool fixes the page clock at C2_NOW in Europe/London,
// so "3 min ago", "Yesterday, 18:40" and "Mon 30 Nov" land exactly where the mock-up has them.

// Type imports only, so scripts/unit-tests.mjs can load this file straight into Node.
import type { DictionaryEntry, EntrySource, EntryStatus, Stats, TranscriptionRow } from "./types";
import type { MeetingDetail, NoteRow, SegmentRow, Source } from "./meetingTypes";

/** Wednesday 2 December 2026, 09:30 in London (GMT in December, so the same instant in UTC). */
export const C2_NOW = Date.UTC(2026, 11, 2, 9, 30);

/** The user's name (Settings → meeting name), used in the greeting and on their meeting lines. */
export const C2_NAME = "Maximilian";

// ---------- stats ----------

/** Words per day, oldest first, the last is today (3 Nov to 2 Dec 2026). Sums to 23,820. */
const WORDS_30 = [
  120, 0, 210, 640, 880, 90, 0, 940, 1010, 760, 1150, 40, 0, 690, 1240, 1310, 980, 1420, 230, 0, 1580, 1290, 1610,
  1330, 1060, 310, 720, 1870, 1180, 1160,
];
/** Speaking speed (words per minute) on each day with words. */
const WPM_30 = [
  128, 0, 131, 133, 130, 126, 0, 135, 137, 134, 139, 129, 0, 136, 140, 138, 141, 143, 137, 0, 142, 140, 144, 139, 141,
  138, 140, 146, 142, 141,
];
/** Dictations per hour of day over the 30 days (the mock-up's chart). Peak at 15:00. */
const BY_HOUR = [0, 0, 0, 0, 0, 0, 1, 4, 11, 19, 23, 21, 14, 17, 26, 31, 27, 18, 9, 7, 6, 4, 2, 1];

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Splits `total` across slots in proportion to `weights`, in whole numbers that add up exactly
 *  (largest remainder). Rust's `hourly` counts words, the mock-up counts dictations: same shape. */
function share(total: number, weights: number[]): number[] {
  const whole = weights.reduce((n, w) => n + w, 0);
  const exact = weights.map((w) => (total * w) / whole);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((n, x) => n + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    out[i]++;
  }
  return out;
}

export function c2Stats(now: number): Stats {
  const daily = WORDS_30.map((words, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (29 - i));
    return { date: isoDate(d), words, speakingMs: words > 0 ? Math.round((words / WPM_30[i]) * MIN) : 0 };
  });
  // "This week" starts on Monday, as in Rust's store/stats.rs.
  const sinceMonday = (new Date(now).getDay() + 6) % 7;
  const wordsAll = WORDS_30.reduce((n, w) => n + w, 0);
  return {
    timeSavedMsAll: 9 * HOUR + 42 * MIN,
    timeSavedMsWeek: 2 * HOUR + 18 * MIN,
    wpmToday: WPM_30[29],
    wpmAll: 141,
    streakDays: 9,
    busiestHour: 15,
    wordsToday: WORDS_30[29],
    wordsWeek: WORDS_30.slice(29 - sinceMonday).reduce((n, w) => n + w, 0),
    // The 30 days are all there is: Wren was first used on 3 November.
    wordsAll,
    dictationsAll: 412,
    // The mock-up's "23 dictations so far today" (Rust counts these from the hourly totals).
    dictationsToday: 23,
    daily,
    hourly: share(wordsAll, BY_HOUR),
  };
}

// ---------- dictations (History, and Home's recent dictations) ----------

interface Dictation {
  /** Minutes before now. */
  ago: number;
  /** Process name; appName() turns it into the mock-up's app label. */
  app: string;
  text: string;
  handsFree?: boolean;
  /** The mock-up's word count where it gives one (it isn't always the count of `text`). */
  words?: number;
}

/** Newest first. The first six are the mock-up's "Recent dictations"; History shows all twelve. */
const DICTATIONS: Dictation[] = [
  {
    ago: 3,
    app: "claude.exe",
    words: 32,
    text: "Can you look at the settings loader and make it keep a backup when the file won't parse? At the moment it just falls back to the defaults and I lose everything.",
  },
  {
    ago: 11,
    app: "Code.exe",
    words: 12,
    text: "Rename this function to normaliseEngineStatus and add a short comment explaining why.",
  },
  {
    ago: 26,
    app: "claude.exe",
    words: 55,
    handsFree: true,
    text: "Right, so the popup flickers when I press Control Windows and the right arrow together. I think the delay before we show it is too short. Could you check the hotkey timings against what Willow does and tell me what you'd change?",
  },
  {
    ago: 60,
    app: "slack.exe",
    words: 21,
    text: "Running ten minutes late for the design review, start without me and I'll catch up on the notes.",
  },
  {
    ago: 120,
    app: "OUTLOOK.EXE",
    words: 47,
    text: "Hi Sarah, thanks for sending the Q3 plan over. The launch date moving to the 14th works for us. I'll confirm owners for each workstream by Friday.",
  },
  {
    ago: 14 * 60 + 50, // yesterday 18:40
    app: "Notion.exe",
    words: 38,
    text: "Ideas for the redesign: dark by default, one accent colour, dot charts for the stats, and a load-in when the window opens.",
  },
  {
    ago: 17 * 60 + 25, // yesterday 16:05
    app: "claude.exe",
    text: "Run the tests again but only the store ones, and show me the raw output rather than a summary.",
  },
  {
    ago: 22 * 60 + 10, // yesterday 11:20
    app: "WindowsTerminal.exe",
    text: "git log, one line, last ten commits.",
  },
  {
    ago: 24 * 60 + 18, // yesterday 09:12
    app: "claude.exe",
    handsFree: true,
    text: "Let's tidy up the stats page. I'd like the busiest hour to be obvious at a glance, and the thirty-day chart should start on the left with the oldest day. Keep the colours calm; it shouldn't look like a dashboard.",
  },
  {
    ago: 48 * 60 - 15 * 60 - 45, // Monday 17:45
    app: "msedge.exe",
    text: "Best way to centre a div vertically in a flex container with a fixed height",
  },
  {
    ago: 48 * 60 - 14 * 60 - 10, // Monday 14:10
    app: "claude.exe",
    text: "Add a search box to the history page. It should search everything from the last three days and highlight the words that match, and pressing Escape should clear it.",
  },
  {
    ago: 48 * 60 - 10 * 60 - 2, // Monday 10:02
    app: "claude.exe",
    text: "Why is the cache not being cleared when the settings change?",
  },
];

export function c2Transcriptions(now: number): TranscriptionRow[] {
  return DICTATIONS.map((d, i) => {
    const words = d.words ?? d.text.trim().split(/\s+/).length;
    return {
      id: `c2-${i + 1}`,
      createdAtUtc: new Date(now - d.ago * MIN).toISOString(),
      mode: d.handsFree ? "handsFree" : "hold",
      // spoken at about the mock-up's 141 wpm
      durationMs: Math.max(2, Math.round((words / 141) * 60)) * 1000,
      finalText: d.text,
      rawText: d.text,
      words,
      targetProcess: d.app,
      pasteOutcome: "pasted",
    };
  });
}

// ---------- meetings ----------

/** A line: who said it (null speaker = the user) and what. */
type Line = [Source, string | null, string];

interface C2Meeting {
  title: string;
  /** Local start: days before today, then the clock time. */
  daysBack: number;
  at: [number, number];
  minutes: number;
  participants: string[];
  summary: string;
  lines: Line[];
  /** The Medium Enhanced notes after the "In short" line; none = transcript only. */
  notes?: string;
  myNotes?: object;
}

const text = (t: string, bold = false) => (bold ? { type: "text", marks: [{ type: "bold" }], text: t } : { type: "text", text: t });
const para = (...content: object[]) => ({ type: "paragraph", content });
const heading = (t: string) => ({ type: "heading", attrs: { level: 2 }, content: [text(t)] });
const bullets = (...items: object[][]) => ({ type: "bulletList", content: items.map((c) => ({ type: "listItem", content: [para(...c)] })) });
const tasks = (...items: Array<[boolean, string]>) => ({
  type: "taskList",
  content: items.map(([checked, t]) => ({ type: "taskItem", attrs: { checked }, content: [para(text(t))] })),
});

const MEETINGS: C2Meeting[] = [
  {
    title: "Weekly sync with Sarah",
    daysBack: 0,
    at: [9, 30],
    minutes: 32,
    participants: ["Sarah Lee", "Tom Ng"],
    summary: "Q3 launch moves to the 14th so the Kraków team gets one more week.",
    lines: [
      ["them", "Sarah Lee", "Morning both. Short one today: the Q3 launch date, and who owns what after that."],
      ["me", null, "Morning. I've got the plan you sent over open."],
      ["them", "Sarah Lee", "So the Kraków team asked for one more week. Their payments work won't be through testing by the 7th."],
      ["them", "Tom Ng", "That matches what I'm seeing. Two of their test suites are still failing."],
      ["me", null, "Then let's move the launch to the 14th rather than ship it half tested."],
      ["them", "Sarah Lee", "Agreed. The 14th it is. I'll tell marketing today so the emails move with it."],
      ["them", "Tom Ng", "Does the 14th clash with the app store review?"],
      ["me", null, "It shouldn't. If we submit on the 9th we've still got a few days of slack."],
      ["them", "Sarah Lee", "Good. Maximilian, can you confirm an owner for each workstream by Friday?"],
      ["me", null, "Yes, I'll send that round by Friday lunchtime."],
      ["them", "Tom Ng", "I'll keep the release checklist until then and hand it over properly next week."],
      ["them", "Sarah Lee", "One more thing: the Mac beta testers flagged the Keychain prompt again."],
      ["me", null, "That's fixed in 0.1.14. It went out yesterday, so they should stop seeing it."],
      ["them", "Tom Ng", "Great, I'll ask Laura to confirm on her machine."],
      ["them", "Sarah Lee", "Lovely. Same time next week, then. Thanks both."],
      ["me", null, "Thanks, see you then."],
    ],
    notes: `## Summary
The team agreed to move the Q3 launch from the 7th to the **14th**, so the Kraków team can finish testing the payments work. Sarah will tell marketing today. Maximilian will confirm an owner for each workstream by **Friday**, and Tom keeps the release checklist until then.

## Topics discussed
### Launch date
- Kraków asked for one more week: the payments work isn't through testing yet.
- Two of their test suites are still failing.
- Submitting for app review on the 9th still leaves a few days of slack.

### Mac beta
- The Mac beta testers flagged the Keychain prompt after updates again.
- It's fixed in 0.1.14, which went out yesterday.

## Decisions
- The Q3 launch moves to the 14th.
- The marketing emails move with it.

## Action items
| Owner | Task | Due |
| --- | --- | --- |
| **Sarah Lee** | Tell marketing about the new date | Today |
| **Maximilian** | Confirm an owner for each workstream | Friday |
| **Tom Ng** | Ask Laura to check the Keychain fix | This week |
| **Tom Ng** | Hand over the release checklist | Next week |

> "Then let's move the launch to the 14th rather than ship it half tested." — Maximilian

## Open questions
None.`,
    myNotes: {
      type: "doc",
      content: [
        heading("Q3 launch"),
        bullets(
          [text("Kraków need one more week for payments testing")],
          [text("New date: "), text("the 14th", true)],
          [text("Submit for app review on the 9th")],
        ),
        heading("To do"),
        tasks([false, "Confirm an owner for each workstream by Friday"], [true, "Reply to Sarah about the Q3 plan"]),
        para(text("Keychain prompt: fixed in 0.1.14. Tom to check with Laura.")),
      ],
    },
  },
  {
    title: "Design review: Wren Home",
    daysBack: 1,
    at: [16, 0],
    minutes: 47,
    participants: ["Priya Shah"],
    summary: "Picked dark as the default theme. Dot charts for Stats.",
    lines: [
      ["them", "Priya Shah", "I've put the four directions side by side. Which one feels most like Wren to you?"],
      ["me", null, "C, but with A's purple. The green doesn't feel like us."],
      ["them", "Priya Shah", "Agreed. And dark as the default theme?"],
      ["me", null, "Yes, dark first. Light stays, rebuilt from the same colours."],
      ["them", "Priya Shah", "For Stats I'd use dot charts everywhere, so it matches Home."],
      ["me", null, "Good, let's do that."],
    ],
    notes: `## Summary
Priya and Maximilian reviewed the four Home directions and picked C with A's purple. Dark becomes the default theme, and Light is rebuilt from the same colours. Stats will use dot charts to match Home.

## Decisions
- Direction C, with A's purple accent.
- Dark is the default theme. Light stays.
- Dot charts for Stats.

## Action items
| Owner | Task | Due |
| --- | --- | --- |
| **Priya Shah** | Send the final colour list | Thursday |
| **Maximilian** | Build Home in the new design | Next week |`,
  },
  {
    title: "Call with the Mac beta testers",
    daysBack: 2,
    at: [19, 15],
    minutes: 58,
    participants: ["Laura", "Lord", "Ben"],
    summary: "Keychain prompt after updates is fixed in 0.1.14.",
    lines: [
      ["me", null, "Thanks for joining, all. First thing: is anyone still getting the Keychain prompt after updates?"],
      ["them", "Laura", "I was, every single update. It was driving me mad."],
      ["me", null, "That's fixed in 0.1.14. Wren keeps its key in its own file now, so the prompt shouldn't come back."],
      ["them", "Lord", "Nice. I'll update tonight and let you know."],
      ["them", "Ben", "Meetings on the Mac have been solid for me this week, by the way."],
      ["me", null, "Good to hear. Shout if the transcript ever misses a speaker."],
    ],
  },
  {
    title: "1:1 with Tom",
    daysBack: 5,
    at: [11, 0],
    minutes: 24,
    participants: ["Tom Ng"],
    summary: "Tom takes over the release checklist from next week.",
    lines: [
      ["them", "Tom Ng", "I've been thinking about the release checklist."],
      ["me", null, "Go on."],
      ["them", "Tom Ng", "I'd like to take it over from next week. I've done the last three releases with you anyway."],
      ["me", null, "That works for me. I'll walk you through the signing steps on Monday."],
      ["them", "Tom Ng", "Perfect. I'll write up anything that isn't in the doc yet."],
    ],
    notes: `## Summary
Tom offered to own the release checklist from next week, having helped with the last three releases. Maximilian will walk him through the signing steps on Monday.

## Action items
| Owner | Task | Due |
| --- | --- | --- |
| **Maximilian** | Walk Tom through the signing steps | Monday |
| **Tom Ng** | Add the missing steps to the release doc | Next week |`,
  },
];

/** Lines spread evenly through the meeting, each as long as it takes to say at about 150 wpm. */
function segments(meetingId: string, firstId: number, lines: Line[], durationMs: number): SegmentRow[] {
  const step = Math.floor((durationMs - 60_000) / lines.length);
  return lines.map(([source, speaker, t], i) => {
    const startMs = 4_000 + i * step;
    const sayMs = Math.round((t.split(/\s+/).length / 150) * MIN);
    return {
      id: firstId + i,
      meetingId,
      source,
      speaker: source === "me" ? C2_NAME : speaker,
      confidence: source === "me" ? 0 : 0.92,
      renamed: false,
      muted: false,
      startMs,
      endMs: startMs + Math.min(sayMs, step - 500),
      text: t,
    };
  });
}

export function c2Meetings(now: number): MeetingDetail[] {
  return MEETINGS.map((m, i) => {
    const id = `c2-m${i + 1}`;
    const start = new Date(now);
    start.setDate(start.getDate() - m.daysBack);
    start.setHours(m.at[0], m.at[1], 0, 0);
    const durationMs = m.minutes * MIN;
    const end = start.getTime() + durationMs;
    const notes: NoteRow[] = m.notes
      ? [
          {
            meetingId: id,
            length: "medium",
            markdown: `> **In short:** ${m.summary}\n\n${m.notes}`,
            model: "claude-opus-5-5",
            inputTokens: 1200,
            outputTokens: 800,
            cacheReadTokens: 0,
            cacheWriteTokens: 16_200,
            costUsd: 0.1134,
            // never later than now (the mock-up's 09:30 meeting starts at the fixed clock's 09:30)
            createdAtUtc: new Date(Math.min(end, now)).toISOString(),
            stale: false,
          },
        ]
      : [];
    return {
      meeting: {
        id,
        title: m.title,
        titleEdited: false,
        startedAtUtc: start.toISOString(),
        endedAtUtc: new Date(end).toISOString(),
        durationMs,
        status: "ended",
        captureMode: "teams_only",
        myNotes: m.myNotes ? JSON.stringify(m.myNotes) : "",
        participants: m.participants,
        audioAvailable: now - start.getTime() < DAY,
        hasNotes: notes.length > 0,
        preview: m.summary,
      },
      segments: segments(id, (i + 1) * 1000, m.lines, durationMs),
      notes,
    };
  });
}

// ---------- dictionary ----------

/** [from (null for a word), to, source, hits, days ago, status, times seen] */
type Entry = [string | null, string, EntrySource, number, number, EntryStatus?, number?];

/** 41 entries that the Dictionary page lists as 38 rows, the mock-up's Dictionary count (three learned
 *  replacements share a row with the word learned alongside them): words and replacements added by hand, learned from edits
 *  in the text box and from "Fix a word", one suggestion and one the user turned off. */
const DICTIONARY: Entry[] = [
  // words added by hand
  [null, "Tauri", "manual", 31, 21],
  [null, "WebView2", "manual", 12, 20],
  [null, "Vite", "manual", 6, 15],
  [null, "Playwright", "manual", 9, 18],
  [null, "Sarah Lee", "manual", 11, 14],
  [null, "Tom Ng", "manual", 8, 14],
  [null, "Siobhan", "manual", 6, 14],
  [null, "Kubernetes", "manual", 4, 12],
  [null, "Notion", "manual", 7, 10],
  [null, "Ollama", "manual", 3, 9],
  [null, "Cloudflare", "manual", 14, 7],
  [null, "TipTap", "manual", 2, 6],
  [null, "Kraków", "manual", 6, 5],
  [null, "Priya Shah", "manual", 5, 4],
  [null, "Keychain", "manual", 5, 3],
  [null, "Grafana", "manual", 3, 17],
  [null, "Supabase", "manual", 2, 11],
  [null, "Figma", "manual", 4, 8],
  [null, "rubato", "manual", 0, 1],
  // replacements added by hand
  ["web view two", "WebView2", "manual", 5, 20],
  ["type script", "TypeScript", "manual", 9, 19],
  ["see sharp", "C#", "manual", 2, 16],
  ["next JS", "Next.js", "manual", 3, 13],
  ["pie test", "pytest", "manual", 7, 11],
  ["dot env", ".env", "manual", 4, 8],
  // learned from edits in the text box
  ["Klode", "Claude", "learnedPaste", 17, 6, "active", 1],
  [null, "Claude", "learnedPaste", 23, 6],
  ["Ren", "Wren", "learnedPaste", 12, 9, "active", 2],
  [null, "Wren", "learnedPaste", 12, 9],
  ["git hub", "GitHub", "learnedPaste", 6, 4, "active", 1],
  ["rust sequel", "rusqlite", "learnedPaste", 3, 3, "active", 1],
  [null, "rusqlite", "learnedPaste", 3, 3],
  ["Crack ow", "Kraków", "learnedPaste", 2, 2, "active", 1],
  ["cash", "cache", "learnedPaste", 0, 1, "candidate", 1],
  ["affect", "effect", "learnedPaste", 0, 5, "disabled", 2],
  // learned from "Fix a word" in History
  ["tory", "Tauri", "learnedHistory", 9, 4, "active", 1],
  ["Shivon", "Siobhan", "learnedHistory", 4, 2, "active", 1],
  ["Tom Ing", "Tom Ng", "learnedHistory", 3, 2, "active", 1],
  ["Pria", "Priya", "learnedHistory", 2, 1, "active", 1],
  ["Mac OS", "macOS", "learnedHistory", 1, 1, "active", 1],
  ["normalise engine status", "normaliseEngineStatus", "learnedHistory", 0, 0.01, "active", 1],
];

export function c2Dictionary(now: number): DictionaryEntry[] {
  return DICTIONARY.map(([from, to, source, hits, days, status = "active", seen = 0], i) => ({
    id: i + 1,
    kind: from === null ? "term" : "replacement",
    fromText: from,
    toText: to,
    source,
    status,
    observations: seen,
    hits,
    createdAt: new Date(now - days * DAY).toISOString(),
  }));
}
