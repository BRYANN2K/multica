"use client";

import type { Ref } from "react";
import { Gauge, RotateCcw } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import type { RuntimeModelThinkingLevel, RuntimeRateLimits } from "@multica/core/types";
import { tightestRateLimitWindow } from "@multica/core/runtimes/rate-limits";
import { EffortSlider, type EffortSliderHandle } from "../../../common/effort-slider";
import { SegmentedToggle } from "../../../common/segmented-toggle";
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
  return (
    <div
      data-slot="model-stage"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[1fr_auto_1fr] before:content-['']"
      onKeyDownCapture={onTouch}
      onPointerDownCapture={onTouch}
    >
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
          levels.length > 1 && level && clearable ? (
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
        noneLabel={t(($) => $.model_menu.effort_none)}
        onChange={onLevel}
      />
      {/* What follows takes the room left under the beam: it never moves it. */}
      <div>
        {speeds.length > 1 && (
          <div
            data-model-speed
            className="flex min-w-0 items-center gap-2 overflow-x-auto px-4 pt-2 [scrollbar-width:none]"
          >
            <Gauge aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="sr-only">{tModel(($) => $.speed)}</span>
            <SegmentedToggle
              value={speed}
              equalWidth={false}
              buttonClassName="px-2 py-1 text-caption focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
              options={speeds.map(
                (option) =>
                  [
                    option.id,
                    <span key={option.id} title={option.description}>
                      {option.name}
                    </span>,
                  ] as const,
              )}
              onChange={onSpeed}
            />
          </div>
        )}
        {limits && <QuotaLine limits={limits} />}
      </div>
    </div>
  );
}
