// Builds a Wren test home (WREN_HOME) holding the C2 mock-up's data (src/lib/mockC2.ts) in the real
// database, so the real app shows the same dictations, meetings, dictionary and 30 days of stats as the
// screenshot tool's `?mock=c2`, and real-app shots can be laid next to the contact sheet. Ticket 15.
//   node scripts/lib/live-seed.mjs <home> [--theme dark|light] [--starfield]
// Deletes <home> first. Never point it at real data: it refuses a folder that isn't under .live-test.
//
// What goes in:
//   roaming/settings.json   theme, the user's name ("Maximilian", for the greeting), Willow import marked done
//   local/db/wren.db        the schema from src-tauri/src/store/schema.rs (every migration, in order), then
//                           12 dictations, 4 meetings (segments, medium notes, spend), 38 dictionary entries,
//                           and hourly totals for the 30 days (words per day split over the hours of day)
//   local/audio/*.wav       one test WAV per dictation (src-tauri/tests/fixtures), so History can play them
//   local/meetings/<id>/    me.wav / them.wav for meetings less than a day old (looped test speech, full length);
//                           older ones get audio_deleted_at, as the mock-up's "audio kept for a day" has it
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { C2_NAME, c2Dictionary, c2Meetings, c2Stats, c2Transcriptions } from "../../src/lib/mockC2.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const home = args[0] && resolve(args[0]);
if (!home) throw new Error("usage: node scripts/lib/live-seed.mjs <home> [--theme dark|light] [--starfield]");
if (!home.includes(`${sep}.live-test${sep}`)) throw new Error(`refusing ${home}: a test home must be under .live-test`);
const theme = args.includes("--theme") ? args[args.indexOf("--theme") + 1] : "dark";
const starfield = args.includes("--starfield");

rmSync(home, { recursive: true, force: true });
const roaming = join(home, "roaming");
const local = join(home, "local");
for (const d of [roaming, join(local, "db"), join(local, "audio"), join(local, "meetings")]) mkdirSync(d, { recursive: true });

writeFileSync(
  join(roaming, "settings.json"),
  JSON.stringify({ version: 1, theme, starfield, meetingName: C2_NAME, willowSeedImported: true }, null, 2),
);

// ---- schema: the migrations exactly as Rust runs them ----
const schemaRs = readFileSync(join(repo, "src-tauri", "src", "store", "schema.rs"), "utf8");
const migrations = [...schemaRs.slice(0, schemaRs.indexOf("];")).matchAll(/r#"([\s\S]*?)"#/g)].map((m) => m[1]);
const db = new DatabaseSync(join(local, "db", "wren.db"));
db.exec("PRAGMA journal_mode = WAL");
migrations.forEach((sql, i) => db.exec(`BEGIN; ${sql}; PRAGMA user_version = ${i + 1}; COMMIT;`));

const now = Date.now();
const pad = (n) => String(n).padStart(2, "0");
const localDate = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const iso = (t) => new Date(t).toISOString();
/** The mock's ids ("c2-3", "c2-m1") as UUIDs: Wren's commands refuse a meeting id that isn't one. */
const uuid = (id) => `c2c2c2c2-0000-4000-8000-${(id.includes("-m") ? "2" : "1") + id.replace(/\D/g, "").slice(1).padStart(11, "0")}`;

// ---- dictations ----
const wavs = ["weather", "cafe", "madeup", "long", "meeting"];
const addT = db.prepare(`INSERT INTO transcriptions
  (id, created_at_utc, local_date, local_hour, mode, audio_path, duration_ms, speech_ms, raw_text, tidied_text,
   final_text, words, model, device, timings_json, target_process, paste_outcome, applied_rule_ids)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'large-v3-turbo', 'cuda', '{}', ?, 'pasted', '[]')`);
const rows = c2Transcriptions(now);
rows.forEach((t, i) => {
  const at = Date.parse(t.createdAtUtc);
  const id = uuid(t.id);
  const audio = join(local, "audio", `${id}.wav`);
  copyFileSync(join(repo, "src-tauri", "tests", "fixtures", `${wavs[i % wavs.length]}.wav`), audio);
  addT.run(id, t.createdAtUtc, localDate(at), new Date(at).getHours(), t.mode === "handsFree" ? "handsfree" : "hold",
    audio, t.durationMs, t.durationMs, t.rawText, t.finalText, t.finalText, t.words, t.targetProcess);
});

// ---- 30 days of totals: each day's words over the hours of day, in the mock-up's busy-hours shape ----
const stats = c2Stats(now);
const hourWeights = stats.hourly;
const addH = db.prepare("INSERT INTO hourly_totals (local_date, hour, dictations, words, speaking_ms) VALUES (?, ?, ?, ?, ?)");
const nowHour = new Date(now).getHours();
for (const [di, day] of stats.daily.entries()) {
  if (!day.words) continue;
  const today = di === stats.daily.length - 1;
  // Today: only the hours that have happened.
  const weights = hourWeights.map((w, h) => (today && h > nowHour ? 0 : w));
  const usable = weights.some((w) => w > 0) ? weights : weights.map((_, h) => (h === nowHour ? 1 : 0));
  const sum = usable.reduce((n, w) => n + w, 0);
  let wordsLeft = day.words;
  let msLeft = day.speakingMs;
  const hours = usable.map((w, h) => [w, h]).filter(([w]) => w > 0);
  hours.forEach(([w, h], k) => {
    const last = k === hours.length - 1;
    const words = last ? wordsLeft : Math.round((day.words * w) / sum);
    const ms = last ? msLeft : Math.round((day.speakingMs * w) / sum);
    wordsLeft -= words;
    msLeft -= ms;
    if (words > 0) addH.run(day.date, h, Math.max(1, Math.round(words / 45)), words, ms);
  });
}

// ---- meetings ----
const addM = db.prepare(`INSERT INTO meetings
  (id, title, title_edited, started_at_utc, ended_at_utc, duration_ms, status, capture_mode, my_notes,
   participants_json, teams_self_name, audio_deleted_at, inputs_changed_at)
  VALUES (?, ?, 0, ?, ?, ?, 'ended', ?, ?, ?, ?, ?, NULL)`);
const addS = db.prepare(`INSERT INTO meeting_segments
  (meeting_id, source, speaker, confidence, renamed, muted, start_ms, end_ms, text) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)`);
const addN = db.prepare(`INSERT INTO meeting_notes
  (meeting_id, length, markdown, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd,
   created_at_utc, stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
const addSpend = db.prepare("INSERT INTO meeting_spend (meeting_id, created_at_utc, cost_usd) VALUES (?, ?, ?)");
const speech = Buffer.concat(["meeting", "weather", "cafe", "madeup", "long"].map((f) => {
  const wav = readFileSync(join(repo, "src-tauri", "tests", "fixtures", `${f}.wav`));
  const at = wav.indexOf("data", 12); // the samples follow the data chunk's id and size
  return wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
}));
const DAY = 86_400_000;
for (const { meeting: m, segments, notes } of c2Meetings(now)) {
  const id = uuid(m.id);
  let start = Date.parse(m.startedAtUtc);
  // A meeting the mock-up has later today than this run's clock: move it to have ended 10 minutes ago.
  if (start + m.durationMs > now) start = now - m.durationMs - 10 * 60_000;
  const end = start + m.durationMs;
  const fresh = now - start < DAY;
  addM.run(id, m.title, iso(start), iso(end), m.durationMs, m.captureMode, m.myNotes,
    JSON.stringify(m.participants), C2_NAME, fresh ? null : iso(end + DAY));
  for (const s of segments) addS.run(id, s.source, s.speaker, s.confidence, s.startMs, s.endMs, s.text);
  for (const n of notes) {
    const at = Math.min(Date.parse(n.createdAtUtc), now);
    addN.run(id, n.length, n.markdown, n.model, n.inputTokens, n.outputTokens, n.cacheReadTokens, n.cacheWriteTokens,
      n.costUsd, iso(at));
    addSpend.run(id, iso(at), n.costUsd);
  }
  if (fresh) {
    const dir = join(local, "meetings", id);
    mkdirSync(dir, { recursive: true });
    for (const name of ["me.wav", "them.wav"]) writeFileSync(join(dir, name), loopedWav(speech, m.durationMs));
  }
}

// ---- dictionary ----
const sourceDb = { manual: "manual", learnedPaste: "learned_paste", learnedHistory: "learned_history", willowSeed: "willow_seed" };
const addD = db.prepare(`INSERT INTO dictionary_entries
  (kind, from_text, to_text, source, status, observations, hits, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
for (const e of c2Dictionary(now)) {
  addD.run(e.kind, e.fromText, e.toText, sourceDb[e.source] ?? e.source, e.status, Math.max(1, e.observations), e.hits,
    e.createdAt, e.createdAt);
}
db.close();

const count = (t) => new DatabaseSync(join(local, "db", "wren.db"), { readOnly: true }).prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
console.log(JSON.stringify({
  home, theme, starfield,
  transcriptions: count("transcriptions"), meetings: count("meetings"), segments: count("meeting_segments"),
  notes: count("meeting_notes"), dictionary: count("dictionary_entries"), hourly: count("hourly_totals"),
  schema: migrations.length,
}));

/** A 16 kHz mono 16-bit WAV `ms` long: the test speech, looped. */
function loopedWav(pcm, ms) {
  const bytes = Math.floor((16000 * ms) / 1000) * 2;
  const data = Buffer.alloc(bytes);
  for (let o = 0; o < bytes; o += pcm.length) pcm.copy(data, o, 0, Math.min(pcm.length, bytes - o));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + bytes, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36);
  h.writeUInt32LE(bytes, 40);
  return Buffer.concat([h, data]);
}
