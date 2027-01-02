// The state of the Issues page, whichever frame draws it.

import { useMemo, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { Check } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { currentProjectId } from "@/stores/project-tabs";
import { useActiveGroup } from "@/stores/tab-store";
import { usePageParams } from "../shared/use-page-params";
import type { Done } from "./make-box";
import { TaskChip } from "./tracker-list";
import { groupRows, nextKey, PLACES, type Place } from "./tracker-model";
import { useTrackerStore } from "./tracker-store";
import { useTracker } from "./use-tracker";

export const ALL = "all";
const NONE: readonly string[] = [];

const isPlace = (value: string | null): value is Place => PLACES.some((place) => place === value);

/** What both Issues pages show: the rows at this address, what is read and what is chosen. */
export function useTrackerPage({ sources = false }: { /** One tracker at a time, when the address says so. */ sources?: boolean } = {}) {
  const { t } = useT("workbench");
  const wsId = useWorkspaceId();
  const tracker = useTracker();
  const [params, setParams] = usePageParams();
  const tabProject = currentProjectId(useActiveGroup());
  const place: Place = isPlace(params.get("view")) ? (params.get("view") as Place) : "take";
  // The page opens on the project the tabs are of.
  const projectId = params.get("project") ?? tabProject ?? ALL;
  const source = sources ? params.get("source") : null;
  const setParam = (name: string, value: string) => setParams({ ...Object.fromEntries(params), [name]: value });

  const { rows, projects, accounts } = tracker;
  const inProject = useMemo(
    () => rows.filter((row) => (projectId === ALL || row.projectId === projectId) && (!source || row.ticket.provider === source)),
    [rows, projectId, source],
  );
  const shown = useMemo(() => (place === "all" ? inProject : inProject.filter((row) => row.place === place)), [inProject, place]);
  const by = place === "others" ? "person" : "project";
  const groups = useMemo(() => groupRows(shown, by, projects.map(({ id }) => id)), [shown, by, projects]);

  const current = useTrackerStore((state) => state.current[wsId] ?? null);
  const checkedKeys = useTrackerStore((state) => state.checked[wsId] ?? NONE);
  const { read, check } = useTrackerStore.getState();
  const checked = useMemo(() => new Set(checkedKeys), [checkedKeys]);
  const ordered = groups.flatMap((group) => group.rows);
  const reading = shown.find(({ key }) => key === current) ?? null;
  // What is out of sight is not acted on.
  const chosen = ordered.filter(({ key }) => checked.has(key));

  const connected = Boolean(accounts?.linear || accounts?.github);
  // A number that may be wrong is not shown.
  const partial = !connected || Object.keys(tracker.problems.errors).length > 0 || tracker.tasksError !== null;
  const nextOf = (keys: readonly string[]) => nextKey(ordered, new Set(keys), reading?.key ?? keys.at(-1) ?? null);

  // Said in the page: a notification would hide the button that makes the next one.
  const [made, setMade] = useState<(Done & { after: string | null }) | null>(null);
  const madeNote =
    made && made.after === current && chosen.length === 0 ? (
      <span role="status" className="flex flex-wrap items-center gap-1.5 text-label text-success">
        <Check aria-hidden className="size-3.5" />
        {made.text}
        {made.tasks.map((task) => (
          <TaskChip key={task.id} task={task} wsId={wsId} />
        ))}
      </span>
    ) : null;

  const count = (of: Place) => (of === "all" ? inProject.length : inProject.filter((row) => row.place === of).length);
  const projectItems = [{ value: ALL, label: t(($) => $.tracker.all_projects) }, ...projects.map(({ id, title }) => ({ value: id, label: title }))];

  return {
    wsId,
    tracker,
    connected,
    partial,
    place,
    setPlace: (next: Place) => setParam("view", next),
    source: source ?? ALL,
    // Every tracker is no choice at all: nothing of it stays in the address.
    setSource: (next: string) => setParam("source", next === ALL ? "" : next),
    projectId,
    projectItems,
    setProject: (value: string) => setParam("project", value),
    count,
    by,
    groups,
    ordered,
    shown,
    reading,
    chosen,
    checked,
    madeNote,
    read: (key: string | null) => read(wsId, key),
    onCheck: (keys: readonly string[], on: boolean) =>
      check(wsId, on ? [...new Set([...checkedKeys, ...keys])] : checkedKeys.filter((key) => !keys.includes(key))),
    onBack: () => {
      read(wsId, null);
      check(wsId, NONE);
    },
    onClear: () => check(wsId, NONE),
    onDone: (keys: readonly string[], done: Done) => {
      setMade({ ...done, after: nextOf(keys) });
      check(wsId, checkedKeys.filter((key) => !keys.includes(key)));
      read(wsId, nextOf(keys));
    },
  } as const;
}
