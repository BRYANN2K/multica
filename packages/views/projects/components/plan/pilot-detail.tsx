"use client";

// The right side of Pilot: one decision, read whole, with what settles it. A
// question is answered here, a spec is approved only under its own text, a
// merge goes by the same train and the same confirmation as everywhere else.

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { inboxKeys } from "@multica/core/inbox/queries";
import { issueDetailOptions, issueEnvironmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { openBlockers } from "@multica/core/projects/owner";
import { specAgent, withoutStart, type PlanCard } from "@multica/core/projects/plan";
import type { ReadingNote } from "@multica/core/projects/reading-order";
import { runtimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { Issue, IssueStatus } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { ArrowUpRight, FileText, GitPullRequest, RefreshCw } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../../common/actor-avatar";
import { ReadonlyContent } from "../../../editor";
import { useT, useTimeAgo } from "../../../i18n";
import { AgentQuestionBody, commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import { LanePicker, ReleaseButton } from "../../../issues/components/task-flow";
import { issueCardFactsOptions } from "@multica/core/factory/card-facts";
import { LookedAt } from "./looked-at";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { AppLink } from "../../../navigation";
import { MergeButton } from "../../../review-queue/merge-button";
import { checkState } from "../../../review-queue/queue-model";
import { useTrainMerge } from "../../../review-queue/use-train-merge";
import { useWindowHost } from "../../../window/window-host";
import { ApproveDialog } from "./approve-dialog";
import { DecisionForm, useDecisionCard } from "./decision-row";
import { ReadingReason, useOpenCard, useReviewFacts } from "./for-you";
import { agentMention, useRefreshPlan } from "./plan-actions";
import { usePlanHost } from "./plan-host";
import { useQuestionTitle } from "./pilot-list";
import type { Decision } from "./pilot-model";
import { useAgentName, useClock, useListText } from "./plan-text";
import type { Plan } from "./use-plan";

interface BodyProps {
  decision: Decision;
  plan: Plan;
  note: ReadingNote | undefined;
  /** The decision is settled: it leaves and the next one is read. */
  onDone: () => void;
}

export function PilotDetail({
  decision,
  plan,
  note,
  projectTitle,
  onDone,
}: BodyProps & { projectTitle: string | undefined }) {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  const timeAgo = useTimeAgo();
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const issueId = decision.issueId;
  // Read by itself as well: the card may be gone, and its text is wanted.
  const detail = useQuery({ ...issueDetailOptions(wsId, issueId ?? ""), enabled: !!issueId });
  const issue = decision.card?.issue ?? detail.data;
  const deleted = detail.error instanceof ApiError && detail.error.status === 404;
  const title = issue ? withoutStart(issue.title, projectTitle) : (decision.notice?.title ?? "");
  const who = decision.agentId ? agentName(decision.agentId) : null;
  // A question is headed by what is asked, the task named under it.
  const question = useQuestionTitle(decision);

  return (
    <article
      data-pilot-decision={decision.kind}
      aria-label={[issue?.identifier, title].filter(Boolean).join(" ")}
      className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-6 py-6"
    >
      <header className="flex flex-col gap-3">
        <div className="flex min-w-0 items-center gap-3 text-caption text-muted-foreground">
          {decision.agentId && (
            <span className={cn("flex shrink-0 rounded-full", decision.stopped && "ring-2 ring-warning")}>
              <ActorAvatar actorType="agent" actorId={decision.agentId} size="xl" profileLink={false} />
            </span>
          )}
          <div className="min-w-0">
            <p className={cn("truncate text-body font-semibold", decision.stopped ? "text-warning" : "text-foreground")}>
              {who ? t(($) => $.asks[decision.kind], { agent: who }) : t(($) => $.kind[decision.kind])}
            </p>
            {decision.since > 0 && (
              <p className="truncate">
                {t(($) => $.detail[decision.stopped ? "stopped_ago" : "came_ago"], { ago: timeAgo(new Date(decision.since).toISOString()) })}
              </p>
            )}
          </div>
        </div>
        <h2 className="text-display-sm font-semibold text-balance break-words text-foreground">{question ?? title}</h2>
        {issue && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
            <AppLink
              href={paths.issueDetail(issueRouteRef(issue))}
              className="rounded-sm tabular-nums underline decoration-border underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {issue.identifier}
            </AppLink>
            {projectTitle && <span className="min-w-0 truncate">{projectTitle}</span>}
            {question && <span className="w-full truncate">{title}</span>}
          </p>
        )}
      </header>
      {deleted ? (
        <p role="status" className="text-body text-muted-foreground">
          {t(($) => $.detail.deleted)}
        </p>
      ) : (
        <Body decision={decision} plan={plan} note={note} onDone={onDone} />
      )}
      {issueId && !deleted && <Try issueId={issueId} />}
    </article>
  );
}

function Body(props: BodyProps) {
  const { decision } = props;
  const card = decision.card;
  if (decision.kind === "notice") return <Notice {...props} />;
  if (decision.kind === "held") return <Held {...props} />;
  // Every other kind is about a task the plan holds.
  if (!card) return null;
  const known = { ...props, card };
  switch (decision.kind) {
    case "answer":
      return <Answer {...known} />;
    case "decide":
      return <Decide {...known} />;
    case "review":
    case "checks":
      return <Review {...known} />;
    case "approve":
      return <Approve {...known} />;
    case "failed":
    case "quota":
      return <Failed {...known} />;
    default:
      return <Open {...known} />;
  }
}

type CardProps = BodyProps & { card: PlanCard };

const Actions = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 empty:hidden">{children}</div>;

function OpenTask({ issue, variant = "outline" }: { issue: Issue; variant?: "outline" | "default" }) {
  const { t } = useT("pilot");
  const openCard = useOpenCard();
  return (
    <Button size="sm" variant={variant} onClick={() => openCard(issue)}>
      <ArrowUpRight />
      {t(($) => $.detail.open)}
    </Button>
  );
}

const Loading = () => (
  <div aria-busy="true" className="flex flex-col gap-2">
    <Skeleton className="h-4 w-2/3" />
    <Skeleton className="h-4 w-1/2" />
    <Skeleton className="h-9 w-full" />
  </div>
);

function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useT("pilot");
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-body text-muted-foreground">
      {t(($) => $.detail.failed)}
      <Button size="sm" variant="outline" onClick={onRetry}>
        {t(($) => $.detail.retry)}
      </Button>
    </div>
  );
}

function Answer({ card, plan, decision }: CardProps) {
  const { t } = useT("pilot");
  const timeline = useQuery(issueTimelineOptions(card.issue.id));
  const asked = plan.questionByIssue.get(card.issue.id);
  const entry = timeline.data?.find((e) => e.id === asked && isOpenQuestion(e)) ?? timeline.data?.findLast(isOpenQuestion);
  const question = entry ? commentQuestion(entry) : null;
  if (timeline.isPending) return <Loading />;
  if (timeline.isError) return <LoadError onRetry={() => void timeline.refetch()} />;
  return (
    <>
      {/* Answered here with the same card as on the task. */}
      {entry && question ? (
        <AgentQuestionBody issueId={card.issue.id} entry={entry} question={question} choiceCards />
      ) : (
        <p className="text-body text-muted-foreground">{t(($) => $.detail.unread_question)}</p>
      )}
      <Actions>
        <OpenTask issue={card.issue} />
      </Actions>
      <Looked taskId={entry?.source_task_id ?? decision.task?.id} agentId={decision.agentId} advice={question?.questions[0]?.options.find((o) => o.recommended)?.label} />
    </>
  );
}

/** What the asking run looked at, under what it advises. */
function Looked({ taskId, agentId, advice }: { taskId: string | undefined; agentId: string | null; advice?: string }) {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  if (!taskId || !agentId) return null;
  const agent = agentName(agentId);
  return <LookedAt taskId={taskId} heading={advice ? t(($) => $.detail.advises_looked, { agent, option: advice }) : t(($) => $.detail.looked, { agent })} />;
}

function Decide({ card, plan, onDone }: CardProps) {
  const { t: tPlan } = useT("plan");
  const { detail, freed, others } = useDecisionCard(card, plan);
  return (
    <>
      <p className="text-caption text-muted-foreground">
        {freed.length > 0
          ? tPlan(($) => $.decision.frees_count, { count: freed.length })
          : others.length > 0
            ? tPlan(($) => $.decision.holds_count, { count: others.length })
            : tPlan(($) => $.decision.holds_none)}
      </p>
      {detail.data?.description && <ReadonlyContent content={detail.data.description} />}
      <DecisionForm card={card} plan={plan} onDone={onDone} />
      <Actions>
        <OpenTask issue={card.issue} />
      </Actions>
    </>
  );
}

function Review({ card, plan, note, decision, onDone }: CardProps) {
  const { t } = useT("pilot");
  const host = usePlanHost();
  const { pull, facts } = useReviewFacts(card, plan);
  const failed = decision.entry?.pr ?? null;
  const number = pull?.number ?? failed?.number;
  const repo = pull ? `${pull.repo_owner}/${pull.repo_name}` : "";
  const merge = useTrainMerge({
    plan,
    train: host.train,
    repo,
    number: number ?? 0,
    projectId: card.issue.project_id,
    enabled: decision.kind === "review" && !!pull && pull.provider === "github" && pull.state === "open",
    onMerged: onDone,
  });
  const url = failed?.html_url || pull?.html_url;
  const state = failed ? checkState(failed) : null;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted-foreground">
        {number !== undefined && (
          <span className="flex items-center gap-1.5 text-foreground">
            <GitPullRequest aria-hidden className="size-4" />
            {t(($) => $.detail.pull, { number })}
          </span>
        )}
        {decision.kind === "checks" && state ? (
          <span className="text-destructive">{t(($) => $.detail.checks_failed, { count: state.failed, total: state.total })}</span>
        ) : (
          facts.map((fact, i) => <span key={i}>{fact}</span>)
        )}
      </p>
      {decision.kind === "checks" && failed?.failed_check_names?.length ? (
        <ul className="flex flex-col gap-1 text-caption text-muted-foreground">
          {failed.failed_check_names.slice(0, 8).map((name) => (
            <li key={name} className="truncate">
              {name}
            </li>
          ))}
        </ul>
      ) : null}
      {note && <p className="text-body text-muted-foreground"><ReadingReason note={note} /></p>}
      {merge.note && <p className="text-body text-muted-foreground">{merge.note}</p>}
      <Actions>
        {pull && host.openReview ? (
          <Button size="sm" variant={merge.offered ? "outline" : "default"} onClick={() => host.openReview!(card.issue.id)}>
            <FileText />
            {t(($) => $.detail.review)}
          </Button>
        ) : (
          <OpenTask issue={card.issue} variant={url ? "outline" : "default"} />
        )}
        {url && (
          <Button size="sm" variant="outline" render={<a href={url} target="_blank" rel="noreferrer" />} nativeButton={false}>
            {t(($) => $.detail.on_host)}
          </Button>
        )}
        {decision.kind === "checks" && decision.agentId && <AskFix card={card} agentId={decision.agentId} onDone={onDone} />}
        {merge.offered && <MergeButton merge={merge} />}
      </Actions>
    </>
  );
}

/** One click asks the agent who did the work to make its checks pass, in words shown first. */
function AskFix({ card, agentId, onDone }: { card: PlanCard; agentId: string; onDone: () => void }) {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  const refresh = useRefreshPlan();
  const text = t(($) => $.detail.fix_text);
  const name = agentName(agentId);
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => api.createComment(card.issue.id, `${agentMention({ id: agentId, name })} ${text}`),
    onSuccess: onDone,
    onSettled: () => refresh(card.issue.id),
  });
  return (
    <>
      <Button size="sm" variant="outline" title={`@${name} ${text}`} disabled={ask.isPending} onClick={() => ask.mutate()}>
        {t(($) => $.detail.ask_fix, { agent: name })}
      </Button>
      {ask.isError && (
        <p role="alert" className="w-full text-caption text-destructive">
          {t(($) => $.detail.not_sent)}
        </p>
      )}
    </>
  );
}

/** The spec first, then the button: nothing is approved unread. */
function Approve({ card, plan, onDone }: CardProps) {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const wsId = useWorkspaceId();
  const list = useListText();
  const agentName = useAgentName();
  const [asking, setAsking] = useState(false);
  const detail = useQuery(issueDetailOptions(wsId, card.issue.id));
  const agentId = specAgent(plan.workflowOf(card.issue), card.issue.status);
  const agent = agentId ? { id: agentId, name: agentName(agentId) } : null;
  const blockers = openBlockers(card.issue).map((b) => b.identifier);
  if (detail.isPending) return <Loading />;
  if (detail.isError) return <LoadError onRetry={() => void detail.refetch()} />;
  const spec = detail.data.description ?? "";
  return (
    <>
      {spec.trim() ? (
        <div className="rounded-xl bg-card p-4 ring-1 ring-border">
          <ReadonlyContent content={spec} />
        </div>
      ) : (
        <p className="text-body text-muted-foreground">{t(($) => $.detail.no_spec)}</p>
      )}
      <p className="text-body text-muted-foreground">
        {blockers.length > 0
          ? tPlan(($) => $.you.approve_held, { cards: list(blockers) })
          : agent
            ? tPlan(($) => $.you.approve_ready, { agent: agent.name })
            : null}
      </p>
      <Actions>
        {agent && (
          <Button size="sm" onClick={() => setAsking(true)}>
            {tPlan(($) => $.you.button_approve)}
          </Button>
        )}
        <OpenTask issue={card.issue} />
      </Actions>
      {asking && agent && <ApproveDialog issue={card.issue} agent={agent} seen={spec} onSent={onDone} onClose={() => setAsking(false)} />}
    </>
  );
}

function Failed({ card, decision, onDone }: CardProps) {
  const { t } = useT("pilot");
  const clock = useClock();
  const refresh = useRefreshPlan();
  const task = decision.task;
  const quota = decision.kind === "quota";
  const limits = useQuery({ ...runtimeRateLimitsOptions(task?.runtime_id ?? ""), enabled: quota && !!task?.runtime_id });
  // The window that is full is the one to wait for.
  const reset = limits.data?.rate_limits?.windows
    .filter((w) => w.resets_at && (w.used_percent ?? 0) >= 100)
    .map((w) => w.resets_at!)
    .sort()
    .at(-1);
  const again = useMutation({
    networkMode: "always",
    // The run that failed, by the agent who ran it: who holds the task stays.
    mutationFn: () => api.rerunIssue(card.issue.id, task?.id),
    onSuccess: onDone,
    onSettled: () => refresh(card.issue.id),
  });
  return (
    <>
      <p className="text-body text-foreground">{t(($) => (quota ? $.detail.quota : $.detail.run_failed))}</p>
      {reset && <p className="text-body text-muted-foreground">{t(($) => $.detail.resets, { time: clock(reset) })}</p>}
      {task?.error && (
        <details className="text-caption text-muted-foreground">
          <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">{t(($) => $.detail.log)}</summary>
          <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-muted/50 p-3 font-mono whitespace-pre-wrap">{task.error}</pre>
        </details>
      )}
      {again.isError && (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.detail.not_started)}
        </p>
      )}
      <Looked taskId={task?.id} agentId={decision.agentId} />
      <Actions>
        <Button size="sm" disabled={again.isPending} onClick={() => again.mutate()}>
          <RefreshCw />
          {t(($) => (again.isError ? $.detail.retry : $.detail.run_again))}
        </Button>
        <OpenTask issue={card.issue} />
      </Actions>
    </>
  );
}

function Open({ card, decision }: CardProps) {
  const { t: tPlan } = useT("plan");
  const clock = useClock();
  const stopped = decision.kind === "unblock";
  return (
    <>
      <p className="text-body text-muted-foreground">
        {tPlan(($) => (stopped ? $.you.unblock_hint : $.you.work_hint), { time: clock(card.issue.last_activity_at ?? card.issue.updated_at) })}
      </p>
      <Actions>
        <OpenTask issue={card.issue} variant="default" />
      </Actions>
    </>
  );
}

/** A step sent the task back once too often: why, and the way to let it go on. */
function Held({ decision, card, onDone }: BodyProps & { card?: PlanCard }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const statusLabel = useStatusLabel(wsId);
  const issue = card?.issue ?? decision.card?.issue;
  // The notice is from when the task was held: the hold as it stands wins.
  const held = useQuery(issueCardFactsOptions(wsId, decision.issueId ? [decision.issueId] : [])).data?.byId.get(decision.issueId ?? "")?.hold;
  const details: Record<string, unknown> = held
    ? { returns: held.returns, max_returns: held.max_returns, step: held.status_key }
    : (decision.notice?.details ?? {});
  return (
    <>
      <p className="text-body text-foreground">
        {t(($) => $.hold.why, { count: Number(details.returns) || 0, step: statusLabel(String(details.step ?? "") as IssueStatus) })}
      </p>
      <p className="text-body text-muted-foreground">{t(($) => $.hold.limit, { count: Number(details.max_returns) || 0 })}</p>
      {issue && <LanePicker issue={issue} className="self-start text-caption text-muted-foreground" />}
      <Actions>
        <ReleaseButton issueId={decision.issueId!} onReleased={onDone} />
        {issue && <OpenTask issue={issue} />}
      </Actions>
    </>
  );
}

/** A notification that asks for an action, said as it came. */
function Notice({ decision, card, onDone }: BodyProps & { card?: PlanCard }) {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const paths = useWorkspacePaths();
  const item = decision.notice!;
  const issue = card?.issue ?? decision.card?.issue;
  const dismiss = useMutation({
    mutationFn: () => api.archiveInbox(item.id),
    onSuccess: async () => {
      onDone();
      await qc.invalidateQueries({ queryKey: inboxKeys.all(wsId) });
    },
  });
  const href = issue ? paths.issueDetail(issueRouteRef(issue)) : item.issue_id ? paths.issueDetail(issueRouteRef({ id: item.issue_id, identifier: item.issue_identifier })) : null;
  return (
    <>
      {item.body && <ReadonlyContent content={item.body} />}
      {dismiss.isError && (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.detail.not_sent)}
        </p>
      )}
      <Actions>
        {href && (
          <Button size="sm" render={<AppLink href={href} />} nativeButton={false}>
            <ArrowUpRight />
            {t(($) => $.detail.open)}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
          {t(($) => $.detail.dismiss)}
        </Button>
      </Actions>
    </>
  );
}

/** The servers its runs left up, to try the work. */
function Try({ issueId }: { issueId: string }) {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const host = useWindowHost();
  const { data } = useQuery(issueEnvironmentsOptions(wsId, issueId));
  const servers = (data?.environments ?? []).filter((env) => env.ended_at === null && env.state === "running" && /^https?:\/\//i.test(env.url));
  if (servers.length === 0) return null;
  return (
    <Actions>
      {servers.map((env) => {
        const label = servers.length > 1 ? t(($) => $.detail.try_named, { name: env.label || env.name }) : t(($) => $.detail.try);
        return host ? (
          <Button key={env.id} size="sm" variant="ghost" onClick={() => host.open({ kind: "link", url: env.url }, { beside: true })}>
            {label}
          </Button>
        ) : (
          <Button key={env.id} size="sm" variant="ghost" render={<a href={env.url} target="_blank" rel="noreferrer" />} nativeButton={false}>
            {label}
          </Button>
        );
      })}
    </Actions>
  );
}
