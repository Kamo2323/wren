# 10: Stats

**What to build:** Stats in the C2 style, using Home's parts. It has totals (all time, this week, today), the 30-day daily
dot chart, the hour-of-day chart with the busiest hour, and the words-per-minute trend. Every chart uses
round dots or the C2 sparkline style. No old bar or line charts remain.

This is one of the seven parallel page tickets. Follow "Parallel page tickets" in `../spec.md`: edit only this
page's own files and stylesheet.

**Blocked by:** 02 (Split page styles), 04 (Window frame), 05 (Shared parts)

**Status:** ready-for-agent

- [ ] Every chart is built from the shared dot chart or sparkline.
- [ ] The figures match the fake data, and the busiest hour reads 3 pm.
- [ ] The empty state and reduced motion work.
- [ ] Both themes and both sizes, with screenshots from the screenshot tool attached under Comments.
- [ ] `npm run build` passes.
