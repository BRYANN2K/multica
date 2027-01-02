"use client";

/**
 * What one block of a section shows: a page of before, part of one, or a door.
 * Which of its parts are shown is `blockShape`'s to say.
 */

import type { ReactNode } from "react";
import { useChatStore } from "@multica/core/chat";
import { getSecretScanningExtension, useHostSettings, type HostSettingsPage } from "../../../extensions";
import { useT } from "../../../i18n";
import { WorkflowsTab } from "../../../workflows/workflows-tab";
import { AccountTab } from "../account-tab";
import { AppearanceTab } from "../appearance-tab";
import { BillingTab } from "../billing-tab";
import { ChannelsTab } from "../channels-tab";
import { CodeTab } from "../code-tab";
import { DeveloperAccessTab } from "../developer-access-tab";
import { FullWindowRow } from "../full-window-row";
import { KeyboardShortcutsTab } from "../keyboard-shortcuts-tab";
import { McpTab } from "../mcp-tab";
import { MembersTab } from "../members-tab";
import { NotificationsTab } from "../notifications-tab";
import { PluginsTab } from "../plugins-tab";
import { PreferencesTab } from "../preferences-tab";
import { QuickActionsTab } from "../quick-actions-tab";
import { QuickChatAgentRow } from "../quick-chat-agent-row";
import { settingsHref } from "../settings-navigation";
import { SettingsCard, SettingsSection } from "../settings-layout";
import { TaxonomyTab } from "../taxonomy-tab";
import { VoiceInputTab } from "../voice-input-tab";
import { WorkspaceTab } from "../workspace-tab";
import { useNavigation } from "../../../navigation";
import { SideListSettings } from "../../../window/side-settings";
import { SettingsBlockContext, useSettingsBlock, type SettingsBlock } from "./block-context";
import { AppsDoor, FactoryDoor, MachineDoors, PeopleDoors, ProjectReposList, StatusLibrary } from "./doors";
import type { BlockDef, SettingsState } from "./sections";
import { StudioSteps } from "./studio-steps";

export interface DevicePage {
  value: string;
  label: string;
  content: ReactNode;
}

type Shape = Omit<SettingsBlock, "busy" | "slot" | "setSlot">;

/** The parts and lines of a page that a block keeps. */
export function blockShape(id: string, state: SettingsState, accountEnd: HTMLElement | null): Shape {
  switch (id) {
    case "account":
      return { saves: true, move: { anchor: "danger", to: accountEnd } };
    case "region":
      return { only: ["region", "desktop-links"] };
    case "chat":
      // The floating window only exists in the classic layout.
      return { only: ["chat-agents"], hiddenRows: state.classic ? ["default-agent"] : ["default-agent", "chat"] };
    case "appearance":
      return { hiddenRows: ["full-window"] };
    case "general":
      return { saves: true, without: ["danger"] };
    case "new-task":
      // Tabs only open by themselves where the window has tabs.
      return { only: ["issue-opening"], hiddenRows: state.classic || state.fullWindowOff ? [] : ["new-tab"] };
    case "reading":
      return { only: ["comments"] };
    case "classic":
      return { only: ["layout"] };
    case "danger":
      return { saves: true, only: ["danger"] };
    default:
      return {};
  }
}

/** The plan's page, with what changing the decision label does said on its line. */
function Thresholds({ page }: { page: HostSettingsPage }) {
  const { t } = useT("settings");
  const block = useSettingsBlock();
  const noted = block && { ...block, notes: { decision: t(($) => $.sections.thresholds_note) } };
  return (
    <SettingsBlockContext.Provider value={noted}>
      <page.Content />
    </SettingsBlockContext.Provider>
  );
}

/** The default agent: one choice, in plain words. */
function DefaultAgent({ state }: { state: SettingsState }) {
  const { t } = useT("settings");
  const floating = useChatStore((s) => s.floatingChatEnabled);
  return (
    <SettingsSection>
      <SettingsCard>
        <QuickChatAgentRow
          named={{
            label: t(($) => $.sections.default_agent.label),
            description: t(($) => $.sections.default_agent.hint),
            enabled: !state.classic || floating,
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

/** The lines of the full window's side list: how many agents and tasks it shows. */
function SideListBlock() {
  const { t } = useT("window");
  return (
    <SettingsSection title={t(($) => $.settings.side_list)} anchor="side-list">
      <SettingsCard>
        <SideListSettings />
      </SettingsCard>
    </SettingsSection>
  );
}

export function BlockContent({
  block,
  state,
  devicePages,
}: {
  block: BlockDef;
  state: SettingsState;
  devicePages: readonly DevicePage[];
}) {
  const navigation = useNavigation();
  const hostPages = useHostSettings();
  const manages = state.role === "owner" || state.role === "admin";

  switch (block.id) {
    case "account":
      return <AccountTab />;
    case "region":
    case "chat":
    case "new-task":
    case "reading":
      return <PreferencesTab />;
    case "classic":
      return (
        <div className="space-y-4">
          <SettingsSection>
            <SettingsCard>
              <FullWindowRow />
            </SettingsCard>
          </SettingsSection>
          {state.canToggleLayout ? <PreferencesTab /> : null}
        </div>
      );
    case "appearance":
      return (
        <>
          <AppearanceTab />
          {!state.classic && !state.fullWindowOff && <SideListBlock />}
        </>
      );
    case "notifications":
      return <NotificationsTab />;
    case "shortcuts":
      return <KeyboardShortcutsTab />;
    case "general":
    case "danger":
      return <WorkspaceTab />;
    case "members":
      return <MembersTab />;
    case "billing":
      return <BillingTab />;
    case "people-doors":
      return (
        <PeopleDoors
          guestsHref={
            manages && state.guests
              ? settingsHref(navigation.pathname, navigation.searchParams, "members", { section: "guests" })
              : null
          }
        />
      );
    case "factory":
      return state.studio ? <StudioSteps /> : <FactoryDoor />;
    case "taxonomy":
      return <TaxonomyTab />;
    case "quick-actions":
      return <QuickActionsTab />;
    case "step-library":
      return <StatusLibrary />;
    case "code":
      return <CodeTab />;
    case "project-repos":
      return <ProjectReposList />;
    case "mcp":
      return <McpTab />;
    case "plugins":
      return <PluginsTab />;
    case "channels":
      return <ChannelsTab />;
    case "apps-door":
      return <AppsDoor />;
    case "default-agent":
      return <DefaultAgent state={state} />;
    case "machine-doors":
      return <MachineDoors />;
    case "voice":
      return <VoiceInputTab />;
    case "developer-access":
      return <DeveloperAccessTab />;
    case "security": {
      const extension = getSecretScanningExtension()?.settings;
      return extension ? <extension.Content /> : null;
    }
    case "thresholds": {
      const page = hostPages.find((entry) => entry.value === block.page);
      return page ? <Thresholds page={page} /> : null;
    }
    default: {
      const page = hostPages.find((entry) => entry.value === block.page);
      if (page) return <page.Content />;
      return devicePages.find((entry) => entry.value === block.page)?.content ?? null;
    }
  }
}

/** A workflow or one app's setup, opened from a block, takes the whole page. */
export function DetailContent({ blockId }: { blockId: "factory" | "channels" }) {
  return blockId === "factory" ? <WorkflowsTab /> : <ChannelsTab />;
}
