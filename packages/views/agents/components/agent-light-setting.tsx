"use client";

import { useCallback, useEffect } from "react";
import type { Agent, StoredAgentLight } from "@multica/core/types";
import { AvatarUploadControl } from "../../common/avatar-upload-control";
import { useSoulName } from "../../common/soul-agent";
import { SoulLightEditor } from "../../common/soul-light-editor";
import { lightKey, storedLight } from "../../common/soul-light";
import { SettingsCard, SettingsSaveState, SettingsSection } from "../../settings/components/settings-layout";
import { useAutoSave } from "../../settings/components/use-auto-save";
import { useEditedValue } from "../../settings/components/use-edited-value";
import { useServerValue } from "../../settings/components/use-server-value";
import { useT } from "../../i18n";

const sameLight = (left: StoredAgentLight | null, right: StoredAgentLight | null) => lightKey(left) === lightKey(right);

/** The light of an agent in its settings, saved like the other fields. */
export function AgentLightSetting({
  agent,
  canEdit,
  onSave,
}: {
  agent: Agent;
  canEdit: boolean;
  onSave: (data: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useT("soul");
  const { t: ts } = useT("settings");
  const server = useServerValue(agent.light ?? null, sameLight);
  const field = useEditedValue(server.value, agent.id, { isEqual: sameLight, saving: server.saving });
  const save = useCallback(
    async (next: StoredAgentLight | null) => {
      const sent = next && storedLight({ ...next, letters: next.letters?.trim() });
      const saving = server.begin(sent);
      try {
        await onSave({ light: sent });
      } catch (error) {
        saving.fail();
        throw error;
      }
      saving.succeed();
      field.markSaved(next);
    },
    [field, onSave, server],
  );
  const autoSave = useAutoSave({
    value: field.value,
    savedValue: server.value,
    onSave: save,
    enabled: canEdit,
    isEqual: sameLight,
  });
  // Leaving the form sends what is still waiting.
  const flush = autoSave.flush;
  useEffect(() => () => flush(), [flush]);
  const name = useSoulName(agent.workspace_id, agent);

  return (
    <SettingsSection
      title={t(($) => $.editor.title)}
      action={
        <SettingsSaveState
          status={autoSave.status}
          savingLabel={ts(($) => $.auto_save.saving)}
          savedLabel={ts(($) => $.auto_save.saved)}
          errorLabel={ts(($) => $.auto_save.failed)}
        />
      }
    >
      <SettingsCard>
        <SoulLightEditor
          key={agent.id}
          name={name}
          value={field.value}
          onChange={field.edit}
          disabled={!canEdit}
          picture={
            <AvatarUploadControl
              variant="agent"
              value={agent.avatar_url ?? null}
              name={agent.name}
              size={56}
              disabled={!canEdit}
              onUploaded={(url) => onSave({ avatar_url: url })}
              onEmojiSelected={(value) => onSave({ avatar_url: value })}
            />
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}
