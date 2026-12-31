"use client";

// The one column of a task's page: how it opens and closes, and the two
// sections only the full window has, time per step and the views asked for.

import { useEffect, useLayoutEffect, useRef } from "react";
import { useColumnFold, useColumnStore } from "@multica/core/panel";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Issue } from "@multica/core/types";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@multica/ui/components/ui/sheet";
import { useT } from "../../../i18n";
import { useStepTimes } from "../../../panel/blocks/time";
import { RightPanel } from "../../../panel/right-panel";
import { useTaskColumn } from "../../../panel/use-task-column";
import { useWindowHost } from "../../../window/window-host";
import { IssueSidebarCollapsible, IssueSidebarSectionHeader } from "../issue-sidebar-section";

/**
 * The column of the task in the middle of the window. It is the one the top
 * right button and the shortcut open, so the page has no button of its own.
 * Elsewhere (a peek, beside the center, the browser) `on` is false and the
 * page keeps its own sidebar.
 */
export function useTaskPageColumn(issueId: string, windowPage: boolean) {
  const host = useWindowHost();
  const on = windowPage && host?.place.kind === "issue" && host.place.id === issueId;
  const { over, visible, setVisible } = useTaskColumn();
  useEffect(() => useColumnStore.getState().setOverOpen(false), [issueId]);
  return {
    on,
    /** It lies over the page, as a sheet. */
    over: on && over,
    visible,
    setVisible,
    /** Whether the page's own side panel should be open. */
    inline: !over && visible,
  };
}

/** Keeps the page's side panel and the remembered choice saying the same. */
export function useColumnSync(
  column: ReturnType<typeof useTaskPageColumn>,
  pageOpen: boolean,
  toggle: () => void,
) {
  const { on, over, inline, setVisible } = column;
  const last = useRef({ inline, pageOpen });
  useLayoutEffect(() => {
    if (!on) return;
    const before = last.current;
    last.current = { inline, pageOpen };
    if (inline === pageOpen) return;
    // The page moved it (dragged shut): that is the new choice. Else follow.
    if (!over && before.inline === inline && before.pageOpen !== pageOpen) setVisible(pageOpen);
    else toggle();
  }, [on, over, inline, pageOpen, toggle, setVisible]);
}

/** The column over a narrow page. */
export function TaskColumnSheet({ column, children }: { column: ReturnType<typeof useTaskPageColumn>; children: React.ReactNode }) {
  const { t } = useT("tasks");
  return (
    <Sheet open={column.visible} onOpenChange={column.setVisible}>
      <SheetContent side="right" showCloseButton={false} className="w-[22rem] max-w-[calc(100vw-3rem)] gap-0 overflow-y-auto px-2 py-4 [scrollbar-gutter:stable]">
        <SheetHeader className="sr-only">
          <SheetTitle>{t(($) => $.task.column)}</SheetTitle>
          <SheetDescription>{t(($) => $.task.column_about)}</SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}

export function StepTimeSection({ issue }: { issue: Issue }) {
  const { t } = useT("issues");
  const [open, setOpen] = useColumnFold("step_time");
  const rows = useStepTimes(useWorkspaceId(), issue);
  if (!rows) return null;
  return (
    <div>
      <IssueSidebarSectionHeader title={t(($) => $.detail.section_step_time)} open={open} onOpenChange={setOpen} />
      <IssueSidebarCollapsible open={open}>
        <div className="px-4">{rows}</div>
      </IssueSidebarCollapsible>
    </div>
  );
}

export function ViewsSection({ issueId, projectId }: { issueId: string; projectId: string | null }) {
  const { t } = useT("issues");
  const [open, setOpen] = useColumnFold("views");
  return (
    <RightPanel
      place={{ kind: "issue", id: issueId, projectId }}
      column={({ tools, body }) => (
        <div>
          {/* Folded, a button would act on what nobody sees. */}
          <IssueSidebarSectionHeader title={t(($) => $.detail.section_views)} open={open} onOpenChange={setOpen} actions={open ? tools : undefined} />
          <IssueSidebarCollapsible open={open}>{body}</IssueSidebarCollapsible>
        </div>
      )}
    />
  );
}
