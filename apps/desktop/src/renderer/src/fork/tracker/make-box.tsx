// Making a task of the issues chosen, or of the one being read.

import { useId, useState, type ReactNode } from "react";
import { isImeComposing } from "@multica/core/utils";
import type { Project } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ChevronRight, Link2, MessagesSquare } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { Input } from "@multica/ui/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { useT } from "@multica/views/i18n";
import { StartingGlyph } from "@multica/views/factory";
import { usePipelineSteps, useStepLabel, useStepLabels } from "@multica/views/issues/utils/step-label";
import { Picker } from "../shared/picker";
import { trackerName } from "../tickets/ticket-logo";
import { shortId, type LinkedTask, type TrackerRow } from "./tracker-model";
import { useTrackerStore } from "./tracker-store";
import { useFirstSteps, useLinkToTask, useMakeTasks } from "./use-make-tasks";

const NO_PROJECT = "none";
const WAIT = "wait";
const START = "start";

/** What was just made, to say it and to open it. */
export interface Done {
  text: string;
  tasks: readonly LinkedTask[];
}

export function MakeBox({
  wsId,
  rows,
  projects,
  tasks,
  onDone,
  onOpen,
  onClear,
  studio = false,
  hint,
  children,
}: {
  wsId: string;
  rows: readonly TrackerRow[];
  projects: readonly Project[];
  /** Tasks these issues can be added to. */
  tasks: readonly LinkedTask[];
  onDone: (keys: readonly string[], done: Done) => void;
  /** Opens the task a discussion started in. */
  onOpen?: (task: LinkedTask) => void;
  /** Set when these were chosen one by one. */
  onClear?: () => void;
  /** A card of its own, where the studio a task starts in is chosen too. */
  studio?: boolean;
  /** What is known of the kind of work. */
  hint?: ReactNode;
  /** More to do with these issues, after the buttons. */
  children?: ReactNode;
}) {
  const { t } = useT("workbench");
  const { getAgentName } = useActorName();
  const taskStep = useStepLabels(wsId);
  const takeId = useId();
  const tickets = rows.map(({ ticket }) => ticket);
  const several = tickets.length > 1;
  const usual = several
    ? `${tickets[0]!.title} (${tickets.map(shortId).join(", ")})`
    : (tickets[0]?.title ?? "");

  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [then, setThen] = useState(WAIT);
  const take = useTrackerStore((state) => state.take);
  const setTake = useTrackerStore((state) => state.setTake);
  const make = useMakeTasks();
  const link = useLinkToTask();
  const busy = make.isPending || link.isPending;

  const title = (typed ?? usual).trim();
  const projectId = (picked ?? rows[0]?.projectId ?? NO_PROJECT) || NO_PROJECT;
  const project = projects.find(({ id }) => id === projectId) ?? null;
  const steps = useFirstSteps(project, studio ? place : undefined, several ? undefined : tickets[0]?.labels);
  const stepLabel = useStepLabel(wsId, steps.workflow);
  const studioLabel = useStepLabel(wsId, usePipelineSteps(wsId, project?.id));
  const startIn = then === START ? steps.next?.status : undefined;

  // One issue, in a pipeline: it is talked about where the work begins, and the form waits behind.
  const where = studio && onOpen && !several ? steps.studio : null;
  const begin = where ? steps.next : null;

  const run = (split: boolean, discuss = false) => {
    if (busy || !steps.ready || !title) return;
    make.mutate(
      {
        tasks: split ? tickets.map((ticket) => ({ title: ticket.title, tickets: [ticket] })) : [{ title, tickets }],
        projectId: project?.id ?? null,
        workflowId: steps.studio?.workflow.id,
        point: steps.point,
        waits: steps.waits,
        startIn: discuss ? begin?.status : startIn,
        take,
      },
      {
        onSuccess: ({ tasks: made }) => {
          onDone(rows.map(({ key }) => key), { text: t(($) => $.tracker.made, { count: made.length }), tasks: made });
          if (discuss && made[0]) onOpen?.(made[0]);
        },
      },
    );
  };

  const others = [...new Set(rows.filter(({ place }) => place === "others").map(({ ticket }) => ticket.assignee!.name))];
  const projectItems = [
    ...projects.map(({ id, title: name }) => ({ value: id, label: name })),
    { value: NO_PROJECT, label: t(($) => $.tracker.no_project) },
  ];
  const thenItems = [
    { value: WAIT, label: t(($) => $.tracker.keep) },
    ...(steps.next
      ? [{ value: START, label: t(($) => $.tracker.start, { step: stepLabel(steps.next.status), agent: getAgentName(steps.next.agentId) }) }]
      : []),
  ];
  const studioItems = steps.studios.map(({ key }) => ({ value: key, label: studioLabel(key) }));
  const trackers = [...new Set(tickets.map(({ provider }) => provider))];

  const fields = (
    <div className={cn("grid items-center gap-2", studio ? "grid-cols-[5.5rem_minmax(0,1fr)] @3xl/reading:grid-cols-[5.5rem_minmax(0,1fr)_5.5rem_minmax(0,1fr)]" : "grid-cols-[4.5rem_minmax(0,1fr)]")}>
      <label htmlFor={`${takeId}-title`} className="text-muted-foreground">
        {t(($) => $.tickets.name)}
      </label>
      <Input
        id={`${takeId}-title`}
        className="h-8 text-label md:text-label"
        value={typed ?? usual}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && isImeComposing(event)) event.preventDefault();
        }}
      />
      <span className="text-muted-foreground">{t(($) => $.tracker.project)}</span>
      <Select items={projectItems} value={projectId} onValueChange={(value) => value && setPicked(value)}>
        <SelectTrigger size="sm" className="w-full" aria-label={t(($) => $.tracker.project)}>
          <SelectValue>{projectItems.find(({ value }) => value === projectId)?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {projectItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {studio && studioItems.length > 0 ? (
        <>
          <span className="text-muted-foreground">{t(($) => $.tracker.start_in)}</span>
          <Select
            items={studioItems}
            value={steps.studio?.key ?? null}
            onValueChange={(value) => {
              if (!value) return;
              setPlace(value);
              // The next step is another one there, with another agent.
              setThen(WAIT);
            }}
          >
            <SelectTrigger size="sm" className="w-full" aria-label={t(($) => $.tracker.start_in)}>
              <SelectValue>{studioItems.find(({ value }) => value === steps.studio?.key)?.label}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {studioItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      ) : null}
      <span className="text-muted-foreground">{t(($) => $.tracker.then)}</span>
      <Select items={thenItems} value={startIn ? START : WAIT} onValueChange={(value) => value && setThen(value)}>
        <SelectTrigger size="sm" className="w-full" aria-label={t(($) => $.tracker.then)}>
          <SelectValue>{thenItems.find(({ value }) => value === (startIn ? START : WAIT))?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {thenItems.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const create = (
    <Button
      type={begin ? "button" : "submit"}
      size="sm"
      variant={begin ? "outline" : "default"}
      data-tracker-make={begin ? undefined : true}
      disabled={busy || !steps.ready || !title}
      onClick={begin ? () => run(false) : undefined}
    >
      {make.isPending ? t(($) => $.tracker.making) : several ? t(($) => $.tracker.make_single) : t(($) => $.tracker.make)}
    </Button>
  );

  return (
    <form
      aria-label={t(($) => $.tracker.make)}
      className={cn("flex flex-col text-label", studio ? "gap-3 rounded-card border border-brand/40 bg-brand/5 p-4" : "gap-2 border-t bg-card p-3")}
      onSubmit={(event) => {
        event.preventDefault();
        run(false, !!begin);
      }}
    >
      {several || onClear ? (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium" title={tickets.map(({ id }) => id).join(", ")}>
            {t(($) => $.tracker.chosen, { count: tickets.length })}
          </span>
          {onClear ? (
            <Button type="button" variant="ghost" size="xs" onClick={onClear}>
              {t(($) => $.tracker.clear)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {others.length > 0 ? <p className="text-warning">{t(($) => $.tracker.others_work, { names: others.join(", ") })}</p> : null}
      {steps.kind && tickets[0] ? (
        <div className="flex min-w-0 items-start gap-2">
          <StartingGlyph point={steps.kind.point} className="mt-0.75" />
          <p className="min-w-0 break-words">
            {t(($) => $.tracker.kind_is, { app: trackerName(tickets[0]!.provider) })}{" "}
            <strong dir="auto" className="font-semibold">{steps.kind.point.name}</strong>
            {". "}
            {t(($) => $.tracker.kind_starts, { studio: studioLabel(steps.kind!.studio.key) })}
            {steps.kind.point.help ? (
              <span dir="auto" className="block text-caption text-muted-foreground">
                {steps.kind.point.help}
              </span>
            ) : null}
          </p>
        </div>
      ) : (
        hint
      )}
      {where ? (
        <Collapsible>
          <CollapsibleTrigger className="group flex max-w-full items-center gap-1 rounded-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-data-panel-open:rotate-90" />
            <span className="truncate">{[project?.title, begin ? stepLabel(begin.status) : studioLabel(where.key)].filter(Boolean).join(" · ")}</span>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col items-start gap-3 pt-3">
            <div className="w-full">{fields}</div>
            {begin ? create : null}
          </CollapsibleContent>
        </Collapsible>
      ) : (
        fields
      )}
      <label htmlFor={takeId} className="flex min-h-6 items-center gap-2">
        {studio ? (
          <Switch id={takeId} checked={take} onCheckedChange={setTake} />
        ) : (
          <Checkbox id={takeId} checked={take} onCheckedChange={setTake} />
        )}
        {t(($) => $.tracker.take_in[trackers.length > 1 ? "both" : trackers[0]!])}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {begin && where ? (
          <Button type="submit" size="sm" data-tracker-make disabled={busy || !title}>
            <MessagesSquare />
            {t(($) => $.tracker.discuss_in, { studio: studioLabel(where.key) })}
          </Button>
        ) : null}
        {begin ? null : create}
        {several ? (
          <Button type="button" size="sm" variant="outline" disabled={busy || !steps.ready} onClick={() => run(true)}>
            {t(($) => $.tracker.make_each, { count: tickets.length })}
          </Button>
        ) : null}
        <Picker
          label={t(($) => $.tracker.add_to)}
          placeholder={t(($) => $.tracker.find_task)}
          align="end"
          trigger={
            <Button type="button" size="sm" variant={studio ? "outline" : "ghost"} disabled={busy}>
              <Link2 />
              {t(($) => $.tracker.add_to)}
            </Button>
          }
          groups={[{ items: tasks.map((task) => ({ value: task.id, label: `${task.identifier} ${task.title}`, detail: taskStep(task, task.status) })) }]}
          onPick={(id) => {
            const task = tasks.find((one) => one.id === id);
            if (task) link.mutate({ task, tickets }, {
                onSuccess: (failed) =>
                  onDone(rows.map(({ key }) => key), {
                    text: t(($) => $.tracker.linked, { count: tickets.length - failed.length }),
                    tasks: [task],
                  }),
              });
          }}
        />
        {children}
      </div>
    </form>
  );
}
