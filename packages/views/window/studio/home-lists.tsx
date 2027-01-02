"use client";

// Under the home's message box: what waits for the person, who is at work, and
// the projects with where their tasks stand. Nothing is counted anew.

import type { ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { paletteColor } from "@multica/core/appearance";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import { withoutStart } from "@multica/core/projects/plan";
import type { Project } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { CircleUser } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { StepGlyph } from "../../factory/step-glyph";
import { useT, useTimeAgo } from "../../i18n";
import { useStatusLabel } from "../../issues/utils/status-label";
import { useStepLabels, useStepLooks } from "../../issues/utils/step-label";
import { AppLink } from "../../navigation";
import { useDecisions, type Decisions } from "../../projects/components/plan/use-decisions";
import { decisionProject, PERSON_STEPS, type Decision } from "../../projects/components/plan/pilot-model";
import { useProjectOrder } from "../side-projects";
import { WaitingBadge } from "./project-menu";

/** Lines per list; the header says how many there are. */
const LINES = 4;
const NO_PROJECTS: Project[] = [];

const ROW =
  "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

function Card({ title, count, asks, empty, children }: { title: string; count?: number; asks?: boolean; empty: string | null; children: ReactNode }) {
  return (
    <section aria-label={title} data-first-veil className="min-w-0 self-start rounded-xl border border-border bg-surface/85 p-1.5">
      <header className="flex h-8 items-center justify-between gap-2 px-2 text-caption font-semibold text-muted-foreground">
        <h2 className="truncate">{title}</h2>
        {!!count && <span className={cn("tabular-nums", asks && "text-warning")}>{count}</span>}
      </header>
      {empty ? <p className="px-2 pb-2 text-caption text-muted-foreground">{empty}</p> : <ul>{children}</ul>}
    </section>
  );
}

function Line({ href, mark, title, said, end }: { href: string; mark: ReactNode; title: string; said: string; end?: ReactNode }) {
  return (
    <li>
      <AppLink href={href} className={ROW}>
        {mark}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body text-foreground">{title}</span>
          <span className="block truncate text-caption text-muted-foreground">{said}</span>
        </span>
        {end}
      </AppLink>
    </li>
  );
}

function ForYouLine({ wsId, decision, projectTitle }: { wsId: string; decision: Decision; projectTitle: string | undefined }) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const stepOf = useStepLooks(wsId);
  const statuses = useIssueStatuses(wsId);
  const issue = decision.card?.issue;
  const title = issue ? withoutStart(issue.title, projectTitle) : (decision.session?.title ?? decision.notice?.title ?? "");
  const said = issue && PERSON_STEPS.has(decision.kind) ? stepOf(issue, issue.status, null).name : t(($) => $.kind[decision.kind]);
  const href = issue
    ? paths.issueDetail(issueRouteRef(issue))
    : decision.session
      ? paths.chatSession(decision.session.id)
      : decision.issueId
        ? paths.issueDetail(issueRouteRef({ id: decision.issueId, identifier: null }))
        : paths.inbox();
  const mark = issue ? (
    <StepGlyph
      statusKey={issue.status}
      status={{
        name: said,
        category: statuses.categoryOf(issue.status),
        color: statuses.colorOf(issue.status),
        icon: stepOf(issue, issue.status, statuses.iconOf(issue.status)).icon,
        missing: false,
      }}
    />
  ) : decision.agentId ? (
    <ActorAvatar actorType="agent" actorId={decision.agentId} size="md" profileLink={false} />
  ) : (
    <CircleUser aria-hidden className="size-7 shrink-0 text-muted-foreground" />
  );
  return <Line href={href} mark={mark} title={title || said} said={said} />;
}

function ForYou({ wsId, titles, decisions }: { wsId: string; titles: ReadonlyMap<string, string>; decisions: Decisions }) {
  const { t } = useT("window");
  const { list, counted } = decisions;
  return (
    <Card
      title={t(($) => $.studio.for_you)}
      count={counted ? list.length : undefined}
      asks
      empty={counted && list.length === 0 ? t(($) => $.studio.nothing_waits) : null}
    >
      {list.slice(0, LINES).map((decision) => (
        <ForYouLine key={decision.key} wsId={wsId} decision={decision} projectTitle={titles.get(decisionProject(decision) ?? "")} />
      ))}
    </Card>
  );
}

function AtWork({ wsId, plan }: { wsId: string; plan: Decisions["plan"] }) {
  const { t } = useT("window");
  const { t: tChat } = useT("chat");
  const paths = useWorkspacePaths();
  const ago = useTimeAgo();
  const stepLabel = useStepLabels(wsId);
  const { data: tasks, isPending } = useQuery(agentTaskSnapshotOptions(wsId));
  const { data: agents } = useQuery(agentListOptions(wsId));
  const { data: sessions } = useQuery(chatSessionsOptions(wsId));
  const running = (tasks ?? []).filter((task) => task.status === "running");
  return (
    <Card
      title={t(($) => $.studio.at_work)}
      count={running.length}
      empty={!isPending && running.length === 0 ? t(($) => $.studio.nobody_works) : null}
    >
      {running.slice(0, LINES).map((task) => {
        // The Plan's own cards name the tasks and say their step.
        const issue = task.issue_id ? plan.cards.find((card) => card.issue.id === task.issue_id)?.issue : undefined;
        const session = task.chat_session_id ? sessions?.find((candidate) => candidate.id === task.chat_session_id) : undefined;
        const agent = agents?.find((candidate) => candidate.id === task.agent_id)?.name ?? "";
        const title = issue?.title ?? (session?.title?.trim() || task.trigger_summary || tChat(($) => $.window.untitled));
        const href = task.issue_id
          ? paths.issueDetail(issueRouteRef(issue ?? { id: task.issue_id, identifier: null }))
          : session
            ? paths.chatSession(session.id)
            : paths.agentDetail(task.agent_id);
        return (
          <Line
            key={task.id}
            href={href}
            mark={<ActorAvatar actorType="agent" actorId={task.agent_id} size="md" profileLink={false} />}
            title={title}
            said={[agent, issue && stepLabel(issue, issue.status)].filter(Boolean).join(", ")}
            end={<span className="shrink-0 text-caption text-muted-foreground tabular-nums">{ago(task.started_at ?? task.created_at)}</span>}
          />
        );
      })}
    </Card>
  );
}

function Projects({ wsId, projects, decisions }: { wsId: string; projects: readonly Project[]; decisions: Decisions }) {
  const { t } = useT("window");
  const paths = useWorkspacePaths();
  const statuses = useIssueStatuses(wsId);
  const statusLabel = useStatusLabel(wsId);
  const { list, counted } = decisions;
  const shown = projects.slice(0, LINES);
  const pipelines = useQueries({
    queries: shown.map((project) => projectPipelineOptions(wsId, project.pipeline_workflow_id ? project.id : "")),
  });
  return (
    <Card title={t(($) => $.studio.projects)} empty={projects.length === 0 ? t(($) => $.side.no_project) : null}>
      {shown.map((project, index) => {
        const studios = (pipelines[index]?.data?.studios ?? [])
          .map((studio) => ({ ...studio, count: studio.open ?? studio.total }))
          .filter((studio) => studio.count > 0);
        const waiting = counted ? list.filter((decision) => decisionProject(decision) === project.id).length : 0;
        return (
          <li key={project.id}>
            <AppLink href={`${paths.factory()}?project=${encodeURIComponent(project.id)}`} className={ROW}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body text-foreground">{project.title}</span>
                {studios.length > 0 && (
                  <span
                    role="img"
                    aria-label={studios.map((studio) => `${studio.own_name || statusLabel(studio.step_key)} ${studio.count}`).join(", ")}
                    className="mt-1 flex h-1 gap-0.5"
                  >
                    {studios.map((studio) => (
                      <span
                        key={studio.step_key}
                        className="rounded-full bg-muted-foreground"
                        style={{ flexGrow: studio.count, backgroundColor: paletteColor(statuses.colorOf(studio.step_key)) ?? undefined }}
                      />
                    ))}
                  </span>
                )}
              </span>
              <WaitingBadge count={waiting} />
            </AppLink>
          </li>
        );
      })}
    </Card>
  );
}

export function StudioHomeLists({ wsId }: { wsId: string }) {
  const guest = useIsGuest(wsId);
  const list = useQuery(projectListOptions(wsId));
  const { projects } = useProjectOrder(wsId, guest, list.data ?? NO_PROJECTS);
  const titles = new Map(projects.map((project) => [project.id, project.title]));
  // Read once for the three lists: the same decisions as the Inbox and its count.
  const decisions = useDecisions(wsId, !guest, true);
  return (
    <div data-slot="studio-home-lists" className={cn("grid w-full max-w-280 gap-3 text-left", guest ? "grid-cols-1" : "grid-cols-3")}>
      {/* A guest has no agents, and nothing waits on one. */}
      {!guest && <ForYou wsId={wsId} titles={titles} decisions={decisions} />}
      {!guest && <AtWork wsId={wsId} plan={decisions.plan} />}
      <Projects wsId={wsId} projects={projects} decisions={decisions} />
    </div>
  );
}
