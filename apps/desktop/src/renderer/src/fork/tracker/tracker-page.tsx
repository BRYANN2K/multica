// The open issues of Linear and GitHub: what is free, what the others are
// doing, and what is already a task here. One or several become a task.

import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { Check, CircleDot, RefreshCw, Settings } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { SegmentedToggle } from "@multica/views/common/segmented-toggle";
import { useT } from "@multica/views/i18n";
import { currentProjectId } from "@/stores/project-tabs";
import { useActiveGroup } from "@/stores/tab-store";
import { explain } from "../shared/known-errors";
import { Message } from "../shared/message";
import { openSettings } from "../shared/open-tab";
import { Picker } from "../shared/picker";
import { TicketCard } from "../tickets/ticket-card";
import { trackerName } from "../tickets/ticket-logo";
import { MakeBox, type Done } from "./make-box";
import { PullChips, TaskChip, TrackerList } from "./tracker-list";
import { groupRows, nextKey, PLACES, type Place, type TrackerRow } from "./tracker-model";
import { useTrackerStore } from "./tracker-store";
import { trackerTasksOptions, useTracker, type Tracker } from "./use-tracker";

const ALL = "all";
const NONE: readonly string[] = [];

const isPlace = (value: string | null): value is Place => PLACES.some((place) => place === value);

export function TrackerPage() {
  const { t } = useT("workbench");
  const wsId = useWorkspaceId();
  const tracker = useTracker();
  const [params, setParams] = useSearchParams();
  const tabProject = currentProjectId(useActiveGroup());
  const place: Place = isPlace(params.get("view")) ? (params.get("view") as Place) : "take";
  // The page opens on the project the tabs are of.
  const projectId = params.get("project") ?? tabProject ?? ALL;
  const setParam = (name: string, value: string) =>
    setParams((before) => new URLSearchParams({ ...Object.fromEntries(before), [name]: value }), { replace: true });

  const { rows, projects, loading, accounts } = tracker;
  const inProject = useMemo(() => (projectId === ALL ? rows : rows.filter((row) => row.projectId === projectId)), [rows, projectId]);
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <h1 className="shrink-0 text-body font-medium">{t(($) => $.tickets.title)}</h1>
        <div className="no-scrollbar min-w-0 overflow-x-auto">
          <SegmentedToggle
            value={place}
            onChange={(next) => setParam("view", next)}
            buttonClassName="h-6 px-2 text-caption whitespace-nowrap"
            options={PLACES.map((of) => [
              of,
              <span key={of}>
                {t(($) => $.tracker.place[of])} {loading || partial ? null : <span className="tabular-nums text-muted-foreground">{count(of)}</span>}
              </span>,
            ])}
          />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Picker
            label={t(($) => $.tracker.project)}
            text={projectItems.find(({ value }) => value === projectId)?.label ?? t(($) => $.tracker.all_projects)}
            placeholder={t(($) => $.tracker.find_project)}
            align="end"
            className="max-w-36"
            value={projectId}
            groups={[{ items: projectItems }]}
            onPick={(value) => setParam("project", value)}
          />
          <IconButton size="icon-xs" label={t(($) => $.common.refresh)} onClick={tracker.refresh}>
            <RefreshCw className={tracker.fetching ? "animate-spin motion-reduce:animate-none" : undefined} />
          </IconButton>
          <IconButton size="icon-xs" label={t(($) => $.tickets.settings)} onClick={() => openSettings("tickets")}>
            <Settings />
          </IconButton>
        </div>
      </header>
      <Problems tracker={tracker} />
      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-4 text-muted-foreground" />
        </div>
      ) : !connected ? (
        <Message
          icon={CircleDot}
          title={t(($) => $.tracker.not_connected)}
          action={
            <Button size="sm" variant="outline" onClick={() => openSettings("tickets")}>
              {t(($) => $.tickets.connect)}
            </Button>
          }
        >
          {t(($) => $.tracker.not_connected_hint)}
        </Message>
      ) : (
        <div className="@container/tracker flex min-h-0 flex-1">
          {shown.length === 0 ? (
            partial ? null : <Message icon={CircleDot} title={t(($) => $.tracker.empty[place])}>{madeNote}</Message>
          ) : (
            <>
              <TrackerList
                wsId={wsId}
                groups={groups}
                by={by}
                projects={projects}
                current={reading?.key ?? null}
                checked={checked}
                onRead={(key) => read(wsId, key)}
                onCheck={(keys, on) => check(wsId, on ? [...new Set([...checkedKeys, ...keys])] : checkedKeys.filter((key) => !keys.includes(key)))}
                className={cn((reading || chosen.length > 0) && "@max-[44rem]/tracker:hidden")}
              />
              <Pane
                key={reading?.key ?? ""}
                wsId={wsId}
                reading={reading}
                chosen={chosen}
                projects={projects}
                onBack={() => {
                  read(wsId, null);
                  check(wsId, NONE);
                }}
                onClear={() => check(wsId, NONE)}
                made={madeNote}
                onDone={(keys, done) => {
                  setMade({ ...done, after: nextOf(keys) });
                  check(wsId, checkedKeys.filter((key) => !keys.includes(key)));
                  read(wsId, nextOf(keys));
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Pane({
  wsId,
  reading,
  chosen,
  projects,
  onBack,
  onClear,
  onDone,
  made,
}: {
  wsId: string;
  reading: TrackerRow | null;
  chosen: readonly TrackerRow[];
  projects: Tracker["projects"];
  onBack: () => void;
  onClear: () => void;
  onDone: (keys: readonly string[], done: Done) => void;
  made: ReactNode;
}) {
  const { t } = useT("workbench");
  const [wanted, setWanted] = useState(false);
  const tasks = useQuery(trackerTasksOptions(wsId));
  const { categoryOf } = useIssueStatuses(wsId);
  const targets = chosen.length > 0 ? chosen : reading ? [reading] : [];
  // Reading what others do is not the start of a task.
  const open = targets.length > 0 && (chosen.length > 0 || wanted || reading?.place === "take");
  const addable = useMemo(
    () => (tasks.data ?? []).filter(({ status }) => ["unstarted", "started"].includes(categoryOf(status))),
    [tasks.data, categoryOf],
  );
  const box = open ? (
    <MakeBox
      key={targets.map(({ key }) => key).join(" ")}
      wsId={wsId}
      rows={targets}
      projects={projects}
      tasks={addable}
      onDone={onDone}
      onClear={chosen.length > 0 ? onClear : undefined}
    />
  ) : null;

  return (
    <aside
      aria-label={reading ? reading.ticket.id : t(($) => $.tracker.make)}
      className={cn(
        "relative min-h-0 w-full shrink-0 overflow-y-auto border-l bg-background @[44rem]/tracker:w-[min(26rem,45%)]",
        targets.length === 0 && "@max-[44rem]/tracker:hidden",
      )}
    >
      {reading ? (
        <TicketCard
          page
          ticket={reading.ticket}
          onBack={onBack}
          details={
            reading.tasks.length + reading.ticket.pulls.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 px-3 pb-2">
                {reading.tasks.map((task) => (
                  <TaskChip key={task.id} task={task} wsId={wsId} />
                ))}
                <PullChips row={reading} />
              </div>
            ) : null
          }
        >
          <div className="sticky bottom-0 z-10">
            {made ? <div className="flex border-t bg-card px-3 py-2">{made}</div> : null}
            {box ?? (
              <div className="border-t bg-card p-3">
                <Button size="sm" variant="outline" onClick={() => setWanted(true)}>
                  {reading.tasks.length > 0 ? t(($) => $.tracker.make_another) : t(($) => $.tracker.make)}
                </Button>
              </div>
            )}
          </div>
        </TicketCard>
      ) : (
        (box ?? <p className="p-4 text-label text-muted-foreground">{t(($) => $.tracker.pick)}</p>)
      )}
    </aside>
  );
}

function Problems({ tracker: { problems, accounts, tasksError } }: { tracker: Tracker }) {
  const { t } = useT("workbench");
  const lines = [
    ...(tasksError ? [`${t(($) => $.tracker.tasks_error)} ${explain(t, tasksError)}`] : []),
    ...(accounts?.linearError ? [`${trackerName("linear")} : ${explain(t, accounts.linearError)}`] : []),
    ...Object.entries(problems.errors).map(([provider, reason]) => `${trackerName(provider as "linear")} : ${explain(t, reason)}`),
    ...(problems.unread.length > 0 ? [t(($) => $.tracker.unread, { repos: problems.unread.join(", ") })] : []),
    ...(problems.cut.length > 0 ? [t(($) => $.tracker.cut, { sources: problems.cut.map((source) => source.slice(source.indexOf(":") + 1)).join(", ") })] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <div role="status" className="border-b bg-warning-soft px-4 py-1.5 text-caption text-warning">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
