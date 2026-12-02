# 09: Dictionary

**What to build:** Dictionary in the C2 style. It has adding a word or a replacement, and the Words, Replacements and Learned
lists. Learned shows the source and hit count, with undo and delete.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** done

- [x] Adding, the duplicate warning, editing, deleting, and undoing a learned word all still work.
- [x] The empty states for each list are designed in both themes.
- [x] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [x] `npm run build` passes.

## Comments

**Done (2026-12-02).** Commit `f13c0fc` on `worktree-agent-a3834cb2b5ea18d43`. Files: `src/pages/Dictionary.tsx`,
`src/styles/pages/dictionary.css`. No shared file touched.

- **The design** (no mock-up; from SPEC §11, DECISIONS and Home's parts).
  - `PageHeader` ("Dictionary" and the old line under it), then one `Panel`. The panel's head holds the tabs on the
    left and the list's order on the right ("A to Z", "Newest first"; hidden when the list is empty). Under it: the
    tab's add form, an inset hairline, then the list. Learned has its note where the form would be (two lines: how
    Wren learns, then what Undo and Delete do), shown only when there is something learned.
  - **Words** is an A-to-Z index in CSS columns, read down then across: three columns at 1200, two at 960
    (`columns: 3 260px`). One line per word: the word, "Used 14 times" (or "New"), delete.
  - **Replacements and Learned** share one column grid (`.dict-grid`: heard, arrow, written, meta, actions). The add
    form sits on the same grid, so "When Wren hears" and "Write" are the column heads of the list below, like the
    Mac's Replace / With table. Learned rows add a second line: source, "Word" or "Added to Words too", and a chip
    for a suggestion ("Seen once · needs one more", accent: it needs a decision) or "Undone" (grey).
  - Rows are the shared `RowList` (hairlines that hide next to a hovered row) with page-made rows inside, because
    `ListRow` has no column grid. Row icons are gone (the same icon on every row was noise). Accent only on the
    primary button, toggles that are on, the suggestion chip, and the duplicate's match.
  - Delete (the trash) shows on the row under the pointer or with focus, like the dictation rows' actions, and
    always on touch screens. Its "Delete?" confirm always shows and always fits: the actions column is sized for
    it, and a row with no meta (suggestion, undone) lets its actions use the meta column too.
- **Behaviour kept, all checked:** add word / replacement, the duplicate warning (amber hint, amber field edge and
  focus ring), remove word + Undo, toggle a replacement on and off, delete replacement + Undo, learned Undo / Keep /
  Turn back on / Delete with confirm, the tab remembered per session, arrow keys on the tabs, refresh on window
  focus, load error with Try again. "Editing" read as changing an entry's state (on / off, Keep, Turn back on): the
  page has no in-place text edit, before or now. The class names `check-pages.mjs` uses are kept (`.addbar`,
  `.wordchip`, `.drow`, `.is-muted`), so that file needed no change.
- **Added (small, look-and-feel):** typing a word or replacement that's already in this tab's list highlights its
  row (accent tint and ring), so "just below" points at something. Tab counts follow the sidebar's rule: none before
  the list loads, none for zero. The load error is a plain panel under the header instead of under the tabs.
- **Empty states**, inside the panel under the form, shared `EmptyState plain`: Words "No words yet", Replacements
  "No replacements yet" with an example pill (pie test → pytest), Learned "Nothing learned yet". Shot in both themes
  and sizes from `?mock=empty`.
- **Checks (raw).**
  - `npm run build`: `✓ built in 979ms`, no TypeScript errors.
  - `node scripts/check-pages.mjs --no-build`: exit 0, 181 PASS, 0 FAIL (same as before the change), including
    `PASS ArrowRight moves to Replacements`, `PASS Add word adds a chip`, `PASS duplicate is refused`,
    `PASS Undo puts the word back`, `PASS replacement can be switched off`,
    `PASS undoing an Undo restores a candidate as a candidate`, `PASS Keep promotes a candidate`,
    `PASS Delete asks, then deletes`, `PASS the Dictionary count follows a word added on the page (39)`,
    `PASS dictionary: load error state`.
  - `node scripts/unit-tests.mjs`: exit 0, 65 PASS, 0 FAIL ("all unit tests passed").
  - `npm run shots -- --pages dictionary --full`: "4 of 4 shots clean"; with `--windows`: "4 of 4 shots clean".
  - A scratchpad Playwright script (not committed): 29 PASS, 0 FAIL. The two highlight checks were written first
    and failed against the old page (red), then passed. It also covers add / delete / Undo of a replacement, focus
    back in the first field, learned Undo and Turn back on, source and hits on a learned row, all three empty
    states, adding the first word, and that "Delete?" fits its column on every row kind at both sizes (it didn't at
    first: it covered "Used 7 times"; fixed).
- **Screenshots.** Screenshot tool (Words, the default tab): `docs/design/redesign/after-09/dictionary-{dark,light}-
  {1200x800,960x640}.png`, the `-full` versions and `contact-sheet.png`. The other tabs and states, same browser
  setup and fixed clock: `docs/design/redesign/after-09/states/` (42): `dict-{words,replacements,learned}-{theme}-
  {size}.png`, `dict-*-empty-*`, `dict-words-duplicate-*` (match highlight + a hovered row),
  `dict-replacements-confirm-*`, `dict-learned-confirm-*`, `dict-learned-bottom-*` (undone row, hover),
  `dict-load-error-*`.
- **Choices made without Maximilian (asleep).**
  - Kept the page's own title under the strip ("Dictionary" twice), using the shared `PageHeader`, so it matches the
    other pages built from the same part. Ticket 04 flagged the doubling; worth one decision for every page.
  - Toggles that are on stay the shared accent, so six replacements show six lavender toggles. Quieter would mean
    changing the shared `Toggle`. A hill-climb candidate.
  - TDD seam: the page in browser mock mode (Playwright), the only place the new behaviour lives. No new pure logic.
- **For the shared parts / later tickets.**
  - Hover-revealed row actions are now built twice (`TranscriptCard`, and `.dict-del` here); a shared rule would
    keep them in step.
  - `npm run shots` only shoots Dictionary's default tab. For the hill climb, add Replacements and Learned to
    `PAGES` in `scripts/shots.mjs` (it needs a plain "click this tab" option; the existing `tab` opens a meeting first).
- **Not done:** no real-app (Tauri) run; the page only uses the existing dictionary commands, unchanged.
- **Learned.** `check-pages.mjs` fills `.addbar input` on Words with a strict locator, so the Words form must keep
  exactly one input inside `.addbar`.
  A grid item's `grid-row: 1 / -1` spans both rows only when the rows are explicit (`grid-template-rows`), hence
  `.drow--sub`.
