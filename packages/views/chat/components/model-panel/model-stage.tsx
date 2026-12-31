"use client";

import { useState, type Ref } from "react";
import { Gauge, RotateCcw } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import type { RuntimeModelThinkingLevel, RuntimeRateLimits } from "@multica/core/types";
import { tightestRateLimitWindow } from "@multica/core/runtimes/rate-limits";
import { EffortSlider, type EffortSliderHandle } from "../../../common/effort-slider";
import { SegmentedToggle } from "../../../common/segmented-toggle";
import type { ResolvedLight } from "../../../common/soul-light";
import { SoulOrb } from "../../../common/soul-orb";
import { StillConstruct } from "../../../common/still-construct";
import { useT } from "../../../i18n";
import { useMinuteTick, useRateLimitText, useWindowViews } from "../../../runtimes/components/rate-limit-section";

/** What the runtime's own account has left. Nothing is said when it did not say. */
function QuotaLine({ limits }: { limits: RuntimeRateLimits }) {
  const { t } = useT("model");
  const text = useRateLimitText();
  const now = useMinuteTick();
  const views = useWindowViews(limits, now);
  const view = tightestRateLimitWindow(views.filter((v) => !v.hasReset && (v.limited || v.remaining !== undefined)));
  const usage = view && text.usage(view);
  if (!view || !usage) return null;
  return (
    <p data-slot="model-quota" className="truncate px-4 pt-1 pb-2 text-caption text-muted-foreground">
      {t(($) => $.quota, { window: text.shortLabel(view.window), usage })}
    </p>
  );
}

export interface SpeedOption {
  /** "" is the CLI's own setting. */
  id: string;
  name: string;
  description?: string;
}

export function ModelStage({
  model,
  name,
  light,
  levels,
  level,
  restingLevel,
  clearable,
  speeds,
  speed,
  limits,
  effortRef,
  onTouch,
  onLevel,
  onSpeed,
}: {
  /** The id whose body is drawn. */
  model: string;
  name: string;
  /** The agent's light; null when pictures are shown instead. */
  light: ResolvedLight | null;
  levels: RuntimeModelThinkingLevel[];
  level: string;
  restingLevel?: string;
  /** The level can go back to none. */
  clearable: boolean;
  /** The speed tiers this model offers; none draws nothing. */
  speeds: SpeedOption[];
  speed: string;
  limits?: RuntimeRateLimits;
  effortRef: Ref<EffortSliderHandle>;
  /** The hand or a key reached a setting: what is on stage now is what it is for. */
  onTouch: () => void;
  onLevel: (level: string) => void;
  onSpeed: (speed: string) => void;
}) {
  const { t } = useT("chat");
  const { t: tModel } = useT("model");
  const title = <span className="flex h-6 min-w-0 flex-1 items-center truncate text-body font-medium">{name}</span>;
  const [shownEffort, setShownEffort] = useState<number | null>(null);
  const effort = levels.length > 1 ? shownEffort : null;
  return (
    <div
      data-slot="model-stage"
      className="flex min-w-0 flex-col justify-center"
      onKeyDownCapture={onTouch}
      onPointerDownCapture={onTouch}
    >
      {light && (
        // The light grows and takes color with the effort.
        <div aria-hidden data-slot="model-light" className="hidden min-h-0 justify-center @[28rem]:flex">
          <SoulOrb
            name={light.letters}
            seed={light.seed}
            weave={light.weave}
            effort={effort}
            size={96}
          />
        </div>
      )}
      {levels.length > 1 ? (
        <EffortSlider
          compact
          handleRef={effortRef}
          model={model}
          title={title}
          levels={levels}
          value={level}
          restingLevel={restingLevel}
          label={t(($) => $.model_menu.effort)}
          unsetLabel={t(($) => $.model_menu.effort_default)}
          startLabel={t(($) => $.model_menu.effort_start)}
          endLabel={t(($) => $.model_menu.effort_end)}
          action={
            level && clearable ? (
              <IconButton
                variant="ghost"
                size="icon-xs"
                className="-mr-1 text-muted-foreground"
                label={t(($) => $.model_menu.effort_clear)}
                onClick={() => onLevel("")}
              >
                <RotateCcw aria-hidden />
              </IconButton>
            ) : undefined
          }
          onChange={onLevel}
          onPreview={setShownEffort}
        />
      ) : (
        <div className="relative pt-6 pb-1">
          <div className="absolute inset-x-0 top-0 z-10 flex px-4">{title}</div>
          <StillConstruct model={model} className="h-22" />
          <p className="px-4 pt-2 text-micro text-muted-foreground">{t(($) => $.model_menu.effort_none)}</p>
        </div>
      )}
      {speeds.length > 1 && (
        <div data-model-speed className="flex min-w-0 items-center gap-2 overflow-x-auto px-4 pt-2 [scrollbar-width:none]">
          <Gauge aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">{tModel(($) => $.speed)}</span>
          <SegmentedToggle
            value={speed}
            equalWidth={false}
            buttonClassName="px-2 py-1 text-caption focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            options={speeds.map((option) => [
              option.id,
              <span key={option.id} title={option.description}>
                {option.name}
              </span>,
            ] as const)}
            onChange={onSpeed}
          />
        </div>
      )}
      {limits && <QuotaLine limits={limits} />}
    </div>
  );
}
