import { useT } from "@multica/views/i18n";
import { useTracker } from "./use-tracker";

/** How many issues nobody works on yet. Nothing is said of what could not all be read. */
export function useFreeCount(): number | undefined {
  const { rows, loading, tasksError, problems } = useTracker({ quiet: true });
  const count = rows.filter(({ place }) => place === "take").length;
  const partial = problems.unread.length + problems.cut.length + Object.keys(problems.errors).length > 0;
  return loading || tasksError || partial || count === 0 ? undefined : count;
}

export function FreeCount() {
  const { t } = useT("workbench");
  const count = useFreeCount();
  if (count === undefined) return null;
  return (
    <span title={t(($) => $.tracker.free, { count })} className="shrink-0 text-micro tabular-nums text-muted-foreground">
      {count}
    </span>
  );
}
