"use client";

import { useChatLookStore } from "@multica/core/chat/look-store";
import { PLACE_SPEED, PLACE_STRENGTH, usePlaceSettings } from "@multica/core/window";
import { Slider } from "@multica/ui/components/ui/slider";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { SettingsRow } from "./settings-layout";

function AmountRow({
  label,
  range,
  value,
  onChange,
}: {
  label: string;
  range: { min: number; max: number; step: number };
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <SettingsRow label={label} size="text">
      <div className="flex w-full items-center gap-3">
        <Slider
          aria-label={label}
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          onValueChange={(next) => {
            const picked = Array.isArray(next) ? next[0] : next;
            if (typeof picked === "number") onChange(picked);
          }}
          className="flex-1"
        />
        <span className="w-14 shrink-0 text-right text-label tabular-nums text-muted-foreground">{value}%</span>
      </div>
    </SettingsRow>
  );
}

/** The living background: whether it shows, how strong and how fast. */
export function PlaceRows() {
  const { t } = useT("first");
  const on = useChatLookStore((s) => s.firstScene);
  const setOn = useChatLookStore((s) => s.setFirstScene);
  const strength = usePlaceSettings((s) => s.strength);
  const setStrength = usePlaceSettings((s) => s.setStrength);
  const speed = usePlaceSettings((s) => s.speed);
  const setSpeed = usePlaceSettings((s) => s.setSpeed);
  return (
    <>
      <SettingsRow label={t(($) => $.scene_setting)} description={t(($) => $.scene_setting_hint)} anchor="first-scene">
        <Switch checked={on} onCheckedChange={setOn} aria-label={t(($) => $.scene_setting)} />
      </SettingsRow>
      {on && (
        <>
          <AmountRow label={t(($) => $.strength)} range={PLACE_STRENGTH} value={strength} onChange={setStrength} />
          <AmountRow label={t(($) => $.speed)} range={PLACE_SPEED} value={speed} onChange={setSpeed} />
        </>
      )}
    </>
  );
}
