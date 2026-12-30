"use client";

import { useWindowStore } from "@multica/core/window";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { useAppShell } from "../../layout/app-shell-context";
import { isDesktopShell } from "../../platform/local-directory";
import { SettingsRow } from "./settings-layout";

/** Turns the full-window layout on or off. Only the desktop app draws it. */
export function FullWindowRow() {
  const { t } = useT("window");
  const enabled = useWindowStore((state) => state.enabled);
  const setEnabled = useWindowStore((state) => state.setEnabled);
  const v1 = useAppShell()?.v1Enabled;
  if (!v1 || !isDesktopShell()) return null;
  return (
    <SettingsRow
      label={t(($) => $.setting.title)}
      description={t(($) => $.setting.description)}
      anchor="full-window"
    >
      <Switch checked={enabled} onCheckedChange={setEnabled} aria-label={t(($) => $.setting.title)} />
    </SettingsRow>
  );
}
