// The left column: the side list, and at its foot the account and the pages the
// sidebar kept at hand. A sheet in a narrow window.

import { useEffect, type ReactElement } from "react";
import { useInboxUnreadCount } from "@multica/core/inbox/queries";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { BarChart3, Bell, Bot, LayoutGrid, Monitor, Settings } from "@multica/ui/icons";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@multica/ui/components/ui/sheet";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { AccountMenu } from "@multica/views/layout";
import { AppLink, useNavigation } from "@multica/views/navigation";
import { WindowSideList } from "@multica/views/window";
import { useActiveTabUrl } from "@/stores/tab-store";
import { modeOfUrl } from "./model";

/** The pages at the foot of the list. */
function Places() {
  const { t } = useT("window");
  const { t: tl } = useT("layout");
  const p = useWorkspacePaths();
  const wsId = useCurrentWorkspace()?.id;
  const guest = useIsGuest(wsId);
  const { pathname } = useNavigation();

  const place = (href: string, label: string, icon: ReactElement) => {
    const here = pathname === href || pathname.startsWith(`${href}/`);
    return (
      <TooltipHint key={href} label={label} side="top">
        <AppLink
          href={href}
          aria-label={label}
          aria-current={here ? "page" : undefined}
          className={cn(
            "relative flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-100 hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
            here && "bg-surface-selected text-foreground",
          )}
        >
          {icon}
        </AppLink>
      </TooltipHint>
    );
  };

  return (
    <nav aria-label={t(($) => $.side.places)} className="flex shrink-0 items-center gap-1 border-t py-2">
      <AccountMenu variant="icon" />
      <div className="ml-auto flex items-center gap-1">
        {guest ? null : (
          <>
            {place(p.agents(), tl(($) => $.nav.agents_and_squads), <Bot className="size-3.5" />)}
            {place(p.runtimes(), tl(($) => $.nav.runtimes), <Monitor className="size-3.5" />)}
            {place(p.apps(), tl(($) => $.nav.apps), <LayoutGrid className="size-3.5" />)}
            {place(p.usage(), tl(($) => $.nav.usage), <BarChart3 className="size-3.5" />)}
          </>
        )}
        <Notifications render={(unread) => place(p.inbox(), unread, <Bell className="size-3.5" />)} />
        {place(p.settings(), tl(($) => $.nav.settings), <Settings className="size-3.5" />)}
      </div>
    </nav>
  );
}

function Notifications({ render }: { render: (label: string) => ReactElement }) {
  const { t } = useT("window");
  const count = useInboxUnreadCount(useCurrentWorkspace()?.id);
  return (
    <span className="relative flex">
      {render(count ? t(($) => $.side.notifications_unread, { count }) : t(($) => $.side.notifications))}
      {count ? <span aria-hidden className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-brand" /> : null}
    </span>
  );
}

function SideBody() {
  const mode = modeOfUrl(useActiveTabUrl() ?? "/") ?? "tasks";
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">
        <WindowSideList mode={mode} />
      </div>
      <Places />
    </>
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
