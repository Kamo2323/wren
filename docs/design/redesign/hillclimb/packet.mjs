// Builds one hill-climb round: shoots the app, keeps the contact sheets in the repo, and builds the
// judge packet outside the repo (HILLCLIMB.md, "One round" steps 4 and 5).
//
//   node docs/design/redesign/hillclimb/packet.mjs <pass 1|2> <round number>
//
// Pass 1 shoots Home only (dark and light, 1200x800 and 960x640). Pass 2 shoots every page; judges
// score each page's dark 1200x800 shot and see light and 960x640 as one contact sheet each.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const [pass, roundArg] = process.argv.slice(2);
if (!["1", "2"].includes(pass) || !/^\d+$/.test(roundArg ?? "")) {
  console.error("usage: node docs/design/redesign/hillclimb/packet.mjs <1|2> <round>");
  process.exit(2);
}
const rr = `r${String(roundArg).padStart(2, "0")}`;
const root = resolve(import.meta.dirname, "../../../..");
const runDir = join(root, "docs/design/redesign/hillclimb/runs", `pass${pass}`, rr);
const shotDir = join(runDir, "shots");
const packet = join(process.env.TEMP ?? tmpdir(), "wren-hillclimb", `pass${pass}-${rr}`);

const OTHER_PAGES = ["meetings", "meeting-notes", "meeting-transcript", "meeting-enhanced", "history", "dictionary", "stats", "settings", "setup"];
const pages = pass === "1" ? ["home"] : ["home", ...OTHER_PAGES];

rmSync(shotDir, { recursive: true, force: true });
mkdirSync(shotDir, { recursive: true });
const shoot = spawnSync(process.execPath, [join(root, "scripts/shots.mjs"), "--pages", pages.join(","), "--out", shotDir], {
  cwd: root,
  stdio: "inherit",
});
if (shoot.status !== 0) {
  console.error(`screenshot tool failed (exit ${shoot.status})`);
  process.exit(1);
}

// Contact sheets are committed next to the round; raw shots stay git-ignored.
for (const f of readdirSync(shotDir).filter((f) => f.startsWith("sheet-") || f === "contact-sheet.png")) {
  copyFileSync(join(shotDir, f), join(runDir, f === "contact-sheet.png" ? "sheet-all.png" : f));
}

// Pass 2 judges score C6 and C7 from one sheet each. The screenshot tool's own sheets shrink every shot too far to
// judge, so the packet's sheets hold full-size shots: light at 1200x800, and dark at 960x640.
if (pass === "2") {
  for (const [name, theme, size] of [["sheet-light.png", "light", "1200x800"], ["sheet-960.png", "dark", "960x640"]]) {
    const r = spawnSync("python", [join(import.meta.dirname, "judge-sheet.py"), shotDir, theme, size, join(runDir, name), ...pages], { stdio: "inherit" });
    if (r.status !== 0) {
      console.error(`judge sheet failed: ${name}`);
      process.exit(1);
    }
  }
}

rmSync(packet, { recursive: true, force: true });
mkdirSync(packet, { recursive: true });
const copy = (from, name) => copyFileSync(from, join(packet, name));

if (pass === "1") {
  for (const t of ["dark", "light"]) for (const s of ["1200x800", "960x640"]) copy(join(shotDir, `home-${t}-${s}.png`), `home-${t}-${s}.png`);
} else {
  for (const p of OTHER_PAGES) copy(join(shotDir, `${p}-dark-1200x800.png`), `${p}-dark-1200x800.png`);
  copy(join(shotDir, "home-dark-1200x800.png"), "Home-dark-1200.png");
  copy(join(runDir, "sheet-light.png"), "sheet-light.png");
  copy(join(runDir, "sheet-960.png"), "sheet-960.png");
}

const refs = ["quarra-final-frame.jpg", "quarra-load-in-sheet.jpg", "t3-code.png", "nightshift-all-four.jpg", "nightshift-prompt.jpg", "fulcrum.jpg"];
for (const r of refs) {
  const from = join(root, "docs/design/redesign/references", r);
  if (!existsSync(from)) {
    console.error(`missing reference image ${from}`);
    process.exit(1);
  }
  copy(from, r);
}
copy(join(root, "docs/design/redesign/SCORING.md"), "SCORING.md");
copy(join(root, "docs/design/redesign/DECISIONS.md"), "DECISIONS.md");

const pageList = pass === "1" ? "Home (page id \"home\")" : `these pages, by page id: ${OTHER_PAGES.join(", ")}`;
const passNote =
  pass === "1"
    ? "This is Home. G5 applies."
    : "Home-dark-1200.png is the finished Home. C8 scores how well each page matches it. Score C6 from sheet-light.png and C7 from sheet-960.png. G5 doesn't apply.";
const brief = `You are judging screenshots of a desktop app called Wren. This folder holds the screenshots, the
references, SCORING.md and DECISIONS.md. The folder is: ${packet}

Relevant context, in the Wren repo at C:\\Wren, which you may read:
- docs/design/SPEC.md section 11 (the design rules), GLOSSARY.md, docs/adr/
- .scratch/wren-c2-redesign/spec.md (the build rules)
- the code for the pages you are judging: src/pages, src/components, src/styles

Don't read docs/design/redesign/hillclimb/ (earlier scores) or docs/design/redesign/directions/
(mock-ups). This is a read-only review. Don't create, change or delete any file, and don't run any
command that changes files or git state.

Read SCORING.md and DECISIONS.md, then look at every image. The references and their notes are in
SCORING.md. Score ${pageList} on every gate and criterion in SCORING.md. ${passNote}

Reply with only this JSON:
{
  "gates": { "G1": {"result": "pass|fail", "where": "..."}, ... },
  "scores": { "<page id>": { "C1": {"score": 0.0-10.0, one decimal place, "why": "..."}, ... "C8": {...} } },
  "fixes": { "<page id>": [ {"criterion": "C2", "change": "one concrete visual change", "where": "..."} ] }
}
Every score below 9.5 needs a "why" naming the specific shortfall and where it is.
`;
writeFileSync(join(packet, "BRIEF.md"), brief);
console.log(`run dir: ${runDir}`);
console.log(`packet:  ${packet}`);
console.log(readdirSync(packet).join("\n"));
