"use client";

/**
 * The road of a task the automation opens: the studio and lane it is born in,
 * the steps it goes through, who holds each, and where a person must act. All
 * of it is read from the workflow by the server, before anyone switches the
 * automation on.
 */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { automationRoadOptions, useSetFindingPolicy, useSetUnattendedMerge } from "@multica/core/autopilots/watch";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import type { Autopilot, AutomationRoad, AutomationRoadStep } from "@multica/core/types";
import { ChevronDown, ChevronRight, CircleAlert, CircleUser } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { laneLetters } from "../../factory/model";
import { usePipelineSteps, useStepLabel } from "../../issues/utils/step-label";
import { useFactoryNames } from "../../factory/use-factory";
import { useLocale, useT } from "../../i18n";
import { StepMark } from "../task-frame/step-mark";
import { Section } from "./section";
import { useProblemWords, useSaveFailed } from "./words";

interface Choice {
  studio: string;
  lane: string;
}

export function Road({ autopilot, canWrite }: { autopilot: Autopilot; canWrite: boolean }) {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data;
  const save = useSetFindingPolicy(autopilot.id);
  const failed = useSaveFailed();
  // A choice the server would refuse is shown, and not saved.
  const [tried, setTried] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = useQuery(automationRoadOptions(wsId, autopilot.id));
  const trial = useQuery({
    ...automationRoadOptions(wsId, autopilot.id, tried ?? {}),
    enabled: !!tried,
  });
  const road = tried ? (trial.data ?? saved.data) : saved.data;

  const names = useFactoryNames(workflows?.find((w) => w.id === road?.workflow_id));
  const studioSteps = usePipelineSteps(wsId, road?.project_id);
  const studioLabel = useStepLabel(wsId, studioSteps);

  const choose = async (choice: Choice) => {
    setBusy(true);
    try {
      const next = await qc.fetchQuery({ ...automationRoadOptions(wsId, autopilot.id, choice), staleTime: 0 });
      setTried(choice);
      if (next.problem) return;
      await save.mutateAsync({ studio_workflow_id: choice.studio, lane_key: choice.lane });
      setTried(null);
    } catch (error) {
      setTried(null);
      failed(error);
    } finally {
      setBusy(false);
    }
  };

  if (!road) {
    return (
      <Section title={t(($) => $.road.title)}>
        {saved.isError ? (
          <p role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
            {t(($) => $.load_failed)}
            <Button size="xs" variant="outline" onClick={() => void saved.refetch()}>
              {t(($) => $.retry)}
            </Button>
          </p>
        ) : (
          <Skeleton className="h-24 w-full rounded-card" />
        )}
      </Section>
    );
  }

  const studioName = (id: string) => {
    const studio = road.studios.find((s) => s.workflow_id === id);
    return studio ? studioLabel(studio.status_key) : undefined;
  };
  const workflowName = workflows?.find((w) => w.id === road.workflow_id)?.name;
  const place = studioName(road.studio_workflow_id) ?? workflowName;
  // Only a task born from a finding takes a chosen road: the others are born as they always were.
  const choosable = canWrite && autopilot.execution_mode === "findings";

  return (
    <Section
      title={t(($) => $.road.title)}
      note={
        choosable && road.studios.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              render={
                <button
                  type="button"
                  className="flex items-center gap-1 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
                />
              }
            >
              {place ? t(($) => $.road.in, { place }) : t(($) => $.road.choose_studio)}
              <ChevronDown aria-hidden className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto min-w-44">
              <DropdownMenuRadioGroup
                value={road.studio_workflow_id}
                onValueChange={(studio) => void choose({ studio, lane: "" })}
              >
                {!road.proposes && <DropdownMenuRadioItem value="">{t(($) => $.road.project_workflow)}</DropdownMenuRadioItem>}
                {road.studios.map((studio) => (
                  <DropdownMenuRadioItem key={studio.workflow_id} value={studio.workflow_id}>
                    {studioLabel(studio.status_key)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : place ? (
          t(($) => $.road.in, { place })
        ) : undefined
      }
    >
      {road.lanes.length > 1 && (
        <div role="group" aria-label={t(($) => $.road.lanes)} className="flex flex-wrap gap-2">
          <Lanes
            road={road}
            disabled={!choosable || busy}
            onPick={(lane) => void choose({ studio: road.studio_workflow_id, lane })}
          />
        </div>
      )}
      {road.steps.length > 0 ? (
        <Steps steps={road.steps} names={names} />
      ) : (
        <p className="text-label text-muted-foreground">{t(($) => $.road.no_workflow)}</p>
      )}
      <Verdict
        road={road}
        names={names}
        onAllowed={tried ? () => void choose(tried) : undefined}
        onCancel={tried ? () => setTried(null) : undefined}
      />
    </Section>
  );
}

function Lanes({ road, disabled, onPick }: { road: AutomationRoad; disabled: boolean; onPick: (key: string) => void }) {
  const letters = laneLetters(road.lanes);
  return road.lanes.map((lane) => {
    const on = lane.key === road.lane_key;
    return (
      <button
        key={lane.key}
        type="button"
        aria-pressed={on}
        disabled={disabled}
        title={lane.note || lane.rule || undefined}
        onClick={() => !on && onPick(lane.key)}
        className={cn(
          "flex h-7.5 max-w-full items-center gap-2 rounded-md border bg-card pr-2.5 pl-1.25 text-caption font-medium outline-none transition-colors enabled:hover:bg-muted focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
          on && "border-brand bg-brand/10 enabled:hover:bg-brand/15",
        )}
      >
        <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-muted font-mono text-micro font-semibold">
          {letters[lane.key]}
        </span>
        <span dir="auto" className="truncate">
          {lane.name}
        </span>
      </button>
    );
  });
}

type Names = ReturnType<typeof useFactoryNames>;

function holderName(step: AutomationRoadStep, names: Names): string {
  const { holder_type: type, holder_id: id } = step;
  return id && (type === "agent" || type === "squad" || type === "member") ? names.actorOf(type, id).name : "";
}

function Steps({ steps, names }: { steps: readonly AutomationRoadStep[]; names: Names }) {
  const { t } = useT("automations");
  return (
    <ol aria-label={t(($) => $.road.steps)} className="flex flex-wrap items-center gap-x-1 gap-y-2">
      {steps.map((step, i) => {
        const status = names.statusOf(step.status_key);
        const holder = holderName(step, names);
        const said = step.person
          ? t(($) => $.road.person_step, { name: holder })
          : holder && t(($) => $.road.held_by, { name: holder });
        return (
          <li key={step.status_key} className="flex min-w-0 items-center gap-1">
            <span
              title={said || undefined}
              data-person={step.person || undefined}
              className={cn(
                "flex h-7.5 min-w-0 items-center gap-1.5 rounded-md border bg-card pr-2.75 pl-1.75 text-caption font-medium",
                step.person && "border-warning/60 bg-warning/15 text-warning",
              )}
            >
              {!step.person && holder ? (
                <ActorAvatar actorType={step.holder_type} actorId={step.holder_id!} size="xs" profileLink={false} />
              ) : (
                <StepMark statusKey={step.status_key} category={status.category} icon={status.icon} className="size-3.5 shrink-0" />
              )}
              <span dir="auto" className="truncate">
                {status.name}
              </span>
              {said && <span className="sr-only">, {said}</span>}
            </span>
            {i < steps.length - 1 && <ChevronRight aria-hidden className="mx-0.5 size-3.5 shrink-0 text-muted-foreground" />}
          </li>
        );
      })}
    </ol>
  );
}

/** Where a person acts, in words, or why the road is refused and who may allow it. */
function Verdict({
  road,
  names,
  onAllowed,
  onCancel,
}: {
  road: AutomationRoad;
  names: Names;
  /** Set while a refused choice is on trial. */
  onAllowed?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useT("automations");
  const locale = useLocale();
  const me = useAuthStore((s) => s.user?.id);
  const problemWords = useProblemWords();
  const allow = useSetUnattendedMerge(road.project_id ?? "");
  const failed = useSaveFailed();
  const people = road.steps.filter((step) => step.person);
  const nobody = people.length === 0;
  const lane = road.lanes.find((l) => l.key === road.lane_key);

  if (road.problem) {
    return (
      <div role="alert" className="flex flex-col gap-2 rounded-card border border-warning/50 bg-warning/10 px-4 py-3">
        <p className="flex items-start gap-2 text-label">
          <CircleAlert aria-hidden className="mt-0.25 size-4 shrink-0 text-warning" />
          <span>{problemWords(road.problem)}</span>
        </p>
        {(onCancel || (road.problem === "no_person" && road.can_allow)) && (
          <div className="flex flex-wrap gap-2 pl-6">
            {road.problem === "no_person" && road.can_allow && (
              <Button
                size="sm"
                variant="outline"
                disabled={allow.isPending}
                onClick={() => void allow.mutateAsync(true).then(onAllowed, failed)}
              >
                {t(($) => $.road.allow)}
              </Button>
            )}
            {onCancel && (
              <Button size="sm" variant="ghost" onClick={onCancel}>
                {t(($) => $.road.keep)}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }
  if (road.steps.length === 0) return null;

  const steps = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    people.map((step) => names.statusOf(step.status_key).name),
  );
  const holders = [...new Set(people.map((step) => step.holder_id))];
  const head = nobody
    ? t(($) => $.road.nobody)
    : holders.length > 1
      ? t(($) => $.road.people_at, { steps })
      : holders[0] === me
        ? t(($) => $.road.you_at, { steps })
        : t(($) => $.road.one_at, { name: holderName(people[0]!, names), steps });
  return (
    <div className="flex flex-col gap-2 rounded-card border border-brand/45 bg-brand/5 px-4 py-3">
      <p className="flex items-start gap-2 text-label">
        <CircleUser aria-hidden className="mt-0.25 size-4 shrink-0" />
        <span>
          <strong className="font-semibold">{head}</strong>{" "}
          {nobody
            ? road.merges_code
              ? t(($) => $.road.allowed)
              : t(($) => $.road.nobody_rest)
            : t(($) => $.road.rest)}
        </span>
      </p>
      {(lane?.note || lane?.rule) && (
        <p dir="auto" className="text-caption text-muted-foreground">
          {lane.note || lane.rule}
        </p>
      )}
      {nobody && road.merges_code && road.unattended_merge_allowed && road.can_allow && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={allow.isPending}
          onClick={() => void allow.mutateAsync(false).catch(failed)}
        >
          {t(($) => $.road.disallow)}
        </Button>
      )}
    </div>
  );
}
