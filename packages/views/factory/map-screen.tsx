"use client";

/**
 * The factory as it runs: the live map, one step opened over it or one task
 * followed through it.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useConfigStore } from "@multica/core/config";
import { useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { laneTakesStep, stepChoice } from "@multica/core/model-settings";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import type { FactoryTask, FactoryTaskState, FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { SegmentedToggle } from "../common/segmented-toggle";
import { VersionFacts } from "../delivery/version/version-facts";
import { useT } from "../i18n";
import { useStepModelDialog } from "../model-setting/step-dialog";
import { ModelsTable } from "../model-setting/table";
import { useWindowHost } from "../window/window-host";
import { FactoryMap } from "./factory-map";
import { durationText, hueOf, sinceSeconds } from "./format";
import { historyOf } from "./history";
import type { CardContext } from "./step-card";
import { StepSheet } from "./step-sheet";
import { TaskFollow, useFollowInfo } from "./task-follow";
import { START_KEY } from "./model";
import { useFactoryLive, useFactoryModel, useFactoryNames } from "./use-factory";
import { useFactoryUrl } from "./url";
import { useOnline } from "./use-online";
import type { PanelSide } from "./side-panel";
import { useElementWidth } from "./use-width";

/** The panel's width, and the frame below which it takes the bottom instead. */
const PANEL = 360;
const NARROW = 720;

export function panelSide(card: { left: number; right: number }, frame: { left: number; right: number; width: number }): PanelSide {
  if (frame.width > 0 && frame.width < NARROW) return "bottom";
  if (card.right <= frame.right - PANEL) return "right";
  return card.left >= frame.left + PANEL ? "left" : "right";
}

function Notice({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  const { t } = useT("factory");
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-border bg-muted/40 px-5 py-1.5 text-caption">
      <span className="min-w-0 flex-1">{children}</span>
      {onRetry && <Button size="xs" variant="outline" onClick={onRetry}>{t(($) => $.map.retry)}</Button>}
    </div>
  );
}

interface MapScreenProps {
  workflow: FactoryWorkflow;
  projectId?: string;
  /** The map alone, as a studio shows it: `FactoryMap` says what that leaves out. */
  plain?: boolean;
  /** Takes a task pressed on the map; without it the task is followed here. */
  onTask?: (identifier: string) => void;
}

export function MapScreen({ workflow, projectId, plain = false, onTask }: MapScreenProps) {
  const { t, i18n } = useT("factory");
  const locale = i18n.language;
  const wsId = useWorkspaceId();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const url = useFactoryUrl();
  const windowHost = useWindowHost();
  const online = useOnline();
  const names = useFactoryNames(workflow);
  const days = useFactoryUiStore((s) => s.days);
  const model = useFactoryModel(workflow);
  const { t: tm } = useT("model");
  const modelsSupported = useConfigStore((s) => s.modelSettingsSupported);
  const showModels = modelsSupported && url.params.get("show") === "models";
  const live = useFactoryLive(workflow, { projectId, days });

  const taskId = url.params.get("task");
  const stepKey = url.params.get("step");
  const issue = useQuery({ ...issueDetailOptions(wsId, taskId ?? ""), enabled: !!taskId });
  const timeline = useQuery({ ...issueTimelineOptions(taskId ?? ""), enabled: !!taskId });
  const followed = taskId ? issue.data : undefined;
  const order = useMemo(() => workflow.steps.map((s) => s.status_key), [workflow.steps]);
  const history = useMemo(
    () => (followed && timeline.data ? historyOf(timeline.data as never, followed, order) : undefined),
    [followed, timeline.data, order],
  );
  const follow = useFollowInfo(model, followed, history, locale);

  const [measure, width] = useElementWidth();
  const root = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;
      return measure(node);
    },
    [measure],
  );
  const [side, setSide] = useState<PanelSide>("right");

  const open = useCallback((key: string) => url.go({ step: key, task: null }), [url]);
  const followTask = useCallback(
    (task: FactoryTask) => {
      if (onTask) return onTask(task.identifier);
      // In the desktop full window, open the task in a right-pane tab beside the map instead of a floating overlay.
      if (windowHost) {
        windowHost.open({ kind: "issue", id: task.id }, { beside: true });
        return;
      }
      url.go({ task: task.id, step: null });
    },
    [url, windowHost, onTask],
  );
  const context = useMemo<CardContext>(
    () => ({
      mode: taskId ? "follow" : "live",
      locale,
      me,
      hueOfAgent: (id) => hueOf(names.agents.find((a) => a.id === id)),
      maxChips: 6,
      onOpen: open,
      onFollow: followTask,
      onToggleZone: () => {},
    }),
    [taskId, locale, me, names.agents, open, followTask],
  );

  // A step's mark says which tool its runs are set to; the step's machine is
  // asked for its models only once the dialog opens.
  const stepModels = useStepModelDialog(workflow);
  const { agentOf, catalogFor, openFor } = stepModels;
  const marks = useMemo(
    () =>
      modelsSupported
        ? {
            of: (key: string, laneKey: string) => {
              const found = workflow.steps.find((s) => s.status_key === key);
              const agentId = agentOf(found);
              if (!found || !agentId || !laneTakesStep(found, laneKey)) return null;
              const catalog = catalogFor(agentId);
              const shown = stepChoice(found, laneKey).setting ?? catalog.own;
              if (!shown.provider) return null;
              return { provider: shown.provider, label: tm(($) => $.setting.chip_label, { model: catalog.labelOf(shown) }) };
            },
            open: openFor,
          }
        : undefined,
    [modelsSupported, workflow.steps, agentOf, catalogFor, openFor, tm],
  );

  const step = stepKey ? [...model.path, ...model.aside, ...(model.done ? [model.done] : [])].find((s) => s.key === stepKey) : undefined;
  const stepName = (key: string | null | undefined) => (key ? names.statusOf(key).name : "");
  const liveState: FactoryTaskState = (() => {
    if (!followed) return "idle";
    for (const s of live.data?.steps ?? []) {
      const found = s.tasks.find((task) => task.id === followed.id);
      if (found) return found.state;
    }
    return "idle";
  })();

  // The panel lies over the map: on the side that does not cover its step.
  const focused = step && !taskId ? step.key : (followed?.status ?? null);
  const ready = !!live.data;
  useLayoutEffect(() => {
    const frame = root.current;
    if (!focused || !frame) return;
    const card = frame.querySelector<HTMLElement>(`[data-step-button="${CSS.escape(focused)}"]`);
    if (!card) return;
    const around = frame.getBoundingClientRect();
    const next = panelSide(card.getBoundingClientRect(), around);
    setSide(next);
    card.scrollIntoView?.({ block: next === "bottom" ? "start" : "nearest" });
  }, [focused, width, ready]);
  const close = () => url.go({ step: null, task: null });

  if (!live.data && live.isLoading)
    return (
      <div role="status" className="flex flex-1 items-center justify-center">
        <Spinner className="size-4" aria-label={t(($) => $.sheet.loading)} />
      </div>
    );

  return (
    <div
      ref={setRoot}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        // From the map as well as from the panel.
        if (event.key === "Escape" && !event.defaultPrevented && (stepKey || taskId)) close();
      }}
    >
      {!online && <Notice>{t(($) => $.map.offline)}</Notice>}
      {online && live.isError && (
        <Notice onRetry={live.refetch}>
          {t(($) => $.map.error_title)}. {t(($) => $.map.error_description)}
        </Notice>
      )}
      {live.partial && <Notice>{t(($) => $.map.partial)}</Notice>}
      {taskId && followed && history && (
        <Notice>
          {t(($) => $.follow.path_of, { id: followed.identifier, step: stepName(followed.status), time: durationText(sinceSeconds(new Date(history.since).toISOString()), locale) })}
          {!follow.keys.includes(followed.status) && ` · ${t(($) => $.follow.off_path, { step: stepName(followed.status) })}`}
          <Button size="xs" variant="ghost" className="ml-2" onClick={() => url.go({ task: null })}>{t(($) => $.header.back_to_live)}</Button>
        </Notice>
      )}
      {modelsSupported && !taskId && (
        <div className={cn("flex shrink-0 justify-center", plain ? "pt-3" : "py-3")}>
          <SegmentedToggle
            value={showModels ? "models" : "steps"}
            options={[
              ["steps", tm(($) => $.setting.view.steps)],
              ["models", tm(($) => $.setting.view.models)],
            ]}
            onChange={(next) => url.go({ show: next === "models" ? "models" : null, step: null })}
          />
        </div>
      )}
      {stepModels.dialog}
      {taskId && issue.isError && (
        <Notice>
          {t(($) => $.follow.not_found)}
          <Button size="xs" variant="ghost" className="ml-2" onClick={() => url.swap({ task: null })}>{t(($) => $.header.back_to_live)}</Button>
        </Notice>
      )}
      <VersionFacts projectId={projectId} workflow={workflow} className="shrink-0 px-5 pt-3" />
      {showModels && !taskId ? (
        <ModelsTable workflow={workflow} />
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <FactoryMap
            name={workflow.name}
            plain={plain}
            model={model}
            live={live.data}
            context={context}
            selected={step?.key ?? null}
            follow={followed ? follow : undefined}
            models={marks}
            footer={
              model.path.every((s) => s.key === START_KEY && s.step.handler.type === "none") ? (
                <div className="space-y-2 px-10 pb-6 text-center">
                  <p className="text-title-sm font-semibold">{t(($) => $.map.empty_title)}</p>
                  <p className="text-body text-muted-foreground">{t(($) => $.map.empty_description)}</p>
                  <Button size="sm" onClick={() => url.go({ edit: "1" })}>{t(($) => $.header.edit)}</Button>
                </div>
              ) : undefined
            }
          />
          {taskId && followed && (
            <TaskFollow key={followed.id} model={model} issue={followed} history={history} state={liveState} locale={locale} side={side} onClose={() => url.go({ task: null })} />
          )}
          {step && !taskId && (
            <StepSheet
              key={step.key}
              workflow={workflow}
              model={model}
              step={step}
              live={live.data?.steps.find((s) => s.status_key === step.key)}
              projectId={projectId}
              locale={locale}
              me={me}
              side={side}
              onClose={() => url.go({ step: null })}
              onFollow={followTask}
            />
          )}
        </div>
      )}
    </div>
  );
}
