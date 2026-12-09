# Modifier-only dictation shortcuts (no key swallowing)

Status: accepted

Wren lets users configure their **Dictation shortcut** as any single modifier key (for example `Right Alt`, `Right Ctrl`, `Right Option`, `Right Command`, or `Fn`) or any two-modifier combination (defaulting to `Left Ctrl + Left Win` on Windows and `fn + Left Control` on macOS). Both platform listeners (`WH_KEYBOARD_LL` on Windows and `CGEventTap` on macOS) observe events without swallowing regular typing keys, and feed one shared pure state machine (`ChordMachine`).

**Considered options.**

- **Keep fixed shortcuts (`Left Ctrl + Left Win` and `fn + Control`).** Simple, zero hook changes, and already tested. Rejected because public users arrive with different keyboard layouts, laptops, and existing muscle memory from other dictation tools.
- **Allow arbitrary modifier + character shortcuts (for example `Alt + Space` or `Ctrl + D`).** Familiar from app launchers, but requires the global hook to suppress the character key across every foreground application. A hung callback, elevated window, or race condition can swallow real typing or leave keys stuck.

**Consequences.**

- Wren preserves its non-swallowing safety rule on both operating systems while covering single-key holds and two-modifier triggers.
- Users who want `Alt + Space` or a letter shortcut cannot bind one unless a future ADR introduces key suppression.
- Custom shortcuts are stored in `settings.json` and hot-reloaded by the running hook/tap without restarting Wren.
