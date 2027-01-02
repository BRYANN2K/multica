"use client";

/**
 * Search in ten sections: every control by its words, in the language of the app
 * and in English, the names of the pages of before included, and nothing that is
 * not on screen.
 */

import { useMemo } from "react";
import { SHORTCUT_ACTIONS } from "@multica/core/shortcuts";
import { useWindowStore } from "@multica/core/window";
import { useT } from "../../../i18n";
import enFirst from "../../../locales/en/first.json";
import enIssues from "../../../locales/en/issues.json";
import enLayout from "../../../locales/en/layout.json";
import enSettings from "../../../locales/en/settings.json";
import enWindow from "../../../locales/en/window.json";
import type { SettingsSearchEntry } from "../settings-search";
import { blockIdOf, SECTION_IDS, visibleBlocks, type SettingsState } from "./sections";
import { ROW_PREFIX } from "./use-reveal-line";
import { simpleSettings, useSettingsStateFor } from "./use-settings-state";

const DEVICE_PAGES = ["daemon", "storage", "updates"];

interface Line {
  tab: string;
  /** Without one, the line is found by its words. */
  anchor?: string;
  title: string;
  english: string;
  description?: string;
  also?: readonly string[];
  when?: boolean;
}

/** Whether what an entry leads to is on screen. */
export function entryShown(entry: SettingsSearchEntry, ids: ReadonlySet<string>, state: SettingsState): boolean {
  const section = (SECTION_IDS as readonly string[]).includes(entry.tab);
  // A section of the side list, not a line of it.
  if (section && !entry.anchor && !entry.integration) return true;
  if (entry.tab === "preferences") {
    if (entry.anchor === "chat") return state.classic && ids.has("chat");
    if (entry.anchor === "new-tab") return state.classic || state.fullWindowOff;
    if (entry.anchor === "layout") return state.canToggleLayout;
  }
  const id = blockIdOf(entry.tab, entry.anchor ?? null);
  return !id || ids.has(id);
}

export function useSimpleSearch<E extends SettingsSearchEntry>(
  entries: E[],
  pages: readonly { value: string }[],
  role: SettingsState["role"],
): SettingsSearchEntry[] {
  const simple = simpleSettings();
  const devicePages = useMemo(
    () => DEVICE_PAGES.filter((page) => pages.some((entry) => entry.value === page)),
    [pages],
  );
  const state = useSettingsStateFor(role, devicePages);
  const studio = useWindowStore((s) => s.frame === "studio");
  const { t } = useT("settings");
  const { t: tWindow } = useT("window");
  const { t: tFirst } = useT("first");
  const { t: tLayout } = useT("layout");
  const { t: tIssues } = useT("issues");

  return useMemo(() => {
    if (!simple) return entries;
    const ids = new Set(visibleBlocks(state).map((block) => block.id));
    const manages = state.role === "owner" || state.role === "admin";
    const fullWindow = !state.classic;
    const windowOn = fullWindow && !state.fullWindowOff;
    const appearance = "appearance";
    const daemon = enSettings.desktop.daemon;
    const updates = enSettings.desktop.updates;
    const scene = (label: string, english: string): Line => ({ tab: appearance, title: label, english });

    const lines: Line[] = [
      { tab: "profile", title: t(($) => $.account.email_label), english: enSettings.account.email_label },
      { tab: "workspace", anchor: "logo", title: t(($) => $.workspace.logo_label), english: enSettings.workspace.logo_label },
      {
        tab: "workspace",
        anchor: "squads",
        title: t(($) => $.sections.door.squads),
        english: enSettings.sections.door.squads,
      },
      {
        tab: "workspace",
        anchor: "guests",
        title: t(($) => $.sections.door.guests),
        english: enSettings.sections.door.guests,
        when: manages && state.guests,
      },
      // Names of folded blocks.
      {
        tab: "plan",
        title: t(($) => $.sections.block.thresholds),
        english: enSettings.sections.block.thresholds,
        when: state.hostPages.has("plan"),
      },
      {
        tab: "workspace",
        anchor: "leave",
        title: t(($) => $.sections.block.danger),
        english: enSettings.sections.block.danger,
      },
      {
        tab: "workflows",
        anchor: "factory-steps",
        title: t(($) => $.sections.door.factory),
        english: enSettings.sections.door.factory,
        also: [t(($) => $.page.tabs.workflows), enSettings.page.tabs.workflows],
      },
      {
        tab: "workflows",
        // Named by its words: the library has no line to point at.
        anchor: ROW_PREFIX + tIssues(($) => $.workflows.settings.statuses_title),
        title: tIssues(($) => $.workflows.settings.statuses_title),
        english: enIssues.workflows.settings.statuses_title,
        also: [
          t(($) => $.sections.block.step_library),
          enSettings.sections.block.step_library,
          t(($) => $.page.tabs.issue_statuses),
          enSettings.page.tabs.issue_statuses,
        ],
      },
      {
        tab: "connections",
        anchor: "project-repositories",
        title: t(($) => $.sections.block.repos),
        english: enSettings.sections.block.repos,
      },
      {
        tab: "connections",
        anchor: "apps",
        title: t(($) => $.sections.door.apps),
        english: enSettings.sections.door.apps,
        also: [tLayout(($) => $.nav.apps)],
      },
      {
        tab: "agents",
        anchor: "default-agent",
        title: t(($) => $.sections.default_agent.label),
        english: enSettings.sections.default_agent.label,
        description: t(($) => $.sections.default_agent.hint),
        also: [t(($) => $.chat.ask_agent_label), enSettings.chat.ask_agent_label],
      },
      {
        tab: "agents",
        anchor: "machines",
        title: t(($) => $.sections.door.machines),
        english: enSettings.sections.door.machines,
        also: [tLayout(($) => $.nav.runtimes), enLayout.nav.runtimes, "Runtimes"],
      },
      {
        tab: "agents",
        anchor: "skills",
        title: t(($) => $.sections.door.skills),
        english: enSettings.sections.door.skills,
      },
      {
        tab: "preferences",
        anchor: "layout",
        title: t(($) => $.preferences.classic_layout),
        english: enSettings.preferences.classic_layout,
        also: [t(($) => $.sections.block.classic), enSettings.sections.block.classic],
      },
      {
        tab: "preferences",
        anchor: "agent-prewarm",
        title: t(($) => $.preferences.prewarm),
        english: enSettings.preferences.prewarm,
      },
      {
        tab: appearance,
        anchor: "open-files",
        title: t(($) => $.preferences.open_file.title),
        english: enSettings.preferences.open_file.title,
      },
      {
        tab: appearance,
        anchor: "theme-options",
        title: t(($) => $.appearance.theme_options.title),
        english: enSettings.appearance.theme_options.title,
      },
      {
        tab: appearance,
        anchor: "ui-latin-font",
        title: t(($) => $.appearance.latin_font.title),
        english: enSettings.appearance.latin_font.title,
      },
      {
        tab: appearance,
        anchor: "full-window",
        title: tWindow(($) => $.setting.title),
        english: enWindow.setting.title,
        description: tWindow(($) => $.setting.description),
        when: fullWindow,
      },
      {
        tab: appearance,
        anchor: "window-start",
        title: tWindow(($) => $.start.title),
        english: enWindow.start.title,
        description: tWindow(($) => $.start.description),
        when: windowOn,
      },
      {
        tab: appearance,
        anchor: "window-frame",
        title: tWindow(($) => $.frame.title),
        english: enWindow.frame.title,
        description: tWindow(($) => $.frame.description),
        when: windowOn,
      },
      {
        tab: appearance,
        anchor: "window-ground",
        title: tWindow(($) => $.ground.title),
        english: enWindow.ground.title,
        description: tWindow(($) => $.ground.description),
        when: windowOn && !studio,
      },
      { ...scene(tWindow(($) => $.ground.transparency), enWindow.ground.transparency), when: windowOn && !studio },
      { ...scene(tFirst(($) => $.scene_setting), enFirst.scene_setting), anchor: "first-scene" },
      scene(tFirst(($) => $.strength), enFirst.strength),
      scene(tFirst(($) => $.speed), enFirst.speed),
      { ...scene(tFirst(($) => $.souls_setting), enFirst.souls_setting), anchor: "agent-lights" },
      { tab: "daemon", title: t(($) => $.desktop.daemon.auto_start_title), english: daemon.auto_start_title },
      { tab: "daemon", title: t(($) => $.desktop.daemon.auto_stop_title), english: daemon.auto_stop_title },
      {
        tab: "daemon",
        title: t(($) => $.desktop.daemon.show_tray_task_count_title),
        english: daemon.show_tray_task_count_title,
      },
      { tab: "updates", title: t(($) => $.desktop.updates.current_version), english: updates.current_version },
      {
        tab: "updates",
        title: t(($) => $.desktop.updates.automatic_updates_title),
        english: updates.automatic_updates_title,
      },
      {
        tab: "updates",
        title: t(($) => $.desktop.updates.check_section_title),
        english: updates.check_section_title,
      },
      {
        tab: "storage",
        title: t(($) => $.desktop.storage.workspaces_title),
        english: enSettings.desktop.storage.workspaces_title,
      },
      ...SHORTCUT_ACTIONS.map((action): Line => ({
        tab: "shortcuts",
        title: t(($) => $.shortcuts.actions[action.id].label),
        english: enSettings.shortcuts.actions[action.id].label,
        description: t(($) => $.shortcuts.actions[action.id].description),
      })),
    ];

    const added = lines
      .filter((line) => line.when ?? true)
      .map(({ english, also, when: _when, ...line }): SettingsSearchEntry => ({
        ...line,
        anchor: line.anchor ?? ROW_PREFIX + line.title,
        keywords: [english, ...(also ?? [])].filter((word) => word && word !== line.title),
      }));

    // "General" was the name of the workspace's own page.
    const general = t(($) => $.page.tabs.general);
    const named = entries.map((entry) =>
      entry.tab === "workspace" && !entry.anchor
        ? { ...entry, keywords: [...(entry.keywords ?? []), general] }
        : entry,
    );
    return [...named, ...added].filter((entry) => entryShown(entry, ids, state));
  }, [entries, simple, state, studio, t, tWindow, tFirst, tLayout, tIssues]);
}
