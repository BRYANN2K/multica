import { useEffect, useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { ArrowRight } from "@multica/ui/icons";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@multica/ui/components/ui/context-menu";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCurrentWorkspace } from "@multica/core/paths";
import { projectDetailOptions } from "@multica/core/projects/queries";
import { isProjectRefused } from "@multica/core/projects/retry";
import { useT } from "@multica/views/i18n";
import { ProjectChoiceIcon, ProjectSwitcher, useProjectChoices } from "@multica/views/projects/components";
import { currentProjectId, openTabCounts } from "@/stores/project-tabs";
import { useActiveGroup, useTabStore, type WorkspaceTabGroup } from "@/stores/tab-store";

/** Counts that only change when a count does: a tab changes at every step. */
function useOpenTabs(group: WorkspaceTabGroup): ReadonlyMap<string | null, number> {
  const key = JSON.stringify([...openTabCounts(group)]);
  return useMemo(() => new Map(JSON.parse(key) as [string | null, number][]), [key]);
}

/** A project that no longer exists, or is closed to the person, holds no tabs. */
export function useForgetGoneProjects(openTabs: ReadonlyMap<string | null, number>) {
  const wsId = useWorkspaceId();
  const ids = [...openTabs.keys()].filter((id): id is string => id !== null);
  const gone = useQueries({
    queries: ids.map((id) => ({ ...projectDetailOptions(wsId, id), enabled: !!wsId })),
    combine: (results) => ids.filter((_, index) => isProjectRefused(results[index]?.error)).join(" "),
  });
  useEffect(() => {
    for (const id of gone ? gone.split(" ") : []) useTabStore.getState().forgetProject(id);
  }, [gone]);
}

/** The project whose tabs are on screen, before them. */
export function ProjectTabsSwitcher() {
  const group = useActiveGroup();
  // The strip is drawn before the workspaces are known.
  const workspace = useCurrentWorkspace();
  return group && workspace ? <Switcher group={group} /> : null;
}

function Switcher({ group }: { group: WorkspaceTabGroup }) {
  const openTabs = useOpenTabs(group);
  useForgetGoneProjects(openTabs);
  return (
    <div className="flex min-w-0 shrink-0 self-center pr-1.5" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
      <ProjectSwitcher
        projectId={currentProjectId(group)}
        openTabs={openTabs}
        onSelect={(projectId) => useTabStore.getState().showProject(projectId)}
      />
    </div>
  );
}

/** Hand this tab to another project. Mounted with the tab's menu only. */
export function MoveTabMenu({ tabId }: { tabId: string }) {
  const group = useActiveGroup();
  return group ? <MoveTabItems tabId={tabId} group={group} /> : null;
}

function MoveTabItems({ tabId, group }: { tabId: string; group: WorkspaceTabGroup }) {
  const { t } = useT("layout");
  const choices = useProjectChoices(useOpenTabs(group)).filter((choice) => choice.id !== currentProjectId(group));
  if (choices.length === 0) return null;
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <ArrowRight />
        {t(($) => $.project_tabs.move)}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-h-80 max-w-64 overflow-y-auto">
        {choices.map((choice) => (
          <ContextMenuItem key={choice.id ?? ""} onClick={() => useTabStore.getState().moveTabToProject(tabId, choice.id)}>
            <ProjectChoiceIcon choice={choice} />
            <span className="min-w-0 truncate">{choice.title}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
