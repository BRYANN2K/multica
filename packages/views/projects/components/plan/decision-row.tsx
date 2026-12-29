"use client";

import { useId, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Label } from "@multica/ui/components/ui/label";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { plainSentence } from "@multica/core/issues/proofs";
import { decisionChoices, doneStatus, heldBy } from "@multica/core/projects/decisions";
import type { PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Issue } from "@multica/core/types";
import { useT } from "../../../i18n";
import { CardLink } from "./card-link";
import { isNoAnswer, useRefreshPlan } from "./plan-actions";
import type { Plan } from "./use-plan";

const NO_ISSUES: Issue[] = [];

/** The choices of a decision, and the cards it holds. */
export function useDecisionCard(card: PlanCard, plan: Plan) {
  const detail = useQuery(issueDetailOptions(useWorkspaceId(), card.issue.id));
  const words = usePlanStore((s) => s.settings.choiceWords);
  const { freed, others } = heldBy(card.issue.id, card.ask === "decide" ? plan.cards.map(({ issue }) => issue) : NO_ISSUES);
  return { detail, choices: decisionChoices(detail.data?.description ?? "", words).map(plainSentence), freed, others };
}

/** The answer is on the card, which is still open. */
class NotClosed extends Error {}

/** The same words give the same name, so that an answer sent again is posted once. */
const nameOf = (text: string) => [...text].reduce((sum, c) => (Math.imul(sum, 31) + c.codePointAt(0)!) >>> 0, 7).toString(36);

function useDecide(issue: Issue, plan: Plan, onDone: () => void) {
  const { t } = useT("plan");
  const refresh = useRefreshPlan();
  const statuses = useIssueStatuses(useWorkspaceId());
  const status = doneStatus(plan.workflowOf(issue), statuses);
  const posted = useRef(new Set<string>());
  const decide = useMutation({
    // Sent now or not at all: never later, when the network comes back.
    networkMode: "always",
    mutationFn: async (text: string) => {
      if (!posted.current.has(text)) {
        // The answer starts nobody: the cards it frees go on by their own rules.
        const { agents } = await api.previewCommentTriggers(issue.id, text);
        await api.createComment(issue.id, text, undefined, undefined, undefined, agents.map(({ id }) => id), undefined, `decide-${issue.id}-${nameOf(text)}`);
        posted.current.add(text);
      }
      try {
        await api.updateIssue(issue.id, { status: status! });
      } catch (error) {
        throw new NotClosed(error instanceof Error ? error.message : String(error));
      }
    },
    onSuccess: () => {
      toast.success(t(($) => $.decision.done, { card: issue.identifier }));
      onDone();
    },
    onSettled: () => refresh(issue.id),
  });
  return { decide, canClose: status !== null };
}

/** The choices, or a free answer, then the exact comment that will be posted. */
export function DecisionForm({ card, plan, large = false, onDone }: { card: PlanCard; plan: Plan; large?: boolean; onDone: () => void }) {
  const { t } = useT("plan");
  const { issue } = card;
  const { detail, choices, freed, others } = useDecisionCard(card, plan);
  const { decide, canClose } = useDecide(issue, plan, onDone);
  const { isParked } = useIssueStatuses(useWorkspaceId());
  const [chosen, setChosen] = useState<string | null>(null);
  const [own, setOwn] = useState("");
  const field = useId();
  // A second click comes before the button is drawn disabled.
  const sending = useRef(false);

  if (!detail.data) {
    return detail.isError ? (
      <div role="alert" className="flex items-center gap-3 text-body text-muted-foreground">
        {t(($) => $.load_failed)}
        <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>{t(($) => $.retry)}</Button>
      </div>
    ) : (
      <Skeleton className="h-20 w-full" />
    );
  }
  const answer = own.trim() || chosen;
  const text = answer && t(($) => $.decision.text, { answer });
  const halfway = decide.error instanceof NotClosed && decide.variables === text;
  const send = () => {
    if (sending.current || !text) return;
    sending.current = true;
    decide.mutate(text, { onSettled: () => (sending.current = false) });
  };
  return (
    <div className="flex flex-col gap-3 text-body">
      {choices.length > 0 && (
        <div role="radiogroup" aria-label={t(($) => $.decision.choices)} className="flex flex-col gap-2">
          {choices.map((choice) => {
            const on = own.trim() === "" && chosen === choice;
            return (
              <label key={choice} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 has-focus-visible:ring-1 has-focus-visible:ring-ring hover:bg-accent/30", large && "min-h-11", on && "border-info bg-info-soft")}>
                <input
                  type="radio"
                  name={field}
                  checked={on}
                  disabled={decide.isPending}
                  onChange={() => {
                    setChosen(choice);
                    setOwn("");
                  }}
                  className="mt-1 accent-info outline-none"
                />
                <span className="min-w-0 text-pretty">{choice}</span>
              </label>
            );
          })}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${field}-own`}>{t(($) => (choices.length > 0 ? $.decision.other : $.decision.answer))}</Label>
        <Textarea id={`${field}-own`} rows={2} value={own} disabled={decide.isPending} onChange={(e) => setOwn(e.target.value)} />
      </div>
      {freed.length + others.length > 0 && (
        <div className="text-muted-foreground">
          <Cards title={t(($) => $.decision.frees)} issues={freed} aside={(one) => (isParked(one.status) ? t(($) => $.decision.stays) : null)} />
          <Cards title={t(($) => $.decision.still_held)} issues={others} />
        </div>
      )}
      {text && (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground">{t(($) => $.decision.lead)}</p>
          <blockquote data-testid="decision-text" className="rounded-lg border bg-muted/40 px-3 py-2 break-words whitespace-pre-wrap">{text}</blockquote>
        </div>
      )}
      {decide.isError && (
        <p role="alert" className="text-destructive">
          {halfway
            ? t(($) => $.decision.not_closed, { message: decide.error.message })
            : isNoAnswer(decide.error)
              ? t(($) => $.phone.no_reply)
              : `${t(($) => $.approve.failed)} ${decide.error.message}`}
        </p>
      )}
      {!canClose && <p role="alert" className="text-warning">{t(($) => $.decision.no_end)}</p>}
      <Button size={large ? "lg" : "sm"} className={cn(large ? "h-11 w-full" : "w-fit")} disabled={!text || decide.isPending || !canClose} onClick={send}>
        {t(($) => (halfway ? $.decision.close : $.decision.send))}
      </Button>
    </div>
  );
}

function Cards({ title, issues, aside }: { title: string; issues: readonly Issue[]; aside?: (issue: Issue) => string | null }) {
  if (issues.length === 0) return null;
  return (
    <p>
      {title}{" "}
      {issues.map((issue, i) => (
        <span key={issue.id}>
          {i > 0 && ", "}
          <CardLink card={issue} className="whitespace-nowrap tabular-nums underline decoration-border underline-offset-4">
            {issue.identifier}
          </CardLink>
          {aside?.(issue) && ` (${aside(issue)})`}
        </span>
      ))}
    </p>
  );
}
