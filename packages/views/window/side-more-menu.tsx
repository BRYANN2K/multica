"use client";

import { useRef, useState } from "react";
import { useAuthStore } from "@multica/core/auth";
import { useActiveIssueViewStore } from "@multica/core/issue-views/active-view-store";
import { useSidebarViews, type BuiltinViewKey } from "@multica/core/issue-views/sidebar-views";
import { issueViewTarget } from "@multica/core/issue-views/view-target";
import { useModalStore } from "@multica/core/modals";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { MoreHorizontal } from "@multica/ui/icons";
import { useHostNav } from "../extensions";
import { useT } from "../i18n";
import { useBuiltinViewLabel, useBuiltinViewNavigation } from "../issue-views/builtin-views";
import { openCreateIssueForPath } from "../layout/global-actions";
import { useV1SidebarEdits } from "../layout/use-v1-sidebar-edits";
import { V1CustomizeSidebarPopover } from "../layout/v1-sidebar";
import { AppLink, useNavigation } from "../navigation";
import { SIDE_ICON_BUTTON } from "./side-styles";

const BUILTIN: readonly BuiltinViewKey[] = ["working", "my_work", "all_issues", "subscribed"];

/** Everything else the sidebar leads to. */
export function SideMoreMenu({ wsId, guest }: { wsId: string; guest: boolean }) {
  const { t } = useT("pilot");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const { pathname, openProjectId, push } = useNavigation();
  const userId = useAuthStore((s) => s.user?.id);
  const builtin = useBuiltinViewNavigation();
  const builtinLabel = useBuiltinViewLabel();
  const views = useSidebarViews(wsId, userId);
  const setActive = useActiveIssueViewStore((s) => s.setActive);
  const pages = useHostNav().filter((page) => page.sidebar === false);
  const label = t(($) => $.side.more);
  const prefs = useV1SidebarPrefs(wsId, { enabled: !guest });
  const actions = useV1SidebarEdits(wsId);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [customize, setCustomize] = useState(false);
  const showViews = guest || !prefs.hiddenSections.includes("issues");

  const link = (href: string, text: string) => (
    <DropdownMenuItem key={href + text} render={<AppLink href={href} />}>
      {text}
    </DropdownMenuItem>
  );

  return (
    <div ref={anchorRef} className="flex">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={label} className={SIDE_ICON_BUTTON}>
          <MoreHorizontal aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="w-auto min-w-48">
          <DropdownMenuItem onClick={() => openCreateIssueForPath(pathname, openProjectId)}>
            {t(($) => $.side.new_issue)}
          </DropdownMenuItem>
          {!guest && (
            <DropdownMenuItem onClick={() => useModalStore.getState().open("create-project")}>
              {tLayout(($) => $.panels.work.new_project)}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {link(paths.inbox(), t(($) => $.side.plan))}
          {!guest && link(paths.chat(), tLayout(($) => $.nav.chat))}
          {link(paths.projects(), t(($) => $.side.projects))}
          {!guest && link(paths.agents(), tLayout(($) => $.nav.agents_and_squads))}
          {!guest && link(paths.squads(), t(($) => $.side.squads))}
          {!guest && link(paths.skills(), t(($) => $.side.skills))}
          {!guest && link(paths.usage(), tLayout(($) => $.nav.usage))}
          {!guest && link(paths.apps(), t(($) => $.side.apps))}
          {!guest && pages.map((page) => link(paths.host(page.path), page.label))}
          {showViews && (
            <>
              <DropdownMenuSeparator />
              {BUILTIN.map((key) => (
                <DropdownMenuItem key={key} render={<AppLink href={builtin.hrefFor(key)} />} onClick={() => builtin.prepare(key)}>
                  {builtinLabel(key)}
                </DropdownMenuItem>
              ))}
              {!guest &&
                views.items.map((item) => {
                  if (item.kind !== "view") return null;
                  const target = issueViewTarget(wsId, item.view, paths);
                  return (
                    <DropdownMenuItem
                      key={item.id}
                      onClick={() => {
                        setActive(target.containerKey, item.view.id);
                        push(target.href);
                      }}
                    >
                      {item.view.name}
                    </DropdownMenuItem>
                  );
                })}
              {link(paths.views(), t(($) => $.side.all_views))}
            </>
          )}
          {!guest && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCustomize(true)}>{tLayout(($) => $.v1.customize_sidebar)}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {!guest && (
        <V1CustomizeSidebarPopover
          open={customize}
          onOpenChange={setCustomize}
          anchorRef={anchorRef}
          prefs={prefs}
          onSetTopItemVisible={actions.setTopItemVisible}
          onSetSectionVisible={actions.setSectionVisible}
          onReorderSections={actions.reorderSections}
          onResetLayout={actions.resetSidebarLayout}
        />
      )}
    </div>
  );
}
