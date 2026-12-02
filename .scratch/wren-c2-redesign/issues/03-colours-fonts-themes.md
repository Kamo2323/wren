# 03: Colours, fonts and themes

**What to build:** The whole app switches to the C2 colour list and Inter in one step, even on the old
layouts. Dark is near-black with purple-tinted panels and one lavender accent. Light is built from the same
colour list. Green appears only on the "Ready" status dot. Copy the colour values from the C2 mock-up's
stylesheet for both themes. The popup keeps its pill shape and motion, but its mark colour and its
hands-free colour switch from mint to the C2 accent family. The Dark / Light / System choice keeps working.
Dark becomes the default for new installs.

**Blocked by:** 01 (Screenshot tool)

**Status:** done

- [x] Every colour in the app comes from the new colour list, for both themes. No stray old blue-slate values remain.
- [x] Inter, with tabular numbers, is used for headings and body. No monospace caps labels remain.
- [x] Text contrast is at least 4.5:1 in both themes. Show the measured values for the main text colours.
- [x] The popup uses the C2 accent in every state. The popup screenshots are regenerated.
- [x] New installs default to Dark. An existing user's saved choice is kept.
- [x] Before and after contact sheets are attached under Comments.

## Comments

**Done (2026-12-02).** Commit `1176834` on `worktree-agent-ab0a56725af02af47`.

- **The colour list (for every later ticket).** `src/styles/tokens.css` holds the C2 mock-up's dark and light
  lists under the mock-up's own names, copied value for value from `directions/c2/home.css`: `--bg`, `--panel`,
  `--panel-hi`, `--line`, `--line-strong`, `--edge`, `--text-1/2/3`, `--accent`, `--accent-text`, `--accent-graph`,
  `--accent-ink`, `--accent-soft/-line/-track`, `--soft`, `--soft-text`, `--soft-soft/-line`, `--ready`, `--ready-ring`,
  `--chip`, `--chip-line`, `--hover`, `--active`, `--kbd`, `--kbd-line`, `--viz-*`, `--dot-*`, `--spark`, `--tip-*`,
  `--glass*`, `--panel-shadow`, `--tile-a/b`, `--glow`, `--star`, `--sky-a/b`, `--focus`, `--scroll-thumb`, `--wc-hover`.
  So a page can copy mock-up rules as they are. Use `--accent-text` for accent text and icons, `--accent` for fills.
- **Added beyond the mock-up** (it only draws a healthy Home), same tints: `--danger`, `--danger-soft`, `--danger-line`,
  `--danger-fill` + `--danger-ink` (destructive buttons), `--warn`, `--warn-soft`, `--warn-line`, `--track` (toggles,
  meters, progress), `--scrim` (modal backdrop), `--shadow-raised`, `--shadow-float`.
- **Choice made without Maximilian: red and amber stay for problems only.** SPEC §11 says everything except the
  accent is black, white or grey. I kept a muted red for errors, destructive actions and the recording dot, and a
  muted amber for real warnings (Willow running, CPU fallback, mic too loud, update failed, missing permission).
  Anything that isn't a problem moved to the accent family: busy/warming dots and the paused meeting are soft
  lavender, success ticks and "Up to date" are lavender. Easy to flip later: only `--danger*` / `--warn*` change.
- **Old token → new.** `--ground/--rail → --bg`, `--raised → --panel-hi`, `--edge → --line-strong`,
  `--ink/--sub/--quiet → --text-1/2/3`, `--blue/--violet/--primary/--green → --accent(-text)`,
  `--teal → --soft(-text)`, `--amber → --warn`, `--red → --danger`, `--transcript-* → --panel/--panel-hi/--line`,
  `--surface-sunk → --chip`. The per-component tone variables `--accent`/`--tint` were renamed `--tone`/`--tone-soft`
  (so `--accent` now means the C2 accent everywhere). Per-page nav colours are gone: the active icon is the accent.
- **Green is only the Ready dot** (`.engine--ok .engine__dot`), enforced by a unit test. Note for ticket 11: the
  Settings engine row's "Ready" dot (`.dot--ok`) is lavender, because `.dot--ok` is shared with "Up to date".
- **Speakers (ticket 07).** Six speaker hues can't exist with one accent: speakers are accent, soft lavender,
  text-1, text-2, text-3, and colour 5 shares the soft lavender with colour 1. Worth a proper design in ticket 07.
- **Type.** Body is plain Inter (dropped the `ss01` stylistic set; the mock-up doesn't use it) with
  `font-variant-numeric: tabular-nums` on `body`. The two all-caps labels (Settings "What's new", Setup "Step 1 of 3")
  are sentence case now. Monospace stays only for code, file paths and the API key field.
- **Popup.** It loads tokens.css and never sets `data-theme`, so it always uses the dark list. Mark: `--accent-text`
  (was #aeadff). Hands-free bars: `--accent`, timer `--accent-text`, hairline `--accent-line` (was amber). Pasted
  tick and "Copied": `--accent-text` (was mint). Learned / action icons: `--accent-text`. Warn (cap warning, no mic,
  CPU badge) and error keep `--warn` / `--danger`. Shape and motion untouched.
- **Theme default.** Rust: `Settings::default().theme` is `Some("dark")`, so a new install (no settings file) opens
  Dark. The field has `#[serde(default)]`, so a file saved before the theme setting existed (v0.1.8 and older) and a
  saved `null` both keep following the OS: an existing user's look isn't switched. Front end: the pre-paint cache now
  stores `"system"` instead of removing the key, and "nothing cached" means a new install, so the first frame is Dark
  (theme.ts `cachedThemeChoice` and the index.html script agree; a unit test runs the inline script). Side effect: an
  existing System user on a light OS sees one dark first frame on the first launch after updating, then the cache
  says "system". The browser mock's settings say Dark unless `?theme=light` or `?theme=system`.
- **Windows title bar.** `caption_colours()` in `src-tauri/src/lib.rs`: caption `--bg` (#08070a / #edecf1), border
  `--edge` over `--bg` (#1b1920 / #d8d6df), text `--text-1`. A Rust test reads tokens.css and checks them, so they
  can't drift. Not run in the real app here (ticket 04 does the Windows run).
- **Measured contrast** (lowest over `--bg`, `--panel`, `--panel-hi`, and `--panel` with `--hover` / `--active`; from
  `node scripts/unit-tests.mjs`):
  - Dark: text-1 14.76, text-2 7.17, text-3 4.92, accent-text 8.09, soft-text 9.42, danger 7.18, warn 10.04;
    accent-ink on accent 6.64, danger-ink on danger-fill 4.94, accent-text on accent-soft 7.76.
  - Light: text-1 15.59, text-2 6.79, text-3 4.92, accent-text 5.42, soft-text 6.34, danger 5.05, warn 5.49;
    accent-ink on accent 4.93, danger-ink on danger-fill 5.64, accent-text on accent-soft 5.42.
- **Contact sheets.** Before: `docs/design/redesign/before/sheet-dark.png`, `sheet-light.png`, `contact-sheet.png`.
  After: `docs/design/redesign/after-03/` (same three). Popup before: `git show 7e495b0:docs/screenshots/popup-contact-sheet.png`;
  after: `docs/screenshots/popup-contact-sheet.png` (and `popup-motion-sheet.png`).
- **Checks run.** `npm run build` ok; `node scripts/unit-tests.mjs` all passed (5 new C2 tests, 2 new theme-cache
  tests); `cargo test` 506 passed, 0 failed (new: `a_new_install_starts_dark_and_a_saved_theme_is_kept`,
  `the_windows_title_bar_matches_the_app_in_both_themes`); `npm run shots` 40 of 40 clean, Mac and Windows layouts;
  `node scripts/check-pages.mjs --no-build` 172 passed.
- **Not done / for others.** Layout, spacing and radii are untouched (tickets 04 to 12). The toast's "Undo" button
  wraps to "Und / o" when the message is long (seen in `screens.mjs` Home shots); that's a layout bug in the shared
  toast (`.toast__action` needs `flex: none; white-space: nowrap`), for ticket 05. The rest of `docs/screenshots/`
  (Home, pages) still shows the old look; only the popup set was regenerated, as the ticket asks. The OS app icon
  files (`scripts/assets`, `src-tauri/icons`) keep the old indigo tile; the in-app logo uses `--tile-a/b`.
- **TDD seams chosen without Maximilian** (asleep): Rust `Settings::load` for the theme default, a pure
  `caption_colours()` checked against tokens.css, theme.ts's cache functions plus the inline pre-paint script, and
  tokens.css itself (values vs the mock-up, contrast, stray colours, green only on Ready). Pure styling was checked
  with the screenshot tool.
