// The left column: the side list. A sheet in a narrow window.

import { useEffect } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@multica/ui/components/ui/sheet";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { useNavigation } from "@multica/views/navigation";
import { WindowSideList } from "@multica/views/window";
import { useActiveTabUrl } from "@/stores/tab-store";
import { modeOfUrl } from "./model";

function SideBody() {
  const front = modeOfUrl(useActiveTabUrl() ?? "/") ?? "tasks";
  // The home lists the discussions: what one opens there is one of them.
  const mode = front === "home" ? "talk" : front;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WindowSideList mode={mode} />
    </div>
  );
}

export function SideColumn() {
  const { t } = useT("window");
  const { open, isCompact, openMobile, setOpenMobile } = useSidebar();
  const { pathname } = useNavigation();

  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  if (isCompact) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent side="left" showCloseButton={false} className="w-72 max-w-[calc(100vw-3rem)] gap-0 bg-app-shell px-2 pt-2">
          <SheetHeader className="sr-only">
            <SheetTitle>{t(($) => $.side.label)}</SheetTitle>
            <SheetDescription>{t(($) => $.side.places)}</SheetDescription>
          </SheetHeader>
          <SideBody />
        </SheetContent>
      </Sheet>
    );
  }
  return (
    // Stays mounted while closed: the list keeps where it was scrolled to.
    <aside
      data-slot="window-side"
      aria-label={t(($) => $.side.label)}
      inert={!open}
      className={cn("relative shrink-0", open ? "w-73" : "w-0")}
    >
      <div
        className={cn(
          "absolute inset-y-0 right-0 flex w-73 flex-col pt-1 pr-2 pl-0 transition-[translate,opacity] duration-200 ease-ui-out motion-reduce:transition-none",
          !open && "pointer-events-none -translate-x-4 opacity-0",
        )}
      >
        <SideBody />
      </div>
    </aside>
  );
}
