// The workspace menu of the top bar. The full window has no sidebar column, so
// its pages are listed here, and the sidebar itself (pins, views, its own
// settings) opens as a sheet.

import { useState, type CSSProperties, type ReactElement } from "react";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import {
  BarChart3,
  Bot,
  FileText,
  Inbox,
  LayoutGrid,
  ListTodo,
  MessageSquare,
  Monitor,
  Package,
  PanelLeft,
  Settings,
  Sparkles,
  SquarePen,
  Users,
  Zap,
} from "@multica/ui/icons";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from "@multica/ui/components/ui/dropdown-menu";
import { useHostNav } from "@multica/views/extensions";
import { useT } from "@multica/views/i18n";
import { openCreateIssueForPath, RailWorkspaces, V1CompactNavSheet } from "@multica/views/layout";
import { AppLink, useNavigation } from "@multica/views/navigation";
import { UpdateRailEntry } from "@/components/update-notification";

export function WorkspaceMenu() {
  const { t } = useT("window");
  const { t: tl } = useT("layout");
  const p = useWorkspacePaths();
  const guest = useIsGuest(useCurrentWorkspace()?.id);
  const hostNav = useHostNav().filter((page) => page.sidebar !== false);
  const { pathname } = useNavigation();
  const [sidebar, setSidebar] = useState(false);

  const page = (href: string, label: string, icon: ReactElement) => (
    <DropdownMenuItem key={href} render={<AppLink href={href} />} aria-current={pathname === href ? "page" : undefined}>
      {icon}
      {label}
    </DropdownMenuItem>
  );

  const items = (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {guest ? null : (
          <DropdownMenuItem onClick={() => openCreateIssueForPath(pathname)}>
            <SquarePen />
            {tl(($) => $.sidebar.new_issue)}
          </DropdownMenuItem>
        )}
        {page(p.inbox(), guest ? tl(($) => $.nav.inbox) : tl(($) => $.nav.plan), <Inbox />)}
        {page(p.chat(), tl(($) => $.nav.chat), <MessageSquare />)}
        {page(p.issues(), tl(($) => $.nav.issues), <ListTodo />)}
        {page(p.myIssues(), tl(($) => $.nav.my_issues), <ListTodo />)}
        {page(p.projects(), tl(($) => $.nav.projects), <LayoutGrid />)}
        {guest ? null : page(p.docs(), tl(($) => $.nav.docs), <FileText />)}
        {guest ? null : page(p.autopilots(), tl(($) => $.nav.autopilots), <Zap />)}
        {hostNav.map(({ path, label, icon: Icon }) => page(p.host(path), label, <Icon />))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {guest ? null : (
          <>
            {page(p.agents(), tl(($) => $.nav.agents), <Bot />)}
            {page(p.squads(), tl(($) => $.nav.squads), <Users />)}
            {page(p.runtimes(), tl(($) => $.nav.runtimes), <Monitor />)}
            {page(p.skills(), tl(($) => $.nav.skills), <Sparkles />)}
            {page(p.apps(), tl(($) => $.nav.apps), <Package />)}
            {page(p.usage(), tl(($) => $.nav.usage), <BarChart3 />)}
          </>
        )}
        {page(p.settings(), tl(($) => $.nav.settings), <Settings />)}
        <DropdownMenuItem onClick={() => setSidebar(true)}>
          <PanelLeft />
          {t(($) => $.menu.sidebar)}
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );

  return (
    <div className="min-w-0" style={{ WebkitAppRegion: "no-drag" } as CSSProperties}>
      <RailWorkspaces
        variant="row"
        menuItems={items}
        // Below 901 px there is no room for the name: the avatar stands for it.
        className="max-[900px]:[&>.truncate]:sr-only"
      />
      <V1CompactNavSheet open={sidebar} onOpenChange={setSidebar} footerSlot={<UpdateRailEntry />} />
    </div>
  );
}
