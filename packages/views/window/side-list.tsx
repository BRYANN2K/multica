"use client";

import type { ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIsGuest } from "@multica/core/permissions";
import type { WindowMode } from "@multica/core/window";
import { useT } from "../i18n";
import { usePlan } from "../projects/components/plan/use-plan";
import { SideFooter } from "./side-footer";
import { SideAgent, SideDoors } from "./side-header";
import { SideTalk } from "./side-talk";
import { SideTasks } from "./side-tasks";

function Tasks({ wsId, guest }: { wsId: string; guest: boolean }) {
  const plan = usePlan(wsId);
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 pb-2">
        <SideAgent wsId={wsId} cards={plan.cards} />
        <SideDoors wsId={wsId} />
      </div>
      <SideTasks wsId={wsId} plan={plan} guest={guest} />
    </>
  );
}

function Talk({ wsId }: { wsId: string }) {
  const { t } = useT("pilot");
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 pb-2">
        <h2 className="truncate px-2 text-body font-semibold text-foreground">{t(($) => $.side.chats)}</h2>
        <SideDoors wsId={wsId} />
      </div>
      <SideTalk wsId={wsId} />
    </>
  );
}

/**
 * The list on the left of the window: tasks by project, or chats by agent.
 * `footerSlot` is what the host keeps at the foot of its sidebar.
 */
export function WindowSideList({ mode, footerSlot }: { mode: WindowMode; footerSlot?: ReactNode }) {
  const { t } = useT("pilot");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  return (
    <nav aria-label={t(($) => $.side.label)} className="flex h-full min-h-0 w-full flex-col px-2 pt-1">
      {mode === "talk" && !guest ? <Talk wsId={wsId} /> : <Tasks wsId={wsId} guest={guest} />}
      <SideFooter wsId={wsId} guest={guest} slot={footerSlot} />
    </nav>
  );
}
