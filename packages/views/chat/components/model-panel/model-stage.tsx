"use client";

import type { Ref } from "react";
import { RotateCcw } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import type { RuntimeModelThinkingLevel, RuntimeRateLimits } from "@multica/core/types";
import { tightestRateLimitWindow } from "@multica/core/runtimes/rate-limits";
import { EffortSlider, type EffortSliderHandle } from "../../../common/effort-slider";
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

export function ModelStage({
  model,
  name,
  levels,
  level,
  restingLevel,
  clearable,
  limits,
  effortRef,
  onTouch,
  onLevel,
}: {
  /** The id whose body is drawn. */
  model: string;
  name: string;
  levels: RuntimeModelThinkingLevel[];
  level: string;
  restingLevel?: string;
  /** The level can go back to none. */
  clearable: boolean;
  limits?: RuntimeRateLimits;
  effortRef: Ref<EffortSliderHandle>;
  /** The hand or a key reached the effort: what is on stage now is what it is for. */
  onTouch: () => void;
  onLevel: (level: string) => void;
}) {
  const { t } = useT("chat");
  const title = <span className="flex h-6 min-w-0 flex-1 items-center truncate text-body font-medium">{name}</span>;
  return (
    <div
      data-slot="model-stage"
      className="order-first min-w-0 @[34rem]:order-none"
      onKeyDownCapture={onTouch}
      onPointerDownCapture={onTouch}
    >
      {levels.length > 1 ? (
        <EffortSlider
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
        />
      ) : (
        <div className="relative pt-9 pb-2">
          <div className="absolute inset-x-0 top-0 z-10 flex px-4 pt-3">{title}</div>
          <StillConstruct model={model} className="h-40" />
          <p className="px-4 pt-4 text-micro text-muted-foreground">{t(($) => $.model_menu.effort_none)}</p>
        </div>
      )}
      {limits && <QuotaLine limits={limits} />}
    </div>
  );
}
