"use client";

import { useCallback } from "react";
import { useClock } from "../../../projects/components/plan/plan-text";
import { useT } from "../../../i18n";
import { useNow } from "../chat-wakeups";

export { useClock };

/** `5 s`, `19 min`, `2 h 30`. */
export function useDurationText(): (ms: number) => string {
  const { t } = useT("chat");
  return useCallback(
    (ms) => {
      const seconds = Math.max(0, Math.round(ms / 1000));
      if (seconds < 60) return t(($) => $.run.seconds, { n: seconds });
      const minutes = Math.floor(seconds / 60);
      if (minutes < 60) return t(($) => $.run.minutes, { n: minutes });
      return t(($) => $.run.hours, { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, "0") });
    },
    [t],
  );
}

/** The time since a moment, going on by itself. */
export function useSince(at: number | undefined): string | null {
  const now = useNow(1000);
  const text = useDurationText();
  return at === undefined ? null : text(now - at);
}
