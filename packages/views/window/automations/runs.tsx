"use client";

/** The last runs of an automation, each with the tasks it led to and what it left out. */

import { useId, useState } from "react";
import { automationOutcome, type AutomationOutcome } from "@multica/core/autopilots/watch";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { AutomationRun, AutomationRunTask } from "@multica/core/types";
import { Check, CircleAlert, CircleDot, ListOrdered, SkipForward, type IconComponent } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useAutomationTime } from "../../autopilots/components/automation-time";
import { runNowBlockedKey } from "../../autopilots/components/run-now-toast";
import { useMinuteNow } from "../../common/use-now";
import { useFactoryNames } from "../../factory/use-factory";
import { useT } from "../../i18n";
import { AppLink } from "../../navigation";
import { OUTCOME_TONE, useOutcomeWords, useProblemWords, useSeverityWords } from "./words";

const MARK: Partial<Record<AutomationOutcome["kind"], IconComponent>> = {
  tasks: CircleDot,
  updated: CircleDot,
  over: ListOrdered,
  failed: CircleAlert,
  skipped: SkipForward,
};

export function Runs({ runs, mode }: { runs: readonly AutomationRun[]; mode: string }) {
  const { t } = useT("automations");
  if (runs.length === 0) return <p className="text-label text-muted-foreground">{t(($) => $.runs.none)}</p>;
  return (
    <ul className="overflow-hidden rounded-card border bg-card py-1 shadow-surface">
      {runs.map((run) => (
        <Run key={run.id} run={run} mode={mode} />
      ))}
    </ul>
  );
}

function Run({ run, mode }: { run: AutomationRun; mode: string }) {
  const { t } = useT("automations");
  const { t: tAutopilots } = useT("autopilots");
  const time = useAutomationTime();
  const words = useOutcomeWords();
  const problem = useProblemWords();
  const severity = useSeverityWords();
  const outcome = automationOutcome(run, mode, useMinuteNow());
  const [open, setOpen] = useState(false);
  const listId = useId();
  const Mark = MARK[outcome.kind] ?? Check;
  const over = run.findings?.over_cap ?? [];
  const reason =
    outcome.kind === "skipped" && run.reason_code
      ? tAutopilots(($) => $.detail[runNowBlockedKey(run.reason_code ?? undefined)])
      : run.failure_reason;
  // A failure says that it failed first, and only then how.
  const text =
    outcome.kind === "failed" || outcome.kind === "skipped"
      ? [words(outcome), reason].filter(Boolean).join(" · ")
      : outcome.kind === "running"
        ? words(outcome)
        : run.headline || words(outcome);
  return (
    <li className="flex min-w-0 flex-col px-4 py-1.5">
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {outcome.kind === "running" ? (
          <Spinner aria-hidden className="size-3.5 shrink-0" />
        ) : (
          <Mark aria-hidden className={cn("size-3.5 shrink-0", OUTCOME_TONE[outcome.kind])} />
        )}
        <span dir="auto" title={text} className={cn("min-w-32 flex-1 truncate text-label", outcome.kind === "failed" && "text-destructive")}>
          {text}
        </span>
        {run.tasks.map((task) => (
          <TaskChip key={`${task.issue_id}-${task.outcome}`} task={task} />
        ))}
        {over.length > 0 && (
          <Button size="xs" variant="ghost" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
            {t(($) => $.runs.over, { count: over.length })}
          </Button>
        )}
        <time dateTime={run.triggered_at} className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {time(run.triggered_at)}
        </time>
      </div>
      {run.findings?.problem && (
        <p className="pl-6 text-caption text-warning">{problem(run.findings.problem)}</p>
      )}
      {open && over.length > 0 && (
        <ul id={listId} aria-label={t(($) => $.runs.over_title)} className="flex flex-col gap-0.5 py-1 pl-6">
          {over.map((finding, i) => (
            <li key={finding.key || i} className="flex min-w-0 gap-2 text-caption text-muted-foreground">
              <span className="shrink-0">{severity(finding.severity)}</span>
              <span dir="auto" className="min-w-0 truncate">
                {finding.title}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function TaskChip({ task }: { task: AutomationRunTask }) {
  const { t } = useT("automations");
  const paths = useWorkspacePaths();
  const names = useFactoryNames();
  const step = names.statusOf(task.status).name;
  const note = task.outcome === "added" ? t(($) => $.runs.added) : task.outcome === "escalated" ? t(($) => $.runs.escalated) : "";
  return (
    <AppLink
      href={paths.issueDetail(issueRouteRef({ id: task.issue_id, identifier: task.identifier || null }))}
      title={[task.title, note].filter(Boolean).join(" · ")}
      className="flex h-6 max-w-64 shrink-0 items-center rounded-md border bg-background px-2.5 text-caption font-medium outline-none transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="truncate">{[task.identifier, step].filter(Boolean).join(", ")}</span>
    </AppLink>
  );
}
