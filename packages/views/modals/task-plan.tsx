"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { onlineManager, useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import type { NamedSteps } from "@multica/core/factory/step-name";
import { defaultWorkflow, projectStudio, resolveProjectWorkflow, useIssueWorkflows, workflowAllowsStatus, workflowStep } from "@multica/core/issue-workflows";
import { recentProjectIds, recordProjectUse } from "@multica/core/projects";
import { projectListOptions } from "@multica/core/projects/queries";
import type { IssueAssigneeType, IssueStatus, IssueWorkflow, Project } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Check, ChevronDown, CloudOff, Workflow } from "@multica/ui/icons";
import { ActorAvatar } from "../common/actor-avatar";
import { ClearablePillButton, PillButton } from "../common/pill-button";
import { useT } from "../i18n";
import { StatusPicker } from "../issues/components";
import { useIssueTriggerPreview } from "../issues/hooks/use-issue-trigger-preview";
import { useStepLabel } from "../issues/utils/step-label";
import { ProjectPicker } from "../projects/components/project-picker";
import { QuickAssigneeBar } from "./quick-assignee-bar";
import { factoryProjects, handedTo, starter, type Origin, type Starter } from "./task-plan-model";

export interface TaskPlanProps {
  projectId: string | undefined;
  projectOrigin: Origin | null;
  /** The person's choice, kept in the draft. */
  onProjectChange: (id: string | undefined) => void;
  /** A value the screen gives: shown, not kept in the draft. */
  onProjectSeed: (id: string) => void;
  status: IssueStatus;
  statusOrigin: Origin | null;
  onStatusChange: (status: IssueStatus) => void;
  assigneeType: IssueAssigneeType | undefined;
  assigneeId: string | undefined;
  assigneeOrigin: Origin | null;
  onAssigneeChange: (type?: IssueAssigneeType, id?: string) => void;
  /** Lets the factory step win over an assignee only remembered from last time. */
  onDropRemembered: () => void;
  screenFactoryId: string | undefined;
  /** A studio of the project's pipeline the task is meant for. */
  studioId?: string;
}

/**
 * Where a new task goes and who starts it, said before it is created: project,
 * factory, step and the sentence that follows from them.
 */
export function TaskPlan({
  projectId,
  projectOrigin,
  onProjectChange,
  onProjectSeed,
  status,
  statusOrigin,
  onStatusChange,
  assigneeType,
  assigneeId,
  assigneeOrigin,
  onAssigneeChange,
  onDropRemembered,
  screenFactoryId,
  studioId,
}: TaskPlanProps) {
  const { t } = useT("modals");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { workflows } = useIssueWorkflows(wsId);
  const { data: projects = [], isSuccess: projectsLoaded } = useQuery(projectListOptions(wsId));
  const project = projects.find((p) => p.id === projectId);
  const outside = defaultWorkflow(workflows);
  const workflow = projectId
    ? (projectStudio(workflows, project, studioId) ?? resolveProjectWorkflow(workflows, project))
    : outside;
  const screenFactory = screenFactoryId ? workflows.find((w) => w.id === screenFactoryId) : undefined;
  // Outside a project nothing hands a task over.
  const step = projectId && project ? workflowStep(workflow, status) : undefined;

  const [origin, setOrigin] = useState(projectOrigin);
  const [touched, setTouched] = useState(false);
  const chooseProject = (id: string | undefined, why: Origin | null = null) => {
    setTouched(true);
    setOrigin(why);
    onProjectChange(id);
  };
  const recentOf = (w: IssueWorkflow): Project | undefined => {
    const own = factoryProjects(w, projects);
    const recent = recentProjectIds(userId, wsId).find((id) => own.some((p) => p.id === id));
    return own.find((p) => p.id === recent) ?? own[0];
  };

  // Opened on a factory with no project said: its task goes through one of that factory's.
  const fromFactory =
    !touched && !projectId && origin === null && screenFactory && !screenFactory.is_default && projectsLoaded
      ? recentOf(screenFactory)?.id
      : undefined;
  useEffect(() => {
    if (!fromFactory) return;
    setOrigin("screen_factory");
    onProjectSeed(fromFactory);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per value
  }, [fromFactory]);

  const factoryWins = assigneeOrigin === "last" && !!handedTo(step, project, userId);
  useEffect(() => {
    if (factoryWins) onDropRemembered();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per value
  }, [factoryWins]);

  const online = useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
    () => true,
  );
  const originNote = (value: Origin | null) => (value ? t(($) => $.new_task.origin[value]) : null);
  const elsewhere = screenFactory && workflow && screenFactory.id !== workflow.id ? screenFactory : undefined;
  const stayIn = elsewhere && !elsewhere.is_default ? recentOf(elsewhere) : undefined;

  return (
    <div data-mc="issue-form-section" data-section="plan" className="shrink-0 border-t border-border/60 px-4 py-2">
      <div className="grid grid-cols-3 items-start gap-x-3 gap-y-2 max-sm:grid-cols-1">
        <Field label={t(($) => $.new_task.project)} note={projectId ? originNote(origin) : null}>
          <ProjectPicker
            recordPicks={false}
            projectId={projectId ?? null}
            onUpdate={(u) => chooseProject(u.project_id ?? undefined)}
            triggerRender={
              <ClearablePillButton
                onClear={projectId ? () => chooseProject(undefined) : undefined}
                clearLabel={t(($) => $.new_task.remove_project)}
              />
            }
            align="start"
          />
        </Field>

        {workflow && (
          <Field
            label={t(($) => $.new_task.factory)}
            note={projectId ? t(($) => $.new_task.factory_of_project) : t(($) => $.new_task.factory_default)}
          >
            <FactoryMenu
              workflows={workflows}
              current={workflow}
              projects={projects}
              projectId={projectId}
              onChoose={(id) => {
                if (id) recordProjectUse(userId, wsId, id);
                chooseProject(id);
              }}
            />
          </Field>
        )}

        <Field label={t(($) => $.new_task.step)} note={originNote(statusOrigin)}>
          <StatusPicker
            status={status}
            projectId={projectId ?? null}
            onUpdate={(u) => {
              if (u.status) onStatusChange(u.status);
            }}
            triggerRender={<PillButton />}
            align="start"
          />
        </Field>
      </div>

      {elsewhere && workflow && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warning/25 bg-warning/5 px-2.5 py-1.5 text-caption">
          <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
            {projectId
              ? t(($) => $.new_task.project_wins, { factory: workflow.name, screen: elsewhere.name })
              : t(($) => $.new_task.no_project_wins, { factory: workflow.name, screen: elsewhere.name })}
            {!elsewhere.is_default && !stayIn && <> {t(($) => $.new_task.screen_without_project, { screen: elsewhere.name })}</>}
          </span>
          {(elsewhere.is_default || stayIn) && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="max-w-full"
              onClick={() => chooseProject(stayIn?.id, stayIn ? "screen_factory" : null)}
            >
              <span className="truncate">
                {stayIn ? t(($) => $.new_task.use_project, { project: stayIn.title }) : t(($) => $.new_task.drop_project)}
              </span>
            </Button>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <QuickAssigneeBar toggle assigneeType={assigneeType} assigneeId={assigneeId} onChange={onAssigneeChange} />
          {assigneeId && originNote(assigneeOrigin) && (
            <span className="shrink-0 text-micro text-muted-foreground">{originNote(assigneeOrigin)}</span>
          )}
        </div>
        {!online && (
          <p role="status" className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <CloudOff aria-hidden className="size-3.5 shrink-0" />
            {t(($) => $.new_task.offline)}
          </p>
        )}
        <WhoStarts
          workflow={workflow}
          assigneeType={assigneeType}
          assigneeId={assigneeId}
          status={status}
          step={step}
          project={project}
          onStart={
            workflowAllowsStatus(workflow, "todo") && status !== "todo" ? () => onStatusChange("todo") : undefined
          }
        />
      </div>
    </div>
  );
}

function Field({ label, note, children }: { label: string; note: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <span className="text-micro font-medium text-muted-foreground">{label}</span>
      <div className="flex max-w-full min-w-0 items-center">{children}</div>
      {note && <span className="text-micro text-faint-foreground">{note}</span>}
    </div>
  );
}

/** A factory is reached through one of its projects: choosing one says which. */
function FactoryMenu({
  workflows,
  current,
  projects,
  projectId,
  onChoose,
}: {
  workflows: readonly IssueWorkflow[];
  current: IssueWorkflow;
  projects: readonly Project[];
  projectId: string | undefined;
  onChoose: (projectId: string | undefined) => void;
}) {
  const { t } = useT("modals");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <PillButton aria-label={t(($) => $.new_task.change_factory, { factory: current.name })}>
            <Workflow aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{current.name}</span>
            <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          </PillButton>
        }
      />
      <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto">
        {workflows.map((workflow) => {
          const own = factoryProjects(workflow, projects);
          if (!workflow.is_default && own.length === 0) {
            return (
              <DropdownMenuItem key={workflow.id} disabled>
                <span className="min-w-0 flex-1 truncate">{workflow.name}</span>
                <span className="shrink-0 text-micro">{t(($) => $.new_task.factory_empty)}</span>
              </DropdownMenuItem>
            );
          }
          return (
            <DropdownMenuSub key={workflow.id}>
              <DropdownMenuSubTrigger>
                <span className="min-w-0 flex-1 truncate">{workflow.name}</span>
                {workflow.id === current.id && <Check aria-hidden className="size-3.5 shrink-0" />}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 w-56 overflow-y-auto">
                {workflow.is_default && (
                  <>
                    <DropdownMenuItem onClick={() => onChoose(undefined)}>
                      <span className="min-w-0 flex-1 truncate">{t(($) => $.new_task.no_project)}</span>
                      {!projectId && <Check aria-hidden className="size-3.5 shrink-0" />}
                    </DropdownMenuItem>
                    {own.length > 0 && <DropdownMenuSeparator />}
                  </>
                )}
                {own.map((p) => (
                  <DropdownMenuItem key={p.id} onClick={() => onChoose(p.id)}>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {p.id === projectId && <Check aria-hidden className="size-3.5 shrink-0" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One sentence: who starts when the task is created, or why nobody does. */
function WhoStarts({
  workflow,
  assigneeType,
  assigneeId,
  status,
  step,
  project,
  onStart,
}: {
  /** The workflow the task will follow. */
  workflow: NamedSteps;
  assigneeType: IssueAssigneeType | undefined;
  assigneeId: string | undefined;
  status: IssueStatus;
  step: Parameters<typeof starter>[0]["step"];
  project: Project | undefined;
  onStart?: () => void;
}) {
  const { t } = useT("modals");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { isParked } = useIssueStatuses(wsId);
  const labelOf = useStepLabel(wsId, workflow);
  const { getActorName } = useActorName();
  const who: Starter = starter({
    assigneeType,
    assigneeId,
    step,
    project,
    userId,
    parked: isParked(status),
  });
  const preview = useIssueTriggerPreview({
    isCreate: true,
    assigneeType: assigneeType ?? null,
    assigneeId: assigneeId ?? null,
    status,
    enabled: who.kind === "ask_server",
  });
  const column = labelOf(status);

  let avatar: { type: string; id: string } | null = null;
  let text: string;
  let starts = false;
  if (who.kind === "nobody") {
    text = t(($) => $.new_task.nobody, { status: column });
  } else if (who.kind === "parked") {
    avatar = who.assignee;
    text = who.assignee
      ? t(($) => $.new_task.parked_assigned, { status: column, name: getActorName(who.assignee!.type, who.assignee!.id) })
      : t(($) => $.new_task.nobody, { status: column });
  } else {
    avatar = { type: who.kind === "ask_server" ? who.type : who.kind, id: who.id };
    const name = getActorName(avatar.type, avatar.id);
    if (who.kind === "member") {
      text = who.id === userId ? t(($) => $.new_task.you) : t(($) => $.new_task.member, { name });
    } else if (who.kind === "ask_server") {
      starts = preview.totalCount > 0;
      text = preview.isLoading
        ? t(($) => $.new_task.checking)
        : !starts
          ? t(($) => $.new_task.no_run, { name })
          : who.type === "squad"
            ? t(($) => $.new_task.squad_starts, { name })
            : t(($) => $.new_task.agent_starts, { name });
    } else {
      starts = true;
      text =
        who.kind === "squad"
          ? t(($) => $.new_task.squad_starts_step, { name, status: column })
          : t(($) => $.new_task.agent_starts_step, { name, status: column });
    }
  }

  return (
    <div aria-live="polite" data-testid="task-who-starts" className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
      {avatar && <ActorAvatar actorType={avatar.type} actorId={avatar.id} size="sm" profileLink={false} />}
      <span className={starts ? "min-w-0 text-caption font-medium" : "min-w-0 text-caption text-muted-foreground"}>{text}</span>
      {who.kind === "parked" && onStart && (
        <Button type="button" variant="outline" size="xs" onClick={onStart}>
          {t(($) => $.new_task.move_todo, { status: labelOf("todo") })}
        </Button>
      )}
    </div>
  );
}
