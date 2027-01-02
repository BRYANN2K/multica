"use client";

import { WINDOW_GLASS, WINDOW_GROUNDS, useWindowStore } from "@multica/core/window";
import { getShortcutPlatform } from "@multica/core/shortcuts";
import { Slider } from "@multica/ui/components/ui/slider";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { useAppShell } from "../../layout/app-shell-context";
import { isDesktopShell } from "../../platform/local-directory";
import { SETTINGS_SEGMENTED_GROUP_CLASS, SettingsRow } from "./settings-layout";

/** What shows through the full window, and how much of it. */
export function WindowGroundRow() {
  const { t } = useT("window");
  const enabled = useWindowStore((state) => state.enabled);
  const ground = useWindowStore((state) => state.ground);
  const setGround = useWindowStore((state) => state.setGround);
  const glass = useWindowStore((state) => state.glass);
  const setGlass = useWindowStore((state) => state.setGlass);
  const studio = useWindowStore((state) => state.frame === "studio");
  const v1 = useAppShell()?.v1Enabled;
  // The Studio frame has one ground of its own.
  if (!v1 || !enabled || studio || !isDesktopShell()) return null;
  // Only macOS lends its desktop to a window.
  const grounds = WINDOW_GROUNDS.filter((one) => one !== "desktop" || getShortcutPlatform() === "macos");
  const shown = grounds.includes(ground) ? ground : "night";
  const label = t(($) => $.ground.title);
  const amount = t(($) => $.ground.transparency);
  return (
    <>
      <SettingsRow label={label} description={t(($) => $.ground.description)} anchor="window-ground">
        <div role="group" aria-label={label} className={SETTINGS_SEGMENTED_GROUP_CLASS}>
          <SegmentedToggle
            value={shown}
            onChange={setGround}
            buttonClassName="flex-auto min-w-0 px-2.5 py-1 text-label leading-tight"
            options={grounds.map((one) => [one, t(($) => $.ground[one])] as const)}
          />
        </div>
      </SettingsRow>
      {shown !== "plain" && (
        <SettingsRow label={amount} size="text">
          <div className="flex w-full items-center gap-3">
            <Slider
              aria-label={amount}
              min={WINDOW_GLASS.min}
              max={WINDOW_GLASS.max}
              step={WINDOW_GLASS.step}
              value={glass[shown]}
              onValueChange={(next) => {
                const value = Array.isArray(next) ? next[0] : next;
                if (typeof value === "number") setGlass(shown, value);
              }}
              className="flex-1"
            />
            <span className="w-14 shrink-0 text-right text-label tabular-nums text-muted-foreground">{glass[shown]}%</span>
          </div>
        </SettingsRow>
      )}
    </>
  );
}
