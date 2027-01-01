"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useSearchStore } from "@multica/core/command-bar";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { openCreateIssueWithPreference } from "@multica/core/issues/stores/create-mode-store";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { useShortcut } from "@multica/core/shortcuts";
import { Search, SquarePen } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ShortcutKeycaps } from "../common/shortcut-keycaps";
import { useT } from "../i18n";
import { PinnedSection, usePanelPins } from "../layout/panels/pinned-section";
import { useNavigation } from "../navigation";
import { usePlan } from "../projects/components/plan/use-plan";
import { SideAgents } from "./side-agents";
import { SideFooter } from "./side-footer";
import { SIDE_FOCUS } from "./side-styles";
import { SideTasks } from "./side-tasks";
import { useWindowHost } from "./window-host";

const TOP_ROW = cn(
  "flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-body text-muted-foreground hover:bg-surface-hover hover:text-foreground",
  SIDE_FOCUS,
);

export function SidePins({ wsId }: { wsId: string }) {
  const userId = useAuthStore((s) => s.user?.id);
  const { pathname } = useNavigation();
  const paths = useWorkspacePaths();
  const host = useWindowHost();
  const prefs = useV1SidebarPrefs(wsId);
  const base = `${paths.issues()}/`;
  const onScreen =
    host?.place.kind === "issue"
      ? (host.place.id ?? "")
      : pathname.startsWith(base)
        ? decodeURIComponent(pathname.slice(base.length).split("/")[0]!)
        : "";
  const { data: openIssue } = useQuery({ ...issueDetailOptions(wsId, onScreen), enabled: false });
  const pins = usePanelPins(wsId, userId, pathname, openIssue?.id ?? (onScreen || null));
  if (prefs.hiddenSections.includes("pinned") || pins.visible.length === 0) return null;
  return (
    <div className="max-h-32 shrink-0 overflow-y-auto">
      <PinnedSection pins={pins} wsId={wsId} variant="v1" />
    </div>
  );
}

/**
 * The list on the left of the window, the same in every mode: search, new task,
 * the agents and their discussions, what is pinned, then the projects, which
 * stay in sight however many agents there are.
 */
export function WindowSideList() {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const plan = usePlan(wsId);
  const paths = useWorkspacePaths();
  const { pathname, searchParams, openProjectId } = useNavigation();
  const searchShortcut = useShortcut("openSearch");
  const createShortcut = useShortcut("createIssue");
  // The project on screen: its own page, the factory filtered on it, or what the window shows.
  const projects = `${paths.projects()}/`;
  const projectId =
    (pathname === paths.factory() ? searchParams.get("project") : null) ??
    (pathname.startsWith(projects) ? decodeURIComponent(pathname.slice(projects.length).split("/")[0]!) : openProjectId);

  return (
    <nav
      aria-label={t(($) => $.side.label)}
      // The other agents unfolded take some of the projects' room, so their rows appear under the pointer.
      className="flex h-full min-h-0 w-full flex-col px-2 pt-1 has-[[data-more-agents=true]]:[--side-projects-grow:0.35]"
    >
      <div className="flex shrink-0 flex-col pb-2">
        <button type="button" onClick={() => useSearchStore.getState().setOpen(true)} className={TOP_ROW}>
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.search)}</span>
          {searchShortcut && <ShortcutKeycaps shortcut={searchShortcut} decorative />}
        </button>
        <button
          type="button"
          onClick={() => openCreateIssueWithPreference({ ...(projectId ? { project_id: projectId } : {}), source: "side" })}
          className={TOP_ROW}
        >
          <SquarePen aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.new_task)}</span>
          {createShortcut && <ShortcutKeycaps shortcut={createShortcut} decorative />}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {!guest && (
          <>
            <SideAgents wsId={wsId} cards={plan.cards} />
            <SidePins wsId={wsId} />
          </>
        )}
        <SideTasks wsId={wsId} plan={plan} guest={guest} />
      </div>
      <SideFooter wsId={wsId} guest={guest} />
    </nav>
  );
}
