"use client";

import { useChatLookStore } from "@multica/core/chat/look-store";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { SettingsRow } from "./settings-layout";

/** What the chats show: the place behind the first message, and the agents' lights. */
export function ChatLookRows() {
  const { t } = useT("first");
  const firstScene = useChatLookStore((s) => s.firstScene);
  const setFirstScene = useChatLookStore((s) => s.setFirstScene);
  const souls = useChatLookStore((s) => s.souls);
  const setSouls = useChatLookStore((s) => s.setSouls);
  return (
    <>
      <SettingsRow label={t(($) => $.scene_setting)} description={t(($) => $.scene_setting_hint)} anchor="first-scene">
        <Switch checked={firstScene} onCheckedChange={setFirstScene} aria-label={t(($) => $.scene_setting)} />
      </SettingsRow>
      <SettingsRow label={t(($) => $.souls_setting)} description={t(($) => $.souls_setting_hint)} anchor="agent-lights">
        <Switch checked={souls} onCheckedChange={setSouls} aria-label={t(($) => $.souls_setting)} />
      </SettingsRow>
    </>
  );
}
