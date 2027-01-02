"use client";

/** The model of the next turn, under a task's message box. */

import { useState, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConfigStore } from "@multica/core/config";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions, resolveProjectWorkflow } from "@multica/core/issue-workflows";
import { issueDetailOptions } from "@multica/core/issues/queries";
import {
  closestSetting,
  issueModelSettingsOptions,
  stepChoice,
  useSaveWorkflowModels,
  useSetTaskModelSetting,
} from "@multica/core/model-settings";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, ModelSetting } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { useStepLabel } from "../issues/utils/step-label";
import { ProviderLogo } from "../runtimes/components/provider-logo";
import { useWorkflowPermissions } from "../workflows/permissions";
import { useModelCatalogs, useRunningAgent } from "./catalog";
import { ModelSettingDialog } from "./dialog";
import { useApplied } from "./use-applied";

interface ModelChipFaceProps {
  provider: string;
  label: string;
  effort?: string;
  /** Share left of the plan that pays this turn. */
  remaining?: number;
  low?: boolean;
}

/** What the chip says, for a button that opens something else. */
export function ModelChipFace({ provider, label, effort, remaining, low }: ModelChipFaceProps) {
  const { t } = useT("model");
  return (
    <>
      <ProviderLogo provider={provider} className="size-3 shrink-0" />
      <span className="shrink-0 font-medium whitespace-nowrap text-foreground">{label}</span>
      {effort && <span className="min-w-0 truncate font-normal text-muted-foreground">{effort}</span>}
      {remaining !== undefined && (
        <span className={cn("shrink-0 font-normal tabular-nums", low ? "text-warning" : "text-muted-foreground")}>
          {t(($) => $.setting.percent, { percent: Math.round(remaining) })}
        </span>
      )}
    </>
  );
}

/** The chip alone, for a box that keeps its own setting. */
export function ModelChip({ provider, label, effort, remaining, low, className, ...button }: ModelChipFaceProps & ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="model-chip"
      {...button}
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-muted px-2.25 py-1.25 text-caption font-medium hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
        className,
      )}
    >
      <ModelChipFace provider={provider} label={label} effort={effort} remaining={remaining} low={low} />
    </button>
  );
}

type Scope = "task" | "lane";

interface ChipProps {
  issueId: string;
  /** Who a message goes to while a person has the task: its model is the one shown. */
  writesTo?: { type: string; id: string } | null;
  className?: string;
}

/**
 * Shows which model a task's agent runs with on its current step and lets it be
 * changed, for this task only or for every task of its lane. Renders nothing
 * where no agent has the task or reads the messages, or the
 * server does not keep settings.
 */
export function TaskModelChip({ issueId, ...rest }: ChipProps) {
  const supported = useConfigStore((s) => s.modelSettingsSupported);
  return supported && issueId ? <Chip issueId={issueId} {...rest} /> : null;
}

function Chip({ issueId, writesTo, className }: ChipProps) {
  const { t } = useT("model");
  const wsId = useWorkspaceId();
  const issue = useQuery(issueDetailOptions(wsId, issueId)).data;
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const projects = useQuery(projectListOptions(wsId)).data;
  const settings = useQuery(issueModelSettingsOptions(wsId, issue?.id ?? "")).data;
  const project = projects?.find((p) => p.id === issue?.project_id);
  const workflow = issue?.workflow_id
    ? workflows?.find((w) => w.id === issue.workflow_id)
    : (resolveProjectWorkflow(workflows, project ?? { workflow_id: null }) as FactoryWorkflow | null);
  const step = workflow?.steps.find((s) => s.status_key === issue?.status);
  const lanes = workflow?.lanes ?? [];
  const lane =
    lanes.find((l) => l.key === issue?.lane_key) ?? lanes.find((l) => l.key === workflow?.default_lane_key) ?? lanes[0];
  const statusLabel = useStepLabel(wsId, workflow);
  const running = useRunningAgent();
  const holder = running(issue?.assignee_type, issue?.assignee_id);
  const agentId = holder ?? running(writesTo?.type, writesTo?.id);
  const catalog = useModelCatalogs([agentId])(agentId);
  const { canEditWorkflow } = useWorkflowPermissions(project, workflow);
  const setTask = useSetTaskModelSetting();
  const saveWorkflow = useSaveWorkflowModels();
  const applied = useApplied();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<Scope>("task");

  if (!issue || !agentId || !catalog.own.provider) return null;

  const task = settings?.settings[issue.status];
  const effective = closestSetting({
    task,
    lane: lane ? step?.lane_models?.[lane.key] : undefined,
    step: step?.model_setting,
  });
  const shown = effective.setting ?? catalog.own;
  const source = t(($) => $.setting.source[effective.source]);
  // Every task of the lane: the step's setting for a workflow without lanes.
  const ofLane = lane ? step?.lane_models?.[lane.key] : step?.model_setting;
  const pending = setTask.isPending || saveWorkflow.isPending;

  const save = (setting: ModelSetting | null) => {
    if (scope === "task") {
      return applied(
        setTask.mutateAsync({ issueId: issue.id, setting, statusKey: issue.status }),
        catalog,
        setting,
        t(($) => $.setting.for_task, { task: issue.identifier }),
        () => setOpen(false),
      );
    }
    if (!workflow || !step) return;
    let change: { lane_models: Record<string, ModelSetting> } | { model_setting: ModelSetting | null };
    if (lane) {
      const { [lane.key]: _, ...others } = step.lane_models ?? {};
      change = { lane_models: setting ? { ...others, [lane.key]: setting } : others };
    } else change = { model_setting: setting };
    return applied(
      saveWorkflow.mutateAsync({ workflow, change: { steps: { [step.status_key]: change } } }),
      catalog,
      setting,
      t(($) => $.setting.for_step, { step: statusLabel(step.status_key) }),
      () => setOpen(false),
    );
  };

  const label = catalog.labelOf(shown);
  return (
    <>
      <ModelChip
        className={className}
        provider={shown.provider}
        label={label}
        effort={catalog.effortOf(shown)}
        remaining={catalog.remaining(shown.provider)}
        low={catalog.low(shown.provider)}
        title={t(($) => $.setting.chip_title, { model: label, source })}
        aria-label={t(($) => $.setting.chip_title, { model: label, source })}
        aria-haspopup="dialog"
        onClick={() => {
          setScope("task");
          setOpen(true);
        }}
      />
      <ModelSettingDialog
        open={open}
        onOpenChange={setOpen}
        title={statusLabel(issue.status)}
        subtitle={t(($) => $.setting.for_task_of, { agent: catalog.agentName, task: issue.identifier })}
        agentId={agentId}
        catalog={catalog}
        scope={
          step && holder
            ? {
                value: scope,
                variant: "segmented",
                onChange: (value) => setScope(value as Scope),
                options: [
                  { value: "task", label: t(($) => $.setting.this_task) },
                  {
                    value: "lane",
                    label: lane
                      ? t(($) => $.setting.lane_tasks, { lane: lane.name })
                      : t(($) => $.setting.step_tasks),
                  },
                ],
              }
            : undefined
        }
        value={scope === "task" ? task : ofLane}
        inherited={
          scope === "task"
            ? stepChoice(step, lane?.key ?? "")
            : lane
              ? stepChoice(step, "")
              : { source: "agent" }
        }
        resetLabel={scope === "task" ? t(($) => $.setting.reset_step) : t(($) => $.setting.reset)}
        onReset={() => void save(null)}
        onApply={(setting) => void save(setting)}
        pending={pending}
        readOnly={scope === "lane" && !canEditWorkflow ? t(($) => $.setting.no_rights) : undefined}
      />
    </>
  );
}
