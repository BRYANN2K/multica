"use client";

/** The model of the runs an automation makes itself: shown, and chosen where it can be. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { automationWatchOptions, useSetAutomationModel } from "@multica/core/autopilots/watch";
import { useWorkspaceId } from "@multica/core/hooks";
import { closestSetting } from "@multica/core/model-settings";
import type { Autopilot, ModelSetting } from "@multica/core/types";
import { useT } from "../../i18n";
import { ModelChip, ModelSettingDialog, useModelCatalogs, useRunningAgent } from "../../model-setting";
import { useApplied } from "../../model-setting/use-applied";

export function AutomationModel({ autopilot, canWrite }: { autopilot: Autopilot; canWrite: boolean }) {
  const { t } = useT("model");
  const { t: a } = useT("automations");
  const wsId = useWorkspaceId();
  const { data: watch, isPending } = useQuery(automationWatchOptions(wsId, autopilot.id));
  const agentId = useRunningAgent()(autopilot.assignee_type, autopilot.assignee_id);
  const catalog = useModelCatalogs([agentId])(agentId);
  const save = useSetAutomationModel(autopilot.id);
  const applied = useApplied();
  const [open, setOpen] = useState(false);

  // The agent's own model is not the automation's: nothing is said until it is known.
  if (!agentId || !catalog.own.provider || isPending) return null;
  // A task it opens follows its workflow, and an older server keeps no setting.
  const own = autopilot.execution_mode === "run_only" || autopilot.execution_mode === "findings";
  const keeps = own && watch?.model_setting !== undefined;
  const value = (keeps && watch.model_setting) || undefined;
  const { source } = closestSetting({ run: value });
  const shown = value ?? catalog.own;
  const label = shown.model || value ? catalog.labelOf(shown) : a(($) => $.detail.agent_model);
  const title = t(($) => $.setting.chip_title, { model: label, source: t(($) => $.setting.source[source]) });
  const write = (setting: ModelSetting | null) =>
    void applied(save.mutateAsync(setting), catalog, setting, t(($) => $.setting.for_step, { step: autopilot.title }), () =>
      setOpen(false),
    );
  return (
    <>
      <ModelChip
        provider={shown.provider}
        label={label}
        effort={catalog.effortOf(shown)}
        remaining={catalog.remaining(shown.provider)}
        low={catalog.low(shown.provider)}
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        disabled={!keeps || !canWrite}
        className="w-fit disabled:hover:bg-muted"
        onClick={() => setOpen(true)}
      />
      <ModelSettingDialog
        open={open}
        onOpenChange={setOpen}
        title={autopilot.title}
        subtitle={catalog.agentName}
        agentId={agentId}
        catalog={catalog}
        value={value}
        inherited={{ source: "agent" }}
        resetLabel={t(($) => $.setting.reset)}
        onReset={() => write(null)}
        onApply={write}
        pending={save.isPending}
      />
    </>
  );
}
