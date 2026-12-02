# 11: Settings

**What to build:** Settings in the C2 style. It keeps every current section: microphone with a live level test, dictation
(typing speed, sounds, start with Windows or Mac login), learning from corrections, the AI clean-up,
the speech engine, history, updates, theme and app version. Leave a clear Appearance section where
ticket 14 adds the Starfield switch.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** ready-for-agent

- [ ] Every setting still saves and loads. Show a before and after of the settings file for one change.
- [ ] The Mac-only permission rows and the Windows-only rows appear on the right OS.
- [ ] The Appearance section exists with the theme choice.
- [ ] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [ ] `npm run build` passes.
