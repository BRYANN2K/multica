"use client";

// Merging one pull request from the app, under the rule of the train: nothing
// holds it and the plan the train prepared refuses nothing. Else it says why.

import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { gatheringBranch } from "@multica/core/delivery/roads";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectResourcesOptions } from "@multica/core/projects";
import { isTrainLive, trainCandidates, type TrainApi, type TrainCandidate, type TrainPlan } from "@multica/core/projects/train";
import { useT } from "../i18n";
import { useListText } from "../projects/components/plan/plan-text";
import { Refusal, RUNS_KEY, useHolds, useReasonText, useTrainRuns } from "../projects/components/plan/train";
import type { Plan } from "../projects/components/plan/use-plan";

export interface TrainMerge {
  /** The train takes this pull request: a merge can be offered. */
  offered: boolean;
  ready: boolean;
  busy: boolean;
  /** Holding the button is asked for, by the person's setting. */
  hold: boolean;
  /** What a ready merge does, or why it cannot be done. */
  note: ReactNode;
  /** The merge was asked for and did not start. */
  failed: boolean;
  /** The branch it merges into: as the train planned it, before that as the project's roads say. */
  target?: string;
  merge: () => void;
}

const NONE: TrainCandidate[] = [];

export function useTrainMerge({
  plan,
  train,
  repo,
  number,
  projectId,
  enabled = true,
  onMerged,
}: {
  plan: Plan;
  train: TrainApi | undefined;
  /** `owner/name`. */
  repo: string;
  number: number;
  projectId: string | null;
  enabled?: boolean;
  onMerged: () => void;
}): TrainMerge {
  const { t } = useT("review");
  const { t: tPlan } = useT("plan");
  const reasonText = useReasonText();
  const list = useListText();
  const client = useQueryClient();
  const hold = useDiscussionStore((s) => s.settings.holdToMerge);
  const runs = useTrainRuns(train);
  const pull = train
    ? trainCandidates(plan.cards, plan.pullsByIssue, plan.workflowOf)
        .find((one) => one.repo === repo)
        ?.pulls.find((one) => one.number === number)
    : undefined;
  const busy = runs.some((run) => isTrainLive(run) && run.repo === repo);
  const holds = useHolds(pull ? [pull] : NONE);
  const held = pull ? holds.get(pull.number) : undefined;
  const request = pull ? { repo, projectId, cars: [{ number, issueId: pull.cards[0]!.id }] } : null;
  const prepared = useQuery({
    queryKey: ["plan-train", request],
    queryFn: () => train!.plan(request!),
    enabled: enabled && !!train && !!request && !busy && held === null,
    // Merged as shown: read again each time it comes up.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const start = useMutation({
    mutationFn: (prepared: TrainPlan) => train!.start(prepared),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: RUNS_KEY });
      onMerged();
    },
    onError: () => void prepared.refetch(),
  });

  const { data: resources } = useQuery({ ...projectResourcesOptions(useWorkspaceId(), projectId ?? ""), enabled: !!projectId && !!pull });
  const gathers = resources && gatheringBranch(resources, repo);

  const data = prepared.data;
  const reason = data?.cars[0]?.reason;
  const ready = !busy && held === null && !!data && !data.refusal && data.cars.length > 0 && !reason && !prepared.isFetching && !prepared.isError;
  const note: ReactNode =
    start.isError ? <span role="alert" className="text-destructive">{t(($) => $.merge.failed)}</span>
    : busy ? t(($) => $.merge.busy)
    : held ? held
    : prepared.isError ? <span role="alert" className="text-destructive">{t(($) => $.merge.plan_failed)}</span>
    : data?.refusal ? <Refusal refusal={data.refusal} />
    : reason ? reasonText(reason, data!.target)
    : ready ? t(($) => $.merge.into, { target: data!.target, checks: list(data!.checks), count: data!.checks.length })
    : pull ? tPlan(($) => $.train.planning)
    : null;

  return {
    offered: !!pull,
    ready: ready && !start.isPending && !start.isSuccess,
    busy: start.isPending,
    hold,
    note,
    failed: start.isError,
    target: data?.target || gathers,
    merge: () => {
      if (data) start.mutate(data);
    },
  };
}
