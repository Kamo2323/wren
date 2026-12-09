# Contributing to Wren

Thanks for helping make Wren better. Wren is a local-first desktop dictation and meeting transcription app built with Tauri 2 (Rust + React/TypeScript) and a Python speech sidecar.

## Before you start

- Check existing issues and pull requests to avoid duplicate work.
- Read [`GLOSSARY.md`](GLOSSARY.md) for the exact product terms used across the UI and codebase.
- Check [`docs/adr/`](docs/adr/) for key architectural decisions (such as modifier-only shortcuts and hardware-tiered background runtime setup).
- Keep user privacy central: voice audio and transcription stay local by default, and optional cloud features must stay strictly opt-in.

## Setting up your environment

1. Install prerequisites:
   - Node.js 20+ and npm
   - Rust stable toolchain (edition 2024)
   - `uv` for the Python sidecar
   - Tauri 2 OS prerequisites (Visual Studio Build Tools + WebView2 on Windows; Xcode Command Line Tools on macOS)
2. Clone the repository and install frontend dependencies:

   ```bash
   git clone https://github.com/Kamo2323/wren.git
   cd wren
   npm install
   ```

3. Start Wren in development mode:

   ```bash
   npx tauri dev
   ```

   To test a fresh first-run profile without touching your own Wren settings or history, point `WREN_HOME` to a temporary directory before launching.

## Running checks before opening a PR

Run the checks that cover the area you changed (or all of them for cross-cutting changes):

```bash
# TypeScript and frontend bundle
npx tsc --noEmit
npm run build

# Node unit tests (includes C2 colour/contrast and token guards)
node scripts/unit-tests.mjs

# Headless browser UI and layout checks (requires `npm run build` first)
node scripts/check-pages.mjs

# Rust library tests and clippy
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --manifest-path src-tauri/Cargo.toml --lib

# Python sidecar tests
uv run --project sidecar pytest sidecar/tests
```

If you changed UI layout or styles, run `npm run shots` (and `npm run shots -- --windows` for Windows-specific layouts) and visually inspect the dark and light outputs at `1200x800` and `960x640`.

If you touched Windows NSIS installer files or updated the Tauri CLI, also run:

```bash
node scripts/nsis-template.mjs --check
```

## Pull request guidelines

- Keep PRs focused on one clear change or fix.
- Update or add tests alongside behavior changes.
- Keep UI styling inside the C2 design tokens in `src/styles/tokens.css` (do not hardcode raw hex or `rgba(...)` colors in stylesheets; `scripts/unit-tests.mjs` enforces this).
- Explain what you changed, how you tested it, and include screenshots for visible UI changes.
