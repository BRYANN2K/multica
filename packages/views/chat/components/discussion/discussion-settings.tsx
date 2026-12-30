"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import {
  CHAT_PULL_REQUEST_WATCH_KEY,
  parseWatchSettings,
  WATCH_LIMITS,
  type ChatPullRequestWatchSettings,
} from "@multica/core/chat/pull-requests";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useCurrentMember } from "@multica/core/permissions";
import type { Workspace } from "@multica/core/types";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../../i18n";
import { Field } from "../../../projects/components/plan/plan-settings";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "../../../settings/components/settings-layout";

const LOG_LINES = [1, 200] as const;

const whole = (text: string, [min, max]: readonly [number, number]): number | null => {
  const value = Number(text);
  return text === "" || !Number.isFinite(value) ? null : Math.min(max, Math.max(min, Math.round(value)));
};

/** The settings page of the pull requests a chat talks about. */
export function DiscussionSettingsPage() {
  const { t } = useT("chat");
  const { t: tSettings } = useT("settings");
  const settings = useDiscussionStore((s) => s.settings);
  const change = useDiscussionStore((s) => s.changeSettings);
  const workspace = useCurrentWorkspace();
  const { role } = useCurrentMember(useWorkspaceId());
  const canManage = role === "owner" || role === "admin";
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const watch = parseWatchSettings(workspace?.settings as Record<string, unknown> | undefined);

  const save = async (patch: Partial<ChatPullRequestWatchSettings>) => {
    if (!workspace || saving) return;
    setSaving(true);
    try {
      const updated = await api.updateWorkspace(workspace.id, {
        settings: { ...((workspace.settings as Record<string, unknown>) ?? {}), [CHAT_PULL_REQUEST_WATCH_KEY]: { ...watch, ...patch } },
      });
      qc.setQueryData(workspaceKeys.list(), (old: Workspace[] | undefined) => old?.map((ws) => (ws.id === updated.id ? updated : ws)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tSettings(($) => $.auto_save.failed));
    } finally {
      setSaving(false);
    }
  };

  const toggle = (key: "on_open" | "repair") => (
    <SettingsRow anchor={`watch-${key}`} label={t(($) => $.pull.settings[key])} description={t(($) => $.pull.settings[`${key}_hint`])}>
      <Switch
        aria-label={t(($) => $.pull.settings[key])}
        checked={watch[key]}
        disabled={!canManage || saving}
        onCheckedChange={(on) => void save({ [key]: on })}
      />
    </SettingsRow>
  );
  const number = (key: "rerun" | "days" | "max_turns") => (
    <SettingsRow size="code" anchor={`watch-${key}`} label={t(($) => $.pull.settings[key])} description={t(($) => $.pull.settings[`${key}_hint`])}>
      <Field
        type="number"
        label={t(($) => $.pull.settings[key])}
        min={WATCH_LIMITS[key][0]}
        max={WATCH_LIMITS[key][1]}
        disabled={!canManage || saving}
        value={String(watch[key])}
        onSave={(text) => {
          const value = whole(text, WATCH_LIMITS[key]);
          if (value !== null) void save({ [key]: value });
        }}
      />
    </SettingsRow>
  );

  return (
    <SettingsTab title={t(($) => $.pull.settings.title)} description={t(($) => $.pull.settings.description)}>
      <SettingsSection>
        <SettingsCard>
          <SettingsRow anchor="hold-to-merge" label={t(($) => $.pull.settings.hold)} description={t(($) => $.pull.settings.hold_hint)}>
            <Switch
              aria-label={t(($) => $.pull.settings.hold)}
              checked={settings.holdToMerge}
              onCheckedChange={(holdToMerge) => change({ holdToMerge })}
            />
          </SettingsRow>
          <SettingsRow size="code" anchor="log-lines" label={t(($) => $.pull.settings.log_lines)} description={t(($) => $.pull.settings.log_lines_hint)}>
            <Field
              type="number"
              label={t(($) => $.pull.settings.log_lines)}
              min={LOG_LINES[0]}
              max={LOG_LINES[1]}
              value={String(settings.logLines)}
              onSave={(text) => {
                const logLines = whole(text, LOG_LINES);
                if (logLines !== null) change({ logLines });
              }}
            />
          </SettingsRow>
          <SettingsRow anchor="since-visit" label={t(($) => $.since.setting)} description={t(($) => $.since.setting_hint)}>
            <Switch
              aria-label={t(($) => $.since.setting)}
              checked={settings.showChanges}
              onCheckedChange={(showChanges) => change({ showChanges })}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t(($) => $.pull.settings.watch_title)}>
        <SettingsCard>
          {toggle("on_open")}
          {number("rerun")}
          {toggle("repair")}
          {number("days")}
          {number("max_turns")}
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
