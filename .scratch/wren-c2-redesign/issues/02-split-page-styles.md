# 02: Split page styles into one file per page

**What to build:** Prep work for the parallel page tickets. Today most page styles share one large stylesheet,
so seven builders working at once would edit the same file. After this ticket, each page (Home, Meetings
and the open-meeting view, History, Dictionary, Stats, Settings, Setup) owns its own stylesheet. Styles used
by more than one page stay with the shared styles. The look doesn't change at all.

**Blocked by:** 01 (Screenshot tool)

**Status:** ready-for-agent

- [ ] Each page has its own stylesheet, and no page's styles live in another page's file.
- [ ] The screenshot tool's output is pixel-identical before and after the split, on every page in both themes.
- [ ] `npm run build` passes.
