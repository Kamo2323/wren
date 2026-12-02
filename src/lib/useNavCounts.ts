// The counts beside the sidebar's Meetings, History and Dictionary items (C2 mock-up). They are the
// lengths of the lists those pages show, refreshed when the page changes, when Wren comes to the front,
// when Rust reports new dictations or a meeting starting or ending, and after a change made in this
// window (DATA_CHANGED_EVENT from api.ts). Rust counts meetings and dictations (`nav_counts`) without
// sending the lists; the Dictionary count uses the page's own derivation, which merges learned entries.
import { useCallback, useEffect, useRef, useState } from "react";
import { DATA_CHANGED_EVENT, dictionaryList, onHistoryChanged, subscribe } from "./api";
import { navCounts, onMeetingEvent } from "./meetings";
import { whenActiveMeetingChanges } from "./activeMeeting";
import { dictionaryShown } from "./dictionary";
import { HISTORY_ALL } from "./history";

export interface NavCounts {
  meetings?: number;
  history?: number;
  dictionary?: number;
}

export function useNavCounts(page: string): NavCounts {
  const [counts, setCounts] = useState<NavCounts>({});
  const latest = useRef(0);

  const load = useCallback(() => {
    const id = ++latest.current;
    void Promise.all([
      navCounts().catch(() => null),
      dictionaryList().then(
        (d) => dictionaryShown(d).count,
        () => undefined,
      ),
    ]).then(([lists, dictionary]) => {
      if (id !== latest.current) return;
      // A failed read keeps the last count rather than blanking it.
      setCounts((prev) => ({
        meetings: lists?.meetings ?? prev.meetings,
        // History lists at most HISTORY_ALL dictations.
        history: lists ? Math.min(lists.history, HISTORY_ALL) : prev.history,
        dictionary: dictionary ?? prev.dictionary,
      }));
    });
  }, []);

  useEffect(load, [load, page]);

  useEffect(() => {
    const off = subscribe([onHistoryChanged(load), onMeetingEvent(whenActiveMeetingChanges(load))]);
    window.addEventListener("focus", load);
    window.addEventListener(DATA_CHANGED_EVENT, load);
    return () => {
      off();
      window.removeEventListener("focus", load);
      window.removeEventListener(DATA_CHANGED_EVENT, load);
    };
  }, [load]);

  return counts;
}
