// A number that counts up from 0 during the load-in (src/lib/loadIn.ts), as the C2 mock-up's stats and
// totals do, and simply shows its value at any other time. Put it where the number's text goes; the digits are
// tabular (the app sets tabular numbers), so the count doesn't jitter. It re-renders only when its text changes.
import { useSyncExternalStore } from "react";
import { countProgress, loadInElapsed, subscribeLoadIn } from "../lib/loadIn";

export interface CountUpProps {
  /** The value it ends on. */
  to: number;
  /** Text for a count, e.g. formatNumber for "23,820". At `to` it must read as the number does without the load-in. */
  format?: (n: number) => string;
}

export function CountUp({ to, format = String }: CountUpProps) {
  const text = useSyncExternalStore(
    subscribeLoadIn,
    () => {
      const p = countProgress(loadInElapsed());
      return format(p >= 1 ? to : Math.round(to * p));
    },
    () => format(to),
  );
  return <>{text}</>;
}
