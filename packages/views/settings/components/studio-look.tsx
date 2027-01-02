"use client";

/** What Appearance begins with in the Studio frame: the place behind the window, then the window and its mode. */

import { useChatLookStore } from "@multica/core/chat/look-store";
import { PLACE_SPEED, PLACE_STRENGTH, WINDOW_FRAMES, usePlaceSettings, useWindowStore } from "@multica/core/window";
import { Slider } from "@multica/ui/components/ui/slider";
import { Switch } from "@multica/ui/components/ui/switch";
import { AppWindow, Gauge, Moon, Sparkles, Timer } from "@multica/ui/icons";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { StudioLine, StudioSection } from "../../window/studio/lines";
import { ModeToggle } from "./mode-toggle";

function Amount({ label, range, value, onChange }: { label: string; range: { min: number; max: number; step: number }; value: number; onChange: (value: number) => void }) {
  return (
    <div className="w-37.5 shrink-0">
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
      />
    </div>
  );
}

export function StudioLook() {
  const { t } = useT("window");
  const { t: tFirst } = useT("first");
  const { t: tSettings } = useT("settings");
  const on = useChatLookStore((s) => s.firstScene);
  const setOn = useChatLookStore((s) => s.setFirstScene);
  const { strength, setStrength, speed, setSpeed } = usePlaceSettings();
  const frame = useWindowStore((s) => s.frame);
  const setFrame = useWindowStore((s) => s.setFrame);
  const scene = t(($) => $.look.scene);
  const strengthLabel = tFirst(($) => $.strength);
  const speedLabel = tFirst(($) => $.speed);
  const layout = t(($) => $.look.frame);
  return (
    <div className="space-y-5.5">
      <StudioSection title={t(($) => $.look.place)}>
        <StudioLine icon={<Sparkles aria-hidden />} label={scene} hint={t(($) => $.look.scene_hint)} anchor="first-scene">
          <Switch checked={on} onCheckedChange={setOn} aria-label={scene} />
        </StudioLine>
        {on && (
          <StudioLine icon={<Gauge aria-hidden />} label={strengthLabel}>
            <Amount label={strengthLabel} range={PLACE_STRENGTH} value={strength} onChange={setStrength} />
          </StudioLine>
        )}
        {on && (
          <StudioLine icon={<Timer aria-hidden />} label={speedLabel}>
            <Amount label={speedLabel} range={PLACE_SPEED} value={speed} onChange={setSpeed} />
          </StudioLine>
        )}
      </StudioSection>
      <StudioSection title={t(($) => $.look.window)}>
        <StudioLine icon={<AppWindow aria-hidden />} label={layout} hint={t(($) => $.look.frame_hint)} anchor="window-frame">
          <div role="group" aria-label={layout} className="shrink-0">
            <SegmentedToggle
              value={frame}
              onChange={setFrame}
              buttonClassName="px-2.5 py-1 text-label leading-tight"
              options={WINDOW_FRAMES.map((one) => [one, t(($) => $.frame[one])] as const)}
            />
          </div>
        </StudioLine>
        <StudioLine icon={<Moon aria-hidden />} label={tSettings(($) => $.appearance.theme.title)} anchor="mode">
          <ModeToggle className="shrink-0" />
        </StudioLine>
      </StudioSection>
    </div>
  );
}
