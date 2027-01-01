"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { GitBranch } from "@multica/ui/icons";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectResourcesOptions } from "@multica/core/projects";
import { isPromotion, PROMOTION_KEY, promotionOf, reposIn, type ReadBranches, type ReleaseBranch, type ReleaseBranches } from "@multica/core/projects/branches";
import type { PlanCard } from "@multica/core/projects/plan";
import { projectPipelines, releaseOptions, releasePipelines, usePlanStore } from "@multica/core/projects/plan-store";
import type { Project } from "@multica/core/types";
import { useT, useTimeAgo } from "../../../i18n";
import { CardLink } from "./card-link";
import { useRefreshPlan } from "./plan-actions";
import { usePlanHost } from "./plan-host";
import { useAgentName, useClock } from "./plan-text";
import type { Plan } from "./use-plan";

const short = (sha: string) => sha.slice(0, 7);

/** Where the code of a project is, one line for each of its repositories. */
export function ReleaseLines({ project, cards, plan, readOnly = false }: { project: Project; cards: readonly PlanCard[]; plan: Plan; readOnly?: boolean }) {
  const { readBranches } = usePlanHost();
  const wsId = useWorkspaceId();
  const pipelines = usePlanStore((state) => projectPipelines(state, wsId, project.id));
  const { data: resources } = useQuery({ ...projectResourcesOptions(wsId, project.id), enabled: !!readBranches && !!pipelines });
  if (!readBranches || !pipelines || !resources) return null;
  const repos = reposIn(resources);
  return releasePipelines(pipelines, repos).map(({ repo, names }) => (
    <ReleaseLine key={repo} repo={repo} named={repos.length > 1} names={names} read={readBranches} project={project} cards={cards} plan={plan} readOnly={readOnly} />
  ));
}

interface LineProps {
  repo: string;
  /** Says which repository, where there are several. */
  named: boolean;
  names: string[];
  read: ReadBranches;
  project: Project;
  cards: readonly PlanCard[];
  plan: Plan;
  /** Says where the code is, and offers no promotion. */
  readOnly: boolean;
}

function ReleaseLine({ repo, named, names, read, project, cards, plan, readOnly }: LineProps) {
  const { t } = useT("plan");
  const timeAgo = useTimeAgo();
  const clock = useClock();
  const minutes = usePlanStore((s) => s.settings.branchMinutes);
  const state: UseQueryResult<ReleaseBranches> = useQuery(releaseOptions(useWorkspaceId(), project.id, repo, names, read, minutes));
  const { data } = state;
  const said = state.isError
    ? t(($) => $.release.failed, { repo, message: state.error.message })
    : data && !data.here
      ? t(($) => $.release.not_here, { repo })
      : data?.offline
        ? data.readAt
          ? t(($) => $.release.offline_since, { time: clock(data.readAt) })
          : t(($) => $.release.offline)
        : null;
  // One branch says nothing of a release.
  const branches = data && data.branches.length > 1 ? data.branches : [];
  if (branches.length === 0 && (!said || (data?.here && !state.isError))) return null;
  return (
    <div data-testid="release-line" className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-2 text-label">
      {named && <span className="text-muted-foreground">{repo}</span>}
      {branches.map((branch, i) => (
        <div key={branch.name} className="flex items-center gap-2">
          <p className="flex flex-wrap items-center gap-x-2">
            <span className="flex items-center gap-1 font-medium">
              <GitBranch aria-hidden className="size-3.5 text-muted-foreground" />
              {branch.name}
            </span>
            <span className="text-muted-foreground tabular-nums">{timeAgo(new Date(branch.at).toISOString())}</span>
            {branch.behind && <Behind branch={branch} before={branches[i - 1]!} />}
          </p>
          {/* The last branch is for people only. */}
          {!readOnly && branch.behind && i < branches.length - 1 && <Promote repo={repo} from={branches[i - 1]!} to={branch} project={project} cards={cards} plan={plan} />}
        </div>
      ))}
      {said && <p role="status" className="text-warning">{said}</p>}
    </div>
  );
}

function Behind({ branch: { behind }, before }: { branch: ReleaseBranch; before: ReleaseBranch }) {
  const { t } = useT("plan");
  const { pulls, others } = behind!;
  if (pulls.length + others === 0) return <span className="text-success">{t(($) => $.release.level, { branch: before.name })}</span>;
  return (
    <span className="tabular-nums">
      {pulls.length > 0 && t(($) => $.release.behind, { count: pulls.length })}
      {pulls.length > 0 && others > 0 && ", "}
      {others > 0 && t(($) => $.release.others, { count: others })}
    </span>
  );
}

interface PromoteProps {
  repo: string;
  from: ReleaseBranch;
  to: ReleaseBranch;
  project: Project;
  cards: readonly PlanCard[];
  plan: Plan;
}

function Promote(props: PromoteProps) {
  const { t } = useT("plan");
  const { repo, from, to, cards } = props;
  const [asking, setAsking] = useState(false);
  // The title counts too: marking the card may have failed after it was made.
  const title = t(($) => $.release.card_title, { from: from.name, to: to.name });
  const open = cards.find(({ issue }) => isPromotion(issue, promotionOf(repo, from.name, to.name)) || (!issue.metadata?.[PROMOTION_KEY] && issue.title === title));
  if (open) {
    return (
      <CardLink card={open.issue} className="whitespace-nowrap tabular-nums underline decoration-border underline-offset-4">
        {t(($) => $.release.promoting, { card: open.issue.identifier })}
      </CardLink>
    );
  }
  if (to.behind!.pulls.length + to.behind!.others === 0) return null;
  return (
    <>
      <Button size="xs" variant="outline" onClick={() => setAsking(true)}>
        {t(($) => $.release.promote)}
      </Button>
      {asking && <PromoteDialog {...props} onClose={() => setAsking(false)} />}
    </>
  );
}

/** Lists what would leave, then makes one card for the agent that starts the project's cards. */
function PromoteDialog({ repo, from, to, project, plan, onClose }: PromoteProps & { onClose: () => void }) {
  const { t } = useT("plan");
  const agentName = useAgentName();
  const refresh = useRefreshPlan();
  // What was on screen when the button was pressed is what the card says.
  const [{ pulls, others }] = useState(to.behind!);
  const [commits] = useState({ from: from.commit, to: to.commit });
  const step = plan.entryOf({ project_id: project.id } as PlanCard["issue"]);
  const agentId = step?.handler.type === "agent" ? step.handler.id : null;
  const names = { from: from.name, to: to.name };
  const list = [
    ...pulls.map(({ number, title }) => `- [#${number}](https://github.com/${repo}/pull/${number}) ${title}`),
    ...(others > 0 ? [`- ${t(($) => $.release.others, { count: others })}`] : []),
  ].join("\n");
  const made = useRef<string | null>(null);
  // A second click comes before the button is drawn disabled.
  const sending = useRef(false);
  const create = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      // Made once, even when marking it fails and it is tried again.
      made.current ??= (
        await api.createIssue({
          title: t(($) => $.release.card_title, names),
          description: [
            t(($) => $.release.card_ask, names),
            list,
            `- ${from.name}: \`${commits.from}\`\n- ${to.name}: \`${commits.to}\``,
            t(($) => $.release.card_limit),
          ].join("\n\n"),
          project_id: project.id,
          ...(step && { status: step.status_key }),
          ...(agentId && { assignee_type: "agent", assignee_id: agentId }),
          allow_duplicate: true,
        })
      ).id;
      await api.setIssueMetadata(made.current, PROMOTION_KEY, promotionOf(repo, from.name, to.name));
      return made.current;
    },
    onSuccess: async (id) => {
      await refresh(id);
      onClose();
    },
    onSettled: () => (sending.current = false),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(($) => $.release.card_title, names)}</DialogTitle>
          <DialogDescription>
            {agentId ? t(($) => $.release.lead, { agent: agentName(agentId) }) : t(($) => $.release.lead_nobody)}
          </DialogDescription>
        </DialogHeader>
        <ul aria-label={t(($) => $.release.leaving)} className="max-h-80 divide-y overflow-y-auto rounded-lg border text-body">
          {pulls.map(({ number, title }) => (
            <li key={number} className="flex gap-2 px-3 py-2">
              <span className="text-muted-foreground tabular-nums">#{number}</span>
              <span className="min-w-0 text-pretty">{title}</span>
            </li>
          ))}
          {others > 0 && <li className="px-3 py-2 text-muted-foreground">{t(($) => $.release.others, { count: others })}</li>}
        </ul>
        <p className="text-label text-muted-foreground tabular-nums">
          {from.name} {short(commits.from)}, {to.name} {short(commits.to)}
        </p>
        {create.isError && (
          <p role="alert" className="text-label text-destructive">
            {t(($) => (made.current ? $.release.not_marked : $.release.not_made), { message: create.error.message })}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={create.isPending} onClick={onClose}>{t(($) => $.approve.cancel)}</Button>
          <Button
            disabled={create.isPending}
            onClick={() => {
              if (sending.current) return;
              sending.current = true;
              create.mutate();
            }}
          >
            {t(($) => $.release.create)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
