"use client";

import { useWorkspacePaths } from "@multica/core/paths";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Settings } from "@multica/ui/icons";
import { useT } from "../i18n";
import { AccountMenu } from "../layout/account-menu";
import { AppLink, useNavigation } from "../navigation";
import { SideDoors } from "./side-doors";
import { SideQuotas } from "./side-quotas";
import { SIDE_ICON_BUTTON } from "./side-styles";

/** The person, the pages about the workspace itself, and a warning when there is one. */
export function SideFooter({ wsId, guest }: { wsId: string; guest: boolean }) {
  const { t } = useT("layout");
  const paths = useWorkspacePaths();
  const { pathname } = useNavigation();
  const settings = paths.settings();
  const label = t(($) => $.nav.settings);

  return (
    <div className="mt-auto shrink-0 pt-1">
      <SideQuotas wsId={wsId} guest={guest} />
      <div className="flex items-center gap-1 border-t border-border py-1">
        <AccountMenu variant="dock" />
        <div className="ml-auto flex items-center">
          <SideDoors wsId={wsId} />
          <TooltipHint label={label} side="top">
            <AppLink
              href={settings}
              aria-label={label}
              aria-current={pathname === settings || pathname.startsWith(`${settings}/`) ? "page" : undefined}
              className={SIDE_ICON_BUTTON}
            >
              <Settings aria-hidden className="size-4" />
            </AppLink>
          </TooltipHint>
        </div>
      </div>
    </div>
  );
}
