"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { docTreeOptions } from "@multica/core/docs";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { cn } from "@multica/ui/lib/utils";
import { FileText, Zap, type IconComponent } from "@multica/ui/icons";
import { HostNavBadge, useHostNav } from "../extensions";
import { useT } from "../i18n";
import { AppLink, useNavigation } from "../navigation";
import { SIDE_ICON_BUTTON } from "./side-styles";

function Door({ href, icon: Icon, label, badge }: { href: string; icon: IconComponent; label: string; badge?: ReactNode }) {
  const { pathname } = useNavigation();
  return (
    <TooltipHint label={label} side="top">
      <AppLink
        href={href}
        aria-label={label}
        aria-current={pathname === href ? "page" : undefined}
        // The number sits beside its icon and widens the button: on a corner, two digits covered the next one.
        className={cn(SIDE_ICON_BUTTON, badge && "w-auto min-w-7 gap-1 px-1.5")}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {badge && <span className="flex text-micro tabular-nums empty:hidden">{badge}</span>}
      </AppLink>
    </TooltipHint>
  );
}

/** Ways into the pages that hold work: the host's own, documents, automations. */
export function SideDoors({ wsId }: { wsId: string }) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const pages = useHostNav().filter((page) => page.sidebar !== false);
  const { data: docs } = useQuery({ ...docTreeOptions(wsId), select: (tree) => tree.docs.length });
  const { data: automations } = useQuery(autopilotListOptions(wsId));
  // What the person hid from the sidebar stays hidden here.
  const { showDocs, showAutomation } = useV1SidebarPrefs(wsId);
  const counted = (label: string, count: number | undefined) =>
    count ? t(($) => $.side.counted, { label, count }) : label;

  return (
    <div className="flex shrink-0 items-center">
      {pages.map(({ path, label, icon, Badge }) => (
        <Door key={path} href={paths.host(path)} icon={icon} label={label} badge={Badge ? <HostNavBadge Badge={Badge} /> : null} />
      ))}
      {showDocs && <Door href={paths.docs()} icon={FileText} label={counted(t(($) => $.side.documents), docs)} />}
      {showAutomation && (
        <Door href={paths.autopilots()} icon={Zap} label={counted(t(($) => $.side.automations), automations?.length)} />
      )}
    </div>
  );
}
