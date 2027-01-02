"use client";

// Everything that is not a task, in one list: the space's own pages, then the
// settings' sections. Each entry shows the page as it is.

import { useQuery } from "@tanstack/react-query";
import { autopilotListOptions } from "@multica/core/autopilots/queries";
import { docTreeOptions } from "@multica/core/docs";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { agentListOptions, skillListOptions } from "@multica/core/workspace/queries";
import {
  AppWindow,
  Bell,
  BookOpenText,
  Bot,
  FileText,
  FolderGit2,
  Gauge,
  Keyboard,
  Monitor,
  Palette,
  Repeat,
  Server,
  SlidersHorizontal,
  User,
  Users,
  Workflow,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { AccountMenu } from "../../layout/account-menu";
import { AppLink } from "../../navigation";
import { countRuntimeMachines } from "../../runtimes/components/runtime-machines";
import { useDesktopDeviceSettingsTabs } from "../../settings/components/use-settings-tabs";
import { resolveSettingsLocation } from "../../settings/components/settings-navigation";
import { placeOf, visibleBlocks, type SectionId } from "../../settings/components/simple/sections";
import { useSectionTitle } from "../../settings/components/simple/use-section-title";
import { useSettingsState } from "../../settings/components/simple/use-settings-state";
import { SPACE_ENTRIES, spaceEntryOf, type SpaceEntry } from "./space-model";

/** The settings' sections in the order of the list: what makes the work comes first. */
const SECTIONS: readonly SectionId[] = [
  "tasks",
  "connections",
  "workspace",
  "appearance",
  "you",
  "notifications",
  "shortcuts",
  "tools",
  "agents",
  "advanced",
];

const SECTION_ICON: Record<SectionId, IconComponent> = {
  tasks: Workflow,
  connections: FolderGit2,
  workspace: Users,
  appearance: Palette,
  you: User,
  notifications: Bell,
  shortcuts: Keyboard,
  tools: AppWindow,
  agents: Monitor,
  advanced: SlidersHorizontal,
};

const ROW =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-body text-foreground outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

function Row({ href, icon: Icon, label, count, lit }: { href: string; icon: IconComponent; label: string; count?: number; lit: boolean }) {
  return (
    <li>
      <AppLink href={href} aria-current={lit ? "page" : undefined} className={cn(ROW, lit && "bg-surface-selected font-medium")}>
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {!!count && <span className="text-caption text-muted-foreground tabular-nums">{count}</span>}
      </AppLink>
    </li>
  );
}

const HEADING = "px-2 pb-1.5 text-caption text-muted-foreground";

/** `url` is the address of the page in front, one of the space. */
export function StudioSpaceList({ wsId, url }: { wsId: string; url: string }) {
  const { t } = useT("window");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const entry = spaceEntryOf(url);
  const sectionTitle = useSectionTitle();

  const devicePages = useDesktopDeviceSettingsTabs().map((tab) => tab.value);
  const state = useSettingsState(devicePages);
  const shown = new Set(visibleBlocks(state).map((block) => block.section));
  let section: SectionId | null = null;
  if (entry === "settings") {
    const query = new URLSearchParams(url.split("#")[0]!.split("?")[1] ?? "");
    const location = resolveSettingsLocation(query);
    // The address of the statuses page of before resolves to the workflows page: keep it apart.
    const named = query.get("tab") === "issue-statuses" ? "issue-statuses" : location.tab;
    section = placeOf(named, location.section, state).section;
  }

  const agents = useQuery({ ...agentListOptions(wsId), enabled: !guest }).data?.filter((agent) => !agent.archived_at).length;
  const runtimes = useQuery({ ...runtimeListOptions(wsId), enabled: !guest }).data;
  const skills = useQuery({ ...skillListOptions(wsId), enabled: !guest }).data?.length;
  const { data: docs } = useQuery({ ...docTreeOptions(wsId), select: (tree) => tree.docs.length });
  // The dock has this entry for everyone but a guest.
  const automations = useQuery({ ...autopilotListOptions(wsId), enabled: guest }).data?.length;
  // What the person hid from the sidebar stays hidden here.
  const { showDocs, showAutomation } = useV1SidebarPrefs(wsId);

  const space: Record<SpaceEntry, { href: string; icon: IconComponent; label: string; count?: number; shown: boolean }> = {
    agents: { href: paths.agents(), icon: Bot, label: tLayout(($) => $.nav.agents), count: agents, shown: !guest },
    machines: { href: paths.runtimes(), icon: Server, label: tLayout(($) => $.nav.runtimes), count: runtimes && countRuntimeMachines(runtimes), shown: !guest },
    skills: { href: paths.skills(), icon: BookOpenText, label: tLayout(($) => $.nav.skills), count: skills, shown: !guest },
    documents: { href: paths.docs(), icon: FileText, label: t(($) => $.studio.documents), count: docs, shown: showDocs },
    automations: { href: paths.autopilots(), icon: Repeat, label: tLayout(($) => $.nav.autopilots), count: automations, shown: guest && showAutomation },
    usage: { href: paths.usage(), icon: Gauge, label: t(($) => $.studio.usage), shown: !guest },
  };

  return (
    <nav aria-label={t(($) => $.studio.space_list)} data-slot="studio-space" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-3 pb-2">
        <h2 className={HEADING}>{t(($) => $.studio.space)}</h2>
        <ul className="space-y-px">
          {SPACE_ENTRIES.filter((id) => space[id].shown).map((id) => (
            <Row key={id} {...space[id]} lit={entry === id} />
          ))}
        </ul>
        <h2 className={cn(HEADING, "pt-4")}>{tLayout(($) => $.nav.settings)}</h2>
        <ul className="space-y-px">
          {SECTIONS.filter((id) => shown.has(id)).map((id) => (
            <Row key={id} href={`${paths.settings()}?tab=${id}`} icon={SECTION_ICON[id]} label={sectionTitle(id)} lit={section === id} />
          ))}
        </ul>
      </div>
      <div className="shrink-0 border-t border-border p-2">
        <AccountMenu variant="row" />
      </div>
    </nav>
  );
}
