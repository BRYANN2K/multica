"use client";

import { useChatLookStore } from "@multica/core/chat/look-store";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { useInStudio } from "../../window/window-host";
import { PlaceRows } from "./place-rows";
import { SettingsRow } from "./settings-layout";

/** What is drawn: the living background, and the agents' lights in chats. */
export function ChatLookRows() {
  const { t } = useT("first");
  // The Studio frame begins the page with them.
  const studio = useInStudio();
  const souls = useChatLookStore((s) => s.souls);
  const setSouls = useChatLookStore((s) => s.setSouls);
  return (
    <>
      {!studio && <PlaceRows />}
      <SettingsRow label={t(($) => $.souls_setting)} description={t(($) => $.souls_setting_hint)} anchor="agent-lights">
        <Switch checked={souls} onCheckedChange={setSouls} aria-label={t(($) => $.souls_setting)} />
      </SettingsRow>
    </>
  );
}
