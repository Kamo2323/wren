// Unit tests for the pure UI helpers. Node 22.18+/23.6+ strips TypeScript types, so the .ts files load
// directly:  node scripts/unit-tests.mjs   (exit code 1 on any failure)
import assert from "node:assert/strict";
import { dayWpm } from "../src/lib/chart.ts";
import { dailyAverage, dailyNote, dayTicks, hourShare, hourSpan, HOUR_TICKS, speedReference, speedScale, speedTrend, todaySavedMs, weekDays, wordsScale } from "../src/lib/statsView.ts";
import { replaceWord, wordCount, markMatches } from "../src/lib/text.ts";
import { copyTextWith } from "../src/lib/copy.ts";
import { appName, chartDay, computeTimeSavedMs, dayLabel, formatBytes, formatClock, formatSavedShort, hourLabel, whenLabel } from "../src/lib/format.ts";
import { THEME_STORAGE_KEY, cachedThemeChoice, normalizeThemePreference, resolveTheme, themeGuess, toSettingsTheme } from "../src/lib/theme.ts";
import { dismissMsFor } from "../src/popup/dismiss.ts";
import { assignColours, speakerColour, groupRuns, formatElapsed, displayName, captureHint, captureNote, footerLabel, footerParts, spendLine, durationLabel } from "../src/lib/meetingText.ts";
import { meetingPeople, speakerLook } from "../src/pages/meeting/speakers.ts";
import { buildManifest, computeVersion, stampCargoVersion } from "./ci-release-meta.mjs";
import { emailHtml, pdfDocument, plainText, buildDocx, exportFileName } from "../src/lib/notesExport.ts";
import { C2_NAME, C2_NOW, c2Dictionary, c2Meetings, c2Stats, c2Transcriptions } from "../src/lib/mockC2.ts";
import { greeting, hourParts, longDate, meetingWhen, savedContext, savedCountParts, savedPerDay, todayLine } from "../src/lib/home.ts";
import { engineLine, engineWords, navCountLabel } from "../src/lib/sidebar.ts";
import { dotFill, dotLayout, dotReference, homeDotLayout, refLabelLeft, sparkFit, sparkHeights } from "../src/lib/dots.ts";
import { ditherField, ditherPixels, homeGlow, meetingGlow, setupGlow } from "../src/lib/dither.ts";
import { downloadTotal, sizeLabel, spaceVerdict } from "../src/lib/setupSpace.ts";
import { downloadProgress, downloadNote, modelName, modelShortName, pickerNote, pickerRows, setupPartLabel, switchingAfterSelect, upgradeOffer, DownloadClock } from "../src/lib/speechModels.ts";
import { GALLERY_SECTIONS, galleryPage } from "../src/lib/gallery.ts";
import { mockSpeechModels } from "../src/lib/mock.ts";
import { daySummary, historyDays, historySpan, rowsOnDay } from "../src/lib/history.ts";
import { meetingMs, meetingsTotal } from "../src/lib/meetingList.ts";
import { currentSection, engineSpecs, withPickerState } from "../src/lib/settingsPage.ts";
import { LOAD_IN, LOAD_IN_BAND, LOAD_IN_COUNT, LOAD_IN_MAX_MS, bandLevel, countProgress, createLoadInGate } from "../src/lib/loadIn.ts";
import { MAC_LIGHTS, starfieldStars } from "../src/lib/starfield.ts";
import { initials, isMe, otherPeople } from "../src/lib/people.ts";
import { dictionaryShown } from "../src/lib/dictionary.ts";
import { wordSpot } from "../src/lib/wordColumns.ts";
import { whenActiveMeetingChanges } from "../src/lib/activeMeeting.ts";
import {
  canonicalizeShortcut,
  defaultDictationShortcut,
  defaultShortcutPresets,
  dictationKeysFor,
  parseMockShortcut,
  shortcutLabel,
  shortcutProse,
  validateDictationShortcut,
} from "../src/lib/shortcut.ts";
import vm from "node:vm";
import JSZip from "jszip";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message.split("\n").join("\n      ")}`);
  }
}

test("dayWpm: gap when nothing spoken", () => {
  assert.equal(dayWpm(0, 0), null);
  assert.equal(dayWpm(120, 0), null);
  assert.equal(dayWpm(150, 60_000), 150);
});
test("replaceWord mirrors Rust replace_whole_word", () => {
  // the same cases as src-tauri/src/dictionary/mod.rs
  assert.equal(replaceWord("Ask Klode, then klode again.", "Klode", "Claude"), "Ask Claude, then Claude again.");
  assert.equal(replaceWord("cash is king. Cash flow", "cash", "cache"), "cache is king. Cache flow");
  assert.equal(replaceWord("cashew cash cash's", "cash", "cache"), "cashew cache cash's");
  assert.equal(replaceWord("pie test, pie testing", "pie test", "pytest"), "pytest, pie testing");
  assert.equal(replaceWord("café café", "café", "cafe"), "cafe cafe");
  assert.equal(replaceWord("nothing here", "klode", "Claude"), "nothing here");
  assert.equal(replaceWord("x", "", "y"), "x");
});
test("wordCount", () => {
  assert.equal(wordCount("  two   words "), 2);
  assert.equal(wordCount(""), 0);
});
test("markMatches", () => {
  assert.deepEqual(markMatches("A cache, Cache", "cache"), [
    { text: "A ", match: false },
    { text: "cache", match: true },
    { text: ", ", match: false },
    { text: "Cache", match: true },
  ]);
  assert.deepEqual(markMatches("a.b", "."), [
    { text: "a", match: false },
    { text: ".", match: true },
    { text: "b", match: false },
  ]);
});

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message.split("\n").join("\n      ")}`);
  }
}

// I-2: dictated text is copied by Rust (excluded from Win+V history and cloud clipboard), never by
// the WebView's clipboard API, whenever the page runs inside Tauri.
await testAsync("copyTextWith: in Tauri, Rust copies and the browser clipboard is never used", async () => {
  const calls = [];
  const ok = await copyTextWith("Dictated words", {
    inTauri: true,
    rustCopy: async (t) => calls.push(["rust", t]),
    browserCopy: async (t) => (calls.push(["browser", t]), true),
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [["rust", "Dictated words"]]);
});
await testAsync("copyTextWith: in Tauri, a Rust failure is reported, with no browser fallback", async () => {
  const calls = [];
  const ok = await copyTextWith("", {
    inTauri: true,
    rustCopy: async () => {
      calls.push("rust");
      throw new Error("nothing to copy");
    },
    browserCopy: async () => (calls.push("browser"), true),
  });
  assert.equal(ok, false);
  assert.deepEqual(calls, ["rust"]);
});
await testAsync("copyTextWith: in a plain browser (mock), the browser clipboard is used", async () => {
  const calls = [];
  const ok = await copyTextWith("x", {
    inTauri: false,
    rustCopy: async () => calls.push("rust"),
    browserCopy: async (t) => (calls.push(["browser", t]), true),
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [["browser", "x"]]);
});
test("no page copies with navigator.clipboard / execCommand except copy.ts's browser-only path", () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) {
        const rel = relative(root, p).replaceAll("\\", "/");
        const src = readFileSync(p, "utf8");
        if (rel !== "lib/copy.ts" && /navigator\.clipboard|execCommand\(/.test(src)) offenders.push(rel);
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// M-1: "No sound" shown during a recording never dismisses itself (the hands-free × must stay).
test("dismissMsFor: noSound while recording stays; after a recording it dismisses", () => {
  const d = { pasted: 1500, noSound: 4000, notPasted: 6000 };
  assert.equal(dismissMsFor({ kind: "noSound", recording: true }, d), undefined);
  assert.equal(dismissMsFor({ kind: "noSound", recording: false }, d), 4000);
  assert.equal(dismissMsFor({ kind: "pasted" }, d), 1500);
  assert.equal(dismissMsFor({ kind: "handsfree", startedAtMs: 1, cpu: false }, d), undefined);
});

test("sidebar footer: Ready, with the engine name and where it runs on the line below (C2 mock-up)", () => {
  const ready = { state: "ready", model: "large-v3-turbo", device: "cuda", vramMb: 1840 };
  assert.equal(engineWords(ready).text, "Ready");
  // the short friendly name, so the line fits the sidebar (Settings shows the full name)
  assert.equal(engineLine(ready), "Whisper Turbo on GPU");
  assert.equal(engineLine({ ...ready, device: "mlx" }), "Whisper Turbo on GPU");
  assert.equal(engineLine({ ...ready, model: "large-v3-turbo-q4", device: "mlx" }), "Whisper Turbo on GPU");
  assert.equal(engineLine({ ...ready, model: "cohere-transcribe-2.0-nano" }), "Cohere Nano on GPU");
  assert.equal(engineLine({ ...ready, model: "cohere-transcribe-2.0-nano-8bit", device: "mlx" }), "Cohere Nano on GPU");
  assert.equal(engineLine({ ...ready, model: "parakeet-tdt-v2-q8", device: "mlx" }), "Parakeet v2 on GPU");
  assert.equal(engineWords({ ...ready, device: "cpu" }).text, "Ready · slower");
  assert.equal(engineLine({ ...ready, model: "small.en", device: "cpu" }), "Whisper Small on CPU");
  // a custom model keeps its own name
  assert.equal(engineLine({ ...ready, model: "my-finetune" }), "my-finetune on GPU");
});
test("sidebar footer: speech that isn't set up is a next step, not a warning; real problems keep theirs", () => {
  assert.deepEqual([engineWords({ state: "needsSetup", reason: "" }).tone, engineWords({ state: "needsSetup", reason: "" }).text], ["setup", "Set up speech"]);
  assert.equal(engineWords({ state: "ready", model: "m", device: "cpu", vramMb: 0 }).tone, "warn");
  assert.equal(engineWords({ state: "failed", reason: "x" }).tone, "bad");
});
test("sidebar footer: no engine line until the engine is ready and named", () => {
  assert.equal(engineLine({ state: "ready", model: "", device: "cuda", vramMb: 0 }), null);
  for (const s of [{ state: "warming" }, { state: "starting" }, { state: "unknown" }, { state: "failed", reason: "x" }, { state: "needsSetup", reason: "x" }])
    assert.equal(engineLine(s), null, s.state);
});
test("sidebar nav counts: shown from 1 up, grouped by thousands; nothing for none or not loaded yet", () => {
  assert.equal(navCountLabel(4), "4");
  assert.equal(navCountLabel(38), "38");
  assert.equal(navCountLabel(1234), "1,234");
  assert.equal(navCountLabel(0), null);
  assert.equal(navCountLabel(undefined), null);
});

test("formatBytes formats B, KB, and MB cleanly", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(512 * 1024), "512 KB");
  assert.equal(formatBytes(10 * 1024 * 1024), "10.0 MB");
});

test("theme helpers resolve dark, light and system preferences", () => {
  assert.equal(normalizeThemePreference("dark"), "dark");
  assert.equal(normalizeThemePreference("light"), "light");
  assert.equal(normalizeThemePreference(null), "system");
  assert.equal(normalizeThemePreference(undefined), "system");
  assert.equal(toSettingsTheme("system"), null);
  assert.equal(toSettingsTheme("dark"), "dark");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
});

test("theme cache: a saved choice, System included, is kept; nothing cached is unknown, not Dark", () => {
  // Nothing cached: a new install (Dark), or the first launch after updating from a version that cached
  // System by removing the key (code review #9). Only the saved settings can tell, so it stays unknown.
  assert.equal(cachedThemeChoice(null), null);
  assert.equal(cachedThemeChoice("nonsense"), null);
  assert.equal(cachedThemeChoice("dark"), "dark");
  assert.equal(cachedThemeChoice("light"), "light");
  assert.equal(cachedThemeChoice("system"), "system");
  assert.equal(themeGuess(null), "dark", "until the settings answer, the pre-paint guesses a new install's Dark");
  assert.equal(themeGuess("system"), "system");
});

test("theme cache: index.html's pre-paint script agrees with theme.ts", () => {
  const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const paint = (cached, osDark, search = "") => {
    const doc = { documentElement: { dataset: {} } };
    vm.runInNewContext(script, {
      URLSearchParams,
      location: { search },
      localStorage: { getItem: (k) => (k === THEME_STORAGE_KEY ? cached : null) },
      window: { matchMedia: () => ({ matches: osDark }) },
      document: doc,
    });
    return doc.documentElement.dataset.theme;
  };
  for (const osDark of [false, true]) {
    for (const cached of [null, "dark", "light", "system"])
      assert.equal(paint(cached, osDark), resolveTheme(themeGuess(cachedThemeChoice(cached)), osDark), `cached ${cached}, OS dark ${osDark}`);
    assert.equal(paint("dark", osDark, "?theme=light"), "light");
  }
  assert.equal(paint(null, false), "dark", "a new install on a light OS still opens Dark");
});

test("computeTimeSavedMs and appName match Rust behaviour", () => {
  assert.equal(computeTimeSavedMs(52, 0, 52), 60_000);
  assert.equal(computeTimeSavedMs(10, 600_000, 52), 0);
  assert.equal(computeTimeSavedMs(52, 0, 0), 60_000);
  assert.equal(appName("T3 Code (Beta).exe"), "T3 Code");
  assert.equal(appName("T3 Code (Beta)"), "T3 Code");
  assert.equal(appName("claude.exe"), "Claude");
  assert.equal(appName("Google Chrome"), "Chrome");
  assert.equal(appName("Safari.app"), "Safari");
});

test("ci-release-meta computes versions, stamps Cargo.toml, and builds multi-platform latest.json", () => {
  assert.equal(computeVersion("0.1.0", { runNumber: "7", explicitVersion: "" }), "0.1.7");
  assert.equal(computeVersion("0.1.0", { runNumber: "7", explicitVersion: "v0.2.0" }), "0.2.0");
  assert.throws(() => computeVersion("0.1.0", { runNumber: "0", explicitVersion: "" }));
  const cargo = '[package]\nname = "wren"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1" }\n';
  const stamped = stampCargoVersion(cargo, "0.1.7");
  assert.ok(stamped.includes('version = "0.1.7"'));
  assert.ok(stamped.includes('serde = { version = "1" }'), "dependency versions stay untouched");
  const manifest = buildManifest({
    version: "v0.1.7",
    repo: "Kamo2323/wren",
    installer: "Wren_0.1.7_x64-setup.exe",
    signature: "  SIGDATA  \n",
    macInstaller: "Wren_0.1.7_aarch64.app.tar.gz",
    macSignature: "  MACSIG  \n",
    notes: "  - Fix bug  ",
    pubDate: "2026-11-23T03:00:00Z",
  });
  assert.equal(manifest.version, "0.1.7");
  assert.equal(manifest.notes, "- Fix bug");
  assert.equal(manifest.platforms["windows-x86_64"].signature, "SIGDATA");
  assert.equal(
    manifest.platforms["windows-x86_64"].url,
    "https://github.com/Kamo2323/wren/releases/download/v0.1.7/Wren_0.1.7_x64-setup.exe",
  );
  assert.equal(manifest.platforms["darwin-aarch64"].signature, "MACSIG");
  assert.equal(
    manifest.platforms["darwin-aarch64"].url,
    "https://github.com/Kamo2323/wren/releases/download/v0.1.7/Wren_0.1.7_aarch64.app.tar.gz",
  );
});

// ---------- meetings (plan Task 11) ----------
const seg = (id, source, speaker, startMs, text, extra = {}) => ({
  id, meetingId: "m", source, speaker, confidence: 0.9, renamed: false, muted: false, startMs, endMs: startMs + 2000, text, ...extra,
});
test("speakerColour is stable and in range", () => {
  assert.equal(speakerColour("Sarah Jones"), speakerColour("Sarah Jones"));
  for (const n of ["a", "Tom Reid", "Speaker", ""]) {
    const c = speakerColour(n);
    assert.ok(c >= 0 && c < 6, `${n} → ${c}`);
  }
  assert.notEqual(new Set(["Sarah Jones", "Tom Reid", "Ana", "Bo", "Cy", "Di"].map(speakerColour)).size, 1);
});
test("groupRuns merges consecutive lines of one speaker", () => {
  const runs = groupRuns([
    seg(1, "them", "Sarah", 0, "a"),
    seg(2, "them", "Sarah", 3000, "b"),
    seg(3, "me", "Max", 6000, "c"),
    seg(4, "them", "Sarah", 9000, "d"),
    seg(5, "them", "Sarah", 200000, "e"),
  ]);
  assert.deepEqual(runs.map((r) => r.lines.map((l) => l.id)), [[1, 2], [3], [4], [5]], "a long gap starts a new run");
});
test("groupRuns splits a very long monologue so the transcript stays windowed", () => {
  const many = Array.from({ length: 95 }, (_, i) => seg(i + 1, "them", "Sarah", i * 3000, "x"));
  const runs = groupRuns(many);
  assert.ok(runs.length >= 3, `${runs.length}`);
  assert.ok(runs.every((r) => r.lines.length <= 40));
});
test("groupRuns keeps unnamed Them lines apart from named ones", () => {
  const runs = groupRuns([seg(1, "them", null, 0, "a"), seg(2, "them", "Tom", 1000, "b"), seg(3, "them", null, 2000, "c")]);
  assert.equal(runs.length, 3);
});
test("assignColours gives distinct colours in speaking order, Me first", () => {
  const m = assignColours(["Sarah Jones", "Maximilian", "Tom Reid", "Sarah Jones", "Ana"], "Maximilian");
  assert.equal(m.get("Maximilian"), 0);
  assert.equal(m.get("Sarah Jones"), 1);
  assert.equal(m.get("Tom Reid"), 2);
  assert.equal(m.get("Ana"), 3);
  assert.equal(new Set(m.values()).size, 4);
});
test("formatElapsed", () => {
  assert.equal(formatElapsed(0), "00:00");
  assert.equal(formatElapsed(65_400), "01:05");
  assert.equal(formatElapsed(3_725_000), "1:02:05");
});
test("displayName falls back by source", () => {
  assert.equal(displayName(seg(1, "them", null, 0, "x"), "Maximilian"), "Speaker");
  assert.equal(displayName(seg(1, "me", null, 0, "x"), "Maximilian"), "Maximilian");
  assert.equal(displayName(seg(1, "them", "Sarah", 0, "x"), "Maximilian"), "Sarah");
});
test("captureNote and captureHint copy per mode", () => {
  assert.equal(captureNote("teams_only"), "Capturing Teams");
  assert.equal(captureNote("all_sound"), "Capturing system audio");
  assert.equal(captureNote("mic_only"), "Mic only");
  assert.ok(captureHint("teams_only").includes("Teams"));
  assert.ok(captureHint("all_sound").includes("Zoom"));
  assert.ok(captureHint("mic_only").includes("microphone"));
});
test("footerParts: the note's line in parts, so the narrow window can leave one out", () => {
  const note = { model: "claude-opus-5-5", inputTokens: 300, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.004, createdAtUtc: "2026-11-24T14:32:00.000Z" };
  assert.deepEqual(footerParts(note, () => "14:32"), { model: "Claude Opus 5.5", tokens: "500 tokens", cost: "~$0.00", generated: "Generated 14:32" });
});
test("footerLabel", () => {
  const note = { model: "claude-opus-5-5", inputTokens: 1200, outputTokens: 800, cacheReadTokens: 0, cacheWriteTokens: 16200, costUsd: 0.1134, createdAtUtc: "2026-11-24T14:32:00.000Z" };
  const f = footerLabel(note, (iso) => new Date(iso).toISOString().slice(11, 16));
  assert.equal(f, "Claude Opus 5.5 · 18.2k tokens · ~$0.11 · Generated 14:32");
  assert.ok(footerLabel({ ...note, model: "claude-sonnet-5-5" }, () => "x").startsWith("Claude Sonnet 5.5"));
});
// Ticket 07: a transcript run is drawn as an avatar with initials and a name; "you" in the accent.
const run = (source, speaker, extra = {}) => ({ source, speaker, lines: [seg(1, source, speaker, 0, "x", extra)] });
test("speakerLook: a named Teams speaker shows their name and initials and can be renamed", () => {
  assert.deepEqual(speakerLook(run("them", "Sarah Lee"), "Maximilian"), { name: "Sarah Lee", initials: "SL", kind: "them", unsure: false, editable: true });
});
test("speakerLook: your own lines are you, with your meeting name, and aren't renamed here", () => {
  assert.deepEqual(speakerLook(run("me", "Maximilian"), "Maximilian"), { name: "Maximilian", initials: "MA", kind: "me", unsure: false, editable: false });
  assert.deepEqual(speakerLook(run("me", null), "Me"), { name: "Me", initials: "ME", kind: "me", unsure: false, editable: false });
});
test("speakerLook: an unnamed Teams voice is an unknown Speaker with a ? avatar, and can be named", () => {
  assert.deepEqual(speakerLook(run("them", null), "Maximilian"), { name: "Speaker", initials: "?", kind: "unknown", unsure: false, editable: true });
  assert.equal(speakerLook(run("them", "  "), "Maximilian").kind, "unknown");
});
test("speakerLook: a name guessed below 0.6 confidence is unsure, until the user fixes it", () => {
  assert.equal(speakerLook(run("them", "Tom Ng", { confidence: 0.4 }), "Maximilian").unsure, true);
  assert.equal(speakerLook(run("them", "Tom Ng", { confidence: 0.6 }), "Maximilian").unsure, false);
  assert.equal(speakerLook(run("them", "Tom Ng", { confidence: 0.4, renamed: true }), "Maximilian").unsure, false);
  assert.equal(speakerLook(run("me", "Maximilian", { confidence: 0 }), "Maximilian").unsure, false, "your own lines are never unsure");
});
test("speakerLook: initials skip punctuation and keep accented letters", () => {
  const ini = (name) => speakerLook(run("them", name), "Maximilian").initials;
  assert.equal(ini("(Guest) Ben"), "GB");
  assert.equal(ini("łukasz żak"), "ŁŻ");
  assert.equal(ini("Mary Jane Watson"), "MJ", "the first two words, as the shared Avatars draw them");
  assert.equal(ini("— —"), "?");
});
test("meetingPeople: everyone in the meeting, you last, nobody twice", () => {
  const people = (p, me) => meetingPeople(p, me).map((x) => `${x.name}${x.me ? " (you)" : ""} ${x.initials}`);
  assert.deepEqual(people(["Sarah Lee", "Tom Ng"], "Maximilian"), ["Sarah Lee SL", "Tom Ng TN", "Maximilian (you) MA"]);
  assert.deepEqual(people(["Maximilian", "Sarah Lee", "Sarah Lee"], "Maximilian"), ["Sarah Lee SL", "Maximilian (you) MA"], "Teams can list you, and a name twice");
  assert.deepEqual(people([], "Me"), ["Me (you) ME"]);
});
// Code review #1 and #3: one initials helper and one "is this me?" rule, so a face reads the same on every page.
test("initials: every avatar draws the same letters, skipping punctuation", () => {
  assert.equal(initials("(Guest) Ben"), "GB", "Teams' guest prefix isn't a letter");
  assert.equal(initials("“Sam” Lee"), "SL", "a quote mark is skipped");
  assert.equal(initials("\u{1F600} Ana Ruiz"), "AR", "an emoji word is skipped");
  assert.equal(initials("Mary Jane Watson"), "MJ", "the first two words");
  assert.equal(initials("  "), "?");
});
test("initials: a single-word name gives its first two letters, in capitals, where it has them", () => {
  assert.deepEqual(["Lars", "Lotte", "ben", "JB", "O'Neil"].map(initials), ["LA", "LO", "BE", "JB", "ON"]);
  assert.equal(initials("\u{1F600} Ana"), "AN", "an emoji word doesn't count as a word");
  assert.equal(initials("Łukasz"), "ŁU");
  assert.equal(initials("Aßmann"), "AS", "a letter with a two-letter capital still gives one");
  assert.equal(initials("J"), "J");
  assert.equal(initials("李雷"), "李雷");
});
test("initials: no component or page keeps its own copy of the helper", () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const copies = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && /(function|const)\s+initials\b/.test(readFileSync(p, "utf8")))
        copies.push(relative(root, p).replaceAll("\\", "/"));
    }
  };
  walk(root);
  assert.deepEqual(copies, ["lib/people.ts"]);
});
test("isMe: Teams' spelling of your name is you, whatever its case or surrounding spaces", () => {
  assert.equal(isMe("maximilian haskell", "Maximilian Haskell"), true);
  assert.equal(isMe(" Maximilian Haskell ", "maximilian haskell"), true);
  assert.equal(isMe("Sarah Lee", "Maximilian Haskell"), false);
  assert.equal(isMe("", ""), false, "no meeting name set: nobody is you");
});
test("otherPeople: everyone but you, each once, in Teams' order", () => {
  assert.deepEqual(otherPeople(["Sarah Lee", "maximilian haskell", "Tom Ng"], "Maximilian Haskell"), ["Sarah Lee", "Tom Ng"]);
  assert.deepEqual(otherPeople(["Sarah Lee", "Sarah Lee", "sarah lee "], "Me"), ["Sarah Lee"]);
  assert.deepEqual(otherPeople(["Sarah Lee"], ""), ["Sarah Lee"]);
});
test("meetingPeople: the header leaves out Teams' spelling of you, then adds you once", () => {
  const people = (p, me) => meetingPeople(p, me).map((x) => `${x.name}${x.me ? " (you)" : ""}`);
  assert.deepEqual(people(["maximilian haskell", "Sarah Lee"], "Maximilian Haskell"), ["Sarah Lee", "Maximilian Haskell (you)"]);
});

// Code review #4: Rust sends a meeting status every second while recording; Home and the sidebar reload
// their lists only when a meeting starts, pauses, resumes or ends.
test("whenActiveMeetingChanges: an hour of once-a-second ticks reloads four times, not 3,600", () => {
  let reloads = 0;
  const on = whenActiveMeetingChanges(() => reloads++);
  const status = (id, s, elapsedMs) => ({
    kind: "status",
    active: id && { id, status: s, startedAtUtc: "2026-12-02T09:00:00Z", elapsedMs, captureMode: "teams_only", catchingUp: false, speakingMe: false, speakingThem: false },
  });
  on(status(null)); // nothing recording yet: nothing to reload
  assert.equal(reloads, 0);
  for (let s = 0; s < 1800; s++) on(status("m1", "recording", s * 1000)); // starts, then ticks
  for (let s = 0; s < 60; s++) on(status("m1", "paused", 1_800_000)); // paused
  for (let s = 1800; s < 3600; s++) on(status("m1", "recording", s * 1000)); // resumed
  on({ kind: "segment", segment: {} }); // other events never count
  on(status(null)); // ended
  assert.equal(reloads, 4, "start, pause, resume, end");
});

// Code review #2: the sidebar's Dictionary count is the number of rows the Dictionary page lists.
test("dictionaryShown: a learned fix (its replacement and its word) is one Learned row", () => {
  let id = 0;
  const entry = (kind, fromText, toText, source = "manual") => ({
    id: ++id, kind, fromText, toText, source, status: "active", observations: 1, hits: 0, createdAt: `2026-12-0${(id % 9) + 1}T10:00:00Z`,
  });
  const entries = [
    entry("term", null, "Siobhan"),
    entry("term", null, "Kubernetes"),
    entry("replacement", "pie test", "pytest"),
    // Three words fixed in History: each makes a replacement and a word, which Learned shows as one row.
    entry("replacement", "klode", "Claude", "learnedHistory"),
    entry("term", null, "Claude", "learnedHistory"),
    entry("replacement", "web view", "WebView2", "learnedHistory"),
    entry("term", null, "webview2", "learnedHistory"),
    entry("replacement", "tauri", "Tauri", "learnedPaste"),
    entry("term", null, "Tauri", "learnedPaste"),
    // A learned word with no replacement is a row of its own.
    entry("term", null, "Rust", "learnedPaste"),
  ];
  const shown = dictionaryShown(entries);
  assert.deepEqual(shown.words.map((e) => e.toText), ["Kubernetes", "Siobhan"], "Words, A to Z");
  assert.deepEqual(shown.replacements.map((e) => e.fromText), ["pie test"]);
  assert.equal(shown.learned.length, 4);
  assert.equal(shown.count, 7, "2 words + 1 replacement + 4 learned rows, not the 10 raw entries");
});

test("wordSpot: words run down even columns, extra words in the first ones", () => {
  const columns = (total, cols) => {
    const out = Array.from({ length: cols }, () => []);
    for (let i = 0; i < total; i++) {
      const { col, row } = wordSpot(i, total, cols);
      out[col - 1][row - 1] = i;
    }
    return out;
  };
  assert.deepEqual(columns(19, 3).map((c) => c.length), [7, 6, 6]);
  assert.deepEqual(columns(19, 2).map((c) => c.length), [10, 9]);
  assert.deepEqual(columns(2, 3), [[0], [1], []]);
  for (const cols of [2, 3])
    for (let n = 0; n < 40; n++) assert.deepEqual(columns(n, cols).flat(), Array.from({ length: n }, (_, i) => i), `${n} words in ${cols}`);
});

test("setup: says enough or not enough space only when both figures are known", () => {
  const gb = 1e9;
  assert.equal(spaceVerdict({ neededBytes: 2.62 * gb, freeBytes: 212.4 * gb }), "enough");
  assert.equal(spaceVerdict({ neededBytes: 6.21 * gb, freeBytes: 6.21 * gb }), "enough");
  assert.equal(spaceVerdict({ neededBytes: 6.21 * gb, freeBytes: 6.21 * gb - 1 }), "short");
  assert.equal(spaceVerdict({ neededBytes: 6.21 * gb, freeBytes: 0 }), "short");
  assert.equal(spaceVerdict({ neededBytes: 6.21 * gb, freeBytes: null }), null);
  assert.equal(spaceVerdict({ neededBytes: 0, freeBytes: 212.4 * gb }), null);
});
test("setup: the install list's total adds up what isn't installed yet, and says so", () => {
  const parts = (...done) => [300, 400, 500].map((bytes, i) => ({ bytes, done: !!done[i] }));
  assert.deepEqual(downloadTotal(parts(), "idle"), { label: "Total download", bytes: 1200 });
  assert.deepEqual(downloadTotal(parts(true), "idle"), { label: "Still to download", bytes: 900 });
  assert.deepEqual(downloadTotal(parts(true, true, true), "idle"), { label: "Still to download", bytes: 0 });
  assert.deepEqual(downloadTotal(parts(), "stopped"), { label: "Still to download", bytes: 1200 });
  assert.deepEqual(downloadTotal(parts(), "running"), { label: "Total download", bytes: 1200 });
  assert.deepEqual(downloadTotal(parts(true), "running"), { label: "Download this time", bytes: 900 });
  assert.equal(downloadTotal(parts(true, true, true), "running"), null);
});
test("developer setup scripts pin the same runtime as the in-app setup", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const manifest = JSON.parse(readFileSync(join(root, "sidecar", "runtime-manifest.json"), "utf8"));
  const ps1 = readFileSync(join(root, "scripts", "setup-runtime.ps1"), "utf8");
  const sh = readFileSync(join(root, "scripts", "setup-runtime.sh"), "utf8");
  assert.ok(ps1.includes(`$PythonVersion = '${manifest.python}'`), "setup-runtime.ps1 Python version");
  assert.ok(sh.includes(`PYTHON_VERSION="${manifest.python}"`), "setup-runtime.sh Python version");
  assert.deepEqual(manifest.platforms["windows-x86_64"].models, ["cohere-transcribe-2.0-nano"], "Windows GPU skips small.en");
  assert.deepEqual(manifest.platforms["windows-x86_64-cpu"].models, ["small.en"], "Windows CPU installs small.en");
  assert.equal(manifest.platforms["windows-x86_64-cpu"].project, "cpu");
  assert.deepEqual(manifest.platforms["macos-aarch64"].models, ["cohere-transcribe-2.0-nano-8bit"], "Apple Silicon skips small.en");
  for (const [script, text, platform] of [
    ["setup-runtime.ps1", ps1, "windows-x86_64"],
    ["setup-runtime.ps1", ps1, "windows-x86_64-cpu"],
    ["setup-runtime.sh", sh, "macos-aarch64"],
  ]) {
    for (const name of manifest.platforms[platform].models) {
      const { repo, revision } = manifest.models[name];
      assert.ok(text.includes(repo), `${script} pins ${name} to ${repo}`);
      assert.ok(text.includes(revision), `${script} pins ${name} at ${revision}`);
      for (const f of manifest.models[name].files) {
        // A nested repo path or a file from another repo must be fetched the same way by the script.
        if (f.remotePath) assert.ok(text.includes(f.remotePath), `${script} fetches ${name}/${f.remotePath}`);
        if (f.repo) assert.ok(text.includes(f.repo) && text.includes(f.revision), `${script} fetches ${name}/${f.name} from ${f.repo}@${f.revision}`);
      }
      // The file the script checks for is one the app checks for too (ModelPins::present_in), so a
      // folder the script calls finished is one the app can load, and the other way round.
      const required = scriptRequired(script, text, name);
      assert.ok(required.length, `${script} names a required file for ${name}`);
      for (const r of required) assert.ok(manifest.models[name].required.includes(r) || script.endsWith(".sh"), `${script} requires ${name}/${r}, manifest: ${manifest.models[name].required}`);
      assert.ok(required.some((r) => manifest.models[name].required.includes(r)), `${script} requires one of ${name}'s manifest files ${manifest.models[name].required}, not ${required}`);
    }
  }
});

/** The required file(s) a setup script checks for model `name`: `Required = '...'` in the PowerShell table,
 *  the last argument of `download_model "$X_NAME" ...` in the shell script ("a|b" means any of them). */
function scriptRequired(script, text, name) {
  if (script.endsWith(".ps1")) {
    const at = text.indexOf(`'${name}' = @{`);
    const m = at < 0 ? null : /Required = '([^']+)'/.exec(text.slice(at, text.indexOf("}", at)));
    return m ? m[1].split("|") : [];
  }
  const v = [...text.matchAll(/^(\w+)_NAME="([^"]+)"/gm)].find((m) => m[2] === name)?.[1];
  const call = v ? new RegExp(`^download_model "\\$${v}_NAME" .* "([^"]+)"$`, "m").exec(text) : null;
  return call ? call[1].split("|") : [];
}

// ---------- C2 screenshot data (`?mock=c2`, scripts/shots.mjs) ----------
// The independent source is the C2 mock-up's own data file, so the app and the mock-up show the same
// names and numbers. Times are checked in London, where the screenshot tool fixes the clock.
const C2 = (() => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const ctx = { window: {} };
  vm.runInNewContext(readFileSync(join(root, "docs/design/redesign/directions/shared/data.js"), "utf8"), ctx);
  return JSON.parse(JSON.stringify(ctx.window.WREN_DATA)); // plain objects of this realm, for deepEqual
})();
const sum = (xs) => xs.reduce((n, x) => n + x, 0);
function inLondon(fn) {
  const tz = process.env.TZ;
  process.env.TZ = "Europe/London";
  try {
    fn();
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
}

test("C2 mock: the clock is fixed at Wednesday 2 December 2026, 09:30 in London", () =>
  inLondon(() => {
    const d = new Date(C2_NOW);
    assert.deepEqual([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getDay(), d.getHours(), d.getMinutes()], [2026, 12, 2, 3, 9, 30]);
    assert.equal(C2_NAME, C2.user.name);
  }));

test("C2 mock: stats carry the mock-up's numbers", () =>
  inLondon(() => {
    const s = c2Stats(C2_NOW);
    assert.deepEqual(s.daily.map((d) => d.words), C2.words30);
    assert.equal(s.daily[0].date, "2026-11-03");
    assert.equal(s.daily[29].date, "2026-12-02");
    assert.equal(sum(s.daily.map((d) => d.words)), 23_820);
    assert.equal(formatSavedShort(s.timeSavedMsAll), "9h 42m");
    assert.equal(formatSavedShort(s.timeSavedMsWeek), "2h 18m");
    assert.equal(s.wpmAll, C2.stats.speed.wpm);
    assert.equal(s.wpmToday, C2.wpm30[29]);
    assert.equal(s.streakDays, C2.stats.streak.days);
    assert.equal(hourLabel(s.busiestHour), "3 pm");
    assert.equal(s.wordsToday, C2.stats.today.words);
    assert.equal(s.wordsWeek, 1870 + 1180 + 1160, "this week is Monday 30 Nov to today, like Rust");
    assert.equal(s.wordsAll, 23_820);
    assert.equal(s.dictationsAll, C2.stats.dictations30);
    s.daily.forEach((d, i) => {
      if (d.words) assert.equal(Math.round(dayWpm(d.words, d.speakingMs)), C2.wpm30[i], `speed on ${d.date}`);
      else assert.equal(d.speakingMs, 0, `no speaking on ${d.date}`);
    });
  }));

test("C2 mock: the 9-day streak is true: nine days with words up to today, and none on the day before them", () =>
  inLondon(() => {
    const s = c2Stats(C2_NOW);
    const words = s.daily.map((d) => d.words);
    const run = words.length - 1 - words.lastIndexOf(0);
    assert.equal(run, 9);
    assert.equal(s.streakDays, run);
    assert.equal(C2.stats.streak.days, run);
    assert.deepEqual(s.daily.slice(19, 21).map((d) => [d.date, d.words]), [["2026-11-22", 1580], ["2026-11-23", 0]]);
    C2.words30.forEach((w, i) => assert.equal(C2.wpm30[i] === 0, w === 0, `speed on day ${i}`));
    C2.words30.forEach((w, i) => assert.equal(C2.minutesSaved30[i] === 0, w === 0, `minutes saved on day ${i}`));
  }));

test("C2 mock: words per hour follow the mock-up's dictations per hour and add up to the 30 days", () => {
  const h = c2Stats(C2_NOW).hourly;
  assert.equal(h.length, 24);
  assert.equal(sum(h), 23_820);
  for (let i = 0; i < 24; i++) {
    assert.equal(h[i] === 0, C2.byHour[i] === 0, `hour ${i} empty in both`);
    for (let j = 0; j < 24; j++) if (C2.byHour[i] < C2.byHour[j]) assert.ok(h[i] < h[j], `hour ${i} below hour ${j}`);
  }
  assert.equal(h.indexOf(Math.max(...h)), 15);
});

// ---------- Stats page (ticket 10): what it reads off the stats, checked against the C2 mock-up ----------
test("Stats: this week runs Monday to Sunday, the days still to come are empty, today is marked", () =>
  inLondon(() => {
    const w = weekDays(c2Stats(C2_NOW).daily);
    // Wednesday 2 Dec: Monday 30 Nov and Tuesday 1 Dec, then today; Thursday to Sunday are still to come.
    assert.deepEqual(w.values, [...C2.words30.slice(-3), 0, 0, 0, 0]);
    assert.equal(w.today, 2);
    assert.equal(sum(w.values), 4_210);
  }));
test("Stats: today's time saved is the mock-up's \"about 14 minutes\" at 52 wpm typing, nothing on a day off", () =>
  inLondon(() => {
    const s = c2Stats(C2_NOW);
    assert.equal(Math.round(todaySavedMs(s.daily, 52) / 60_000), Math.round(C2.minutesSaved30[29]));
    assert.equal(formatSavedShort(todaySavedMs(s.daily, 52)), "14m");
    // typing at 100 wpm: 1,160 words is 11.6 min typed, minus about 8.2 min spoken
    assert.equal(formatSavedShort(todaySavedMs(s.daily, 100)), "3m");
    assert.equal(todaySavedMs([...s.daily.slice(0, 29), { date: "2026-12-02", words: 0, speakingMs: 0 }], 52), 0);
    assert.equal(todaySavedMs([], 52), 0);
  }));
test("Stats: the speed trend keeps each day's real wpm, and its dots show the climb from 126 to 146 wpm", () => {
  const t = speedTrend(c2Stats(C2_NOW).daily);
  assert.deepEqual(t.wpm.map((v) => (v === null ? 0 : Math.round(v))), C2.wpm30);
  C2.wpm30.forEach((w, i) => {
    assert.equal(t.dots[i] === 0, w === 0, `day ${i}: no dots only on a day nothing was spoken`);
    C2.wpm30.forEach((v, j) => {
      if (w && v && w < v) assert.ok(t.dots[i] < t.dots[j], `day ${i} (${w} wpm) below day ${j} (${v} wpm)`);
    });
  });
  // Stacks from zero would all be 86 % to 100 % full; the slowest day should read at most half the fastest.
  const spoken = t.dots.filter((d) => d > 0);
  assert.ok(Math.min(...spoken) <= Math.max(...spoken) / 2, `${Math.min(...spoken)} vs ${Math.max(...spoken)}`);
  // One spoken day still shows; nothing spoken shows nothing.
  const one = speedTrend([{ date: "2026-12-01", words: 0, speakingMs: 0 }, { date: "2026-12-02", words: 150, speakingMs: 60_000 }]);
  assert.deepEqual(one.wpm, [null, 150]);
  assert.ok(one.dots[0] === 0 && one.dots[1] > 0);
  assert.deepEqual(speedTrend([{ date: "2026-12-02", words: 0, speakingMs: 0 }]).dots, [0]);
});
test("Stats: the busiest hour is 3 pm with the mock-up's 13 % share; none before any words", () => {
  const s = c2Stats(C2_NOW);
  assert.equal(hourLabel(s.busiestHour), "3 pm");
  assert.equal(hourShare(s.hourly, s.busiestHour), Math.round((100 * C2.byHour[15]) / sum(C2.byHour)));
  assert.equal(hourShare(s.hourly, s.busiestHour), 13);
  assert.equal(hourShare(s.hourly, null), 0);
  assert.equal(hourShare(Array(24).fill(0), 15), 0);
});
test("Stats: labels under the dots: first, middle and today over 30 days, every weekday over 7, midnight to midnight for the hours", () => {
  const daily = c2Stats(C2_NOW).daily;
  assert.deepEqual(dayTicks(daily), [
    { index: 0, text: "3 Nov" },
    { index: 14, text: "17 Nov" },
    { index: 29, text: "Today" },
  ]);
  assert.deepEqual(dayTicks(daily.slice(-7)).map((t) => t.text), ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Today"]);
  assert.deepEqual(dayTicks(daily.slice(-1)), [{ index: 0, text: "Today" }]);
  assert.deepEqual(dayTicks([]), []);
  assert.deepEqual(HOUR_TICKS, [
    { index: 0, text: "12 am" },
    { index: 6, text: "6 am" },
    { index: 12, text: "12 pm" },
    { index: 18, text: "6 pm" },
    { index: 23, text: "12 am" },
  ]);
});
test("Stats: Words per day's head gives the average, and its note the range, the total and the days used", () => {
  assert.equal(dailyAverage(23820, 30), "794");
  assert.equal(dailyAverage(0, 7), "0");
  assert.equal(dailyAverage(0, 0), "0");
  assert.equal(dailyAverage(3, 30), "Under 1");
  assert.equal(dailyNote("30", 23820, 26), "Last 30 days · 23,820 words on 26 days");
  assert.equal(dailyNote("7", 1, 1), "Last 7 days · 1 word on 1 day");
  assert.equal(dailyNote("7", 0, 0), "Last 7 days · no words");
});
test("Stats: the scale labels are each chart's best value and its real start, and keep their lines with nothing to show", () => {
  assert.deepEqual(wordsScale([0, 1620, 40]), { top: "1,620 words", base: "0" });
  assert.deepEqual(wordsScale([0, 0]), { top: "\u00a0", base: "0" });
  assert.deepEqual(speedScale(speedTrend(c2Stats(C2_NOW).daily)), { top: "146 wpm", base: "115 wpm" });
  assert.deepEqual(speedScale(speedTrend([])), { top: "\u00a0", base: "0 wpm" });
});
test("Stats: the speed chart's line is the typing speed when it's inside the chart, else the all-time average, else none", () => {
  const day = (wpm) => ({ date: "2026-12-02", words: wpm, speakingMs: 60_000 });
  const trend = speedTrend([day(120), day(150)]); // floor 105, best 150
  assert.deepEqual(speedReference(trend, 52, 141), { value: 36, label: "All time 141 wpm", bare: true });
  assert.deepEqual(speedReference(trend, 130, 141), { value: 25, label: "Typing 130" });
  assert.equal(speedReference(trend, 52, 170), null);
  assert.equal(speedReference(trend, 52, null), null);
  assert.equal(speedReference(speedTrend([]), 52, 141), null);
});
test("Stats: chart labels read like the mock-up's (\"Mon 23 Nov\", \"Today, 2 Dec\", \"3 pm to 4 pm\")", () => {
  assert.equal(chartDay("2026-11-23", false), "Mon 23 Nov");
  assert.equal(chartDay("2026-12-02", true), "Today, 2 Dec");
  assert.equal(hourSpan(15), "3 pm to 4 pm");
  assert.equal(hourSpan(23), "11 pm to 12 am");
  assert.equal(hourSpan(11), "11 am to 12 pm");
});

test("C2 mock: History holds the mock-up's six recent dictations first, then six older ones", () =>
  inLondon(() => {
    const rows = c2Transcriptions(C2_NOW);
    assert.equal(rows.length, C2.nav.find((n) => n.id === "history").count);
    const recent = rows.slice(0, 6);
    assert.deepEqual(recent.map((r) => appName(r.targetProcess)), C2.recentDictations.map((d) => d.app));
    assert.deepEqual(recent.map((r) => r.finalText), C2.recentDictations.map((d) => d.text));
    assert.deepEqual(recent.map((r) => r.words), C2.recentDictations.map((d) => d.words));
    assert.deepEqual(recent.map((r) => r.mode === "handsFree"), C2.recentDictations.map((d) => !!d.handsFree));
    // The mock-up's "1 h ago" and "2 h ago" are 08:30 and 07:30 in the app's own wording.
    assert.deepEqual(recent.map((r) => whenLabel(r.createdAtUtc, C2_NOW)), ["3 min ago", "11 min ago", "26 min ago", "08:30", "07:30", "Yesterday, 18:40"]);
    const times = rows.map((r) => Date.parse(r.createdAtUtc));
    assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
    assert.ok(times.every((t) => t < C2_NOW && t > C2_NOW - 72 * 3_600_000), "all inside the 72-hour History window");
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "unique ids");
    assert.ok(rows.every((r) => r.rawText === r.finalText && r.durationMs > 0 && r.pasteOutcome === "pasted"));
  }));

test("C2 mock: the four meetings match the mock-up", () =>
  inLondon(() => {
    const ms = c2Meetings(C2_NOW);
    const want = C2.recentMeetings;
    assert.equal(ms.length, C2.nav.find((n) => n.id === "meetings").count);
    assert.deepEqual(ms.map((m) => m.meeting.title), want.map((m) => m.title));
    assert.deepEqual(ms.map((m) => `${dayLabel(m.meeting.startedAtUtc, new Date(C2_NOW))}, ${formatClock(m.meeting.startedAtUtc)}`), want.map((m) => m.when));
    assert.deepEqual(ms.map((m) => durationLabel(m.meeting.durationMs)), want.map((m) => m.duration));
    assert.deepEqual(ms.map((m) => [...m.meeting.participants, "Me"]), want.map((m) => m.people));
    assert.deepEqual(ms.map((m) => m.notes.some((n) => n.length === "medium")), want.map((m) => /enhanced/i.test(m.notes)));
    assert.deepEqual(ms.map((m) => m.meeting.preview), want.map((m) => m.summary));
    assert.ok(ms.every((m) => m.meeting.status === "ended" && m.segments.length > 0));
    assert.equal(new Set(ms.map((m) => m.meeting.id)).size, 4, "unique ids");
    assert.equal(new Set(ms.flatMap((m) => m.segments.map((s) => s.id))).size, sum(ms.map((m) => m.segments.length)), "unique line ids");
  }));

test("C2 mock: the open meeting has my notes, a transcript and Enhanced notes", () => {
  const { meeting, segments, notes } = c2Meetings(C2_NOW)[0];
  assert.equal(meeting.title, "Weekly sync with Sarah");
  const doc = JSON.parse(meeting.myNotes);
  assert.equal(doc.type, "doc");
  assert.ok(doc.content.length >= 3, "a few blocks of notes");
  assert.ok(segments.length >= 12, `${segments.length} transcript lines`);
  assert.ok(segments.every((s, i) => s.meetingId === meeting.id && s.endMs > s.startMs && s.endMs <= meeting.durationMs && (i === 0 || s.startMs >= segments[i - 1].endMs)));
  assert.deepEqual([...new Set(segments.map((s) => s.speaker))].sort(), [C2_NAME, "Sarah Lee", "Tom Ng"]);
  assert.ok(segments.every((s) => (s.source === "me") === (s.speaker === C2_NAME)));
  const medium = notes.find((n) => n.length === "medium");
  assert.ok(medium.markdown.startsWith(`> **In short:** ${C2.recentMeetings[0].summary}\n`), medium.markdown.slice(0, 120));
  assert.ok(!/<img|<video|!\[/.test(medium.markdown), "no images or other remote content, so shots stay offline");
  assert.ok(!medium.stale);
});

test("C2 mock: the Dictionary page lists the mock-up's 38 rows, in every state the page shows", () => {
  const d = c2Dictionary(C2_NOW);
  assert.equal(dictionaryShown(d).count, C2.nav.find((n) => n.id === "dictionary").count, "the sidebar counts the rows the page lists");
  assert.equal(new Set(d.map((e) => e.id)).size, d.length, "unique ids");
  const has = (f) => d.some(f);
  assert.ok(has((e) => e.kind === "term" && e.source === "manual"), "a word added by hand");
  assert.ok(has((e) => e.kind === "replacement" && e.source === "manual"), "a replacement added by hand");
  assert.ok(has((e) => e.source === "learnedPaste") && has((e) => e.source === "learnedHistory"), "learned from both places");
  assert.ok(has((e) => e.status === "candidate") && has((e) => e.status === "disabled"), "a suggestion and a turned-off entry");
  assert.ok(d.every((e) => (e.kind === "term") === (e.fromText === null)));
  assert.ok(d.every((e) => Date.parse(e.createdAt) < C2_NOW));
  assert.ok(has((e) => e.toText === "Kraków") && has((e) => e.toText === "Sarah Lee"), "names from the meetings");
});

// ---------- Home (ticket 06): the C2 mock-up's numbers come out of the app's own wording ----------
const line = (phrases) => phrases.map((p) => p.text).join("");
const strong = (phrases) => phrases.filter((p) => p.strong).map((p) => p.text);

test("Home: the greeting follows the time of day and leaves the name out when there isn't one", () => {
  assert.equal(greeting(9, "Maximilian"), "Good morning, Maximilian");
  assert.equal(greeting(5, "Sam"), "Good morning, Sam");
  assert.equal(greeting(12, "Sam"), "Good afternoon, Sam");
  assert.equal(greeting(17, " Sam "), "Good afternoon, Sam");
  assert.equal(greeting(18, "Sam"), "Good evening, Sam");
  assert.equal(greeting(2, "Sam"), "Good evening, Sam");
  assert.equal(greeting(9, ""), "Good morning");
  assert.equal(greeting(20, "   "), "Good evening");
});

test("Home: the date over the greeting reads like the mock-up's", () =>
  inLondon(() => assert.equal(longDate(new Date(C2_NOW)), "Wednesday 2 December")));

test("Home: today's line with the C2 data is the mock-up's sentence, figures in bold", () =>
  inLondon(() => {
    const t = todayLine(c2Stats(C2_NOW), 52);
    assert.equal(line(t), "1,160 words across 23 dictations so far today, about 14 minutes saved.");
    assert.deepEqual(strong(t), ["1,160 words", "23 dictations"]);
    assert.equal(c2Stats(C2_NOW).dictationsToday, C2.stats.today.dictations);
    // Ticket 15: at 960 the line wraps; the time saved stays whole, so "saved." is never left alone.
    assert.deepEqual(t.filter((p) => p.keep).map((p) => p.text), ["about 14 minutes saved."]);
  }));

test("Home: today's line for one dictation, a quiet day, a new user and while loading", () => {
  const s = c2Stats(C2_NOW);
  const last = s.daily.length - 1;
  const today = (words, speakingMs) => s.daily.map((d, i) => (i === last ? { ...d, words, speakingMs } : d));
  const one = { ...s, wordsToday: 1, dictationsToday: 1, daily: today(1, 500) };
  assert.equal(line(todayLine(one, 52)), "1 word across 1 dictation so far today.");
  const minute = { ...s, wordsToday: 70, dictationsToday: 2, daily: today(70, 20_000) };
  assert.equal(line(todayLine(minute, 52)), "70 words across 2 dictations so far today, about 1 minute saved.");
  const quiet = { ...s, wordsToday: 0, dictationsToday: 0, daily: today(0, 0) };
  assert.equal(line(todayLine(quiet, 52)), "Nothing dictated yet today.");
  assert.deepEqual(strong(todayLine(quiet, 52)), []);
  const fresh = { ...quiet, dictationsAll: 0, wordsAll: 0, timeSavedMsAll: 0, timeSavedMsWeek: 0 };
  assert.equal(line(todayLine(fresh, 52)), "Your dictations and the time they save show up here.");
  assert.deepEqual(todayLine(null, 52), []);
});

/** Time saved as stats row D shows it once its count-up ends (or at once, with reduced motion). */
const shownSaved = (ms) => {
  const c = savedCountParts(ms);
  return c.parts.map((p) => ({ value: p.format(c.to), unit: p.unit }));
};

test("Home: stats row D reads 9h 42m, 2h 18m this week, 141 wpm, 9 days, 3 pm with the C2 data", () =>
  inLondon(() => {
    const s = c2Stats(C2_NOW);
    assert.deepEqual(shownSaved(s.timeSavedMsAll), [{ value: "9", unit: "h" }, { value: "42", unit: "m" }]);
    assert.equal(savedContext(s), C2.stats.timeSaved.thisWeek);
    assert.deepEqual(hourParts(s.busiestHour), [{ value: "3", unit: "pm" }]);
    assert.equal(Math.round(s.wpmAll), C2.stats.speed.wpm);
    assert.equal(s.streakDays, C2.stats.streak.days);
  }));

test("Home: time saved in the stats row's short units", () => {
  assert.deepEqual(shownSaved(0), [{ value: "0", unit: "m" }]);
  assert.deepEqual(shownSaved(40_000), [{ value: "40", unit: "s" }]);
  assert.deepEqual(shownSaved(18 * 60_000), [{ value: "18", unit: "m" }]);
  assert.deepEqual(shownSaved(2 * 3_600_000), [{ value: "2", unit: "h" }]);
  assert.deepEqual(shownSaved(31 * 3_600_000 + 7 * 60_000), [{ value: "31", unit: "h" }, { value: "7", unit: "m" }]);
  assert.deepEqual(shownSaved(1234 * 3_600_000), [{ value: "1,234", unit: "h" }]);
  assert.deepEqual(hourParts(0), [{ value: "12", unit: "am" }]);
  assert.deepEqual(hourParts(null), [{ value: "–" }]);
});

test("Home: the time-saved context line for a new user, a quiet week and a busy one", () => {
  const s = c2Stats(C2_NOW);
  assert.equal(savedContext({ ...s, dictationsAll: 0, timeSavedMsAll: 0, timeSavedMsWeek: 0 }), "Starts when you dictate");
  assert.equal(savedContext({ ...s, timeSavedMsWeek: 0 }), "None this week yet");
  assert.equal(savedContext({ ...s, timeSavedMsWeek: 45 * 60_000 }), "45m this week");
});

test("Home: the lead sparkline is minutes saved on each of the last 14 days, today last", () => {
  const s = c2Stats(C2_NOW);
  const m = savedPerDay(s, 52);
  assert.equal(m.length, 14);
  const today = s.daily[29];
  assert.equal(m[13], computeTimeSavedMs(today.words, today.speakingMs, 52) / 60_000);
  assert.equal(m[0], computeTimeSavedMs(s.daily[16].words, s.daily[16].speakingMs, 52) / 60_000);
  // the mock-up's own series (words ÷ 52 − words ÷ 141), within the day-to-day speed difference
  m.forEach((v, i) => assert.ok(Math.abs(v - C2.minutesSaved30[16 + i]) <= C2.minutesSaved30[16 + i] * 0.07 + 0.05, `day ${i}: ${v}`));
  assert.equal(savedPerDay({ ...s, daily: s.daily.slice(25) }, 52).length, 5, "fewer days than asked: all of them");
});

test("Home: the Words per day label names the day, and today", () => {
  assert.equal(chartDay("2026-11-23", false), "Mon 23 Nov");
  assert.equal(chartDay("2026-12-02", true), "Today, 2 Dec");
});

test("Home: recent meetings read 'Today, 09:30' and leave the user out of the faces", () =>
  inLondon(() => {
    const ms = c2Meetings(C2_NOW);
    assert.deepEqual(ms.map((m) => meetingWhen(m.meeting.startedAtUtc, C2_NOW)), C2.recentMeetings.map((m) => m.when));
    assert.deepEqual(otherPeople(["Sarah Lee", "Maximilian", "Tom Ng"], "Maximilian"), ["Sarah Lee", "Tom Ng"]);
    assert.deepEqual(otherPeople(["Sarah Lee", "maximilian "], " Maximilian"), ["Sarah Lee"]);
    assert.deepEqual(otherPeople(["Sarah Lee"], ""), ["Sarah Lee"]);
  }));

// ---------- enhanced notes export ----------
const NOTE_META = { title: "Rollout <sync> & review", startedAtUtc: "2026-11-25T14:00:00Z", lengthLabel: "Medium" };
const NOTE_MD = [
  "> **In short:** Rollout moves to **Thursday**.",
  "",
  "## Summary",
  "The team agreed, see [pricing](https://example.com/p?a=1&b=2) and [bad](javascript:alert(1)).",
  "",
  "## Action items",
  "| Owner | Task | Due |",
  "| --- | --- | --- |",
  "| **Tom** | Chase *QA* | Today |",
  "| Max | Pricing sheet | |",
  "",
  "- [ ] Book room",
  "- [x] Send deck",
  "",
  "1. One",
  "2. Two",
  "   - nested `a<b`",
  "",
  '<img src="https://example.com/t.png"><script>alert(2)</script>',
  "",
  "Emoji 🎉 and em dash —",
].join("\n");

test("this month's spend: notes, plus clean-ups once there are any", () => {
  assert.equal(spendLine({ usd: 2.4, notes: 14, cleanupUsd: 0, cleanups: 0 }), "~$2.40 across 14 notes (estimated from list prices).");
  assert.equal(
    spendLine({ usd: 0, notes: 1, cleanupUsd: 0.0312, cleanups: 140 }),
    "~$0.00 across 1 note · ~$0.03 across 140 clean-ups (estimated from list prices).",
  );
  // Clean-ups only: no "~$0.00 across 0 notes" in front.
  assert.equal(spendLine({ usd: 0, notes: 0, cleanupUsd: 0.0001, cleanups: 1 }), "<$0.01 across 1 clean-up (estimated from list prices).");
  assert.equal(spendLine({ usd: 0, notes: 0, cleanupUsd: 0, cleanups: 0 }), "~$0.00 across 0 notes (estimated from list prices).");
});
test("notes export: plain text has no Markdown symbols and keeps structure", () => {
  const t = plainText(NOTE_MD, NOTE_META);
  assert.ok(t.startsWith("Rollout <sync> & review\n"), t.slice(0, 40));
  for (const bad of ["**", "##", "| ", "](", "- [", "<img", "<script"]) assert.ok(!t.includes(bad), `found ${bad}\n${t}`);
  assert.ok(t.includes("In short: Rollout moves to Thursday."));
  assert.ok(t.includes("pricing (https://example.com/p?a=1&b=2)"));
  assert.ok(t.includes("• Tom (Task: Chase QA; Due: Today)"), t);
  assert.ok(t.includes("• Max (Task: Pricing sheet)"), t);
  assert.ok(t.includes("☐ Book room") && t.includes("☑ Send deck"));
  assert.ok(t.includes("1. One") && t.includes("2. Two") && t.includes("   • nested a<b"), t);
  assert.ok(t.includes("Emoji 🎉 and em dash —"));
  assert.ok(!t.includes("javascript:"));
});

test("notes export: email HTML is inline-styled, escaped and drops unsafe content", () => {
  const h = emailHtml(NOTE_MD, NOTE_META);
  assert.ok(h.startsWith('<div style="font-family:'));
  assert.ok(h.includes(">Rollout &lt;sync&gt; &amp; review</h1>"));
  assert.ok(/<table [^>]*style="border-collapse: collapse;/.test(h));
  assert.ok(/<th style="border: 1px solid #c9d1d9;[^"]*">Owner<\/th>/.test(h), "header cells carry their own borders (Outlook)");
  assert.ok(h.includes("<strong>Tom</strong>") && h.includes("<em>QA</em>"));
  assert.ok(h.includes('href="https://example.com/p?a=1&amp;b=2"'));
  assert.ok(!h.includes("javascript:") && !h.includes("<img") && !h.includes("<script") && !h.includes("<input"), h);
  assert.ok(h.includes("☐ Book room") && h.includes("☑ Send deck"));
  assert.ok(h.includes("<code") && h.includes("a&lt;b"));
  assert.ok(!h.includes('<p style="margin: 0 0 10px;"></p>'), "a paragraph of only raw HTML leaves no empty <p>");
});

test("notes export: review fixes — multi-paragraph items, inline code entities", () => {
  const h = emailHtml("- [ ] First para\n\n  Second para\n- plain item\n\nUse `&amp;` and `a<b`", NOTE_META);
  const items = h.match(/<li [^>]*>[\s\S]*?<\/li>/g);
  assert.equal(items.length, 2, h);
  const opens = (s, re) => (s.match(re) || []).length;
  for (const li of items) assert.equal(opens(li, /<p\b/g), opens(li, /<\/p>/g), `balanced <p> in ${li}`);
  assert.ok(/<li [^>]*><p [^>]*>☐ First para<\/p><p [^>]*>Second para<\/p><\/li>/.test(items[0]), items[0]);
  assert.ok(h.includes("&amp;amp;") && h.includes("a&lt;b"), "inline code keeps a literal &amp;");
  assert.ok(plainText("`&amp;`", NOTE_META).includes("&amp;"));
  assert.ok(!/<(style|link|meta)\b/.test(h), "a fragment: no <style>, mail apps drop it");
});

test("notes export: PDF page is complete and keeps rows/items whole", () => {
  const doc = pdfDocument(NOTE_MD, NOTE_META);
  assert.ok(doc.startsWith("<!doctype html>") && doc.includes('<meta charset="utf-8">'));
  assert.ok(doc.includes("@page") && doc.includes("break-inside: avoid"));
  assert.ok(doc.includes(emailHtml(NOTE_MD, NOTE_META)));
});

test("notes export: file name", () => {
  assert.equal(exportFileName(NOTE_META), "Rollout <sync> & review – 25 Nov 2026 (Medium notes)");
  assert.equal(exportFileName({ ...NOTE_META, title: "  " }), "Meeting notes – 25 Nov 2026 (Medium notes)");
});

await testAsync("notes export: Word file is a real .docx with headings, table and list", async () => {
  const bytes = await buildDocx(NOTE_MD, NOTE_META);
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04], "zip signature");
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml").async("string");
  const text = xml.replace(/<[^>]+>/g, "");
  for (const want of ["Rollout &lt;sync&gt; &amp; review", "Summary", "Action items", "Owner", "Chase", "☐ ", "Book room", "☑ ", "nested", "🎉"])
    assert.ok(text.includes(want), `document.xml lacks ${want}`);
  assert.ok(xml.includes('w:val="Title"') && xml.includes('w:val="Heading2"'), "title + heading styles");
  assert.ok(xml.includes("<w:tbl>") && xml.includes("<w:tblHeader"), "a real table with a header row");
  assert.ok(xml.includes("<w:numPr>"), "real list numbering/bullets");
  assert.ok(!text.includes("**") && !text.includes("javascript") && !text.includes("<script"));
  const rels = await zip.file("word/_rels/document.xml.rels").async("string");
  assert.ok(rels.includes("https://example.com/p?a=1&amp;b=2"), "hyperlink kept");
  assert.ok(!rels.includes("javascript:"));
});

await testAsync("notes export: each numbered list in Word restarts at 1", async () => {
  const zip = await JSZip.loadAsync(await buildDocx("1. a\n2. b\n\nBetween.\n\n1. c\n2. d", NOTE_META));
  const xml = await zip.file("word/document.xml").async("string");
  const ids = [...xml.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
  assert.equal(ids.length, 4, xml);
  assert.equal(ids[0], ids[1]);
  assert.equal(ids[2], ids[3]);
  assert.notEqual(ids[0], ids[2], "second list uses its own numbering instance");
});

// ---------- C2 colour list (ticket 03) ----------
// The source of truth is the locked mock-up's stylesheet, not tokens.css itself.
const repo = fileURLToPath(new URL("../", import.meta.url));
/** Custom properties per rule, keyed by the rule's selector (whitespace collapsed). Comments are dropped. */
function cssVarBlocks(css) {
  const blocks = {};
  for (const [, sel, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const props = {};
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) props[name] = value.trim();
    if (Object.keys(props).length) blocks[sel.trim().replace(/\s+/g, " ")] = props;
  }
  return blocks;
}
const mockBlocks = cssVarBlocks(readFileSync(join(repo, "docs/design/redesign/directions/c2/home.css"), "utf8"));
const tokenBlocks = () => cssVarBlocks(readFileSync(join(repo, "src/styles/tokens.css"), "utf8"));
const themeTokens = (theme) => {
  const b = tokenBlocks();
  const dark = b[':root, :root[data-theme="dark"]'];
  return theme === "dark" ? { ...dark } : { ...dark, ...b[':root[data-theme="light"]'] };
};

/** The only values the council hill climb has changed from the mock-up, each pinned to its new value
 *  (pass 1, round 1: stronger lit dots on a fainter grid, a more opaque hotkey pill, a lighter panel shadow;
 *  round 2: sparkline bars as strong as the lit dots; round 3: a visible unlit grid in dark, its hover still clearly
 *  above it; round 5: lit dots and bars a step stronger in both themes, on an unlit grid a quarter fainter than round
 *  3's; round 6: the light theme's unlit grid is back, stronger than the mock-up's, with its hover as clearly above it). */
const HILL_CLIMB = {
  dark: {
    "--dot-on": "rgba(226, 220, 255, 0.46)",
    "--dot-hover-off": "rgba(214, 204, 255, 0.14)",
    "--spark": "rgba(226, 220, 255, 0.46)",
    "--glass": "rgba(10, 9, 13, 0.9)",
  },
  light: {
    "--dot-on": "rgba(30, 18, 56, 0.47)",
    "--dot-off": "rgba(30, 18, 56, 0.065)",
    "--dot-hover-off": "rgba(30, 18, 56, 0.14)",
    "--spark": "rgba(30, 18, 56, 0.47)",
    "--glass": "rgba(252, 251, 253, 0.95)",
    "--panel-shadow": "0 1px 2px rgba(24, 14, 48, 0.03)",
  },
};
test("C2 colours: tokens.css carries every colour of the mock-up's dark and light lists, but for the hill climb's named changes", () => {
  for (const theme of ["dark", "light"]) {
    const mock = mockBlocks[`html[data-theme="${theme}"]`];
    assert.ok(mock && Object.keys(mock).length > 40, `mock-up ${theme} block not found`);
    const ours = themeTokens(theme);
    for (const [name, value] of Object.entries(HILL_CLIMB[theme]))
      assert.ok(mock[name] && mock[name].replace(/\s+/g, " ") !== value, `${theme} ${name} is listed as changed but matches the mock-up`);
    for (const [name, value] of Object.entries({ ...mock, ...HILL_CLIMB[theme] }))
      assert.equal(ours[name]?.replace(/\s+/g, " "), value.replace(/\s+/g, " "), `${theme} ${name}`);
  }
});

test("C2 colours: sparkline bars are as strong as the dot chart's lit dots, in both themes", () => {
  for (const theme of ["dark", "light"]) assert.equal(themeTokens(theme)["--spark"], themeTokens(theme)["--dot-on"], theme);
});

/** [r, g, b, a] (0–255, alpha 0–1) from #rgb, #rrggbb or rgb()/rgba(), after resolving var(). */
function colourOf(tokens, value) {
  let v = value.trim();
  for (let i = 0; i < 10 && v.startsWith("var("); i++) v = tokens[v.slice(4, -1).trim()].trim();
  if (v.startsWith("#")) {
    const h = v.length === 4 ? [...v.slice(1)].map((c) => c + c).join("") : v.slice(1, 7);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  const m = v.match(/rgba?\(([^)]+)\)/);
  assert.ok(m, `not a colour: ${value} -> ${v}`);
  const [r, g, b, a = 1] = m[1].split(",").map(Number);
  return [r, g, b, a];
}
/** Paints `layers` (bottom first) onto each other; the bottom layer must be opaque. */
const flatten = (layers) =>
  layers.slice(1).reduce((under, [r, g, b, a]) => [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a), 1], layers[0]);
const luminance = ([r, g, b]) => {
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
function contrast(tokens, fg, layers) {
  const back = flatten(layers.map((l) => colourOf(tokens, `var(${l})`)));
  const front = flatten([back, colourOf(tokens, `var(${fg})`)]);
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("C2 colours: lit dots are at least 3:1 on the panel, and today's accent dots still clearly lead them", () => {
  for (const theme of ["dark", "light"]) {
    const tokens = themeTokens(theme);
    const lit = contrast(tokens, "--dot-on", ["--panel"]);
    const today = contrast(tokens, "--accent-graph", ["--panel"]);
    assert.ok(lit >= 3, `${theme}: lit dots ${lit.toFixed(2)}:1`);
    assert.ok(today >= 1.5 * lit, `${theme}: today ${today.toFixed(2)}:1, lit dots ${lit.toFixed(2)}:1`);
  }
});

test("C2 colours: the unlit grid shows on the panel in both themes, and a hovered day's unlit dots are twice as strong", () => {
  for (const theme of ["dark", "light"]) {
    const tokens = themeTokens(theme);
    const off = contrast(tokens, "--dot-off", ["--panel"]);
    const hover = contrast(tokens, "--dot-hover-off", ["--panel"]);
    assert.ok(off >= 1.09, `${theme}: unlit dots ${off.toFixed(3)}:1`); // round 5's light grid was 1.07:1
    assert.ok(hover - 1 >= 2 * (off - 1), `${theme}: hovered ${hover.toFixed(3)}:1, unlit ${off.toFixed(3)}:1`);
  }
});

test("C2 colours: a panel's border is a step stronger than the dividers inside it, and no stronger than --line-strong", () => {
  const alpha = (tokens, name) => colourOf(tokens, `var(${name})`)[3];
  for (const theme of ["dark", "light"]) {
    const tokens = themeTokens(theme);
    const [line, panel, strong] = ["--line", "--panel-line", "--line-strong"].map((n) => alpha(tokens, n));
    assert.ok(panel >= 1.3 * line && panel <= strong, `${theme}: divider ${line}, panel ${panel}, strong ${strong}`);
  }
});

test("C2 colours: text is at least 4.5:1 in both themes (measured values printed)", () => {
  const texts = ["--text-1", "--text-2", "--text-3", "--accent-text", "--soft-text", "--danger", "--warn"];
  const surfaces = [["--bg"], ["--panel"], ["--panel-hi"], ["--panel", "--hover"], ["--panel", "--active"]];
  const pairs = [
    ...texts.flatMap((fg) => surfaces.map((bg) => [fg, bg])),
    ["--accent-ink", ["--accent"]], // primary button
    ["--danger-ink", ["--danger-fill"]], // destructive button
    ["--accent-text", ["--panel", "--accent-soft"]], // accent chips and pills
    ["--soft-text", ["--panel", "--soft-soft"]],
    ["--danger", ["--panel", "--danger-soft"]],
    ["--warn", ["--panel", "--warn-soft"]],
    ["--tip-text", ["--tip-bg"]],
    ["--tip-text-2", ["--tip-bg"]],
  ];
  const lines = [];
  for (const theme of ["dark", "light"]) {
    const tokens = themeTokens(theme);
    const worst = {};
    for (const [fg, bg] of pairs) {
      const ratio = contrast(tokens, fg, bg);
      assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${bg.join(" + ")} is ${ratio.toFixed(2)}:1`);
      const key = surfaces.includes(bg) ? fg : `${fg} on ${bg.at(-1)}`;
      worst[key] = Math.min(worst[key] ?? Infinity, ratio);
    }
    lines.push(`${theme}: ` + Object.entries(worst).map(([k, r]) => `${k} ${r.toFixed(2)}`).join(", "));
  }
  console.log("      lowest contrast per text colour (any surface):\n      " + lines.join("\n      "));
});

test("C2 colours: no old blue-slate token or stray colour is left in the stylesheets", () => {
  const old =
    /var\(--(ink|ink-soft|sub|quiet|ground|rail|rail-end|raised|shadow|canvas|blue[\w-]*|violet[\w-]*|teal[\w-]*|amber[\w-]*|green[\w-]*|red[\w-]*|lilac|mint|rose|button[\w-]*|primary[\w-]*|success[\w-]*|warning[\w-]*|transcript-[\w-]+|hero[\w-]*|surface[\w-]*|tint)(?![\w-])/;
  // Pure white and black are part of the list ("black, white or grey"); every other colour is a token.
  const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
  const neutral = /^(#fff|#ffffff|#000|#000000|rgba?\(\s*(255,\s*255,\s*255|0,\s*0,\s*0)\s*(,\s*[\d.]+\s*)?\))$/i;
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const rel = relative(repo, p).replaceAll("\\", "/");
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx|ts)$/.test(name)) {
        readFileSync(p, "utf8").split("\n").forEach((l, i) => old.test(l) && offenders.push(`${rel}:${i + 1}: ${l.trim()}`));
      } else if (name.endsWith(".css") && rel !== "src/styles/tokens.css" && rel !== "src/styles/mock.css") {
        readFileSync(p, "utf8").split("\n").forEach((l, i) => {
          if (old.test(l)) offenders.push(`${rel}:${i + 1}: ${l.trim()}`);
          if (/mask-image/.test(l)) return; // a mask's black/white is coverage, not colour
          for (const c of l.replace(/\/\*.*?\*\//g, "").match(literal) ?? [])
            // rgba(var(--glow), 0.35) is a token from the list with an alpha (the mock-up's own pattern), not a literal.
            if (!neutral.test(c) && !/^rgba?\(\s*var\(--/.test(c)) offenders.push(`${rel}:${i + 1}: ${c}`);
        });
      }
    }
  };
  walk(join(repo, "src"));
  assert.deepEqual(offenders, []);
});

test("C2 colours: green (--ready) is only on the sidebar's Ready dot", () => {
  const uses = [];
  for (const dir of ["src/styles", "src/styles/pages", "src/popup"])
    for (const name of readdirSync(join(repo, dir)).filter((n) => n.endsWith(".css") && n !== "tokens.css")) {
      const css = readFileSync(join(repo, dir, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
        if (/var\(--ready/.test(body)) uses.push(sel.trim());
    }
  assert.deepEqual(uses, [".engine--ok .engine__dot"]);
});

test("scrollbars: no stylesheet sets scrollbar-width or scrollbar-color (WebView2 then draws Windows' arrow bar)", () => {
  const offenders = [];
  for (const dir of ["src/styles", "src/styles/pages"])
    for (const name of readdirSync(join(repo, dir)).filter((n) => n.endsWith(".css")))
      readFileSync(join(repo, dir, name), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
        .split("\n")
        .forEach((l, i) => /scrollbar-(width|color)\s*:/.test(l) && offenders.push(`${dir}/${name}:${i + 1}`));
  assert.deepEqual(offenders, []);
});

test("C2 type: no all-caps labels in the main window's stylesheets (monospace is only for code, paths and keys)", () => {
  const offenders = [];
  for (const dir of ["src/styles", "src/styles/pages"])
    for (const name of readdirSync(join(repo, dir)).filter((n) => n.endsWith(".css")))
      readFileSync(join(repo, dir, name), "utf8").split("\n").forEach((l, i) => {
        if (/text-transform:\s*uppercase/.test(l)) offenders.push(`${dir}/${name}:${i + 1}`);
      });
  assert.deepEqual(offenders, []);
});

// ---------- shared parts (ticket 05): dot chart, sparkline, dither band, gallery ----------
// The mock-up's two dots per day, with the hill climb's true circles, clearer gaps and even grid
// (pass 1, rounds 1 to 6). Home's 30-day plot is 498 × 251 at 1200 wide and 684 × 103 at 960 wide, its dots are at most
// 5 px, and its days are at least 6 px apart.

test("dot chart: 30 days in a 498 px plot, no day gap asked for (2 round 5 px dots across, 2 px apart both ways, 36 rows)", () => {
  const { bleed, ...l } = dotLayout(498, 251, 30);
  assert.deepEqual(l, { start: 0, k: 2, size: 5, pairGap: 2, gap: 2, radius: 2.5, rows: 36 });
  assert.ok(Math.abs((498 + 2 * bleed) / 30 - 12 - 2 * bleed) < 0.01, `flush with both edges of the plot, bleed ${bleed}`);
});
// Round 6: neighbouring days merged at 1200 wide (5 px dots left 4.8 px between two days).
test("dot chart: Home's 30 days at 1200 wide are columns of their own (2 round 4 px dots, 2 px apart both ways, 6 to 7 px between days)", () => {
  const { bleed, ...l } = dotLayout(498, 251, 30, 5, 6);
  assert.deepEqual(l, { start: 0, k: 2, size: 4, pairGap: 2, gap: 2, radius: 2, rows: 42 });
  const dayGap = (498 + 2 * bleed) / 30 - 10;
  assert.ok(dayGap >= 6 && dayGap <= 7, `${dayGap.toFixed(2)} px between days`);
  assert.ok(Math.abs(dayGap - 2 * bleed) < 0.01, `flush with both edges of the plot, bleed ${bleed}`);
});
test("dot chart: Home's 30 days at 960 wide keep a fine grid (2 round 5 px dots across, 2 px apart, 15 rows), and the day gap changes nothing there", () => {
  const { bleed, ...l } = dotLayout(684, 103, 30, 5, 6);
  assert.deepEqual(l, { start: 0, k: 2, size: 5, pairGap: 2, gap: 2, radius: 2.5, rows: 15 });
  assert.ok(Math.abs((684 + 2 * bleed) / 30 - 12 - 2 * bleed) < 0.01, `flush with both edges of the plot, bleed ${bleed}`);
  assert.deepEqual(dotLayout(684, 103, 30, 5, 6), dotLayout(684, 103, 30, 5));
});
test("dot chart: a day gap shrinks a pair's dots to 4 px at the least, never past the plot, and leaves single dots alone", () => {
  for (let width = 200; width <= 1000; width += 7)
    for (const count of [1, 7, 24, 30, 60, 90]) {
      const plain = dotLayout(width, 251, count, 5);
      const l = dotLayout(width, 251, count, 5, 6);
      const at = `${count} values in ${width} px: ${JSON.stringify(l)}`;
      if (l.k === 1) {
        assert.deepEqual(l, plain, at);
        continue;
      }
      const dayGap = count > 1 ? (width - count * (2 * l.size + 2)) / (count - 1) : Infinity;
      assert.ok(l.size >= 4 && l.size <= plain.size && l.gap === 2 && l.pairGap === 2 && l.radius === l.size / 2, at);
      assert.ok(dayGap >= 6 || l.size === 4, `${at}: ${dayGap.toFixed(2)} px between days`);
      assert.ok(dayGap >= 4, `${at}: ${dayGap.toFixed(2)} px between days`);
      assert.ok(l.rows * (l.size + l.gap) - l.gap <= 251 && l.bleed <= dayGap / 2 + 0.01, at);
    }
});
test("dot chart: without a cap, 30 days in a wide plot have 7 px dots (Stats)", () => {
  const { bleed, ...l } = dotLayout(684, 108, 30);
  assert.deepEqual(l, { start: 0, k: 2, size: 7, pairGap: 2, gap: 2, radius: 3.5, rows: 12 });
  assert.ok(Math.abs((684 + 2 * bleed) / 30 - 16 - 2 * bleed) < 0.01, `flush with both edges of the plot, bleed ${bleed}`);
});
// Round 2: the pair is at least 2 px apart (it was 1 px at 1200 wide, and the stacks read as solid bars), so two
// days sit at least twice as far apart as one day's dots, and never less than 4 px (3.5 px before).
// Round 3: rows are exactly as far apart as a pair (they opened up to 5 px in a tall plot, and the stacks read as
// ladders), so a stack is an even grid, and the rows fill the plot.
test("dot chart: every mark is a true circle, one day's two dots are clearly apart, and two days clearly further", () => {
  let pairs = 0;
  for (let width = 200; width <= 1000; width += 7)
    for (const count of [1, 7, 14, 24, 30, 31, 45, 60, 90, 365])
      for (const height of [108, 150, 200, 248, 272, 340]) {
        const l = dotLayout(width, height, count);
        const at = `${count} values in ${width} × ${height} px: ${JSON.stringify(l)}`;
        assert.equal(l.radius, l.size / 2, at);
        if (l.k !== 2) continue;
        pairs++;
        const dayGap = (width + 2 * l.bleed) / (count - l.start) - (2 * l.size + l.pairGap);
        assert.ok(l.size >= 4 && l.pairGap >= 2, at);
        assert.ok(dayGap >= 2 * l.pairGap && dayGap >= 4, `${at}: ${dayGap.toFixed(2)} px between days`);
        // Stacks read as columns of separate dots: the same gap both ways inside a day, and days clearly further apart.
        assert.equal(l.gap, l.pairGap, at);
        assert.ok(dayGap >= 2 * l.gap, `${at}: ${dayGap.toFixed(2)} px between days, ${l.gap} px between rows`);
        const unused = height - (l.rows * (l.size + l.gap) - l.gap);
        assert.ok(unused >= 0 && unused < l.size + l.gap, `${at}: ${unused} px left over above the dots`);
      }
  assert.ok(pairs > 600, `only ${pairs} layouts had two dots a day`);
});
// Pass 2 round 3: side by side, 24 hours and 30 days (or 7) have one dot size, so their rows are level.
test("dot chart: a chart laid out with its neighbour's count has its neighbour's dots and rows", () => {
  const grid = ({ size, gap, rows }) => [size, gap, rows].join();
  let differ = 0;
  for (const size of [4, 5])
    for (let width = 240; width <= 700; width++) {
      const days = grid(homeDotLayout(width, 106, 30, size, 30));
      assert.equal(days, grid(homeDotLayout(width, 106, 30, size)), "peers no more than its own count change nothing");
      for (const count of [24, 7]) {
        assert.equal(grid(homeDotLayout(width, 106, count, size, 30)), days, `${count} beside 30 values in ${width} px, ${size} px dots`);
        if (grid(homeDotLayout(width, 106, count, size)) !== days) differ++;
      }
    }
  assert.ok(differ > 0, "some widths need it");
});
test("dot chart: a reference label sits between two stacks with room for it, else where it covers no lit dot, off the accent stack", () => {
  const stackOf = (l) => l.k * l.size + (l.k - 1) * l.pairGap;
  const leftOf = (l, width, n, i) => ((i + 0.5) * (width + 2 * l.bleed)) / n - l.bleed - stackOf(l) / 2;
  // a week in a wide plot: 8 px after the first stack
  const week = homeDotLayout(890, 136, 7, 4);
  assert.equal(refLabelLeft(890, week, Array(7).fill(20), 90, [80, 97], 6), leftOf(week, 890, 7, 0) + stackOf(week) + 8);
  // 30 days: no gap that wide. The left end, unless stacks there reach into the label's band.
  const month = homeDotLayout(890, 136, 30, 4);
  assert.ok(Math.abs(refLabelLeft(890, month, Array(30).fill(5), 70, [80, 97], 29)) < 0.6);
  const lit = Array(30).fill(5).fill(20, 0, 3);
  assert.equal(refLabelLeft(890, month, lit, 70, [80, 97], 29), leftOf(month, 890, 30, 3));
  // every other place is taller: still off today's stack, and inside the plot
  const tall = Array(30).fill(22);
  tall[29] = 0;
  const left = refLabelLeft(890, month, tall, 70, [80, 97], 29);
  assert.ok(left >= 0 && left + 70 <= leftOf(month, 890, 30, 29), String(left));
  // tall stacks with a gap that only just holds the label: it goes in the gap, off every lit dot
  const gap = leftOf(week, 890, 7, 1) - leftOf(week, 890, 7, 0) - stackOf(week);
  assert.equal(refLabelLeft(890, week, Array(7).fill(22), gap - 10, [80, 97], 6), leftOf(week, 890, 7, 0) + stackOf(week) + 4);
});
// Pass 2 round 1: Stats' charts have Home's dots.
// Round 2: always Home's pairs. Round 1 had 4 to 5 dots across in wide plots and one in narrow ones.
test("dot chart: Home's dots in another plot are Home's pairs, in wider gaps or with smaller dots, never one dot across", () => {
  // Home's own two plots give Home's own layout: pairs of 4 px dots at 1200, of 5 px at 960.
  for (const [width, height, size] of [[498, 250, 4], [684, 103, 5]]) {
    const home = dotLayout(width, height, 30, 5, 6);
    const same = homeDotLayout(width, height, 30, size);
    for (const key of ["start", "k", "size", "pairGap", "gap", "radius", "rows", "bleed"]) assert.equal(same[key], home[key], `${width} px: ${key}`);
  }
  const shape = (width, count, size) => {
    const l = homeDotLayout(width, 150, count, size);
    return `${l.k} × ${l.size}`;
  };
  for (const width of [890, 684, 420]) for (const count of [30, 24]) assert.equal(shape(width, count, 4), "2 × 4", `${count} values in ${width} px`);
  assert.deepEqual([shape(684, 30, 5), shape(684, 24, 5), shape(420, 24, 5), shape(420, 30, 5)], ["2 × 5", "2 × 5", "2 × 5", "2 × 4"]);
  assert.deepEqual([shape(315, 30, 5), shape(315, 24, 5)], ["2 × 3", "2 × 3"], "the narrowest plots");
  // A week is wider stacks, so that it doesn't look lost.
  for (const width of [890, 684, 420]) assert.equal(shape(width, 7, 4), "4 × 4", `7 values in ${width} px`);
  for (const size of [4, 5])
    for (let width = 240; width <= 1250; width += 5)
      for (const count of [1, 7, 24, 30, 90, 365]) {
        const l = homeDotLayout(width, 150, count, size);
        const n = count - l.start;
        const stack = l.k * l.size + (l.k - 1) * l.pairGap;
        const at = `${count} values in ${width} px, ${size} px dots`;
        assert.ok(l.rows * (l.size + l.gap) - l.gap <= 150 && l.k <= 4, at);
        const pitch = (width + 2 * l.bleed) / n;
        assert.ok(stack < pitch && l.bleed >= 0 && (pitch - stack) / 2 - l.bleed >= -0.01, `${at}: dots cross the plot's edge`);
        if (l.k === 1) {
          assert.ok(width / count < 7.1, `${at}: one dot across`); // no room for a pair of 2 px dots
          continue;
        }
        assert.ok(l.size <= size && l.size >= 2 && l.gap === (l.size >= 3 ? 2 : 1) && (l.pairGap === l.gap || (l.size === 3 && l.pairGap === 1)) && l.radius === l.size / 2, at);
        if (width / count >= 2 * size + 6) assert.ok(l.size === size && l.gap === 2, `${at}: Home's own dots fit`);
        if (n > 1) assert.ok((width - n * stack) / (n - 1) >= 2 * l.pairGap, `${at}: values too close`);
      }
});
// Code review #7: Stats' average and typing-speed lines, drawn on the dot scale.
test("dot chart: a reference line sits on the row its value would fill, and only inside the chart", () => {
  const values = [0, 100, 200, 400];
  // 5 rows: the best value (400) fills 4, so each row is 100.
  assert.equal(dotReference(values, 5, 175), 2, "175 fills 2 rows, as a stack of 175 would");
  assert.equal(dotReference(values, 5, 175), dotFill([...values, 175], 5)[4]);
  assert.equal(dotReference(values, 5, 400), 4, "the best value's own height");
  assert.equal(dotReference(values, 5, 30), 1, "a small value still sits on the first row");
  assert.equal(dotReference(values, 5, 401), null, "above every stack: no line");
  assert.equal(dotReference(values, 5, 0), null);
  assert.equal(dotReference(values, 5, -20), null, "below the chart's floor (typing slower than its scale)");
  assert.equal(dotReference([0, 0], 5, 10), null, "no stacks yet");
});
test("dot chart: any number of values fits the plot, never wider or taller than it", () => {
  for (const width of [240, 498, 684, 900])
    for (const count of [1, 2, 7, 24, 30, 60, 90, 180, 365, 1000]) {
      const height = 150;
      const l = dotLayout(width, height, count);
      const shown = count - l.start;
      const stack = l.k * l.size + (l.k - 1) * l.pairGap;
      const at = `${count} values in ${width} px`;
      assert.ok(l.size >= 1 && l.rows >= 1 && shown >= 1, `${at}: ${JSON.stringify(l)}`);
      assert.ok(stack < width / shown, `${at}: a ${stack} px stack overflows its ${(width / shown).toFixed(2)} px column`);
      assert.ok(l.rows * (l.size + l.gap) - l.gap <= height, `${at}: ${l.rows} rows overflow ${height} px`);
      assert.ok(l.radius <= l.size / 2, `${at}: radius ${l.radius} on a ${l.size} px dot`);
      // The columns may reach past the plot by `bleed` on each side (room for the pointer): the dots never do.
      const pitch = (width + 2 * l.bleed) / shown;
      assert.ok(l.bleed >= 0 && l.bleed <= 4 && (pitch - stack) / 2 - l.bleed >= -0.01, `${at}: dots cross the plot's edge, bleed ${l.bleed}`);
    }
});
test("dot chart: the best value stops one row below the top, any words light a dot, none light none", () => {
  assert.deepEqual(dotFill([0, 50, 100], 11), [0, 5, 10]);
  assert.deepEqual(dotFill([1, 1000], 11), [1, 10]);
  assert.deepEqual(dotFill([0, 0, 0], 11), [0, 0, 0]);
  assert.deepEqual(dotFill([-5, NaN, 40], 5), [0, 0, 4]);
  assert.deepEqual(dotFill([7], 1), [1]);
});
test("sparkline: bars scale to the top value, small ones keep a 14 % stub, empty days are flat", () => {
  assert.deepEqual(sparkHeights([0, 5, 10]), [0, 0.5, 1]);
  assert.deepEqual(sparkHeights([1, 100]), [0.14, 1]);
  assert.deepEqual(sparkHeights([0, 0]), [0, 0]);
  assert.deepEqual(sparkHeights([]), []);
  assert.deepEqual(sparkHeights([7]), [1]);
  // the mock-up's speed tile: a fixed 118 to 148 wpm range, out-of-range values clamp
  assert.deepEqual(sparkHeights([118, 133, 148, 160, 0], { min: 118, max: 148 }), [0.14, 0.5, 1, 1, 0]);
});
test("sparkline: Home's lead sparkline shows as many whole bars as fit, 14 in the 960 window's 81 px and all 30 at 1200", () => {
  assert.equal(sparkFit(81, 30, 3, 3), 14);
  assert.equal(sparkFit(80, 30, 3, 3), 13, "a bar that doesn't fit whole is left out");
  assert.equal(sparkFit(253, 30, 3, 3), 30);
  assert.equal(sparkFit(253, 5, 3, 3), 5, "never more than there are days");
  assert.equal(sparkFit(0, 30, 3, 3), 0);
});
test("dither band: every pixel is clear or one of the mock-up's purple ramp, in both themes", () => {
  // the ramps from home.js (PAL), level 0 clear so the band melts into the panel
  const ramp = {
    dark: ["#1b182c", "#282541", "#3e356a", "#584c99", "#8170d9", "#a89bfe", "#bcb3ff"],
    light: ["#f0eefc", "#e5e1fa", "#d7d0f8", "#c4baf4", "#ae9ff1", "#9886ee", "#7f6aea"],
  };
  const field = ditherField(931, 140); // the band at 1200 wide
  assert.equal(field.cols, 311);
  assert.equal(field.rows, 47);
  for (const theme of ["dark", "light"]) {
    const px = ditherPixels(field, theme);
    assert.equal(px.length, 311 * 47 * 4);
    const seen = new Set();
    for (let o = 0; o < px.length; o += 4) {
      if (px[o + 3] === 0) continue;
      assert.equal(px[o + 3], 255, `${theme}: half-clear pixel at ${o / 4}`);
      seen.add("#" + [px[o], px[o + 1], px[o + 2]].map((c) => c.toString(16).padStart(2, "0")).join(""));
    }
    assert.deepEqual([...seen].filter((c) => !ramp[theme].includes(c)), [], `${theme}: colours off the ramp`);
    assert.ok(seen.size >= 5, `${theme}: only ${seen.size} levels used`);
  }
});
test("dither band: clear on the left and along the bottom, brightest at the top right", () => {
  const field = ditherField(724, 142); // the band at 960 wide
  const px = ditherPixels(field, "dark");
  const alpha = (i, j) => px[(j * field.cols + i) * 4 + 3];
  for (let j = 0; j < field.rows; j++) for (let i = 0; i < field.cols / 4; i++) assert.equal(alpha(i, j), 0, `left quarter at ${i},${j}`);
  for (let i = 0; i < field.cols; i++) assert.equal(alpha(i, field.rows - 1), 0, `bottom row at ${i}`);
  const lit = (i0, i1, j0, j1) => {
    let n = 0;
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) n += alpha(i, j) ? 1 : 0;
    return n / ((i1 - i0) * (j1 - j0));
  };
  assert.ok(lit(field.cols - 30, field.cols, 0, 10) > 0.6, "top right mostly lit");
});
// Maximilian locked the band's strength; the rounds only moved Home's glow off the hotkey pill and the text, and gave it
// a long fade-in from the left, along its beams since round 6, when the summary became one line at 960.
/** The band at 1200 and 960 wide, the hotkey pill in it (Mac wording, the wider one), centred on the greeting's line, and
 *  the greeting and the line under it, as [left, right, top, bottom]. At 960 the greeting's box is "Good afternoon,
 *  Maximilian", the longest. `pill3` and `h3` are round 3's, when the pill was higher up. */
const HOME_BANDS = [
  { w: 931, h: 130, pill: [687, 911, 49, 83], texts: [[19, 356, 47, 84], [19, 494, 92, 110]], h3: 140, pill3: [687, 911, 24, 58] },
  { w: 724, h: 106, pill: [480, 704, 35, 69], texts: [[19, 330, 37, 68], [19, 477, 74, 90]], h3: 126, pill3: [480, 704, 16, 50] },
];
const homeField = (w, h) => ditherField(w, h, homeGlow(w));
/** Round 3's glow: its left edge was near-vertical. */
const ROUND_3_GLOW = { centre: 0.59, core: 0.2, tail: 0.45, fadeIn: [0.41, 0.54], streaks: -180 };
test("dither band: Home's glow is as strong as the mock-up's, and its brightest part is clear of the greeting and the hotkey pill", () => {
  for (const { w, h, pill, texts, h3, pill3 } of HOME_BANDS) {
    const measure = (field, pillBox = pill) => {
      const m = { peak: 0, light: 0, bright: 0, brightOnPill: 0, onPill: 0, onText: 0 };
      field.data.forEach((v, i) => {
        const x = (i % field.cols) * 3;
        const y = Math.floor(i / field.cols) * 3;
        // in the box, or closer to it than `by` px
        const within = ([l, r, t, b], by) => x >= l - by && x < r + by && y >= t - by && y < b + by;
        m.peak = Math.max(m.peak, v);
        m.light += v;
        if (within(pillBox, 0)) m.onPill += v;
        if (texts.some((t) => within(t, 3))) m.onText = Math.max(m.onText, v);
        if (v * 7 < 5) return; // the ramp's top two colours
        m.bright++;
        if (within(pillBox, 9)) m.brightOnPill++;
      });
      return m;
    };
    const mock = measure(ditherField(w, h));
    const home = measure(homeField(w, h));
    const at = `${w} px: mock-up ${JSON.stringify(mock)}, Home ${JSON.stringify(home)}`;
    assert.equal(home.peak, mock.peak, at);
    assert.ok(home.light >= 0.98 * mock.light && home.light <= 1.05 * mock.light, at); // round 2 had 31 % more
    assert.ok(home.bright >= 0.9 * mock.bright, at);
    // The mock-up's brightest part is on the pill where round 3 had it, so this does measure something.
    assert.ok(measure(ditherField(w, h3), pill3).brightOnPill > 0 && home.brightOnPill === 0, at);
    // The pill sits in no more light than round 3's did, and at 1200 in less than 0.7 of the mock-up's at its place. At 960
    // the beam arches over the pill, and the mock-up's own light at the pill's new, lower place is a third less.
    const before = measure(ditherField(w, h3, ROUND_3_GLOW), pill3).onPill;
    assert.ok(home.onPill <= before, `${at}, round 3 ${before.toFixed(0)} on the pill`);
    if (w === 931) assert.ok(home.onPill < 0.7 * mock.onPill, at);
    assert.ok(home.onText < 0.1, at); // at most scattered pixels of the ramp's dimmest colour
    // still clear behind the start of the greeting and along the bottom edge
    const field = homeField(w, h);
    const px = ditherPixels(field, "dark");
    for (let j = 0; j < field.rows; j++) for (let i = 0; i < field.cols / 4; i++) assert.equal(px[(j * field.cols + i) * 4 + 3], 0, `left quarter at ${i},${j}`);
    for (let i = 0; i < field.cols; i++) assert.equal(px[((field.rows - 1) * field.cols + i) * 4 + 3], 0, `bottom row at ${i}`);
  }
});
test("dither band: Home's glow fades in softly from the left, over 150 px or more, and nothing right of the fade is dimmer than before", () => {
  for (const { w, h } of HOME_BANDS) {
    /** The mean level (0 to 7) of the top 14 rows in each 12 px step across. */
    const levels = (field) =>
      Array.from({ length: Math.floor(field.cols / 4) }, (_, k) => {
        let n = 0;
        for (let j = 0; j < 14; j++) for (let i = k * 4; i < k * 4 + 4; i++) n += field.data[j * field.cols + i];
        return (n * 7) / 56;
      });
    const steepest = (l) => Math.max(...l.slice(1).map((v, k) => v - l[k]));
    const home = levels(homeField(w, h));
    const before = levels(ditherField(w, h, ROUND_3_GLOW));
    const at = `${w} px: steepest step ${steepest(home).toFixed(2)} levels, round 3 ${steepest(before).toFixed(2)}`;
    assert.ok(steepest(home) <= 0.6 && steepest(home) < 0.8 * steepest(before), at);
    const [from, to] = homeGlow(w).fadeIn.map((f) => f * w);
    assert.ok(to - from >= 149.5, `${w} px: the fade is ${(to - from).toFixed(0)} px wide`);
    const right = (l) => sum(l.slice(Math.ceil(to / 12)));
    assert.ok(right(home) >= right(before), `${w} px: ${right(home).toFixed(1)} right of the fade, round 3 ${right(before).toFixed(1)}`);
  }
});
test("dither band: Home's glow starts along its streaks, not down a vertical seam", () => {
  for (const { w, h } of HOME_BANDS) {
    const field = homeField(w, h);
    /** Where the light starts in row j, in px. */
    const start = (f, j) => f.data.subarray(j * f.cols, (j + 1) * f.cols).findIndex((v) => v > 0) * 3;
    for (const [a, b] of [[2, 12], [5, 25]]) {
      const left = start(field, a) - start(field, b);
      const streak = ((b - a) * 3) / Math.tan(0.42); // the streaks' angle (lib/dither.ts)
      assert.ok(Math.abs(left - streak) <= 3, `${w} px: ${left} px further left over ${(b - a) * 3} px, the streaks ${streak.toFixed(0)}`);
    }
    assert.equal(start(ditherField(w, h, ROUND_3_GLOW), 5), start(ditherField(w, h, ROUND_3_GLOW), 25), "round 3's did start down a vertical seam");
  }
});
test("dither band: at the very top Home's glow eases in over 6 px, and it's at its full peak right under that", () => {
  for (const { w, h } of HOME_BANDS) {
    const field = homeField(w, h);
    const rows = [0, 1, 2].map((j) => Math.max(...field.data.subarray(j * field.cols, (j + 1) * field.cols)));
    const peak = Math.max(...ditherField(w, h).data);
    assert.ok(rows[0] > 0.2 * peak && rows[0] < 0.35 * peak && rows[1] > 0.6 * peak && rows[1] < 0.8 * peak, `${w} px: ${rows}`);
    assert.equal(rows[2], peak, `${w} px`);
  }
});
test("dither band: behind the greeting there are only stray pixels of the dimmest colour, fewer than the mock-up has there", () => {
  for (const { w, h, texts } of HOME_BANDS) {
    const [l, r, t, b] = texts[0];
    /** The red value of every pixel touching the greeting's box. */
    const behind = (field) => {
      const px = ditherPixels(field, "dark");
      return Array.from({ length: field.cols * field.rows }, (_, i) => i)
        .filter((i) => px[i * 4 + 3] && (i % field.cols) * 3 + 3 > l && (i % field.cols) * 3 < r && Math.floor(i / field.cols) * 3 + 3 > t && Math.floor(i / field.cols) * 3 < b)
        .map((i) => px[i * 4]);
    };
    const home = behind(homeField(w, h));
    const mock = behind(ditherField(w, h));
    assert.ok(home.length <= (w === 931 ? 1 : 6) && home.length < mock.length && home.every((c) => c === 0x1b), `${w} px: ${home.length} pixels, mock-up ${mock.length}`);
  }
});
test("dither band: Home's glow peaks exactly as high as the mock-up's at every width, with about its light", () => {
  const total = (f) => f.data.reduce((a, v) => ({ peak: Math.max(a.peak, v), light: a.light + v }), { peak: 0, light: 0 });
  for (let w = 700; w <= 1280; w += 4)
    for (const h of w < 776 ? [106, 110, 124, 130] : [110, 124, 130]) {
      const mock = total(ditherField(w, h));
      const home = total(homeField(w, h));
      assert.equal(home.peak, mock.peak, `${w} × ${h}`);
      assert.ok(Math.abs(home.light / mock.light - 1) < 0.08, `${w} × ${h}: ${(home.light / mock.light).toFixed(3)} of the mock-up's light`);
    }
});
// The other two bands (pass 2 round 1): the open meeting's header and Setup's top panel, with their boxes measured in the
// browser at 1200 and 960, as [left, right, top, bottom]. Both keep Home's rules: the locked peak, the soft top edge, the
// long fade along the beams, and almost nothing behind the text.
const OTHER_BANDS = [
  // the title and the date under it, the people chips beside the date, and the Delete button (both on frosted glass)
  { name: "meeting", glow: meetingGlow, w: 929, h: 100, texts: [[55, 308, 19, 48], [55, 228, 59, 83]], chips: [243, 542, 59, 83], button: [819, 910, 15, 53], text: 0.05 },
  { name: "meeting", glow: meetingGlow, w: 722, h: 94, texts: [[53, 277, 19, 44], [53, 226, 57, 81]], chips: [243, 543, 57, 81], button: [616, 707, 13, 51], text: 0.05 },
  // the heading and the two lines under it, which are narrower at 960 since round 2
  // Round 2: the streaks end before the panel's right edge (`edge`: the most light in its last 12 px).
  // Round 5: at 960 the longer streak's first pixels may reach the end of the text, up to Home's own 0.1 (it was 0.05).
  { name: "setup", glow: setupGlow, w: 931, h: 130, texts: [[20, 361, 22, 58], [20, 556, 68, 106]], text: 0.03, edge: 0.02 },
  { name: "setup", glow: setupGlow, w: 724, h: 124, texts: [[20, 317, 23, 54], [20, 461, 63, 99]], text: 0.1, edge: 0.06 },
  // Setup once it's done, with the hotkey pill: Home's glow. The boxes fit the longest text, on the processor.
  { name: "setup ready", glow: homeGlow, w: 931, h: 155, texts: [[20, 183, 49, 83], [20, 431, 91, 133]], text: 0.1 },
  { name: "setup ready", glow: homeGlow, w: 724, h: 145, texts: [[20, 165, 45, 75], [20, 416, 83, 123]], text: 0.1 },
];
test("dither band: the meeting header's and Setup's glows have the locked peak and a soft top edge, clear of the text and the button", () => {
  for (const { name, glow, w, h, texts, chips, button, text, edge } of OTHER_BANDS) {
    const field = ditherField(w, h, glow(w));
    const mock = ditherField(w, h);
    const top = (f) => f.data.reduce((a, v) => Math.max(a, v), 0);
    const at = `${name} ${w} px`;
    assert.equal(top(field), top(mock), at);
    const light = sum(field.data) / sum(mock.data);
    assert.ok(light > 0.7 && light < 1.05, `${at}: ${light.toFixed(2)} of the mock-up's light`);
    const rows = [0, 1].map((j) => Math.max(...field.data.subarray(j * field.cols, (j + 1) * field.cols)));
    assert.ok(rows[0] < 0.35 * top(mock) && rows[1] < 0.8 * top(mock), `${at}: top rows ${rows}`);
    let onText = 0;
    let bright = 0;
    let brightOnButton = 0;
    let brightOnChips = 0;
    let brightX = 0;
    let onEdge = 0;
    field.data.forEach((v, i) => {
      const x = (i % field.cols) * 3;
      const y = Math.floor(i / field.cols) * 3;
      const within = ([l, r, t, b], by) => x >= l - by && x < r + by && y >= t - by && y < b + by;
      if (texts.some((t) => within(t, 3))) onText = Math.max(onText, v);
      if (x >= w - 12) onEdge = Math.max(onEdge, v);
      if (v * 7 < 5) return; // the ramp's top two colours
      bright++;
      brightX += x;
      if (button && within(button, 9)) brightOnButton++;
      if (chips && within(chips, 9)) brightOnChips++;
    });
    assert.ok(onText < text, `${at}: ${onText.toFixed(3)} behind the text`);
    assert.ok(bright > 100 && brightOnButton === 0, `${at}: ${brightOnButton} of ${bright} bright pixels on the button`);
    // Round 5: it leans in from the right like Home's, so the weaker streaks pass behind Delete, as they do behind Home's
    // pill, and the brightest part is right of the people chips and clear of them. (Round 2 ended it before Delete.)
    if (chips) assert.ok(brightOnChips === 0 && brightX / bright > chips[1], `${at}: the brightest part is around ${(brightX / bright).toFixed(0)} px, ${brightOnChips} of its pixels on the chips`);
    if (edge) assert.ok(onEdge < edge, `${at}: ${onEdge.toFixed(3)} at the right edge`);
    const [from, to] = glow(w).fadeIn.map((f) => f * w);
    assert.ok(to - from >= 149.5, `${at}: the fade is ${(to - from).toFixed(0)} px wide`);
  }
  for (const glow of [meetingGlow, setupGlow])
    for (let w = 700; w <= 1280; w += 20)
      for (const h of [94, 100, 124, 130, 140]) {
        const peak = (f) => f.data.reduce((a, v) => Math.max(a, v), 0);
        assert.equal(peak(ditherField(w, h, glow(w))), peak(ditherField(w, h)), `${glow.name} ${w} × ${h}`);
      }
});
test("gallery: never opens in the real app, whatever the address says", () => {
  for (const search of ["?gallery", "?gallery=all", "?mock=c2&gallery=charts", ""]) assert.equal(galleryPage(true, search), null, search);
});
test("gallery: opens in mock mode only when asked, on the named section or all of them", () => {
  assert.equal(galleryPage(false, ""), null);
  assert.equal(galleryPage(false, "?mock=c2&theme=dark"), null);
  assert.equal(galleryPage(false, "?gallery"), "all");
  assert.equal(galleryPage(false, "?mock=c2&gallery=charts&theme=light"), "charts");
  assert.equal(galleryPage(false, "?gallery=nonsense"), "all");
  assert.ok(GALLERY_SECTIONS.length >= 4 && GALLERY_SECTIONS.every((s) => galleryPage(false, `?gallery=${s.id}`) === s.id));
});
test("dot chart: values that can't get a 2 px column drop the oldest, like the sparkline crops", () => {
  assert.equal(dotLayout(240, 150, 120).start, 0);
  assert.equal(dotLayout(240, 150, 121).start, 1);
  assert.equal(dotLayout(240, 150, 1000).start, 880);
});

// History (ticket 08): the day filter and the day panels' notes. Wed 2 Dec 2026, 09:30 in London.
const H_NOW = Date.parse("2026-12-02T09:30:00Z");
const hRow = (id, iso, words = 10) => ({ id, createdAtUtc: iso, words, finalText: "x", rawText: "x", mode: "hold", durationMs: 1000, targetProcess: "Code.exe", pasteOutcome: "pasted" });
const H_ROWS = [
  hRow("a", "2026-12-02T09:27:00Z", 32),
  hRow("b", "2026-12-02T07:30:00Z", 47),
  hRow("c", "2026-12-01T18:40:00Z", 21),
  hRow("d", "2026-12-01T11:05:00Z", 1),
  hRow("e", "2026-11-30T19:15:00Z", 12),
];
test("history: the day filter offers each day once, newest first", () => {
  assert.deepEqual(historyDays(H_ROWS, H_NOW), ["Today", "Yesterday", "Mon 30 Nov"]);
  assert.deepEqual(historyDays([], H_NOW), []);
  assert.deepEqual(historyDays(null, H_NOW), []);
});
test("history: picking a day shows only that day's dictations; All days shows every one", () => {
  const ids = (rows) => rows.map((r) => r.id);
  assert.deepEqual(ids(rowsOnDay(H_ROWS, "Yesterday", H_NOW)), ["c", "d"]);
  assert.deepEqual(ids(rowsOnDay(H_ROWS, "Mon 30 Nov", H_NOW)), ["e"]);
  assert.deepEqual(ids(rowsOnDay(H_ROWS, "all", H_NOW)), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(ids(rowsOnDay(H_ROWS, "Sun 29 Nov", H_NOW)), []);
});
test("history: a day's note counts its dictations and words, or its matches while searching", () => {
  assert.equal(daySummary(H_ROWS.slice(0, 2), false), "2 dictations · 79 words");
  assert.equal(daySummary([H_ROWS[3]], false), "1 dictation · 1 word");
  assert.equal(daySummary([hRow("big", "2026-12-02T08:00:00Z", 1234)], false), "1 dictation · 1,234 words");
  assert.equal(daySummary([H_ROWS[0]], true), "1 match");
  assert.equal(daySummary(H_ROWS, true), "5 matches");
});
test("history: the header total says which time it covers: the kept days, or the picked day", () => {
  assert.equal(historySpan("all", "3 days"), "in 3 days");
  assert.equal(historySpan("all", "1 hour"), "in 1 hour");
  assert.equal(historySpan("Today", "3 days"), "today");
  assert.equal(historySpan("Yesterday", "3 days"), "yesterday");
  assert.equal(historySpan("Mon 30 Nov", "3 days"), "on Mon 30 Nov");
});

// ---------- Meetings list: each meeting's length and the list's total ----------

// The total's parts as they read on screen: "2h 41m".
const totalText = (rows, active) => {
  const { value, unit } = meetingsTotal(rows, active);
  return { value: value.map((p) => p.value + (p.unit ?? "")).join(" "), unit };
};
const mRow = (id, minutes, status = "ended") => ({ id, status, durationMs: minutes * 60_000 });
test("meetings: the total counts the meetings and adds up their lengths", () => {
  assert.deepEqual(totalText([mRow("a", 32), mRow("b", 47), mRow("c", 58), mRow("d", 24)], null), { value: "2h 41m", unit: "in 4 meetings" });
  assert.deepEqual(totalText([mRow("a", 32)], null), { value: "32m", unit: "in 1 meeting" });
  assert.deepEqual(totalText([mRow("a", 32), mRow("b", 10, "interrupted")], null), { value: "42m", unit: "in 2 meetings" });
});
test("meetings: the total comes in parts, so the units can be small and quiet as on Home", () => {
  assert.deepEqual(meetingsTotal([mRow("a", 161)], null).value, [{ value: "2", unit: "h" }, { value: "41", unit: "m" }]);
  assert.deepEqual(meetingsTotal([mRow("a", 0)], null).value, [{ value: "1" }]);
});
test("meetings: the total rounds to the minute like the rows do", () => {
  const ms = (n) => [{ id: "a", status: "ended", durationMs: n }];
  assert.deepEqual(totalText(ms(32 * 60_000 + 40_000), null), { value: "33m", unit: "in 1 meeting" });
  assert.deepEqual(totalText(ms(20_000), null), { value: "1m", unit: "in 1 meeting" });
  assert.deepEqual(totalText(ms(59 * 60_000 + 40_000), null), { value: "1h", unit: "in 1 meeting" });
});
test("meetings: the total leaves its time out when no meeting has one", () => {
  assert.deepEqual(totalText([mRow("a", 0), mRow("b", 0)], null), { value: "2", unit: "meetings" });
  assert.deepEqual(totalText([mRow("a", 0, "recording")], null), { value: "1", unit: "meeting" });
});
test("meetings: the live meeting counts its time so far, never its stored length", () => {
  const live = { id: "a", elapsedMs: 12 * 60_000 };
  assert.equal(meetingMs(mRow("a", 500, "recording"), live), 12 * 60_000);
  assert.equal(meetingMs(mRow("a", 500, "recording"), null), null);
  assert.equal(meetingMs(mRow("a", 500, "paused"), null), null);
  assert.deepEqual(totalText([mRow("a", 500, "recording"), mRow("b", 47)], live), { value: "59m", unit: "in 2 meetings" });
  assert.deepEqual(totalText([mRow("a", 500, "recording"), mRow("b", 47)], null), { value: "47m", unit: "in 2 meetings" });
});

// ---------- Model picker (Cohere Transcribe 2, Ticket 05): friendly names, row states, the upgrade offer ----------

const pickRow = (id, over = {}) => {
  const base = {
    "cohere-nano": { label: "Cohere Transcribe 2 Nano", description: "Fewer errors than Parakeet in Wren's tests.", model: "cohere-transcribe-2.0-nano", computeType: "fp16", downloadBytes: 1_105_958_356 },
    "parakeet-v2": { label: "Parakeet TDT v2", description: "Fastest. English only.", model: "parakeet-tdt-v2", computeType: "fp16", downloadBytes: 1_257_157_987 },
    "whisper-turbo": { label: "Whisper Large v3 Turbo", description: "Slower.", model: "large-v3-turbo", computeType: "int8_float16", downloadBytes: 1_621_665_983 },
  }[id];
  return { id, ...base, diskBytes: 0, installed: false, active: false, downloadable: true, removable: false, needsRuntimeUpdate: false, custom: false, ...over };
};
const installedRow = (id, over = {}) => pickRow(id, { installed: true, diskBytes: pickRow(id).downloadBytes, downloadable: false, removable: true, ...over });
const activeRow = (id, over = {}) => installedRow(id, { active: true, removable: false, ...over });
const pickList = (models, over = {}) => ({
  supported: true,
  models,
  runtimeTier: "windowsGpu",
  runtimeTierNote: "NVIDIA graphics card detected. Wren will install the GPU speech engine and Cohere Transcribe 2 Nano.",
  gpuUpgradeAvailable: false,
  backupModelInstalled: false,
  activeModel: models.find((m) => m.active)?.model ?? "",
  showUpgradeOffer: false,
  meetingActive: false,
  setupRunning: false,
  runtimeUpdateNeeded: false,
  download: { state: "idle" },
  ...over,
});
const READY = { state: "ready", model: "cohere-transcribe-2.0-nano", device: "cuda", vramMb: 1200 };
const view = (over = {}) => ({ download: { state: "idle" }, engine: READY, switching: null, ...over });
const byId = (rows, id) => rows.find((r) => r.id === id);

test("model names: every pinned folder gets its friendly name, on both platforms", () => {
  assert.equal(modelName("cohere-transcribe-2.0-nano"), "Cohere Transcribe 2 Nano");
  assert.equal(modelName("cohere-transcribe-2.0-nano-8bit"), "Cohere Transcribe 2 Nano");
  assert.equal(modelName("parakeet-tdt-v2"), "Parakeet TDT v2");
  assert.equal(modelName("parakeet-tdt-v2-q8"), "Parakeet TDT v2");
  assert.equal(modelName("large-v3-turbo"), "Whisper Large v3 Turbo");
  assert.equal(modelName("large-v3-turbo-q4"), "Whisper Large v3 Turbo");
  assert.equal(modelName("small.en"), "Whisper Small (English backup)");
});
test("model names: a custom model keeps its own name; nothing stays nothing", () => {
  assert.equal(modelName("my-finetune"), "my-finetune");
  assert.equal(modelName("C:\\models\\distil-large-v3"), "C:\\models\\distil-large-v3");
  assert.equal(modelName(""), "");
  assert.equal(modelName(undefined), "");
  assert.equal(modelShortName("my-finetune"), "my-finetune");
});
test("model names: the short names fit the sidebar's line", () => {
  assert.equal(modelShortName("cohere-transcribe-2.0-nano-8bit"), "Cohere Nano");
  assert.equal(modelShortName("parakeet-tdt-v2"), "Parakeet v2");
  assert.equal(modelShortName("large-v3-turbo-q4"), "Whisper Turbo");
  assert.equal(modelShortName("small.en"), "Whisper Small");
});
test("model names: the manifest's picker labels are the same friendly names", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../sidecar/runtime-manifest.json", import.meta.url)), "utf8"));
  const catalog = manifest.pickerModels ?? manifest.catalog;
  assert.equal(catalog.length, 3);
  for (const entry of catalog) for (const pick of Object.values(entry.platforms)) assert.equal(modelName(pick.model), entry.label, pick.model);
});
test("model descriptions: Cohere's says only what Wren measured, and the mock shows the manifest's copy", () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../sidecar/runtime-manifest.json", import.meta.url)), "utf8"));
  const cohere = manifest.catalog.find((c) => c.id === "cohere-nano");
  // Measured: clean WER 9.99% against Parakeet's 10.23% on Windows, 15% fewer word errors on the Mac's 41 clips.
  // Whisper Turbo was never measured against it, so no "most accurate".
  assert.equal(cohere.description, "Fewer errors than Parakeet in Wren's tests. Drops ums from dictation.");
  for (const platform of ["windows", "macos"]) {
    const mockList = mockSpeechModels(platform, null);
    assert.equal(mockList.runtimeTier, platform === "macos" ? "appleSilicon" : "windowsGpu");
    assert.equal(mockList.gpuUpgradeAvailable, false);
    assert.ok(mockList.runtimeTierNote.length > 0);
    for (const row of mockList.models) {
      const entry = manifest.catalog.find((c) => c.id === row.id);
      assert.equal(row.description, entry.description, `${platform} ${row.id}`);
      assert.equal(row.label, entry.label, `${platform} ${row.id}`);
    }
  }
  const cpuMock = mockSpeechModels("windows", "cpu");
  assert.equal(cpuMock.runtimeTier, "windowsCpu");
  assert.equal(cpuMock.gpuUpgradeAvailable, false);
  assert.equal(cpuMock.activeModel, "small.en");
  const gpuUpMock = mockSpeechModels("windows", "gpu-upgrade");
  assert.equal(gpuUpMock.runtimeTier, "windowsCpu");
  assert.equal(gpuUpMock.gpuUpgradeAvailable, true);
});
test("sizeLabel: decimal units like the OS shows disk space", () => {
  assert.equal(sizeLabel(1_105_958_356), "1.1 GB");
  assert.equal(sizeLabel(566_585_224), "567 MB");
  assert.equal(sizeLabel(0), "0 MB");
});

test("Model picker: the active model is selected with an Active chip, and has no Use or Remove", () => {
  const rows = pickerRows(pickList([activeRow("cohere-nano"), pickRow("parakeet-v2"), pickRow("whisper-turbo")]), view());
  const r = byId(rows, "cohere-nano");
  assert.equal(r.state, "active");
  assert.equal(r.selected, true);
  assert.deepEqual(r.chip, { label: "Active", tone: "accent" });
  assert.equal(r.use, null);
  assert.equal(r.remove, null);
  assert.equal(r.download, null);
  assert.equal(r.size, "1.1 GB");
  assert.equal(r.name, "Cohere Transcribe 2 Nano");
});
test("Model picker: an installed model that isn't active has Use and Remove", () => {
  const rows = pickerRows(pickList([activeRow("cohere-nano"), installedRow("parakeet-v2"), pickRow("whisper-turbo")]), view());
  const r = byId(rows, "parakeet-v2");
  assert.equal(r.state, "installed");
  assert.equal(r.selected, false);
  assert.equal(r.chip, null);
  assert.deepEqual(r.use, { disabled: false });
  assert.deepEqual(r.remove, { disabled: false });
  assert.equal(r.download, null);
});
test("Model picker: Remove only when Rust says the folder can go, never on the active or backup model", () => {
  const notWrenMade = installedRow("parakeet-v2", { removable: false });
  assert.equal(byId(pickerRows(pickList([activeRow("cohere-nano"), notWrenMade]), view()), "parakeet-v2").remove, null);
  // even if a stale list says removable, the active model and small.en keep theirs
  const staleActive = activeRow("cohere-nano", { removable: true });
  assert.equal(byId(pickerRows(pickList([staleActive]), view()), "cohere-nano").remove, null);
  const backup = installedRow("whisper-turbo", { model: "small.en" });
  assert.equal(byId(pickerRows(pickList([activeRow("cohere-nano"), backup]), view()), "whisper-turbo").remove, null);
});
test("Model picker: a model not on disk offers Download with its size", () => {
  const r = byId(pickerRows(pickList([activeRow("cohere-nano"), pickRow("whisper-turbo")]), view()), "whisper-turbo");
  assert.equal(r.state, "available");
  assert.deepEqual(r.download, { label: "Download (1.6 GB)", disabled: false, setupFirst: false });
  assert.equal(r.use, null);
  assert.equal(r.remove, null);
  assert.equal(r.size, "1.6 GB");
});
test("Model picker: the downloading row shows progress and Cancel; other downloads wait", () => {
  const download = { state: "downloading", modelId: "parakeet-v2", label: "Parakeet TDT v2", doneBytes: 503_000_000, totalBytes: 1_257_157_987, fraction: 0.4 };
  const list = pickList([activeRow("cohere-nano"), pickRow("parakeet-v2", { downloadable: false }), pickRow("whisper-turbo")], { download });
  const rows = pickerRows(list, view({ download }));
  const r = byId(rows, "parakeet-v2");
  assert.equal(r.state, "downloading");
  assert.equal(r.cancel, true);
  assert.deepEqual(r.progress, { fraction: 0.4, text: "40% · 503 MB of 1.3 GB" });
  assert.equal(r.download, null);
  assert.equal(byId(rows, "whisper-turbo").download.disabled, true);
});
test("Model picker: the event's download wins over the list's older one", () => {
  const list = pickList([activeRow("cohere-nano"), pickRow("parakeet-v2")]);
  const download = { state: "downloading", modelId: "parakeet-v2", label: "Parakeet TDT v2", doneBytes: 0, totalBytes: 1_257_157_987, fraction: 0 };
  const r = byId(pickerRows(list, view({ download })), "parakeet-v2");
  assert.equal(r.state, "downloading");
  assert.equal(r.progress.text, "0% · 0 MB of 1.3 GB");
});
test("Model picker: while a meeting records, Use is off but downloads stay on", () => {
  const list = pickList([activeRow("cohere-nano"), installedRow("parakeet-v2"), pickRow("whisper-turbo")], { meetingActive: true });
  const rows = pickerRows(list, view());
  assert.deepEqual(byId(rows, "parakeet-v2").use, { disabled: true });
  assert.equal(byId(rows, "whisper-turbo").download.disabled, false);
  assert.deepEqual(pickerNote(list), { tone: "info", text: "Switching models is off while a meeting is recording. Downloads keep going." });
});
test("Model picker: while Setup runs, Use and Remove are off and the note says why", () => {
  const list = pickList([activeRow("cohere-nano"), installedRow("parakeet-v2"), pickRow("whisper-turbo")], { setupRunning: true });
  const rows = pickerRows(list, view());
  assert.deepEqual(byId(rows, "parakeet-v2").use, { disabled: true });
  assert.deepEqual(byId(rows, "parakeet-v2").remove, { disabled: true });
  assert.deepEqual(pickerNote(list), { tone: "info", text: "Speech setup is running. Switching and removing models wait until it finishes." });
  // without Setup both are on again
  const idle = pickerRows(pickList([activeRow("cohere-nano"), installedRow("parakeet-v2")]), view());
  assert.deepEqual(byId(idle, "parakeet-v2").remove, { disabled: false });
});
test("Model picker: Use on the model that is already active ends Loading at once", () => {
  // Rust answered that no reload started (the row was stale): nothing will report Starting.
  assert.equal(switchingAfterSelect("parakeet-v2", { reloading: false }), null);
  // A real switch waits for the engine's Starting and Ready.
  assert.equal(switchingAfterSelect("parakeet-v2", { reloading: true }), "parakeet-v2");
});
test("Model picker: a finished download's note shows only while it is still about that model", () => {
  const done = { state: "done", modelId: "parakeet-v2", label: "Parakeet TDT v2", switched: true, message: "Switched to Parakeet TDT v2." };
  const onParakeet = pickList([installedRow("cohere-nano"), activeRow("parakeet-v2")]);
  assert.deepEqual(downloadNote(done, onParakeet), { tone: "ok", text: "Switched to Parakeet TDT v2." });
  // Use on Cohere afterwards: the Parakeet note is stale, while Cohere loads and once it is active
  const onCohere = pickList([activeRow("cohere-nano"), installedRow("parakeet-v2")]);
  assert.equal(downloadNote(done, onCohere), null);
  // downloaded but not switched: the note stays while the model sits there unused
  const kept = { ...done, switched: false, message: "Parakeet TDT v2 is downloaded." };
  assert.deepEqual(downloadNote(kept, onCohere), { tone: "ok", text: "Parakeet TDT v2 is downloaded." });
  // removed since: gone
  assert.equal(downloadNote(kept, pickList([activeRow("cohere-nano"), pickRow("parakeet-v2")])), null);
  // a failed download keeps its message
  const failed = { state: "failed", modelId: "parakeet-v2", label: "Parakeet TDT v2", message: "The download failed." };
  assert.deepEqual(downloadNote(failed, onCohere), { tone: "bad", text: "The download failed." });
});
test("Model picker: a list reply that left before Cancel never brings the download back", () => {
  const clock = new DownloadClock();
  const downloading = { state: "downloading", modelId: "parakeet-v2", label: "Parakeet TDT v2", doneBytes: 3_000_000, totalBytes: 737_000_000, fraction: 0 };
  // Cancel: refresh asks for the list while the download still runs ...
  const asked = clock.stamp();
  // ... the idle event and the local reset arrive first ...
  clock.bump();
  let shown = { state: "idle" };
  // ... then the old reply, which still says downloading.
  shown = clock.fresh(asked) ? downloading : shown;
  assert.deepEqual(shown, { state: "idle" });
  // A reply asked for after the last event is the newest word, even when it says idle.
  const later = clock.stamp();
  assert.equal(clock.fresh(later), true);
});
test("Model picker: a custom model from settings.json is a read-only active row", () => {
  const custom = { id: "custom", label: "distil-large-v3", description: "Your own model, set in settings.json.", model: "distil-large-v3", computeType: "int8", downloadBytes: 0, diskBytes: 812_000_000, installed: true, active: true, downloadable: false, removable: false, needsRuntimeUpdate: false, custom: true };
  const list = pickList([installedRow("cohere-nano"), pickRow("parakeet-v2"), pickRow("whisper-turbo"), custom]);
  const rows = pickerRows(list, view({ engine: { ...READY, model: "distil-large-v3" } }));
  const r = byId(rows, "custom");
  assert.equal(r.state, "custom");
  assert.equal(r.selected, true);
  assert.deepEqual(r.chip, { label: "Active", tone: "accent" });
  assert.equal(r.name, "distil-large-v3");
  assert.equal(r.size, "812 MB");
  assert.deepEqual([r.use, r.remove, r.download, r.cancel], [null, null, null, false]);
  // the listed models don't claim to be active, and Cohere can still be picked
  assert.equal(rows.filter((x) => x.selected).length, 1);
  assert.deepEqual(byId(rows, "cohere-nano").use, { disabled: false });
  // the custom row sits last, after the three picker models
  assert.equal(rows.at(-1).id, "custom");
});
test("Model picker: a custom row with nothing on disk shows no size", () => {
  const custom = { id: "custom", label: "gone", description: "", model: "gone", computeType: "int8", downloadBytes: 0, diskBytes: 0, installed: false, active: true, downloadable: false, removable: false, needsRuntimeUpdate: false, custom: true };
  assert.equal(byId(pickerRows(pickList([custom]), view()), "custom").size, null);
});
test("Model picker: an old speech runtime sends the download through Setup first", () => {
  const list = pickList([activeRow("whisper-turbo"), pickRow("cohere-nano", { needsRuntimeUpdate: true }), pickRow("parakeet-v2", { needsRuntimeUpdate: true })], { runtimeUpdateNeeded: true });
  const rows = pickerRows(list, view({ engine: { ...READY, model: "large-v3-turbo" } }));
  assert.deepEqual(byId(rows, "cohere-nano").download, { label: "Download (1.1 GB)", disabled: false, setupFirst: true });
  assert.deepEqual(pickerNote(list), { tone: "info", text: "Cohere Nano and Parakeet v2 need a speech engine update. Downloading one runs Setup first." });
  // once installed it doesn't need the note
  assert.equal(pickerNote(pickList([activeRow("cohere-nano")], { runtimeUpdateNeeded: true })), null);
});
test("Model picker: the active row shows Loading while the engine starts it", () => {
  const list = pickList([activeRow("parakeet-v2"), installedRow("cohere-nano")]);
  for (const engine of [{ state: "starting" }, { state: "warming" }, { state: "unknown" }]) {
    const r = byId(pickerRows(list, view({ engine })), "parakeet-v2");
    assert.equal(r.state, "loading", engine.state);
    assert.deepEqual(r.chip, { label: "Loading", tone: "soft" });
    assert.equal(r.selected, true);
  }
  // just after Use, before the engine's "starting" arrives, the old engine still says ready
  const r = byId(pickerRows(list, view({ engine: { ...READY, model: "cohere-transcribe-2.0-nano" }, switching: "parakeet-v2" })), "parakeet-v2");
  assert.equal(r.state, "loading");
  // while one model loads, the others can't be picked
  assert.deepEqual(byId(pickerRows(list, view({ engine: { state: "starting" } })), "cohere-nano").use, { disabled: true });
});
test("Model picker: an engine that failed or needs setup leaves the row active, not loading", () => {
  const list = pickList([activeRow("cohere-nano")]);
  for (const engine of [{ state: "failed", reason: "x" }, { state: "needsSetup", reason: "x" }]) assert.equal(byId(pickerRows(list, view({ engine })), "cohere-nano").state, "active", engine.state);
});
test("Model picker: nothing on a computer Wren can't download models for", () => {
  assert.deepEqual(pickerRows(pickList([], { supported: false }), view()), []);
});
test("Model picker: download progress text and the finished download's line", () => {
  assert.equal(downloadProgress({ state: "idle" }), null);
  assert.deepEqual(downloadProgress({ state: "downloading", modelId: "x", label: "X", doneBytes: 1_100_000_000, totalBytes: 1_100_000_000, fraction: 1.2 }), { fraction: 1, text: "100% · 1.1 GB of 1.1 GB" });
  // the bytes are in and Wren is checking them (SHA-256): say so instead of a bar that seems stuck
  assert.deepEqual(downloadProgress({ state: "downloading", modelId: "x", label: "X", doneBytes: 1_012_000_000, totalBytes: 1_100_000_000, fraction: 0.92, checking: true }), { fraction: 0.92, text: "92% · Checking…" });
  assert.deepEqual(downloadNote({ state: "done", modelId: "parakeet-v2", label: "Parakeet TDT v2", switched: true, message: "Switched to Parakeet TDT v2." }), { tone: "ok", text: "Switched to Parakeet TDT v2." });
  assert.deepEqual(downloadNote({ state: "failed", modelId: "parakeet-v2", label: "Parakeet TDT v2", message: "Couldn't download Parakeet TDT v2: offline" }), { tone: "bad", text: "Couldn't download Parakeet TDT v2: offline" });
  assert.equal(downloadNote({ state: "idle" }), null);
});

test("Setup parts: friendly model names in the brackets, one pair of brackets for the backup", () => {
  assert.equal(setupPartLabel("model:cohere-transcribe-2.0-nano", "Speech model (cohere-transcribe-2.0-nano)"), "Speech model (Cohere Transcribe 2 Nano)");
  assert.equal(setupPartLabel("model:cohere-transcribe-2.0-nano-8bit", "Speech model (Cohere Transcribe 2 Nano)"), "Speech model (Cohere Transcribe 2 Nano)");
  assert.equal(setupPartLabel("model:small.en", "Backup model for slower computers (small.en)"), "Backup model for slower computers (Whisper Small)");
  assert.equal(setupPartLabel("runtime", "Speech engine (Python and its packages)"), "Speech engine (Python and its packages)");
  assert.equal(setupPartLabel("model:my-own", "Speech model (my-own)"), "Speech model (my-own)");
});
const offerList = (over = {}) => pickList([activeRow("parakeet-v2"), pickRow("cohere-nano"), pickRow("whisper-turbo")], { showUpgradeOffer: true, ...over });
test("upgrade offer: shown to an updater Rust marks eligible, with Keep naming their model", () => {
  const o = upgradeOffer(offerList(), { dismissed: false, setupActive: false });
  assert.equal(o.phase, "offer");
  assert.equal(o.modelId, "cohere-nano");
  assert.equal(o.keepLabel, "Keep Parakeet v2");
  assert.equal(o.actionLabel, "Download and switch");
  assert.equal(o.setupFirst, false);
  const whisper = pickList([activeRow("whisper-turbo"), pickRow("cohere-nano")], { showUpgradeOffer: true });
  assert.equal(upgradeOffer(whisper, { dismissed: false, setupActive: false }).keepLabel, "Keep Whisper Turbo");
});
test("upgrade offer: hidden when Rust says no, once answered here, during Setup, or before the list loads", () => {
  assert.equal(upgradeOffer(null, { dismissed: false, setupActive: false }), null);
  assert.equal(upgradeOffer(offerList({ showUpgradeOffer: false }), { dismissed: false, setupActive: false }), null);
  assert.equal(upgradeOffer(offerList(), { dismissed: true, setupActive: false }), null);
  assert.equal(upgradeOffer(offerList(), { dismissed: false, setupActive: true }), null);
  assert.equal(upgradeOffer(offerList({ supported: false }), { dismissed: false, setupActive: false }), null);
});
test("upgrade offer: hidden once Cohere Nano is the active model, or when it isn't in the list", () => {
  assert.equal(upgradeOffer(pickList([activeRow("cohere-nano")], { showUpgradeOffer: true }), { dismissed: false, setupActive: false }), null);
  assert.equal(upgradeOffer(pickList([activeRow("parakeet-v2")], { showUpgradeOffer: true }), { dismissed: false, setupActive: false }), null);
});
test("upgrade offer: shows the download's progress, then its error with a retry", () => {
  const download = { state: "downloading", modelId: "cohere-nano", label: "Cohere Transcribe 2 Nano", doneBytes: 442_000_000, totalBytes: 1_105_958_356, fraction: 0.4 };
  const o = upgradeOffer(offerList({ download }), { dismissed: false, setupActive: false, download });
  assert.equal(o.phase, "downloading");
  assert.deepEqual(o.progress, { fraction: 0.4, text: "40% · 442 MB of 1.1 GB" });
  const failed = { state: "failed", modelId: "cohere-nano", label: "Cohere Transcribe 2 Nano", message: "Couldn't download Cohere Transcribe 2 Nano: offline" };
  const f = upgradeOffer(offerList(), { dismissed: false, setupActive: false, download: failed });
  assert.equal(f.phase, "failed");
  assert.equal(f.message, "Couldn't download Cohere Transcribe 2 Nano: offline");
  assert.equal(f.actionLabel, "Try again");
  // another model's download doesn't change the banner
  const other = { ...download, modelId: "whisper-turbo" };
  assert.equal(upgradeOffer(offerList(), { dismissed: false, setupActive: false, download: other }).phase, "offer");
});
test("upgrade offer: Cohere already on disk (kept for a meeting) offers Switch now, off during a meeting", () => {
  const list = pickList([activeRow("parakeet-v2"), installedRow("cohere-nano")], { showUpgradeOffer: true });
  const o = upgradeOffer(list, { dismissed: false, setupActive: false });
  assert.equal(o.actionLabel, "Switch now");
  assert.equal(o.actionDisabled, false);
  const meeting = upgradeOffer({ ...list, meetingActive: true }, { dismissed: false, setupActive: false });
  assert.equal(meeting.actionDisabled, true);
  assert.equal(meeting.message, "Switch after the meeting.");
});
test("upgrade offer: an old speech runtime runs Setup first", () => {
  const list = pickList([activeRow("whisper-turbo"), pickRow("cohere-nano", { needsRuntimeUpdate: true })], { showUpgradeOffer: true, runtimeUpdateNeeded: true });
  assert.equal(upgradeOffer(list, { dismissed: false, setupActive: false }).setupFirst, true);
});

// ---------- Settings (ticket 11): the speech engine's facts and the section index ----------

test("Settings engine facts: a ready graphics card shows its model, where it runs and its memory", () => {
  const ready = { state: "ready", model: "large-v3-turbo", device: "cuda", vramMb: 1840 };
  assert.deepEqual(engineSpecs(ready, "fallback", false), [
    { label: "Model", value: "Whisper Large v3 Turbo" },
    { label: "Runs on", value: "Graphics card" },
    { label: "Graphics memory", value: "1.8 GB" },
  ]);
  assert.equal(engineSpecs({ ...ready, vramMb: 512 }, "fallback", false)[2].value, "512 MB");
});
test("Settings: a model switch's reload takes only Rust's picker fields, so a save in flight survives (finding 13)", () => {
  // The page changed a field (still saving) when the switch reloaded settings that predate that save.
  const mine = { starfield: false, theme: "dark", engine: { model: "parakeet-tdt-v2", computeType: "float16", language: "en", vad: false }, cohereOfferResolved: false };
  const saved = { starfield: true, theme: "light", engine: { model: "cohere-transcribe-2.0-nano", computeType: "fp16", language: "en", vad: true }, cohereOfferResolved: true };
  assert.deepEqual(withPickerState(mine, saved), {
    starfield: false,
    theme: "dark",
    engine: { model: "cohere-transcribe-2.0-nano", computeType: "fp16", language: "en", vad: false },
    cohereOfferResolved: true,
  });
  assert.equal(mine.engine.model, "parakeet-tdt-v2", "the page's copy is not mutated");
  // Nothing loaded yet: take the whole reload.
  assert.equal(withPickerState(null, saved), saved);
});
test("Settings engine facts: Apple Silicon and the processor say so; a Mac calls it unified memory", () => {
  const mlx = { state: "ready", model: "large-v3-turbo-q4", device: "mlx", vramMb: 0 };
  assert.deepEqual(engineSpecs(mlx, "fallback", true), [
    { label: "Model", value: "Whisper Large v3 Turbo" },
    { label: "Runs on", value: "Apple Silicon (MLX)" },
    { label: "Unified memory", value: "–" },
  ]);
  const cpu = { state: "ready", model: "small.en", device: "cpu", vramMb: 0 };
  assert.deepEqual(engineSpecs(cpu, "fallback", false).slice(1), [
    { label: "Runs on", value: "Processor (slower)" },
    { label: "Graphics memory", value: "–" },
  ]);
});
test("Settings engine facts: before the engine is ready, the model comes from settings and the rest is a dash", () => {
  assert.deepEqual(engineSpecs({ state: "failed", reason: "stopped" }, "cohere-transcribe-2.0-nano", false), [
    { label: "Model", value: "Cohere Transcribe 2 Nano" },
    { label: "Runs on", value: "–" },
    { label: "Graphics memory", value: "–" },
  ]);
  assert.equal(engineSpecs({ state: "warming" }, "large-v3-turbo", true)[2].label, "Unified memory");
});
// Tops are each section's top in px from the top of the visible page; `line` is the reading line.
const SECTION_TOPS = [
  { id: "appearance", top: 150 },
  { id: "mic", top: 290 },
  { id: "dictation", top: 600 },
  { id: "updates", top: 1400 },
];
test("Settings index: at the top of the page the first section is current", () => {
  assert.equal(currentSection(SECTION_TOPS, { line: 96, atEnd: false }), "appearance");
});
test("Settings index: scrolling down, the last section whose top has passed the reading line is current", () => {
  const scrolled = SECTION_TOPS.map((s) => ({ ...s, top: s.top - 400 })); // mic at -110, dictation at 200
  assert.equal(currentSection(scrolled, { line: 96, atEnd: false }), "mic");
  assert.equal(currentSection(scrolled, { line: 200, atEnd: false }), "dictation");
});
test("Settings index: at the bottom of the page the last section is current, though its top never reaches the line", () => {
  const bottom = SECTION_TOPS.map((s) => ({ ...s, top: s.top - 1000 })); // updates at 400, below the line
  assert.equal(currentSection(bottom, { line: 96, atEnd: true }), "updates");
});
test("Settings index: a section picked in the index stays current, even near the end where it can't reach the line", () => {
  const bottom = SECTION_TOPS.map((s) => ({ ...s, top: s.top - 1000 }));
  assert.equal(currentSection(bottom, { line: 96, atEnd: true, picked: "dictation" }), "dictation");
  assert.equal(currentSection(SECTION_TOPS, { line: 96, atEnd: false, picked: "nonsense" }), "appearance");
});

// ---------- load-in (ticket 13) ----------
test("Load-in: plays once the page is ready and the window is shown, in either order", () => {
  let plays = 0;
  const a = createLoadInGate(() => plays++);
  a.ready();
  assert.equal(plays, 0, "ready alone must wait for the window");
  a.shown();
  assert.equal(plays, 1);
  const b = createLoadInGate(() => plays++);
  b.shown();
  assert.equal(plays, 1, "a shown window must wait for its page");
  b.ready();
  assert.equal(plays, 2);
});
test("Load-in: opening the window again (or the page painting again) doesn't replay it", () => {
  let plays = 0;
  const gate = createLoadInGate(() => plays++);
  gate.ready();
  gate.shown();
  gate.shown(); // closed (hidden) and opened again from the tray
  gate.ready();
  gate.shown();
  assert.equal(plays, 1);
});
// Literals from the locked mock-up's playLoadIn() and statsIn() (docs/design/redesign/directions/c2/home.js).
test("Load-in: Home's steps start when the mock-up's do", () => {
  assert.deepEqual(LOAD_IN.brand(), { delay: 0, duration: 360 });
  assert.deepEqual([0, 1, 2].map((i) => LOAD_IN.nav(i).delay), [50, 84, 118]);
  assert.deepEqual(LOAD_IN.foot(), { delay: 280, duration: 360 });
  assert.deepEqual(LOAD_IN.head(), { delay: 0, duration: 360 });
  // hero, Words per day, Recent meetings, Recent dictations
  assert.deepEqual([0, 1, 2, 3].map((i) => LOAD_IN.block(i)), [30, 130, 190, 250].map((delay) => ({ delay, duration: 480 })));
  // stats row D: the lead, then speed, streak and busiest hour, from 150 ms
  assert.deepEqual([0, 1, 2, 3].map((i) => LOAD_IN.stat(30, i).delay), [150, 200, 250, 300]);
  assert.equal(LOAD_IN.spark(30, 0).delay, 330); // base + 180
  assert.equal(LOAD_IN.row(190, 0).delay, 290); // first meeting
  assert.equal(LOAD_IN.row(250, 0).delay, 350); // first dictation
  // dots: 230 + column × 9 + (row / rows) × 240, 150 ms each
  assert.deepEqual(LOAD_IN.dot(130, 0, 30, 0, 10), { delay: 230, duration: 150 });
  assert.deepEqual(LOAD_IN.dot(130, 10, 30, 5, 10), { delay: 230 + 90 + 120, duration: 150 });
});
test("Load-in: on any page, however long, every step has ended within 1 s", () => {
  const ends = [];
  const add = (s) => ends.push(s.delay + s.duration);
  add(LOAD_IN.brand());
  add(LOAD_IN.starfield());
  add(LOAD_IN.foot());
  add(LOAD_IN.head());
  for (let i = 0; i < 40; i++) {
    add(LOAD_IN.nav(i));
    const block = LOAD_IN.block(i);
    add(block);
    for (let j = 0; j < 200; j += 7) {
      add(LOAD_IN.row(block.delay, j));
      add(LOAD_IN.stat(block.delay, j));
      add(LOAD_IN.spark(block.delay, j));
    }
    for (const cols of [7, 24, 30, 90]) for (let c = 0; c < cols; c++) add(LOAD_IN.dot(block.delay, c, cols, 11, 12));
  }
  add({ delay: LOAD_IN_COUNT.delay, duration: LOAD_IN_COUNT.duration });
  add({ delay: LOAD_IN_BAND.delay, duration: LOAD_IN_BAND.duration });
  assert.ok(ends.every((e) => e > 0 && e < 1000), `latest end ${Math.max(...ends)} ms`);
  assert.ok(ends.every((e) => e <= LOAD_IN_MAX_MS), `latest end ${Math.max(...ends)} ms`);
});
test("Load-in: numbers count up from 0 between 170 and 790 ms, easing out; outside a load-in they show in full", () => {
  assert.equal(countProgress(0), 0);
  assert.equal(countProgress(170), 0);
  assert.equal(countProgress(480), 0.875); // halfway: 1 - 0.5³
  assert.equal(countProgress(790), 1);
  assert.equal(countProgress(5000), 1);
  assert.equal(countProgress(Infinity), 1); // no load-in playing (done, never armed, reduced motion)
  assert.equal(bandLevel(60), 0);
  assert.equal(bandLevel(420), 0.875);
  assert.equal(bandLevel(780), 1);
  assert.equal(bandLevel(Infinity), 1);
});
test("Load-in: Time saved counts up in minutes and keeps its final shape (9h 42m counts through 4h 51m and 0h 5m)", () => {
  const c = savedCountParts((9 * 60 + 42) * 60_000);
  assert.equal(c.to, 582);
  assert.deepEqual(c.parts.map((p) => p.unit), ["h", "m"]);
  assert.deepEqual(c.parts.map((p) => p.format(582)), ["9", "42"]);
  assert.deepEqual(c.parts.map((p) => p.format(291)), ["4", "51"]);
  assert.deepEqual(c.parts.map((p) => p.format(5)), ["0", "5"]);
  assert.deepEqual(c.parts.map((p) => p.format(0)), ["0", "0"]);
});
test("Load-in: at the end of its count, Time saved reads as every other time-saved figure does (2h 18m)", () => {
  const H = 3_600_000;
  for (const ms of [0, 1500, 42_000, 59 * 60_000, H, 2 * H, 9.7 * H, 23 * H + 59 * 60_000, 1234 * H + 60_000, 4321 * H]) {
    const end = shownSaved(ms).map((p) => `${p.value}${p.unit}`).join(" ");
    assert.equal(end, formatSavedShort(ms), `${ms} ms`);
  }
});

// ---------- starfield (ticket 14) ----------
// Expected stars are the locked mock-up's own output (docs/design/redesign/directions/c2/home.js, drawSky),
// read from its .sky svg in Edge with ?starfield=on, dark, at 1200 and 960 wide, Mac layout. The boxes kept
// clear are the ones home.js measured there: traffic lights, logo, name (in the patch's coordinates).
const MOCK_KEEP_OUT = [
  { left: 18, top: 18, right: 70, bottom: 30 },
  { left: 20, top: 53, right: 46, bottom: 79 },
  { left: 56, top: 55.15625, right: 94.96875, bottom: 76.84375 },
];
const MOCK_STARS_1200 =
  "0.0,39.3,0.42,0.64 90.3,45.5,0.57,0.41 182.7,33.7,0.48,0.59 130.9,48.8,0.48,0.42 176.0,1.0,0.60,0.59 3.0,33.8,1.01,0.74 " +
  "134.9,84.4,0.72,0.31 158.6,71.1,0.94,0.77 176.7,83.4,0.75,0.62 95.3,22.4,0.41,0.68 183.8,30.9,0.85,0.97 210.2,48.4,0.58,0.64 " +
  "112.2,19.8,0.42,0.63 204.4,8.7,1.15,1.01 124.9,32.5,1.04,0.90 67.6,46.9,0.74,0.53 201.2,12.9,0.74,0.58 112.5,20.3,0.68,0.65 " +
  "0.2,1.8,0.60,0.42 178.6,27.9,0.75,0.50 167.3,15.2,0.57,0.40 58.6,43.7,0.56,0.42 108.6,44.8,0.62,0.63 109.7,49.3,0.67,0.45 " +
  "203.8,34.7,0.69,0.63 160.5,21.2,0.48,0.42 203.0,60.8,0.55,0.51 4.1,69.0,0.62,0.30 186.7,85.8,0.92,0.77 81.3,41.8,1.08,0.89 " +
  "18.7,40.9,1.10,0.73 127.9,63.7,0.57,0.45 192.7,71.1,0.46,0.38 164.9,68.2,0.65,0.64 83.6,30.3,0.47,0.33 116.0,69.5,1.01,1.08 " +
  "195.1,32.6,0.99,0.96 153.9,73.7,0.71,0.31 72.2,87.1,0.73,0.61 1.4,0.9,0.40,0.50 131.5,44.7,0.49,0.38 176.4,10.2,0.71,0.46 " +
  "204.5,31.0,0.71,0.41 104.7,37.2,0.74,0.55 27.5,48.0,0.63,0.34 29.5,11.0,0.69,0.57 3.8,44.1,0.61,0.68 26.1,36.4,1.05,1.00";
const starText = (s) => [s.x.toFixed(1), s.y.toFixed(1), s.r.toFixed(2), s.opacity.toFixed(2)].join(",");
const crossPath = (c) => `M${c.x - c.arm} ${c.y}h${c.arm * 2}M${c.x} ${c.y - c.arm}v${c.arm * 2}`;

test("starfield: the 221 × 96 patch (1200 wide, Mac) has the mock-up's 48 stars and 2 crosses, star for star", () => {
  // At 1200 the patch is 220.8 px wide on screen and 221 units in its viewBox; home.js scales the boxes to match.
  const sx = 221 / 220.796875;
  const scaled = MOCK_KEEP_OUT.map((k) => ({ left: k.left * sx, top: k.top * sx, right: k.right * sx, bottom: k.bottom * sx }));
  const field = starfieldStars(221, 96, scaled);
  assert.equal(field.stars.map(starText).join(" "), MOCK_STARS_1200);
  assert.deepEqual(field.crosses.map(crossPath), [
    "M129.6 19.200000000000003h6M132.6 16.200000000000003v6",
    "M174.4 59.519999999999996h4.8M176.8 57.12v4.8",
  ]);
});
test("starfield: the 196 px patch (960 wide) has the mock-up's 46 stars, the same starfield squeezed", () => {
  const field = starfieldStars(196, 96, MOCK_KEEP_OUT);
  assert.equal(field.stars.length, 46);
  assert.deepEqual(field.stars.slice(0, 3).map(starText), ["0.0,39.3,0.42,0.64", "80.1,45.5,0.57,0.41", "162.0,33.7,0.48,0.59"]);
  assert.equal(starText(field.stars.at(-1)), "23.1,36.4,1.05,1.00");
  assert.equal(field.crosses.length, 2);
});
test("starfield: no star or cross sits on the logo, the name or the traffic lights, at any sidebar width", () => {
  // home.js keeps 6 px clear left and right of each box and 5 px above and below.
  const near = (x, y) => MOCK_KEEP_OUT.some((k) => x > k.left - 6 && x < k.right + 6 && y > k.top - 5 && y < k.bottom + 5);
  for (const w of [150, 196, 210, 221, 300]) {
    const field = starfieldStars(w, 96, MOCK_KEEP_OUT);
    const all = [...field.stars, ...field.crosses];
    assert.ok(all.length > 20, `${w}: only ${all.length} shapes`);
    for (const s of all) {
      assert.ok(!near(s.x, s.y), `${w}: a shape at ${s.x.toFixed(1)}, ${s.y.toFixed(1)} sits on a kept-clear box`);
      assert.ok(s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= 96, `${w}: a shape outside the patch`);
    }
    assert.deepEqual(starfieldStars(w, 96, MOCK_KEEP_OUT), field, `${w}: the same starfield every time`);
  }
  assert.deepEqual(starfieldStars(0, 96, MOCK_KEEP_OUT), { stars: [], crosses: [] });
});
test("starfield: the real Mac's traffic lights are kept clear where they were measured", () => {
  // tauri.conf.json trafficLightPosition {x: 18, y: 26}, measured on the MacBook: x 18 to 78, centred at y 24.
  for (const centre of [24]) {
    const lights = { left: 18, top: centre - 7, right: 78, bottom: centre + 7 };
    assert.ok(
      MAC_LIGHTS.left <= lights.left && MAC_LIGHTS.top <= lights.top && MAC_LIGHTS.right >= lights.right && MAC_LIGHTS.bottom >= lights.bottom,
      `lights centred at ${centre} stick out of ${JSON.stringify(MAC_LIGHTS)}`,
    );
  }
  // and it stays inside the 48 px strip above the logo row (frame.css --mac-top)
  assert.ok(MAC_LIGHTS.bottom <= 48);
});

test("dictation shortcut: defaults, labels, prose, validation and presets match Rust", () => {
  assert.deepEqual(defaultDictationShortcut(false), { keys: ["leftCtrl", "leftMeta"] });
  assert.deepEqual(defaultDictationShortcut(true), { keys: ["fn", "leftCtrl"] });
  assert.deepEqual(dictationKeysFor(false), ["Ctrl", "Win"]);
  assert.deepEqual(dictationKeysFor(true), ["fn", "Control"]);
  assert.deepEqual(dictationKeysFor(false, { keys: ["rightAlt"] }), ["Right Alt"]);
  assert.deepEqual(dictationKeysFor(true, { keys: ["rightAlt"] }), ["Right Option"]);
  assert.deepEqual(dictationKeysFor(true, { keys: ["rightMeta"] }), ["Right Command"]);
  assert.deepEqual(dictationKeysFor(false, { keys: ["leftAlt", "leftCtrl"] }), ["Left Ctrl", "Left Alt"]);
  assert.equal(shortcutLabel(false, { keys: ["leftCtrl", "leftMeta"] }), "Ctrl + Win");
  assert.equal(shortcutLabel(true, { keys: ["fn"] }), "fn");
  assert.deepEqual(shortcutProse(false, { keys: ["rightAlt"] }), { hold: "Right Alt", pronoun: "it" });
  assert.deepEqual(shortcutProse(false, { keys: ["leftCtrl", "leftMeta"] }), {
    hold: "the left Ctrl and Windows keys",
    pronoun: "them",
  });
  assert.deepEqual(shortcutProse(true, { keys: ["fn", "leftCtrl"] }), {
    hold: "the fn and Control keys",
    pronoun: "them",
  });
  assert.deepEqual(canonicalizeShortcut({ keys: ["leftMeta", "leftCtrl"] }), { keys: ["leftCtrl", "leftMeta"] });
  assert.equal(validateDictationShortcut({ keys: ["rightAlt"] }, false), null);
  assert.ok(validateDictationShortcut({ keys: ["leftShift"] }, false));
  assert.ok(validateDictationShortcut({ keys: ["fn"] }, false));
  assert.equal(validateDictationShortcut({ keys: ["fn"] }, true), null);
  assert.deepEqual(
    defaultShortcutPresets(false).map((p) => p.label),
    ["Left Ctrl + Left Win", "Right Alt", "Right Ctrl", "Left Ctrl + Left Alt"],
  );
  assert.deepEqual(
    defaultShortcutPresets(true).map((p) => p.label),
    ["fn + Left Control", "Right Option", "Right Command", "fn"],
  );
  assert.deepEqual(parseMockShortcut("rightAlt", false), { keys: ["rightAlt"] });
  assert.deepEqual(parseMockShortcut("leftShift", false), { keys: ["leftCtrl", "leftMeta"] });
});

console.log(failed ? `${failed} test(s) failed` : "all unit tests passed");
process.exit(failed ? 1 : 0);
