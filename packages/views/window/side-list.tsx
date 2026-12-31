"use client";

import { useSearchStore } from "@multica/core/command-bar";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIsGuest } from "@multica/core/permissions";
import { useShortcut } from "@multica/core/shortcuts";
import { Search, SquarePen } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ShortcutKeycaps } from "../common/shortcut-keycaps";
import { useT } from "../i18n";
import { openCreateIssueForPath } from "../layout/global-actions";
import { useNavigation } from "../navigation";
import { usePlan } from "../projects/components/plan/use-plan";
import { SideAgents } from "./side-agents";
import { SideFooter } from "./side-footer";
import { SIDE_FOCUS } from "./side-styles";
import { SideTasks } from "./side-tasks";

const TOP_ROW = cn(
  "flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-body text-muted-foreground hover:bg-surface-hover hover:text-foreground",
  SIDE_FOCUS,
);

/**
 * The list on the left of the window, the same in every mode: search, new task,
 * the agents and their discussions, what is pinned, the projects.
 */
export function WindowSideList() {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const plan = usePlan(wsId);
  const { pathname, openProjectId } = useNavigation();
  const searchShortcut = useShortcut("openSearch");
  const createShortcut = useShortcut("createIssue");

  return (
    <nav aria-label={t(($) => $.side.label)} className="flex h-full min-h-0 w-full flex-col px-2 pt-1">
      <div className="flex shrink-0 flex-col pb-2">
        <button type="button" onClick={() => useSearchStore.getState().setOpen(true)} className={TOP_ROW}>
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.find)}</span>
          {searchShortcut && <ShortcutKeycaps shortcut={searchShortcut} decorative />}
        </button>
        <button type="button" onClick={() => openCreateIssueForPath(pathname, openProjectId)} className={TOP_ROW}>
          <SquarePen aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.new_issue)}</span>
          {createShortcut && <ShortcutKeycaps shortcut={createShortcut} decorative />}
        </button>
      </div>
      <SideTasks wsId={wsId} plan={plan} guest={guest} above={guest ? null : <SideAgents wsId={wsId} cards={plan.cards} />} />
      <SideFooter wsId={wsId} guest={guest} />
    </nav>
  );
}
