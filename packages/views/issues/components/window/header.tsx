"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { projectChoiceOrder, projectListOptions, recentProjectIds } from "@multica/core/projects";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Workflow } from "@multica/ui/icons";
import { useViewStore } from "@multica/core/issues/stores/view-store-context";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { AppLink, useNavigation } from "../../../navigation";
import { ProjectWorkflowSheet } from "../../../workflows/project-workflow-sheet";
import { useColumnWorkflow } from "../../utils/workflow-columns";
import { useWindowBoard } from "./board-context";

/** How many other projects sit beside the title. */
const OTHERS = 2;
const NO_PROJECTS: Project[] = [];

/** The other projects used lately, one press away: lighter and smaller than the title. */
export function WindowRecentProjects({ currentId, className }: { currentId?: string; className: string }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const paths = useWorkspacePaths();
  const { data: projects = NO_PROJECTS } = useQuery(projectListOptions(wsId));
  const recent = recentProjectIds(userId, wsId);
  const others = projects
    .filter((p) => p.id !== currentId && !p.archived_at)
    .sort(projectChoiceOrder(projects, recent))
    .slice(0, OTHERS);
  if (others.length === 0) return null;
  return (
    <nav
      aria-label={t(($) => $.header.recent_projects)}
      className={cn("mr-2 min-w-0 items-baseline gap-4", className)}
    >
      {others.map((project) => (
        <AppLink
          key={project.id}
          href={paths.projectDetail(project.id)}
          className="max-w-40 truncate rounded-sm text-body-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          {project.title}
        </AppLink>
      ))}
    </nav>
  );
}

/** What waits for the person on this surface, each one press away. */
export function WindowWaiting({ projectId }: { projectId?: string }) {
  const { t } = useT("tasks");
  const board = useWindowBoard();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const waiting = board?.plan.cards.filter((c) => c.ask && (!projectId || c.issue.project_id === projectId)) ?? [];
  const working = useViewStore((s) => s.agentRunningFilter);
  const toggleWorking = useViewStore((s) => s.toggleAgentRunningFilter);
  if (!board) return null;
  return (
    <>
    <Button
      variant="outline"
      size="sm"
      aria-pressed={working}
      className={cn("shrink-0 @max-4xl/issue-header:hidden", working && "bg-muted text-foreground")}
      onClick={toggleWorking}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-success" />
      {t(($) => $.header.running)}
    </Button>
    {waiting.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="shrink-0" />}>
        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
        <span className="tabular-nums @max-3xl/issue-header:sr-only">{t(($) => $.header.waiting, { count: waiting.length })}</span>
        <span aria-hidden className="tabular-nums @3xl/issue-header:hidden">{waiting.length}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-80">
        {waiting.map(({ issue }) => (
          <DropdownMenuItem key={issue.id} onClick={() => push(paths.issueDetail(issueRouteRef(issue)))}>
            <span className="shrink-0 tabular-nums text-muted-foreground">{issue.identifier}</span>
            <span className="truncate">{issue.title}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>}
    </>
  );
}

/** The workflow the columns follow and its number of steps. */
export function WindowWorkflowChip({ project }: { project?: Project }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const board = useWindowBoard();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { workflow } = useColumnWorkflow(wsId, project?.id, false);
  const [open, setOpen] = useState(false);
  if (!board || !workflow) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => (project ? setOpen(true) : push(`${paths.settings()}?tab=workflows`))}
      >
        <Workflow />
        <span className="max-w-40 truncate">{workflow.name}</span>
        <span className="text-muted-foreground tabular-nums @max-3xl/issue-header:hidden">
          {t(($) => $.header.steps, { count: workflow.steps.length })}
        </span>
      </Button>
      {project && open && <ProjectWorkflowSheet project={project} open={open} onOpenChange={setOpen} />}
    </>
  );
}
