// The workspace menu of the top bar: the workspaces. The pages are reached from
// the switch and the side list; the former sidebar still opens as a sheet, for
// what only it holds.

import { useState, type CSSProperties } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@multica/ui/components/ui/dropdown-menu";
import { PanelLeft } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { RailWorkspaces, V1CompactNavSheet } from "@multica/views/layout";
import { UpdateRailEntry } from "@/components/update-notification";

export function WorkspaceMenu() {
  const { t } = useT("window");
  const [sidebar, setSidebar] = useState(false);

  const items = (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => setSidebar(true)}>
        <PanelLeft />
        {t(($) => $.menu.sidebar)}
      </DropdownMenuItem>
    </>
  );

  return (
    <div className="min-w-0" style={{ WebkitAppRegion: "no-drag" } as CSSProperties}>
      <RailWorkspaces
        variant="row"
        menuItems={items}
        // Below 901 px there is no room for the name: the avatar stands for it, alone,
        // so nothing spills onto the buttons beside it.
        className="max-[900px]:gap-0 max-[900px]:px-0.5 max-[900px]:[&>.truncate]:sr-only max-[900px]:[&>svg]:hidden"
      />
      <V1CompactNavSheet open={sidebar} onOpenChange={setSidebar} footerSlot={<UpdateRailEntry />} />
    </div>
  );
}
