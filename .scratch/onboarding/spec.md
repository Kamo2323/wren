# Onboarding: a first-run flow that gets a new user to their first dictation

**Status:** needs-triage (parked. A spec to grill with Maximilian before any tickets are cut. Don't build before that.)

## The problem

A new user who installs Wren on a random Mac or PC gets "Good evening", with no name. The name lives in Settings, under
Meeting notes, and nothing points them there. Wren's first run today is the speech Setup page only: App.tsx opens it once
when the engine needs setting up, it downloads the engine and model, and it ends with a "Check it works" box. Everything
else a new user needs is spread over Settings, banners and defaults:

- their name (Home's greeting, their own lines in meetings, the notes)
- the microphone, and whether Wren hears them
- on the Mac: Accessibility and Microphone permission, today a banner on every page until granted
- the hotkey (Ctrl + Win on Windows, fn + Control on the Mac) and hands-free (double-tap)
- other dictation apps that use the same keys (Willow, Glaido), today a banner
- meetings: Teams, System Audio Recording on the Mac, and the Claude key for Enhanced notes
- start with Windows / at login, theme, starfield

## Proposal, to grill

A short flow shown once, on the first launch of a new install. Existing users never see it. Each step can be skipped,
and the flow can be run again from Settings.

1. **Welcome.** What Wren is, in one line, and that speech stays on this computer.
2. **Your name.** "What should Wren call you?" Saved to the same setting as today, so Home and meetings use it.
3. **Speech setup.** Today's Setup page as a step: download, progress, resume.
4. **Permissions** (Mac only). Accessibility and Microphone with plain reasons, live status, and Fix permissions.
5. **Microphone.** Pick one, see the level meter turn amber when they speak too loudly.
6. **Try it.** Hold the keys, say a sentence into a box. Then try hands-free.
7. **Other apps.** Only if Willow or Glaido is running: what to do about them.
8. **Meetings, optional.** What meeting notes do, System Audio on the Mac, and the Claude key with what it costs.
9. **Done.** Start with Windows / at login, then Home.

## Open questions for Maximilian

- Which steps are in, and which order? Is the Claude key in onboarding or left to Settings?
- Full-window steps, or a panel over Home?
- Does someone who updates from an older Wren see it once, or only new installs?
- Does it run again from Settings, and is each step a separate entry there?
- Wording and look: C2, with Home as the reference.

## Where to look

- `src/pages/Setup.tsx`, `src/App.tsx` (first-run routing, banners), `src-tauri/src/runtime_setup/`.
- `src/pages/Settings.tsx` (name field, microphone test, permissions), `src/components/Banner.tsx`, `src/components/FixPermissions.tsx`.
- `src-tauri/src/settings.rs` (a "seen onboarding" flag would go here, with a default for old settings files).
- `docs/design/redesign/DECISIONS.md` and `docs/design/SPEC.md` section 11 for the look.

## Comments

- 2026-12-04: spec written from Maximilian's request ("a full onboarding process") and from reading the code. Nothing built.
