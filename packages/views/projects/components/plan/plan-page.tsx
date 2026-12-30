"use client";

import type { ReactNode } from "react";
import { Bell, Gauge, Settings } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { useWindowStore } from "@multica/core/window";
import { useIsMobile } from "@multica/ui/hooks/use-mobile";
import { useHostNav } from "../../../extensions/host-nav";
import { useHostSettings } from "../../../extensions/host-settings";
import { useT } from "../../../i18n";
import { inboxTabHref } from "../../../inbox/components/inbox-view";
import { IssuePeekHost } from "../../../issues/components/issue-peek";
import { PageHeader } from "../../../layout/page-header";
import { AppLink, useNavigation } from "../../../navigation";
import { useWindowHost } from "../../../window/window-host";
import { RESULTS_PATH } from "../scoreboard/results-path";
import { PhonePlan } from "./phone";
import { PilotPage } from "./pilot-page";
import { PlanView } from "./plan-view";

/** What waits for me, what runs and what is stuck, across every project. */
export function PlanPage() {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  // Only the desktop app watches cards, so only it has something to set.
  const hasSettings = useHostSettings().some((page) => page.value === "plan");
  const hasResults = useHostNav().some((page) => page.path === RESULTS_PATH);
  // In the full window the plan reads one decision at a time; all of it is one step away.
  // A web browser has no window to lend: it keeps the page of today.
  const host = useWindowHost();
  const windowed = useWindowStore((s) => s.enabled) && !!host;
  const { searchParams } = useNavigation();
  const { t: tPilot } = useT("pilot");
  if (windowed && searchParams.get("plan") !== "all") return <PilotPage />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        <h1 className="min-w-0 flex-1 truncate text-label font-medium">{t(($) => $.title)}</h1>
        {windowed && (
          <Button size="sm" variant="ghost" className="text-muted-foreground" render={<AppLink href={paths.inbox()} />} nativeButton={false}>
            {tPilot(($) => $.title)}
          </Button>
        )}
        {hasResults && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            render={<AppLink href={paths.host(RESULTS_PATH)} />}
            nativeButton={false}
          >
            <Gauge />
            {t(($) => $.score.title)}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground"
          render={<AppLink href={inboxTabHref(paths, "inbox")} />}
          nativeButton={false}
        >
          <Bell />
          {t(($) => $.notifications)}
        </Button>
        {hasSettings && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t(($) => $.settings.open)}
            render={<AppLink href={`${paths.settings()}?tab=plan`} />}
            nativeButton={false}
          >
            <Settings />
          </Button>
        )}
      </PageHeader>
      <IssuePeekHost>
        <PlanView />
      </IssuePeekHost>
    </div>
  );
}

/**
 * The first entry of the sidebar. It opens the plan; a link to a notification
 * or to one of the Inbox's lists still opens `inbox`. Guests read too little
 * for a plan, so they keep the Inbox. On a phone, the link of a notification
 * opens what it asks to decide.
 */
export function PlanOrInbox({ inbox }: { inbox: ReactNode }) {
  const { searchParams } = useNavigation();
  const guest = useIsGuest(useWorkspaceId());
  const phone = useIsMobile();
  if (guest || searchParams.has("view")) return inbox;
  if (phone) return <PhonePlan issueId={searchParams.get("issue")} inbox={inbox} />;
  return searchParams.has("issue") ? inbox : <PlanPage />;
}
