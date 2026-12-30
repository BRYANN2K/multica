"use client";

import type { ReactNode } from "react";
import { useInboxUnreadCount } from "@multica/core/inbox/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { BarChart3, Bell, Blocks, Monitor, Settings, Users, type IconComponent } from "@multica/ui/icons";
import { TrialStatus } from "../billing/trial-status";
import { useT } from "../i18n";
import { inboxTabHref } from "../inbox/components/inbox-view";
import { AccountMenu } from "../layout/account-menu";
import { useOwnOfflineRunsAlert } from "../layout/panels/team-status";
import { RealtimeConnectionStatus } from "../layout/realtime-status";
import { AppLink, useNavigation } from "../navigation";
import { RuntimeQuotaStatus } from "../runtimes/components/runtime-quota-popover";
import { SideMoreMenu } from "./side-more-menu";
import { SIDE_ICON_BUTTON } from "./side-styles";

function Entry({
  href,
  icon: Icon,
  label,
  current,
  children,
}: {
  href: string;
  icon: IconComponent;
  label: string;
  current: boolean;
  children?: ReactNode;
}) {
  return (
    <TooltipHint label={label} side="top">
      <AppLink href={href} aria-label={label} aria-current={current ? "page" : undefined} className={SIDE_ICON_BUTTON}>
        <Icon aria-hidden className="size-4" />
        {children}
      </AppLink>
    </TooltipHint>
  );
}

/** The person, then the pages about the workspace itself. */
export function SideFooter({ wsId, guest, slot }: { wsId: string; guest: boolean; slot?: ReactNode }) {
  const { t } = useT("pilot");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const { pathname, searchParams } = useNavigation();
  const unread = useInboxUnreadCount(wsId);
  const offline = useOwnOfflineRunsAlert(guest ? undefined : wsId);
  const within = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const notifications = t(($) => $.side.notifications);
  const machines = tLayout(($) => $.nav.runtimes);

  return (
    <div className="shrink-0 pt-2">
      <div className="flex flex-col gap-1 pb-1 empty:hidden">
        <RealtimeConnectionStatus />
        {!guest && <TrialStatus wsId={wsId} />}
        {slot}
      </div>
      <div className="flex items-center gap-1 border-t border-border py-1">
        <AccountMenu variant="dock" />
        <div className="ml-auto flex items-center">
          {!guest && (
            <>
              <Entry href={paths.agents()} icon={Users} label={tLayout(($) => $.nav.agents_and_squads)} current={within(paths.agents())} />
              <Entry href={paths.runtimes()} icon={Monitor} label={offline ? offline.label : machines} current={within(paths.runtimes())}>
                {offline && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-warning" />}
              </Entry>
              <Entry href={paths.skills()} icon={Blocks} label={t(($) => $.side.skills)} current={within(paths.skills())} />
              <Entry href={paths.usage()} icon={BarChart3} label={tLayout(($) => $.nav.usage)} current={within(paths.usage())} />
              <div className="flex shrink-0 empty:hidden">
                <RuntimeQuotaStatus wsId={wsId} variant="v1-inline" />
              </div>
            </>
          )}
          <Entry
            href={inboxTabHref(paths, "inbox")}
            icon={Bell}
            label={unread > 0 ? t(($) => $.side.counted, { label: notifications, count: unread }) : notifications}
            current={pathname === paths.inbox() && searchParams.get("view") === "inbox"}
          >
            {unread > 0 && (
              <span aria-hidden className="absolute -top-1 -right-1 min-w-4 rounded-full bg-warning px-1 text-center text-micro font-semibold text-background tabular-nums">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Entry>
          <Entry href={paths.settings()} icon={Settings} label={tLayout(($) => $.nav.settings)} current={within(paths.settings())} />
          <SideMoreMenu wsId={wsId} guest={guest} />
        </div>
      </div>
    </div>
  );
}
