# Hill climb

This runs unattended overnight after the C2 build. Each round changes the app, takes screenshots, and
has the council score them with `SCORING.md`. A change is kept only when the score doesn't drop.

**Nobody is watching.** Never stop to ask Maximilian anything. When something is unclear, pick the option
that keeps every locked decision and is smallest and easiest to revert. Log it and add it to the open
questions in the morning report.

## Before starting

- Build tickets 01 to 14 and the Windows half of ticket 15 (`.scratch/wren-c2-redesign/`) are done.
  The Mac half of ticket 15 isn't needed.
- The screenshot tool from ticket 01 runs clean, with no console errors. It shoots the Mac layout by default.
- The work stays on the build branch, which is `design/home-directions` unless the build moved to
  another branch. Commit only on that branch. Never push, merge or open a PR.
- If a precondition fails, don't start. Write the reason in the morning report.
- Fix the known issues on ticket 15's Windows list and run the checks before the pass 1 baseline. The
  council skill wants known issues fixed before an audit, not left for the judges to find.

## Files

Everything lives in `docs/design/redesign/hillclimb/`:

| Path | What | In git |
|---|---|---|
| `decisions.tsv` | One row per round, in pstack's `show-me-your-work` format | Yes |
| `runs/pass<P>/r<NN>/shots/` | Raw screenshots for the round | No (git-ignored) |
| `runs/pass<P>/r<NN>/sheet-*.png` | The round's contact sheets | Yes |
| `runs/pass<P>/r<NN>/scores/<seat>.json` | Each judge's raw answer | Yes |
| `runs/pass<P>/r<NN>/summary.md` | Gate results, criterion scores, the round average, the kept/reverted outcome, and council's summary: the useful findings, where the judges disagreed, and the changes picked for the next round | Yes |
| `MORNING.md` | The morning report | Yes |

Judge packets are built outside the repo, in `%TEMP%\wren-hillclimb\pass<P>-r<NN>\`.

## The two passes

### Pass 1: Home only

- **Judged.** Home in four shots: dark and light, each at 1200×800 and at 960×640.
- **Rules.** Judges score Home against the references and `SCORING.md`, the same way as every other
  page. They never see the C2 mock-up. G5 (Home layout) applies.
- **Changes.** One Opus 5.5 subagent at high effort builds each round's changes (high from 2026-12-02, after
  round 6; extra-high before that). Pass 2's builders also run at high.

### Pass 2: all pages, judged on how well they match Home

- **Starts from** the last kept state of pass 1.
- **Judged.** Each other page in its dark 1200×800 shot: Meetings, the open meeting on the Notes,
  Transcript and Enhanced tabs, History, Dictionary, Stats, Settings and Setup.
- **Contact sheets.** Judges also get one light contact sheet and one 960×640 contact sheet, each covering
  every page including Home. C6 (light theme) and C7 (small window) are scored from those sheets.
- **Match reference.** The finished Home's dark 1200×800 shot. C8 scores how well each page matches it.
- **Changes.** One subagent per page runs in parallel, under the same rules as build tickets 06 to 12:
  each edits only its own page's files. When two or more pages need the same fix to a shared part, one
  shared-parts subagent makes that fix first.

## One round

Round 0 of each pass is the baseline: shoot and judge with no changes. Every later round goes like this:

1. **Make the changes.** Follow the council skill: if you agree with the judges' recommendations, make the
   changes. Fight to keep scope limited. Nothing may break a locked decision or an existing behaviour.
2. **Build.** Run `npm run build`, plus `cargo test` if any Rust changed. If either fails, fix it once
   inside the round. If it still fails, revert the round's changes and log the failure.
3. **Commit** on the branch, as `hillclimb(p<P>r<NN>): <what changed>`.
4. **Shoot** with the screenshot tool, then build the contact sheets.
5. **Build the judge packet.** It holds:
   - the round's shots and contact sheets
   - the reference images named in `SCORING.md`: `quarra-final-frame.jpg`, `quarra-load-in-sheet.jpg`,
     `t3-code.png`, `nightshift-all-four.jpg`, `nightshift-prompt.jpg` and `fulcrum.jpg`, copied from
     `docs/design/redesign/references/`
   - `SCORING.md` and `DECISIONS.md`
   - `BRIEF.md`, the judge task below

   Following the council skill, judges also get the relevant context. They can read the Wren repo,
   read-only, as the brief lists. Two things stay out:
   - Earlier scores, which are in `docs/design/redesign/hillclimb/`.
   - The mock-ups in `docs/design/redesign/directions/`. Home is judged without bias, like every other page.
6. **Judge** with the council (below). Don't edit any file in the repo while a judge is still running.
   Don't wait idle either. As each judge's answer arrives, check its findings against the screenshots and
   the code, and start planning the next round's changes.
7. **Decide.** Compare the round average with the last kept round, which is the state this round built on.
   - Lower: don't revert unless Maximilian says so (his change on 2026-12-02, from pass 1 round 6). Keep the
     changes in, report the scores and ask him. If he says revert, use `git revert`, never a reset.
   - Equal or higher: keep it.

   Gate results are recorded in `summary.md` and the morning report.
8. **Log** one row in `decisions.tsv`, then write `summary.md`.
9. **Check the stop rules.**

## Council

Run tstack's `/tstack:council` skill, regular tier, and follow it. Where Maximilian's own rules in this
file differ from it, his rules win. For example, council's "until all delegates are satisfied" is
replaced by his stop rule.

Council's "round" means one full review, the same as a round here. "Pass" here means pass 1 (Home) or
pass 2 (all pages), each made of many rounds.

At the start of each run, resolve the three models with `orchestrator_capabilities`.

| Seat | Provider | Model | Setting |
|---|---|---|---|
| Claude | `claudeAgent` | `claude-opus-5-5` | effort `high` |
| GPT | `codex` | `gpt-6.2-sol` | reasoningEffort `high` |
| Gemini | `antigravity` | `gemini-4-neon` | thought_level `xhigh` |

- **Fresh judges every round.** Each seat is a new `delegate_task` with role `review`, so it has no
  history and has never seen earlier scores. All three start in parallel.
- **A seat that's unavailable.** If a seat can't be started, errors or ends without an answer, score the
  round with the seats that answered. Say so in `summary.md`, the log row and the morning report. Never
  substitute another model. If no seat answers, the hill climb stops (see "Stop rules").
- **No score.** If an answer has no scores or can't be read, record that seat as "no score" for the round.
  Never invent a score.
- **One known limit.** Delegates run in the repo's checkout, so keeping earlier scores and the mock-ups
  out depends on the brief.

### Judge brief (`BRIEF.md` in each packet)

```
You are judging screenshots of a desktop app called Wren. This folder holds the screenshots, the
references, SCORING.md and DECISIONS.md.

Relevant context, in the Wren repo at C:\Wren, which you may read:
- docs/design/SPEC.md section 11 (the design rules), GLOSSARY.md, docs/adr/
- .scratch/wren-c2-redesign/spec.md (the build rules)
- the code for the pages you are judging: src/pages, src/components, src/styles

Don't read docs/design/redesign/hillclimb/ (earlier scores) or docs/design/redesign/directions/
(mock-ups). This is a read-only review. Don't create, change or delete any file, and don't run any
command that changes files or git state.

Read SCORING.md and DECISIONS.md, then look at every image. The references and their notes are in
SCORING.md. Score <PAGES> on every gate and criterion in SCORING.md. <PASS NOTE>

Reply with only this JSON:
{
  "gates": { "G1": {"result": "pass|fail", "where": "..."}, ... },
  "scores": { "<page>": { "C1": {"score": 0.0-10.0, one decimal place, "why": "..."}, ... "C8": {...} } },
  "fixes": { "<page>": [ {"criterion": "C2", "change": "one concrete visual change", "where": "..."} ] }
}
Every score below 9.5 needs a "why" naming the specific shortfall and where it is.
```

- **`<PASS NOTE>` in pass 1:** "This is Home. G5 applies."
- **`<PASS NOTE>` in pass 2:** "Home-dark-1200.png is the finished Home. C8 scores how well each page
  matches it. Score C6 from sheet-light.png and C7 from sheet-960.png."

## Stop rules

A pass stops when every criterion scores 9.5 or higher. In pass 2, that must be true on every page.

When pass 1 stops, pass 2 starts. When pass 2 stops, write the morning report.

The whole hill climb stops at once if no council seat answers in a round. That round's changes are
reverted, since nothing scored them. Then write the morning report.

## Decision log

- **Where.** `docs/design/redesign/hillclimb/decisions.tsv`, in the format of pstack's
  `/pstack:show-me-your-work` skill.
- **How.** Append rows with its helper:
  `bash C:/Users/maxha/.claude/plugins/cache/cursor-plugins/pstack/0.15.49/skills/show-me-your-work/scripts/log.sh <log> <phase> <decision> <why> <evidence> <result>`
- **One row per round**, the baseline included. Also add a `start` row when a run picks up the log, as
  that skill's rules require.
- **Columns:**
  - phase: `pass1-r03`
  - decision: what changed, in plain words
  - why: the judge complaint it answers
  - evidence: the commit SHA and the path to `summary.md`
  - result: for example `avg 8.42 -> 8.61, kept` or `avg 8.61 -> 8.40, reverted in <sha>`
- **Seat failures** go in the row's result too.

## Morning report (`MORNING.md`)

- **Before and after.** For each pass, contact sheets of the baseline and of the final kept round, side by side.
- **Scores.** A table per round, with each seat's scores per criterion (per page in pass 2), the round
  average, and gate results.
- **Council review table.** In the council skill's format: one row per seat (Claude Opus, GPT Sol,
  Gemini 4 Neon), one column per round, and each seat's round average out of 10, with "no score" where
  a seat didn't score. There is no PR, so the same table also goes in the final reply.
- **Kept and reverted.** Every round with its change, its outcome and why.
- **Where it stopped and why.** Which stop rule ended each pass.
- **Seats.** Any council seat that failed, and in which rounds.
- **Below standard.** A plain list of anything still below 9.5 or any failed gate, per Maximilian's
  overnight rule.
- **Open questions.** Every judgement call made without him.
- **Attention.** Before writing the report, audit `decisions.tsv` against the run as the
  `show-me-your-work` skill says. Then have GPT Sol review the trail. The report ends with its flags.
