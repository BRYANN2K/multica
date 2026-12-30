"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { resolveProjectWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { countPlan, forYou, PLAN_GROUPS, type PlanCard, type PlanGroup } from "@multica/core/projects/plan";
import type { Issue, Project } from "@multica/core/types";
import { useT } from "../../../i18n";
import { AppLink } from "../../../navigation";
import { useRestoredScrollRef } from "../../../platform/scroll-restoration";
import { ProjectIcon } from "../project-icon";
import { ForYou } from "./for-you";
import { MachineLines } from "./machine-line";
import { NobodyGroup } from "./nobody-group";
import { PlanLog } from "./plan-log";
import { PlanRows } from "./plan-rows";
import { useAgentName, useListText } from "./plan-text";
import { BrokenPromises } from "../promises/promises-section";
import { ReleaseLines } from "./release-line";
import { PrepareTrain, ProjectTrains } from "./train";
import { usePlan, type Plan } from "./use-plan";

/** Takes the reader, and the keyboard, to a group of this plan. */
function showGroup(from: HTMLElement, group: PlanGroup) {
  const section = from.closest("[data-tab-scroll-root]")?.querySelector<HTMLElement>(`[data-plan-group="${group}"]`);
  section?.scrollIntoView({ block: "start" });
  section?.focus({ preventScroll: true });
}

/** `14 open: 3 wait for you, 3 running…`, with the groups that hold something. */
function Counts({ cards }: { cards: readonly PlanCard[] }) {
  const { t } = useT("plan");
  const counts = countPlan(cards);
  const label: Record<PlanGroup, (count: number) => string> = {
    you: (count) => t(($) => $.count.you, { count }),
    nobody: (count) => t(($) => $.count.nobody, { count }),
    running: (count) => t(($) => $.count.running, { count }),
    blocked: (count) => t(($) => $.count.blocked, { count }),
    no_spec: (count) => t(($) => $.count.no_spec, { count }),
    queued: (count) => t(($) => $.count.queued, { count }),
  };
  return (
    <p data-testid="plan-counts" className="text-body text-muted-foreground tabular-nums">
      {t(($) => $.count.open, { count: cards.length })}
      {PLAN_GROUPS.filter((g) => counts[g] > 0).map((g, i) => (
        <span key={g}>
          {i === 0 ? t(($) => $.count.colon) : ", "}
          {g === "you" || g === "nobody" ? (
            <button
              type="button"
              data-plan-count={g}
              onClick={(event) => showGroup(event.currentTarget, g)}
              className="rounded-sm text-warning underline-offset-4 outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring"
            >
              {label[g](counts[g])}
            </button>
          ) : (
            <span data-plan-count={g}>{label[g](counts[g])}</span>
          )}
        </span>
      ))}
    </p>
  );
}

/** The plan of one project, or of all of them. */
export function PlanView({ projectId, className }: { projectId?: string; className?: string }) {
  const wsId = useWorkspaceId();
  const { t } = useT("plan");
  const plan = usePlan(wsId);
  const scrollKey = projectId ? `plan:${projectId}` : "plan";
  const restoreScrollRef = useRestoredScrollRef(scrollKey);
  const cards = useMemo(
    () => (projectId ? plan.cards.filter((c) => c.issue.project_id === projectId) : plan.cards),
    [plan.cards, projectId],
  );

  let body;
  if (plan.failed) {
    body = (
      <div role="alert" className="flex items-center gap-3 text-body text-muted-foreground">
        {t(($) => $.load_failed)}
        <Button size="sm" variant="outline" onClick={plan.retry}>{t(($) => $.retry)}</Button>
      </div>
    );
  } else if (plan.loading) {
    body = (
      <div className="space-y-4" data-testid="plan-loading">
        <Skeleton className="h-5 w-72" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  } else {
    body = <PlanBody plan={plan} cards={cards} projectId={projectId} />;
  }
  return (
    <div ref={restoreScrollRef} data-tab-scroll-root={scrollKey} className={cn("@container/plan min-h-0 flex-1 overflow-y-auto", className)}>
      <div className="mx-auto max-w-6xl space-y-4 p-4 @min-[900px]/plan:p-6">{body}</div>
    </div>
  );
}

function PlanBody({ plan, cards, projectId }: { plan: Plan; cards: readonly PlanCard[]; projectId?: string }) {
  const { t } = useT("plan");
  const list = useListText();
  const wsId = useWorkspaceId();
  const { data: workflows } = useQuery(issueWorkflowListOptions(wsId));
  const projectById = useMemo(() => new Map(plan.projects.map((p) => [p.id, p])), [plan.projects]);
  const projectTitleOf = (issue: Issue) => (issue.project_id ? projectById.get(issue.project_id)?.title : undefined);

  const groups = useMemo(() => byProject(cards), [cards]);
  // Kept while nothing changes, since the order of the pull requests is worked out from it.
  const waiting = useMemo(() => forYou(cards), [cards]);
  const logProjects = useMemo(
    () =>
      (projectId ? [projectId] : groups.map((g) => g.projectId).filter((id) => id !== null)).map((id) => ({
        id,
        workflow: resolveProjectWorkflow(workflows, projectById.get(id)),
      })),
    [projectId, groups, workflows, projectById],
  );

  return (
    <>
      <div className="space-y-1">
        <Counts cards={cards} />
        {plan.missing.length > 0 && (
          <p role="status" className="flex items-center gap-2 text-body text-warning">
            {t(($) => $.missing, { parts: list(plan.missing.map((part) => t(($) => $.part[part]))) })}
            <Button size="xs" variant="ghost" onClick={plan.retry}>{t(($) => $.retry)}</Button>
          </p>
        )}
      </div>
      <MachineLines plan={plan} />
      <NobodyGroup cards={cards.filter((c) => c.group === "nobody")} plan={plan} projectTitleOf={projectTitleOf} />
      <ForYou cards={waiting} plan={plan} projectTitleOf={projectTitleOf} />
      {/* One column until there is room for the log beside the plan. */}
      <div className="grid items-start gap-4 @min-[860px]/plan:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="space-y-4 @min-[860px]/plan:only:col-span-2">
          {groups.map((group) => (
            <section key={group.projectId ?? "none"} className="overflow-hidden rounded-card border bg-card shadow-surface">
              <PlanHeading project={group.projectId ? projectById.get(group.projectId) : undefined} single={!!projectId} cards={group.cards} plan={plan} />
              {group.projectId && projectById.has(group.projectId) && <ReleaseLines project={projectById.get(group.projectId)!} cards={group.cards} plan={plan} />}
              <ProjectTrains cards={group.cards} plan={plan} />
              <PlanRows cards={group.cards} plan={plan} projectTitle={group.projectId ? projectById.get(group.projectId)?.title : undefined} />
            </section>
          ))}
        </div>
        <PlanLog projects={logProjects} />
      </div>
    </>
  );
}

/** Who of the project's agents works, and who is free. */
function Crew({ plan, cards }: { plan: Plan; cards: readonly PlanCard[] }) {
  const { t } = useT("plan");
  const list = useListText();
  const agentName = useAgentName();
  const crew = new Set(
    cards.flatMap((c) => plan.workflowOf(c.issue)?.steps ?? []).flatMap((s) => (s.handler.type === "agent" && s.handler.id ? [s.handler.id] : [])),
  );
  if (plan.missing.includes("runs")) return null;
  // Counted everywhere: an agent busy on another project is not free.
  const busy = new Map<string, number>();
  for (const { owner } of plan.cards) if (owner.kind === "agent" && owner.started) busy.set(owner.agentId, (busy.get(owner.agentId) ?? 0) + 1);
  const free = [...crew].filter((id) => !busy.has(id)).map(agentName);
  return [
    ...[...crew].filter((id) => busy.has(id)).map((id) => t(($) => $.plan.busy, { agent: agentName(id), total: busy.get(id) })),
    ...(free.length > 0 ? [t(($) => $.plan.free, { agents: list(free), count: free.length })] : []),
  ].join(", ");
}

function PlanHeading({ project, single, cards, plan }: { project?: Project; single: boolean; cards: readonly PlanCard[]; plan: Plan }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  return (
    <div className="flex items-center gap-2 border-b px-4 py-3">
      <h2 className="flex min-w-0 items-baseline gap-2 text-body font-semibold">
        {single ? (
          t(($) => $.title)
        ) : project ? (
          <AppLink href={paths.projectDetail(project.id)} className="flex items-center gap-2 rounded-sm outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring">
            <ProjectIcon project={project} />
            {project.title}
          </AppLink>
        ) : (
          t(($) => $.plan.no_project)
        )}
        <span className="font-normal text-muted-foreground tabular-nums">
          {single ? <Crew plan={plan} cards={cards} /> : t(($) => $.count.open, { count: cards.length })}
        </span>
      </h2>
      {project && <BrokenPromises projectId={project.id} />}
      <PrepareTrain cards={cards} plan={plan} />
    </div>
  );
}

/** Projects with something for the viewer first, then by their oldest card. Cards without a project last. */
function byProject(cards: readonly PlanCard[]): { projectId: string | null; cards: PlanCard[] }[] {
  const groups = new Map<string | null, PlanCard[]>();
  for (const card of cards) {
    const id = card.issue.project_id;
    const group = groups.get(id);
    if (group) group.push(card);
    else groups.set(id, [card]);
  }
  const live = (g: PlanCard[]) => (g.some((c) => c.group === "running" || c.group === "you" || c.group === "nobody") ? 0 : 1);
  const oldest = (g: PlanCard[]) => Math.min(...g.map((c) => c.issue.number));
  return [...groups]
    .map(([projectId, group]) => ({ projectId, cards: group }))
    .sort((a, b) => Number(a.projectId === null) - Number(b.projectId === null) || live(a.cards) - live(b.cards) || oldest(a.cards) - oldest(b.cards));
}
