"use client";

import { Monitor, Moon, Sun } from "@multica/ui/icons";
import { useTheme } from "@multica/ui/components/common/theme-provider";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";

type ModeChoice = "light" | "dark" | "system";

/** Light, dark, or what the computer says. */
export function ModeToggle({ className }: { className?: string }) {
  const { t } = useT("settings");
  const { theme: mode, setTheme } = useTheme();
  return (
    <div role="group" aria-label={t(($) => $.appearance.mode.title)} className={className}>
      <SegmentedToggle<ModeChoice>
        value={mode === "light" || mode === "dark" ? mode : "system"}
        onChange={setTheme}
        buttonClassName="flex-auto min-w-0 flex items-center justify-center gap-1.5 px-2.5 py-1 text-label leading-tight"
        options={[
          ["light", <><Sun aria-hidden="true" className="size-3.5 shrink-0" />{t(($) => $.appearance.mode.light)}</>],
          ["dark", <><Moon aria-hidden="true" className="size-3.5 shrink-0" />{t(($) => $.appearance.mode.dark)}</>],
          ["system", <><Monitor aria-hidden="true" className="size-3.5 shrink-0" />{t(($) => $.appearance.mode.system)}</>],
        ]}
      />
    </div>
  );
}
