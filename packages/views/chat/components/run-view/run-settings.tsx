"use client";

import { DEFAULT_RUN_VIEW_SETTINGS, useRunViewStore } from "@multica/core/chat/run-view-store";
import { useT } from "../../../i18n";
import { Field } from "../../../projects/components/plan/plan-settings";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "../../../settings/components/settings-layout";

/** The settings page of a run read as a conversation. */
export function RunSettingsPage() {
  const { t } = useT("chat");
  const settings = useRunViewStore((s) => s.settings);
  const change = useRunViewStore((s) => s.changeSettings);
  const number = (key: "openMessages" | "waitSeconds", max: number) => ({
    type: "number",
    min: 1,
    max,
    value: String(settings[key]),
    onSave: (text: string) => {
      const next = Number(text);
      if (text === "" || !Number.isFinite(next)) return;
      change({ [key]: Math.min(max, Math.max(1, Math.round(next))) });
    },
  });
  return (
    <SettingsTab title={t(($) => $.run.settings.title)} description={t(($) => $.run.settings.description)} scope="device">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow size="code" anchor="open-messages" label={t(($) => $.run.settings.open_messages)} description={t(($) => $.run.settings.open_messages_hint)}>
            <Field label={t(($) => $.run.settings.open_messages)} {...number("openMessages", 100)} />
          </SettingsRow>
          <SettingsRow size="code" anchor="wait-seconds" label={t(($) => $.run.settings.wait_seconds)} description={t(($) => $.run.settings.wait_seconds_hint)}>
            <Field label={t(($) => $.run.settings.wait_seconds)} {...number("waitSeconds", 3600)} />
          </SettingsRow>
          <SettingsRow size="text" anchor="wait-commands" label={t(($) => $.run.settings.wait_commands)} description={t(($) => $.run.settings.wait_commands_hint)}>
            <Field
              label={t(($) => $.run.settings.wait_commands)}
              value={settings.waitCommands.join(", ")}
              // Emptied, the field takes its usual commands again.
              onSave={(text) => {
                const waitCommands = text.split(",").map((command) => command.trim()).filter(Boolean);
                change({ waitCommands: waitCommands.length > 0 ? waitCommands : DEFAULT_RUN_VIEW_SETTINGS.waitCommands });
              }}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}
