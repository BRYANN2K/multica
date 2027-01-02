"use client";

/**
 * The model of one step, on every lane or on one: what the Models table and a
 * step of the map open.
 */

import { useCallback, useState } from "react";
import { useSaveWorkflowModels, laneTakesStep, stepChoice } from "@multica/core/model-settings";
import type { FactoryStep, FactoryWorkflow, ModelSetting } from "@multica/core/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { useStepLabel } from "../issues/utils/step-label";
import { useT } from "../i18n";
import { useWorkflowPermissions } from "../workflows/permissions";
import { useModelCatalogs, useRunningAgent } from "./catalog";
import { ModelSettingDialog } from "./dialog";
import { useApplied } from "./use-applied";

/**
 * `all` asks every step's machine for its models, for a screen that shows them
 * all; otherwise only the open step's is asked.
 */
export function useStepModelDialog(workflow: FactoryWorkflow, { all = false }: { all?: boolean } = {}) {
  const { t } = useT("model");
  const wsId = useWorkspaceId();
  const statusLabel = useStepLabel(wsId, workflow);
  const running = useRunningAgent();
  const { canEditWorkflow } = useWorkflowPermissions(null, workflow);
  const save = useSaveWorkflowModels();
  const applied = useApplied();
  const [at, setAt] = useState<{ step: string; lane: string } | null>(null);
  const [open, setOpen] = useState(false);

  const agentOf = useCallback(
    (step: FactoryStep | undefined) => running(step?.handler.type, step?.handler.id),
    [running],
  );
  const step = workflow.steps.find((s) => s.status_key === at?.step);
  const catalogFor = useModelCatalogs(all ? workflow.steps.map(agentOf) : open ? [agentOf(step)] : []);
  const openFor = useCallback((stepKey: string, laneKey: string) => {
    setAt({ step: stepKey, lane: laneKey });
    setOpen(true);
  }, []);
  const agentId = agentOf(step);
  const catalog = catalogFor(agentId);
  const lanes = (workflow.lanes ?? []).filter((lane) => step && laneTakesStep(step, lane.key));
  const laneKey = lanes.some((lane) => lane.key === at?.lane) ? at!.lane : "";

  const write = (setting: ModelSetting | null) => {
    if (!step) return;
    let change: { lane_models: Record<string, ModelSetting> } | { model_setting: ModelSetting | null };
    if (laneKey) {
      const { [laneKey]: _, ...others } = step.lane_models ?? {};
      change = { lane_models: setting ? { ...others, [laneKey]: setting } : others };
    } else change = { model_setting: setting };
    void applied(
      save.mutateAsync({ workflow, change: { steps: { [step.status_key]: change } } }),
      catalog,
      setting,
      t(($) => $.setting.for_step, { step: statusLabel(step.status_key) }),
      () => setOpen(false),
    );
  };

  const dialog = step && (
    <ModelSettingDialog
      open={open}
      onOpenChange={setOpen}
      title={statusLabel(step.status_key)}
      subtitle={catalog.agentName}
      agentId={agentId}
      catalog={catalog}
      scope={
        lanes.length
          ? {
              value: laneKey,
              variant: "chips",
              onChange: (lane) => setAt({ step: step.status_key, lane }),
              options: [
                { value: "", label: t(($) => $.setting.all_lanes) },
                ...lanes.map((lane) => ({ value: lane.key, label: lane.name })),
              ],
            }
          : undefined
      }
      value={laneKey ? step.lane_models?.[laneKey] : step.model_setting}
      inherited={laneKey ? stepChoice(step, "") : { source: "agent" }}
      resetLabel={t(($) => $.setting.reset)}
      onReset={() => write(null)}
      onApply={write}
      pending={save.isPending}
      readOnly={canEditWorkflow ? undefined : t(($) => $.setting.no_rights)}
    />
  );

  return { openFor, dialog, agentOf, catalogFor, save, canEdit: canEditWorkflow };
}
