# Glossary

Shared words for Wren's design. One name per thing.

## Redesign

- **Design direction**: one complete visual approach to Wren's main window (colours, type, layout,
  charts, motion), shown first as a Home page mock-up. Directions are lettered A, B, C, D.
- **Main design direction A**: the direction built from Maximilian's answers in the 2026-12-02
  grilling session. The other directions vary from it on purpose.
- **Direction C2**: direction C (Dither) with A's purple, A's dot style and A's starfield. Picked
  by Maximilian on 2026-12-02 as the base for the redesign.
- **Starfield**: the small patch of stars behind the logo at the top left of the sidebar.
- **Dither band**: the pixel-dithered gradient band across the top panel of the page.
- **Stats row**: the four stat tiles under the greeting (time saved, speed, day streak, busiest
  hour). Its versions are called stats row A, B, C, D. They are not the same thing as design directions.
- **Theme**: Dark or Light. Dark is the default. "System" follows the OS.
- **Theme switch**: the small Dark / Light control always on screen in the main window.
- **Panel**: a rounded, bordered container on a page. Everything on a page sits in a panel.
- **Stat tile**: a panel (or part of one) that shows one big number with a label and a short
  context line, for example "141 wpm, 2.7× typing speed".
- **Dot chart**: a chart drawn from a grid of dots instead of solid bars or lines.
- **Load-in**: the short animation when the main window first opens after Wren starts: panels
  fade up in sequence, numbers count up, dots fill.
- **Accent**: the single colour used for emphasis. Everything else is black, white or grey.

## Speech models

- **Speech model**: a local model that turns spoken audio into text. Wren offers Cohere Transcribe 2
  Nano as the default, alongside Parakeet TDT v2 and Whisper Large v3 Turbo. _Avoid_: voice model,
  ASR engine, STT engine.
- **Backup model**: the smaller local **Speech model** Wren falls back to when no supported graphics
  hardware is available. _Avoid_: CPU fallback, fallback engine.
- **Model picker**: the control in Settings where the user chooses the active **Speech model**,
  downloads models not yet on disk, and removes unused ones. _Avoid_: engine selector, voice
  switcher.
- **Transcript mode**: whether a **Speech model** writes every word as spoken (`verbatim`, used for
  meetings) or drops fillers, repeats, and false starts (`clean`, used for dictation). _Avoid_:
  clean-up mode, rewrite mode.
- **Speculative tail**: a non-destructive background transcription of an unfinished dictation run
  during a brief pause before key release, reused verbatim if no new speech arrives. _Avoid_:
  partial split, phrase cut.
- **Dictionary biasing**: nudging the **Speech model** toward words in the user's Dictionary during
  decoding and post-correction. _Avoid_: hotwords, prompt stuffing.

## Public release and setup

- **Welcome guide**: the full-window first-run flow that sets up name, **Dictation shortcut**,
  permissions, microphone, and local speech before opening Home. _Avoid_: wizard, first-run modal.
- **Dictation shortcut**: the user-configurable single modifier or two-modifier trigger that starts
  hold-to-dictate and double-tap hands-free recording. _Avoid_: hotkey, keybind, chord.
- **Runtime tier**: which speech runtime Wren downloads for the machine (`Apple Silicon`,
  `Windows GPU`, or `Windows CPU`). _Avoid_: install flavour, fallback bundle.
- **Meeting audio source**: where Wren captures the other side of a call (`Teams` isolated when
  Teams is active, or `All system audio` otherwise). _Avoid_: loopback target, tap mode.
