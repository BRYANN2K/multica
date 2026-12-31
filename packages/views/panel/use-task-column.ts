import { useCallback, useSyncExternalStore } from "react";
import { useColumnStore } from "@multica/core/panel";

/** At this width and below the column lies over the page instead of narrowing it. */
export const COLUMN_OVER_QUERY = "(max-width: 1024px)";

function watch(onChange: () => void): () => void {
  const media = window.matchMedia?.(COLUMN_OVER_QUERY);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

const narrow = () => window.matchMedia?.(COLUMN_OVER_QUERY).matches ?? false;

/** The task page's column: beside the page, or over a narrow one. */
export function useTaskColumn() {
  const over = useSyncExternalStore(watch, narrow, () => false);
  const visible = useColumnStore((state) => (over ? state.overOpen : state.open));
  const setVisible = useCallback(
    (next: boolean) => {
      const { setOpen, setOverOpen } = useColumnStore.getState();
      (over ? setOverOpen : setOpen)(next);
    },
    [over],
  );
  return { over, visible, setVisible };
}
