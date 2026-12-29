// Making a task of the issues chosen, or of the one being read.

import { useId, useState } from "react";
import { isImeComposing } from "@multica/core/utils";
import type { Project } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Link2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Input } from "@multica/ui/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { useT } from "@multica/views/i18n";
import { useStatusLabel } from "@multica/views/issues/utils/status-label";
import { Picker } from "../shared/picker";
import { shortId, type LinkedTask, type TrackerRow } from "./tracker-model";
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
  onClear,
}: {
  wsId: string;
  rows: readonly TrackerRow[];
  projects: readonly Project[];
  /** Tasks these issues can be added to. */
  tasks: readonly LinkedTask[];
  onDone: (keys: readonly string[], done: Done) => void;
  /** Set when these were chosen one by one. */
  onClear?: () => void;
}) {
  const { t } = useT("workbench");
  const { getAgentName } = useActorName();
  const statusLabel = useStatusLabel(wsId);
  const takeId = useId();
  const tickets = rows.map(({ ticket }) => ticket);
  const several = tickets.length > 1;
  const usual = several
    ? `${tickets[0]!.title} (${tickets.map(shortId).join(", ")})`
    : (tickets[0]?.title ?? "");

  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [then, setThen] = useState(WAIT);
  const [take, setTake] = useState(false);
  const make = useMakeTasks();
  const link = useLinkToTask();
  const busy = make.isPending || link.isPending;

  const title = (typed ?? usual).trim();
  const projectId = (picked ?? rows[0]?.projectId ?? NO_PROJECT) || NO_PROJECT;
  const project = projects.find(({ id }) => id === projectId) ?? null;
  const steps = useFirstSteps(project);
  const startIn = then === START ? steps.next?.status : undefined;

  const run = (split: boolean) => {
    if (busy || !steps.ready || !title) return;
    make.mutate(
      {
        tasks: split ? tickets.map((ticket) => ({ title: ticket.title, tickets: [ticket] })) : [{ title, tickets }],
        projectId: project?.id ?? null,
        waits: steps.waits,
        startIn,
        take,
      },
      {
        onSuccess: ({ tasks: made }) =>
          onDone(rows.map(({ key }) => key), { text: t(($) => $.tracker.made, { count: made.length }), tasks: made }),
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
      ? [{ value: START, label: t(($) => $.tracker.start, { step: statusLabel(steps.next.status), agent: getAgentName(steps.next.agentId) }) }]
      : []),
  ];
  const trackers = [...new Set(tickets.map(({ provider }) => provider))];

  return (
    <form
      aria-label={t(($) => $.tracker.make)}
      className="flex flex-col gap-2 border-t bg-card p-3 text-label"
      onSubmit={(event) => {
        event.preventDefault();
        run(false);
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
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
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
      <label htmlFor={takeId} className="flex min-h-6 items-center gap-2">
        <Checkbox id={takeId} checked={take} onCheckedChange={setTake} />
        {t(($) => $.tracker.take_in[trackers.length > 1 ? "both" : trackers[0]!])}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !steps.ready || !title}>
          {make.isPending ? t(($) => $.tracker.making) : several ? t(($) => $.tracker.make_single) : t(($) => $.tracker.make)}
        </Button>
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
            <Button type="button" size="sm" variant="ghost" disabled={busy}>
              <Link2 />
              {t(($) => $.tracker.add_to)}
            </Button>
          }
          groups={[{ items: tasks.map((task) => ({ value: task.id, label: `${task.identifier} ${task.title}`, detail: statusLabel(task.status) })) }]}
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
      </div>
    </form>
  );
}
