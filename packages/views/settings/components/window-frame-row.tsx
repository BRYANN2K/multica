"use client";

import { WINDOW_FRAMES, useWindowStore } from "@multica/core/window";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { useAppShell } from "../../layout/app-shell-context";
import { isDesktopShell } from "../../platform/local-directory";
import { SETTINGS_SEGMENTED_GROUP_CLASS, SettingsRow } from "./settings-layout";

/** Which frame the full window has. */
export function WindowFrameRow() {
  const { t } = useT("window");
  const enabled = useWindowStore((state) => state.enabled);
  const frame = useWindowStore((state) => state.frame);
  const setFrame = useWindowStore((state) => state.setFrame);
  const v1 = useAppShell()?.v1Enabled;
  if (!v1 || !enabled || !isDesktopShell()) return null;
  const label = t(($) => $.frame.title);
  return (
    <SettingsRow label={label} description={t(($) => $.frame.description)} anchor="window-frame">
      <div role="group" aria-label={label} className={SETTINGS_SEGMENTED_GROUP_CLASS}>
        <SegmentedToggle
          value={frame}
          onChange={setFrame}
          buttonClassName="flex-auto min-w-0 px-2.5 py-1 text-label leading-tight"
          options={WINDOW_FRAMES.map((one) => [one, t(($) => $.frame[one])] as const)}
        />
      </div>
    </SettingsRow>
  );
}
