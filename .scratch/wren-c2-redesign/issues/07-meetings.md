# 07: Meetings and the open-meeting view

**What to build:** The Meetings list and the open-meeting view in the C2 style. Claude designs both from SPEC §11 and Home's
shared parts. The view covers the header (title, date, duration, people, Delete), the Notes, Transcript and
Enhanced tabs (including the Short / Medium / Long choice), export, and the quit confirm. Meetings is used
most on the Mac, so readability of long notes and transcripts comes first.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** ready-for-agent

- [ ] Every existing behaviour still works: recording state, Pause or Stop, note editing, transcript speakers, Enhanced lengths, export to PDF, email and copy, Delete, and the quit confirm.
- [ ] Long notes and long transcripts read well at 960×640 in both themes.
- [ ] Empty, loading and error states are designed, not left as plain text.
- [ ] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [ ] `npm run build` passes.
