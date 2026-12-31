"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { isTrainLive, type TrainApi, type TrainCandidate, type TrainPlan } from "@multica/core/projects/train";
import { Button } from "@multica/ui/components/ui/button";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { useT } from "../../../i18n";
import { useListText } from "../../../projects/components/plan/plan-text";
import { RUNS_KEY, useHolds, useTrainRuns } from "../../../projects/components/plan/train";

export interface MergeTarget {
  repo: string;
  pull: TrainCandidate;
  projectId: string | null;
}

/**
 * Hold to merge from a card, under the rule of the train: nothing holds the
 * pull request and the prepared plan refuses nothing. Else the card only offers
 * the review.
 */
export function CardMerge({
  train,
  target,
  visible,
  onReview,
}: {
  train: TrainApi;
  target: MergeTarget;
  /** Off, no plan is prepared. */
  visible: boolean;
  onReview: () => void;
}) {
  const { t } = useT("tasks");
  const list = useListText();
  const qc = useQueryClient();
  const hold = useDiscussionStore((s) => s.settings.holdToMerge);
  const { repo, pull, projectId } = target;
  const busy = useTrainRuns(train).some((run) => isTrainLive(run) && run.repo === repo);
  const held = useHolds([pull]).get(pull.number);
  const request = { repo, projectId, cars: [{ number: pull.number, issueId: pull.cards[0]!.id }] };
  const prepared = useQuery({
    queryKey: ["plan-train", request],
    queryFn: () => train.plan(request),
    enabled: visible && !busy && held === null,
    // Merged as shown: read again each time the card comes back.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const start = useMutation({
    mutationFn: (plan: TrainPlan) => train.start(plan),
    onSuccess: async () => {
      toast.success(t(($) => $.board.merge_started, { number: pull.number }));
      await qc.invalidateQueries({ queryKey: RUNS_KEY });
    },
    onError: () => {
      toast.error(t(($) => $.board.merge_failed));
      void prepared.refetch();
    },
  });
  const plan = prepared.data;
  const ready =
    !busy && held === null && !!plan && !plan.refusal && plan.cars.length > 0 &&
    plan.cars.every((car) => !car.reason) && !prepared.isFetching && !prepared.isError;

  if (!ready) {
    return (
      <Button variant="ghost" size="xs" className="text-warning" onClick={onReview}>
        {t(($) => $.board.review)}
      </Button>
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p className="text-caption text-muted-foreground">
        {t(($) => $.board.merges_into, { target: plan.target, checks: list(plan.checks) })}
      </p>
      <HoldButton size="sm" hold={hold} disabled={start.isPending || start.isSuccess} onConfirm={() => start.mutate(plan)}>
        {t(($) => (hold ? $.board.hold_merge : $.board.merge))}
      </HoldButton>
    </div>
  );
}
