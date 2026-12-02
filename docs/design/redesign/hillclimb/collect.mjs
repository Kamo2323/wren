// Copies each judge's answer, word for word, from this session's transcript into a scores folder.
//   node collect.mjs <transcript.jsonl> <pass> <round> <out dir>
// Judge answers arrive as "[completed]:" messages titled "Hill climb p<P> r<NN> judge: <Seat>", or (from pass 2)
// in the task_status result for that delegate, which carries the same title in its link.
// A seat with no parsable answer yet is skipped, so run it again when the rest arrive.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [file, pass, round, out] = process.argv.slice(2);
const rr = `r${String(round).padStart(2, "0")}`;
const SEATS = { claude: "Claude", gpt: "GPT Sol", gemini: "Gemini 4 Neon" };
const texts = [];
const statuses = [];
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.includes("judge:")) continue;
  let m;
  try { m = JSON.parse(line); } catch { continue; }
  if (m.type !== "user") continue;
  const c = m.message?.content;
  for (const r of Array.isArray(c) ? c.filter((x) => x.type === "tool_result") : []) {
    const t = typeof r.content === "string" ? r.content : (r.content ?? []).map((x) => x.text ?? "").join("");
    if (!t.includes('"latestTerminalStatus"')) continue;
    try { statuses.push(JSON.parse(t)); } catch {}
  }
  texts.push(typeof c === "string" ? c : (c ?? []).map((x) => x.text ?? "").join("\n"));
}
mkdirSync(out, { recursive: true });
for (const [seat, title] of Object.entries(SEATS)) {
  const key = `Hill climb p${pass} ${rr} judge: ${title}) in child thread`;
  const st = statuses.filter((x) => x.link?.startsWith(`[Hill climb p${pass} ${rr} judge: ${title}]`) && x.latestTerminalStatus).at(-1);
  const hit = st
    ? `[${st.latestTerminalStatus}]:${st.summary ?? ""}`
    : texts.filter((t) => t.startsWith("Delegated task ") && t.includes(key)).at(-1);
  if (!hit) { console.log(`${seat}: not in yet`); continue; }
  const i = hit.indexOf("[completed]:");
  if (i < 0) { writeFileSync(join(out, `${seat}.json`), JSON.stringify({ noScore: true, reason: hit.slice(0, 300) }, null, 1)); console.log(`${seat}: NO SCORE`); continue; }
  const body = hit.slice(i + "[completed]:".length);
  const a = body.indexOf("{"), b = body.lastIndexOf("}");
  try {
    const j = JSON.parse(body.slice(a, b + 1));
    if (!j.scores) throw new Error("no scores key");
    writeFileSync(join(out, `${seat}.json`), JSON.stringify(j, null, 1));
    console.log(`${seat}: ok (${Object.keys(j.scores).join(",")})`);
  } catch (e) {
    writeFileSync(join(out, `${seat}.json`), JSON.stringify({ noScore: true, reason: `unreadable answer: ${e.message}`, raw: body.slice(0, 4000) }, null, 1));
    console.log(`${seat}: NO SCORE (${e.message})`);
  }
}
