"use client";

/**
 * The automations of the workspace: on the left each one with what its last run
 * came to, in the centre the one chosen. The desktop frame mounts it; the
 * routes of the other frame keep the pages they had.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { automationOutcome, automationWatchListOptions, DRAFT_PAUSE_REASON } from "@multica/core/autopilots/watch";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Autopilot, AutomationAppEvent, AutomationRun } from "@multica/core/types";
import { Plus, Repeat } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { AutopilotLimitBanner, useAutopilotLimit } from "../../billing/autopilot-limit";
import { ActorAvatar } from "../../common/actor-avatar";
import { useMinuteNow } from "../../common/use-now";
import { useT } from "../../i18n";
import { AutomationDetail, type AutomationModelSlot } from "./automation-detail";
import { NewAutomationDialog } from "./new-automation-dialog";
import { useWhenWords } from "./when";
import { OUTCOME_TONE, useOutcomeWords } from "./words";

export interface AutomationsPageProps {
  /** The project on screen: its automations and those of no project. All of them without one. */
  projectId?: string | null;
  /** The automation shown; the page keeps its own choice when left out. */
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** Where the model of an automation's own run is chosen. Left out, the agent's is shown. */
  renderModel?: AutomationModelSlot;
}

export function AutomationsPage({ projectId, selectedId, onSelect, renderModel }: AutomationsPageProps) {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const list = useQuery(autopilotListOptions(wsId));
  const watch = useQuery(automationWatchListOptions(wsId));
  const limit = useAutopilotLimit(wsId);
  const [own, setOwn] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const shown = (list.data ?? []).filter(
    (a) => a.status !== "archived" && (!projectId || !a.project_id || a.project_id === projectId),
  );
  // What runs comes first; the order inside each part is the server's.
  const rows = [...shown.filter((a) => a.status === "active"), ...shown.filter((a) => a.status !== "active")];
  const active = rows.filter((a) => a.status === "active").length;
  const wanted = selectedId === undefined ? own : selectedId;
  const selected = rows.find((a) => a.id === wanted) ?? rows[0];
  const select = (id: string | null) => {
    setOwn(id);
    onSelect?.(id);
  };
  const watched = new Map((watch.data?.items ?? []).map((item) => [item.autopilot_id, item]));

  return (
    <div className="@container/automations flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-11.5 shrink-0 items-center gap-2 border-b px-4 pr-3">
        <h1 className="text-body font-semibold">{t(($) => $.title)}</h1>
        {list.isSuccess && (
          <span className="text-body text-muted-foreground tabular-nums">{t(($) => $.active, { count: active })}</span>
        )}
        <Button size="sm" className="ml-auto" onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          {t(($) => $.new.title)}
        </Button>
      </header>
      {rows.length > 0 && <AutopilotLimitBanner wsId={wsId} limit={limit} />}
      {list.isError && !list.data ? (
        <State text={t(($) => $.load_failed)} action={t(($) => $.retry)} onAction={() => void list.refetch()} alert />
      ) : list.isPending ? (
        <div aria-busy className="flex flex-col gap-2 p-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-13 w-72 rounded-card" />
          ))}
        </div>
      ) : !selected ? (
        <State text={t(($) => $.empty)} action={t(($) => $.new.title)} onAction={() => setCreating(true)} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <ul
            aria-label={t(($) => $.title)}
            className="flex w-60 shrink-0 flex-col overflow-y-auto border-r p-2 @min-[960px]/automations:w-72.5 @min-[1280px]/automations:w-87"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              const buttons = [...event.currentTarget.querySelectorAll("button")];
              const next = buttons[buttons.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1)];
              if (!next) return;
              event.preventDefault();
              next.focus();
            }}
          >
            {rows.map((autopilot) => (
              <Row
                key={autopilot.id}
                autopilot={autopilot}
                run={watched.get(autopilot.id)?.last_run ?? null}
                events={watched.get(autopilot.id)?.events}
                known={watch.data?.supported === true}
                current={autopilot.id === selected.id}
                onSelect={() => select(autopilot.id)}
              />
            ))}
          </ul>
          <AutomationDetail
            key={selected.id}
            autopilot={selected}
            resumeAt={limit.resumeAt}
            renderModel={renderModel}
            onDeleted={() => select(null)}
          />
        </div>
      )}
      {creating && (
        <NewAutomationDialog projectId={projectId ?? null} onClose={() => setCreating(false)} onCreated={select} />
      )}
    </div>
  );
}

function State({ text, action, onAction, alert }: { text: string; action: string; onAction: () => void; alert?: boolean }) {
  return (
    <div role={alert ? "alert" : undefined} className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <Repeat aria-hidden className="size-5 text-muted-foreground" />
      <p className="max-w-100 text-label text-muted-foreground">{text}</p>
      <Button size="sm" variant="outline" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

function Row({
  autopilot,
  run,
  events,
  known,
  current,
  onSelect,
}: {
  autopilot: Autopilot;
  run: AutomationRun | null;
  events?: AutomationAppEvent[];
  /** The server says what each run came to; an older one only gives its status. */
  known: boolean;
  current: boolean;
  onSelect: () => void;
}) {
  const { t } = useT("automations");
  const when = useWhenWords();
  const words = useOutcomeWords();
  const now = useMinuteNow();
  const outcome = known
    ? automationOutcome(run, autopilot.execution_mode, now)
    : automationOutcome(
        autopilot.last_run_status
          ? ({ status: autopilot.last_run_status, tasks: [], findings: null, draft: false } as never)
          : null,
        "",
        now,
      );
  const on = autopilot.status === "active";
  return (
    <li>
      <button
        type="button"
        aria-current={current || undefined}
        onClick={onSelect}
        className={cn(
          "flex w-full min-h-13.5 items-center gap-3 rounded-card px-3 py-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          current && "bg-muted hover:bg-muted",
          !on && "opacity-55",
        )}
      >
        <ActorAvatar actorType={autopilot.assignee_type} actorId={autopilot.assignee_id} size="md" profileLink={false} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-label font-medium">{autopilot.title}</span>
          <span className="truncate text-caption text-muted-foreground">{when(autopilot, events)}</span>
        </span>
        <span className={cn("shrink-0 text-caption tabular-nums", on ? OUTCOME_TONE[outcome.kind] : "text-muted-foreground")}>
          {on
            ? words(outcome)
            : autopilot.pause_reason === DRAFT_PAUSE_REASON
              ? t(($) => $.draft.label)
              : t(($) => $.paused)}
        </span>
      </button>
    </li>
  );
}
