"use client";

// The project in view and the others, with what each goes through and what
// waits in it. Under them, what the side list offered around its projects.

import { useQuery } from "@tanstack/react-query";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { openCreateIssueWithPreference } from "@multica/core/issues/stores/create-mode-store";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Project } from "@multica/core/types";
import { ChevronDown, FolderKanban, List, MessageCircle, Monitor, Plus, Settings, SquarePen } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { RailWorkspaces } from "../../layout/rail-workspaces";
import { AppLink } from "../../navigation";
import { useDecisionsByProject } from "../../projects/components/plan/use-decisions";
import { ProjectIcon } from "../../projects/components/project-icon";
import { SidePins } from "../side-list";
import { useProjectOrder } from "../side-projects";
import { useWindowHost } from "../window-host";
import { MENU_ACTION, MENU_ACTIONS, MENU_ITEM, MENU_LINE, MENU_ROW, MENU_RULE, StudioMenuShell } from "./menu-shell";
import { useProjectChain } from "./use-project-chain";

const NO_PROJECTS: Project[] = [];

/** What waits in a project, as the menu and the home say it. */
export function WaitingBadge({ count }: { count: number | undefined }) {
  const { t } = useT("window");
  return count ? (
    <span
      role="img"
      aria-label={t(($) => $.side.wait_for_you, { count })}
      className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-warning/15 px-1 text-caption leading-none text-warning tabular-nums"
    >
      {count > 99 ? "99+" : count}
    </span>
  ) : null;
}

function Content({ wsId, activeId, close }: { wsId: string; activeId: string | null; close: () => void }) {
  const { t } = useT("window");
  const { t: tPilot } = useT("pilot");
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const host = useWindowHost();
  const list = useQuery(projectListOptions(wsId));
  const order = useProjectOrder(wsId, guest, list.data ?? NO_PROJECTS);
  const counts = useDecisionsByProject(wsId, !guest);
  const chain = useProjectChain(wsId);
  const { data: chats } = useQuery({
    ...chatSessionsOptions(wsId),
    enabled: !guest,
    select: (sessions) =>
      new Map(sessions.filter((s) => s.is_project_main && s.project_id && s.status !== "archived").map((s) => [s.project_id!, s.id])),
  });
  const newTask = (projectId?: string) => {
    close();
    openCreateIssueWithPreference({ ...(projectId ? { project_id: projectId } : {}), source: "side" });
  };
  const open = (modal: "create-project" | "project-settings", data?: { project_id: string }) => {
    close();
    useModalStore.getState().open(modal, data);
  };
  const loose = host?.looseTools ?? 0;
  const active = order.projects.find((project) => project.id === activeId);

  return (
    <>
      <div data-menu-skip className="flex px-1 pb-1">
        <RailWorkspaces variant="row" className="text-muted-foreground" />
      </div>
      {list.isError && !list.data ? (
        <div role="alert" className="px-2 py-1 text-caption text-muted-foreground">
          {tPilot(($) => $.side.failed)}
          <button type="button" onClick={() => void list.refetch()} className="ml-2 font-medium text-foreground underline">
            {tPilot(($) => $.side.retry)}
          </button>
        </div>
      ) : order.projects.length === 0 && !list.isPending ? (
        <p className="px-2 py-1 text-caption text-muted-foreground">{t(($) => $.side.no_project)}</p>
      ) : null}
      {order.projects.map((project) => {
        const chat = chats?.get(project.id);
        const current = project.id === activeId;
        const studios = chain(project);
        return (
          <div key={project.id} data-menu-line data-studio-project={project.id} className={MENU_LINE}>
            <AppLink
              href={`${paths.factory()}?project=${encodeURIComponent(project.id)}`}
              aria-current={current ? "true" : undefined}
              data-menu-start={(active ? current : project === order.projects[0]) || undefined}
              title={project.title}
              className={cn(MENU_ITEM, current && "bg-surface-selected")}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{project.title}</span>
                {studios.length > 0 && <span className="block truncate text-caption text-muted-foreground">{studios.join(" › ")}</span>}
              </span>
              <WaitingBadge count={counts?.get(project.id)} />
            </AppLink>
            <div className={MENU_ACTIONS}>
              {!project.archived_at && (
                <button type="button" aria-label={`${t(($) => $.side.new_task_here)}: ${project.title}`} title={t(($) => $.side.new_task_here)} onClick={() => newTask(project.id)} className={MENU_ACTION}>
                  <Plus aria-hidden className="size-4" />
                </button>
              )}
              {chat && (
                <AppLink href={paths.chatSession(chat)} aria-label={`${t(($) => $.side.project_chat)}: ${project.title}`} title={t(($) => $.side.project_chat)} className={MENU_ACTION}>
                  <MessageCircle aria-hidden className="size-4" />
                </AppLink>
              )}
              {!guest && (
                <button type="button" aria-label={`${t(($) => $.side.project_settings)}: ${project.title}`} title={t(($) => $.side.project_settings)} onClick={() => open("project-settings", { project_id: project.id })} className={MENU_ACTION}>
                  <Settings aria-hidden className="size-4" />
                </button>
              )}
            </div>
          </div>
        );
      })}
      <div aria-hidden className={MENU_RULE} />
      {!guest && (
        <button type="button" onClick={() => open("create-project")} className={MENU_ROW}>
          <Plus aria-hidden className="size-4 shrink-0" />
          {t(($) => $.side.new_project)}
        </button>
      )}
      {!guest && active && (
        <button type="button" onClick={() => open("project-settings", { project_id: active.id })} className={MENU_ROW}>
          <Settings aria-hidden className="size-4 shrink-0" />
          {t(($) => $.side.project_settings)}
        </button>
      )}
      <div aria-hidden className={MENU_RULE} />
      <button type="button" onClick={() => newTask(activeId ?? undefined)} className={MENU_ROW}>
        <SquarePen aria-hidden className="size-4 shrink-0" />
        {t(($) => $.side.new_task)}
      </button>
      <AppLink href={paths.projects()} className={MENU_ROW}>
        <List aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{tPilot(($) => $.side.all_projects)}</span>
        {order.projects.length > 0 && <span className="text-caption text-muted-foreground tabular-nums">{order.projects.length}</span>}
      </AppLink>
      {loose > 0 && (
        <button
          type="button"
          onClick={() => {
            close();
            host!.open({ kind: "this-mac" });
          }}
          className={MENU_ROW}
        >
          <Monitor aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.this_mac)}</span>
          <span className="text-caption text-muted-foreground tabular-nums">{loose}</span>
        </button>
      )}
      {!guest && (
        <div className="max-h-40 overflow-y-auto empty:hidden">
          <SidePins wsId={wsId} />
        </div>
      )}
    </>
  );
}

export function StudioProjectMenu({ wsId, activeId }: { wsId: string; activeId: string | null }) {
  const { t } = useT("window");
  const label = t(($) => $.studio.projects);
  const { data: projects } = useQuery(projectListOptions(wsId));
  const project = projects?.find((candidate) => candidate.id === activeId);
  return (
    <StudioMenuShell
      label={project ? `${label}: ${project.title}` : label}
      align="start"
      className="w-82"
      trigger={
        <>
          {project ? <ProjectIcon project={project} size="md" /> : <FolderKanban aria-hidden className="size-4 shrink-0" />}
          <span className="max-w-48 truncate text-body font-semibold text-foreground max-[1100px]:max-w-20 max-[960px]:sr-only">
            {project?.title ?? label}
          </span>
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </>
      }
    >
      {(close) => <Content wsId={wsId} activeId={activeId} close={close} />}
    </StudioMenuShell>
  );
}
