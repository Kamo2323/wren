// Adds up one round's judge answers (HILLCLIMB.md "One round" step 7, SCORING.md "How scores combine").
//
//   node docs/design/redesign/hillclimb/score.mjs <pass 1|2> <round> [last kept average]
//
// Reads runs/pass<P>/r<NN>/scores/<seat>.json (each judge's JSON answer; a file holding
// {"noScore": true, "reason": "..."} records a seat that gave no score). Writes scores.md next to them and
// prints a one-line verdict. Criterion score = mean across judges, per page. Round average = mean of every
// score. A gate fails when most judges who answered say fail.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [pass, roundArg, keptArg] = process.argv.slice(2);
const rr = `r${String(roundArg).padStart(2, "0")}`;
const runDir = resolve(import.meta.dirname, "runs", `pass${pass}`, rr);
const dir = join(runDir, "scores");
if (!existsSync(dir)) {
  console.error(`no scores folder: ${dir}`);
  process.exit(2);
}
const CRIT = ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8"];
const seats = {};
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  seats[f.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(dir, f), "utf8"));
}
const answered = Object.entries(seats).filter(([, j]) => !j.noScore && j.scores);
if (answered.length === 0) {
  console.log("VERDICT no-seat-answered");
  process.exit(3);
}

const pages = [...new Set(answered.flatMap(([, j]) => Object.keys(j.scores)))];
const all = [];
const perSeatAvg = {};
const table = {};
for (const [seat, j] of answered) {
  const mine = [];
  for (const p of pages) for (const c of CRIT) {
    const v = Number(j.scores?.[p]?.[c]?.score);
    if (Number.isFinite(v)) {
      mine.push(v);
      all.push(v);
      ((table[p] ??= {})[c] ??= []).push(v);
    }
  }
  perSeatAvg[seat] = mine.length ? mine.reduce((a, b) => a + b, 0) / mine.length : null;
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const avg = mean(all);

const gates = {};
for (const [, j] of answered) for (const [g, v] of Object.entries(j.gates ?? {})) {
  (gates[g] ??= []).push(String(v?.result ?? v).toLowerCase() === "fail" ? "fail" : "pass");
}
const gateResult = Object.fromEntries(Object.entries(gates).map(([g, r]) => [g, r.filter((x) => x === "fail").length > r.length / 2 ? "fail" : "pass"]));

let allAtTarget = true;
const rows = [];
for (const p of pages) {
  const cells = CRIT.map((c) => {
    const v = table[p]?.[c];
    if (!v?.length) {
      allAtTarget = false;
      return "no score";
    }
    const m = mean(v);
    if (m < 9.5) allAtTarget = false;
    return m.toFixed(2);
  });
  rows.push(`| ${p} | ${cells.join(" | ")} |`);
}

const kept = keptArg == null ? null : Number(keptArg);
const verdict = kept == null ? "baseline" : avg < kept ? "lower, ask Maximilian" : "kept"; // pass the exact unrounded kept average
const noScoreSeats = Object.entries(seats).filter(([, j]) => j.noScore || !j.scores).map(([s, j]) => `${s} (${j.reason ?? "no scores"})`);

const md = [
  `# Pass ${pass}, round ${rr}: scores`,
  "",
  `Seats that scored: ${answered.map(([s]) => s).join(", ")}${noScoreSeats.length ? `. No score: ${noScoreSeats.join(", ")}` : ""}.`,
  "",
  `Round average: **${avg.toFixed(2)}**${kept == null ? " (baseline)" : `, last kept ${kept.toFixed(2)}, so **${verdict}**`}.`,
  "",
  "Each seat's average: " + Object.entries(perSeatAvg).map(([s, v]) => `${s} ${v == null ? "no score" : v.toFixed(2)}`).join(", ") + ".",
  "",
  "Criterion scores (mean across judges):",
  "",
  `| Page | ${CRIT.join(" | ")} |`,
  `|---|${CRIT.map(() => "---").join("|")}|`,
  ...rows,
  "",
  "Gates (majority of judges): " + Object.entries(gateResult).map(([g, r]) => `${g} ${r}`).join(", ") + ".",
  "",
  `Every criterion at 9.5 or higher: ${allAtTarget ? "yes, the pass stops" : "no"}.`,
  "",
].join("\n");
writeFileSync(join(runDir, "summary.md"), md);
console.log(md);
console.log(`VERDICT ${verdict} avg=${avg.toFixed(2)} target=${allAtTarget ? "met" : "not-met"} seats=${answered.length}`);
