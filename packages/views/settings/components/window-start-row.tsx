"use client";

import { WINDOW_STARTS, useWindowStore } from "@multica/core/window";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { useAppShell } from "../../layout/app-shell-context";
import { isDesktopShell } from "../../platform/local-directory";
import { SETTINGS_SEGMENTED_GROUP_CLASS, SettingsRow } from "./settings-layout";

/** What the full window opens on. */
export function WindowStartRow() {
  const { t } = useT("window");
  const enabled = useWindowStore((state) => state.enabled);
  const start = useWindowStore((state) => state.start);
  const setStart = useWindowStore((state) => state.setStart);
  const v1 = useAppShell()?.v1Enabled;
  if (!v1 || !enabled || !isDesktopShell()) return null;
  const label = t(($) => $.start.title);
  return (
    <SettingsRow label={label} description={t(($) => $.start.description)} anchor="window-start">
      <div role="group" aria-label={label} className={SETTINGS_SEGMENTED_GROUP_CLASS}>
        <SegmentedToggle
          value={start}
          onChange={setStart}
          buttonClassName="flex-auto min-w-0 px-2.5 py-1 text-label leading-tight"
          options={WINDOW_STARTS.map((one) => [one, t(($) => $.start[one])] as const)}
        />
      </div>
    </SettingsRow>
  );
}
