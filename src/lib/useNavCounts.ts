// The counts beside the sidebar's Meetings, History and Dictionary items (C2 mock-up). They are the
// lengths of the lists those pages show, refreshed when the page changes, when Wren comes to the front,
// when Rust reports new dictations or a meeting starting or ending, and after a change made in this
// window (DATA_CHANGED_EVENT from api.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { DATA_CHANGED_EVENT, dictionaryList, historyRecent, onHistoryChanged, subscribe } from "./api";
import { meetingList, onMeetingEvent } from "./meetings";

/** History's own "everything" request (pages/History.tsx), so the count is the number History lists. */
const HISTORY_ALL = 5000;

export interface NavCounts {
  meetings?: number;
  history?: number;
  dictionary?: number;
}

const lengthOf = <T,>(p: Promise<T[]>): Promise<number | undefined> => p.then((r) => r.length).catch(() => undefined);

export function useNavCounts(page: string): NavCounts {
  const [counts, setCounts] = useState<NavCounts>({});
  const latest = useRef(0);

  const load = useCallback(() => {
    const id = ++latest.current;
    void Promise.all([lengthOf(meetingList()), lengthOf(historyRecent(HISTORY_ALL)), lengthOf(dictionaryList())]).then(
      ([meetings, history, dictionary]) => {
        if (id !== latest.current) return;
        // A failed read keeps the last count rather than blanking it.
        setCounts((prev) => ({
          meetings: meetings ?? prev.meetings,
          history: history ?? prev.history,
          dictionary: dictionary ?? prev.dictionary,
        }));
      },
    );
  }, []);

  useEffect(load, [load, page]);

  useEffect(() => {
    // Meeting status ticks every second while recording: reload only when a meeting starts or ends.
    let activeId: string | null = null;
    const off = subscribe([
      onHistoryChanged(load),
      onMeetingEvent((e) => {
        if (e.kind !== "status") return;
        const id = e.active?.id ?? null;
        if (id !== activeId) load();
        activeId = id;
      }),
    ]);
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
