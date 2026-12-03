# 02: Rust tests: an unnamed failure, and `cargo test` doesn't build on the Mac

**Status:** needs-triage (parked. Maximilian starts this when he wants it. Don't pick it up before that.)

## 1. The failure nobody named

On 2 December one `cargo test` run on Windows had `511 passed; 1 failed`, straight after a screenshot run. The
output that would have named the test was filtered away. Since then it didn't come back in 37 runs: 15 on a quiet PC,
10 beside a load script whose effect wasn't measured, and 12 with the processor at 53 to 76 %
(`docs/design/redesign/after-hillclimb/REAL-APP-TEST.md`).

First suspects, unproven: tests with tight time limits.
- `watcher::tests::sleep_while_stops_early_when_cancelled` (`src-tauri/src/watcher/mod.rs`, under 100 ms)
- `pause_excludes_time_and_audio` in `src-tauri/src/meetings/session_tests.rs` (under 50 ms)
- the 200 ms dictation check in `src-tauri/src/meetings/session_tests.rs`

What to do: run the suite many times under heavy load that is measured, save every full output, and name the test.
Then make it independent of timing rather than raising its limit.

## 2. `cargo test` on the Mac

`src-tauri/examples/hotkey_probe.rs` uses the `windows` crate and Windows-only parts of `wren_lib::hotkey`, so
`cargo test` on the Mac stops with `could not compile wren (example "hotkey_probe")`. `cargo test --lib --bins --tests`
works (566 passed on 2 December). Give the example a Windows-only body and a Mac `main` that says so, or mark it
Windows-only in `Cargo.toml`, and check the other examples the same way.

## Done when

- [ ] The flaky test is named and fixed, or 100 loaded runs pass with every output saved.
- [ ] Plain `cargo test` builds and passes on the Mac and on Windows.

## Comments

- 2026-12-04: ticket written from the test records. Nothing built, nothing tested.
