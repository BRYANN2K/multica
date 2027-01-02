"use client";

import { useMemo } from "react";
import {
  AppWindow,
  Bell,
  FolderGit2,
  Keyboard,
  Monitor,
  Palette,
  Settings,
  SlidersHorizontal,
  Tags,
  User,
} from "@multica/ui/icons";
import { useT } from "../../../i18n";
import type { SettingsScopeGroupMeta, SettingsTabMeta, VisibleSettingsTab } from "../use-settings-tabs";
import { SECTION_GROUP, SECTION_IDS, visibleBlocks, type SectionGroup, type SectionId } from "./sections";
import { useSectionTitle } from "./use-section-title";
import { simpleSettings, useSettingsState } from "./use-settings-state";

const SECTION_ICON: Record<SectionId, SettingsTabMeta["icon"]> = {
  you: User,
  appearance: Palette,
  notifications: Bell,
  shortcuts: Keyboard,
  workspace: Settings,
  tasks: Tags,
  connections: FolderGit2,
  agents: Monitor,
  tools: AppWindow,
  advanced: SlidersHorizontal,
};

const WIDE: ReadonlySet<SectionId> = new Set(["workspace", "tasks"]);

interface Nav {
  groups: SettingsScopeGroupMeta[];
  tabs: VisibleSettingsTab[];
  tabByValue: ReadonlyMap<string, VisibleSettingsTab>;
}

/**
 * The navigation in ten sections. The pages of before stay listed, so search and
 * old addresses still reach them: each answers with the name of its section.
 */
export function useSimpleNav(before: Nav): Nav {
  const { t } = useT("settings");
  const simple = simpleSettings();
  const devicePages = useMemo(
    () => before.tabs.filter((tab) => tab.scopeKey === "device").map((tab) => tab.value),
    [before.tabs],
  );
  const state = useSettingsState(devicePages);
  const title = useSectionTitle();

  return useMemo(() => {
    if (!simple) return before;
    const blocks = visibleBlocks(state);
    const workspaceLabel = before.groups.find((group) => group.key === "workspace")?.label ?? t(($) => $.page.workspace_fallback);
    const groupLabel: Record<SectionGroup, string> = {
      personal: t(($) => $.sections.title.you),
      workspace: workspaceLabel,
      device: t(($) => $.page.groups.device),
    };
    const sectionMeta = (id: SectionId): VisibleSettingsTab => ({
      value: id,
      label: title(id),
      icon: SECTION_ICON[id],
      wide: WIDE.has(id),
      scopeKey: SECTION_GROUP[id],
      scopeLabel: groupLabel[SECTION_GROUP[id]],
      scopeNavLabel: groupLabel[SECTION_GROUP[id]],
    });
    const sections = SECTION_IDS.filter((id) => blocks.some((block) => block.section === id)).map(sectionMeta);
    const byValue = new Map(sections.map((section) => [section.value, section]));
    const groups = (["personal", "workspace", "device"] as const).flatMap<SettingsScopeGroupMeta>((key) => {
      const entries = sections.filter((section) => section.scopeKey === key);
      return entries.length ? [{ key, label: groupLabel[key], subgroups: [{ key, entries }] }] : [];
    });

    const tabs = [...sections];
    const tabByValue = new Map<string, VisibleSettingsTab>(byValue);
    for (const block of blocks) {
      const section = byValue.get(block.section)!;
      const old = before.tabByValue.get(block.page);
      if (!old || byValue.has(block.page)) continue;
      if (!tabByValue.has(block.page)) {
        tabs.push({ ...old, scopeKey: section.scopeKey });
        // Outside the settings page (⌘K) a result says which section holds it.
        tabByValue.set(block.page, { ...section, value: block.page, scopeNavLabel: section.label });
      }
    }
    return { groups, tabs, tabByValue };
  }, [before, simple, state, t, title]);
}
