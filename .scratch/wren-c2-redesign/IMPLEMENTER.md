# Implementer guide (C2 build)

Read this, `spec.md` next to it, and your ticket in `issues/`. Those three files are your brief.
Maximilian is asleep. Never ask him anything. When something is unclear, choose the option that keeps
the locked decisions in `docs/design/redesign/DECISIONS.md`, and note the choice under `## Comments`
in your ticket.

## Start

1. You work in your own git worktree. Confirm that `HEAD` contains the tip of `redesign/c2-build`
   (`git merge-base --is-ancestor redesign/c2-build HEAD`). If it doesn't, run `git reset --hard redesign/c2-build`
   before you change anything.
2. `node_modules` isn't in git. Link it from the main checkout instead of installing:
   `cmd //c mklink /J node_modules C:\\Wren\\node_modules` from the worktree root.
3. For Rust, share the build cache: run cargo with `CARGO_TARGET_DIR=C:/Wren/src-tauri/target`. Another
   builder may hold its lock for a while. Wait for it.

## Build

- Call the Skill tool with `mattpocock-skills:tdd` and follow it wherever the ticket has a testable seam,
  such as Rust settings, data or formatting logic, or mock data. For pure styling, the screenshot tool
  from ticket 01 is the check. Shoot, look at the images, fix, and shoot again.
- Use the words in `GLOSSARY.md`. Respect `docs/adr/`.
- Keep every current behaviour unless your ticket says otherwise.

## Checks before you finish

- `npm run build` passes.
- `cargo test` passes, run from `src-tauri`, when any Rust changed.
- Once ticket 01 exists, the screenshot tool runs with no console errors. Look at your page's shots in
  both themes and at both sizes yourself.
- Paste raw command output into your report, not a summary.

## Running the real app

Only when your ticket needs the real app, such as ticket 04's Windows run or ticket 15:

- Take the lock first. Create the folder `%TEMP%\wren-live.lock`. If it already exists, another builder
  has the app, so wait for it. Never put the lock directly under `C:\`.
- The installed Wren may be running from `%LOCALAPPDATA%\Programs\Wren\wren.exe`. Stop it for your test,
  then start it again afterwards.
- Remove the lock folder when you're done, even if the test failed.

## Finish

1. Commit on your branch with a clear message ending in
   `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
2. In your ticket file, tick the acceptance boxes you met. Add a short note under `## Comments` covering
   what was done, what wasn't, what was learned, and screenshot paths. Set `**Status:**` to `done`, or leave
   it `ready-for-agent` with a reason if a criterion isn't met. Commit that too.
3. Merge the current tip of `redesign/c2-build` into your branch (`git merge redesign/c2-build`). Resolve
   any conflicts, re-run the checks, and commit.
4. Report in under 250 words: your branch name, the commit SHA, the raw check results, and anything not met.
