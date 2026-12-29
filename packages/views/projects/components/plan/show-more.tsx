"use client";

import { useState, type ReactNode } from "react";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { useT } from "../../../i18n";

/** The first rows of a group, as many as the setting says, and the button that shows the others. */
export function useFirstRows<T>(rows: readonly T[]): { shown: readonly T[]; button: ReactNode } {
  const { t } = useT("plan");
  const first = usePlanStore((s) => s.settings.firstRows);
  const [all, setAll] = useState(false);
  const more = rows.length - first;
  if (more <= 0) return { shown: rows, button: null };
  return {
    shown: all ? rows : rows.slice(0, first),
    button: (
      <button
        type="button"
        aria-expanded={all}
        onClick={() => setAll(!all)}
        className="w-full border-t px-4 py-2 text-left text-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {all ? t(($) => $.you.less) : t(($) => $.you.more, { count: more })}
      </button>
    ),
  };
}
