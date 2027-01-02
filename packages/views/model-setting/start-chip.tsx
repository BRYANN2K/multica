"use client";

/** The model a task about to be created will run with, in its start box. */

import { useState } from "react";
import { useConfigStore } from "@multica/core/config";
import { useWorkspaceId } from "@multica/core/hooks";
import { closestSetting, stepChoice } from "@multica/core/model-settings";
import type { FactoryWorkflow, ModelSetting } from "@multica/core/types";
import { useT } from "../i18n";
import { useStepLabel } from "../issues/utils/step-label";
import { ModelChip } from "./chip";
import { useModelCatalogs, useRunningAgent } from "./catalog";
import { ModelSettingDialog } from "./dialog";

export interface StartModelChipProps {
  workflow: FactoryWorkflow;
  /** The step the agent works on, and the lane the task takes. */
  stepKey: string;
  laneKey?: string;
  /** Who works on it; nothing shows for a person. */
  who: { type: string; id: string } | null;
  /** Chosen for this task. Absent: what its step says, else the agent. */
  value?: ModelSetting;
  onChange: (setting: ModelSetting | undefined) => void;
  className?: string;
}

/** `TaskModelChip` before the task exists: the choice is kept by the box and sent with the task. */
export function StartModelChip(props: StartModelChipProps) {
  const supported = useConfigStore((s) => s.modelSettingsSupported);
  return supported ? <Chip {...props} /> : null;
}

function Chip({ workflow, stepKey, laneKey, who, value, onChange, className }: StartModelChipProps) {
  const { t } = useT("model");
  const stepName = useStepLabel(useWorkspaceId(), workflow);
  const agentId = useRunningAgent()(who?.type, who?.id);
  const catalog = useModelCatalogs([agentId])(agentId);
  const [open, setOpen] = useState(false);
  if (!agentId || !catalog.own.provider) return null;

  const inherited = stepChoice(
    workflow.steps.find((s) => s.status_key === stepKey),
    laneKey ?? "",
  );
  const choice = value ? closestSetting({ task: value }) : inherited;
  const shown = choice.setting ?? catalog.own;
  const label = catalog.labelOf(shown);
  const title = t(($) => $.setting.chip_title, { model: label, source: t(($) => $.setting.source[choice.source]) });
  const choose = (setting: ModelSetting | undefined) => {
    onChange(setting);
    setOpen(false);
  };
  return (
    <>
      <ModelChip
        className={className}
        provider={shown.provider}
        label={label}
        effort={catalog.effortOf(shown)}
        remaining={catalog.remaining(shown.provider)}
        low={catalog.low(shown.provider)}
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      />
      <ModelSettingDialog
        open={open}
        onOpenChange={setOpen}
        title={stepName(stepKey)}
        subtitle={catalog.agentName}
        agentId={agentId}
        catalog={catalog}
        value={value}
        inherited={inherited}
        resetLabel={t(($) => $.setting.reset_step)}
        onReset={() => choose(undefined)}
        onApply={choose}
      />
    </>
  );
}
