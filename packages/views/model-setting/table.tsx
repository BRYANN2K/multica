"use client";

/**
 * The Models view of a studio: its steps by its lanes, what is set there
 * against what is inherited, and the lanes where a check cannot have another
 * model than the code's.
 */

import { ASIDE_KEYS, DONE_KEY } from "../factory/model";
import { laneTakesStep, modelClashes, stepChoice, type ModelChoice } from "@multica/core/model-settings";
import type { FactoryStep, FactoryWorkflow } from "@multica/core/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Switch } from "@multica/ui/components/ui/switch";
import { AlertCircle, ArrowLeftRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { ActorAvatar } from "../common/actor-avatar";
import { useStepLabel } from "../issues/utils/step-label";
import { useT } from "../i18n";
import { ProviderLogo } from "../runtimes/components/provider-logo";
import type { ModelCatalog } from "./catalog";
import { useStepModelDialog } from "./step-dialog";

const ASIDE = new Set<string>([...ASIDE_KEYS, DONE_KEY]);

function Cell({
  choice,
  own,
  catalog,
  label,
  onClick,
}: {
  choice: ModelChoice;
  /** Set at the level of this column, not followed. */
  own: boolean;
  catalog: ModelCatalog;
  label: string;
  onClick: () => void;
}) {
  const { t } = useT("model");
  const shown = choice.setting ?? catalog.own;
  const backups = shown.fallbacks?.length ?? 0;
  const model = catalog.labelOf(shown);
  const effort = catalog.effortOf(shown);
  const source = t(($) => $.setting.source[choice.source]);
  return (
    <button
      type="button"
      data-slot="model-cell"
      data-own={own || undefined}
      title={source}
      aria-label={[label, model, effort, source].filter(Boolean).join(", ")}
      onClick={onClick}
      className={cn(
        "flex min-h-8 w-full items-center gap-1.75 rounded-lg border px-2.25 text-left text-caption whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
        own ? "border-surface-border bg-card" : "border-transparent text-muted-foreground hover:border-surface-border hover:bg-surface-hover",
      )}
    >
      {shown.provider && <ProviderLogo provider={shown.provider} className="size-3.25 shrink-0" />}
      <span className="max-w-40 shrink-0 truncate">{model}</span>
      {effort && <span className="text-micro text-muted-foreground">{effort}</span>}
      {backups > 0 && (
        <span className="ml-auto pl-1 text-micro text-muted-foreground" title={t(($) => $.setting.backup_count, { count: backups })}>
          +{backups}
        </span>
      )}
    </button>
  );
}

function StepChips({
  steps,
  role,
  name,
  disabled,
  onToggle,
  title,
}: {
  steps: FactoryStep[];
  role: "write" | "check";
  name: (key: string) => string;
  disabled: boolean;
  onToggle: (step: FactoryStep, role: "write" | "check" | "") => void;
  title: string;
}) {
  return (
    <div role="group" aria-label={title} className="flex flex-wrap items-center gap-1.5 px-4 py-3">
      <span className="mr-1.5 min-w-40 text-caption text-muted-foreground">{title}</span>
      {steps.map((step) => {
        const pressed = step.code_role === role;
        return (
          <Button
            key={step.status_key}
            type="button"
            size="xs"
            variant={pressed ? "secondary" : "ghost"}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={() => onToggle(step, pressed ? "" : role)}
          >
            {name(step.status_key)}
          </Button>
        );
      })}
    </div>
  );
}

export function ModelsTable({ workflow }: { workflow: FactoryWorkflow }) {
  const { t, i18n } = useT("model");
  const wsId = useWorkspaceId();
  const statusLabel = useStepLabel(wsId, workflow);
  const { openFor, dialog, agentOf, catalogFor, save, canEdit } = useStepModelDialog(workflow, { all: true });
  const lanes = workflow.lanes ?? [];
  const rows = workflow.steps.filter((step) => !ASIDE.has(step.status_key) && agentOf(step));

  const change = (next: Parameters<typeof save.mutateAsync>[0]["change"]) =>
    void save.mutateAsync({ workflow, change: next }).catch((error: unknown) => {
      toast.error(t(($) => $.setting.failed), { description: clientErrorMessage(error) });
    });
  const mark = (step: FactoryStep, role: "write" | "check" | "") =>
    change({ steps: { [step.status_key]: { code_role: role } } });

  const clashes = workflow.verify_other_model
    ? modelClashes(workflow, (step) => (agentOf(step) ? catalogFor(agentOf(step)).own : undefined))
    : [];
  const marked = (role: string) => rows.some((step) => step.code_role === role);
  const list = new Intl.ListFormat(i18n.language, { style: "short", type: "unit" });

  if (!rows.length) {
    return <p className="px-5 py-10 text-center text-body text-muted-foreground">{t(($) => $.setting.table.empty)}</p>;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10">
      <div className="mx-auto max-w-265 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-body">
          <thead>
            <tr className="text-left text-caption text-muted-foreground">
              <th scope="col" className="sticky left-0 z-10 bg-background py-2 pr-2 pl-1 font-semibold">{t(($) => $.setting.table.step)}</th>
              <th scope="col" className="p-2 font-semibold">{lanes.length ? t(($) => $.setting.all_lanes) : t(($) => $.setting.model)}</th>
              {lanes.map((lane) => (
                <th key={lane.key} scope="col" className="p-2 font-semibold">{lane.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((step) => {
              const agentId = agentOf(step)!;
              const catalog = catalogFor(agentId);
              const name = statusLabel(step.status_key);
              return (
                <tr key={step.status_key} data-step-row={step.status_key}>
                  <th scope="row" className="sticky left-0 z-10 border-t border-surface-border bg-background py-1.25 pr-2 pl-1 text-left font-normal whitespace-nowrap">
                    <span className="flex items-center gap-2.25 px-1 py-0.75">
                      <ActorAvatar actorType="agent" actorId={agentId} size="sm" profileLink={false} />
                      <span className="min-w-0">
                        <span className="block max-w-48 truncate leading-4">{name}</span>
                        <span className="block max-w-48 truncate text-caption text-muted-foreground">{catalog.agentName}</span>
                      </span>
                    </span>
                  </th>
                  <td className="border-t border-surface-border px-1.25 py-2.25">
                    <Cell
                      choice={stepChoice(step, "")}
                      own={!!step.model_setting?.provider}
                      catalog={catalog}
                      label={lanes.length ? `${name}, ${t(($) => $.setting.all_lanes)}` : name}
                      onClick={() => openFor(step.status_key, "")}
                    />
                  </td>
                  {lanes.map((lane) => (
                    <td key={lane.key} className="border-t border-surface-border px-1.25 py-2.25">
                      {laneTakesStep(step, lane.key) ? (
                        <Cell
                          choice={stepChoice(step, lane.key)}
                          own={stepChoice(step, lane.key).source === "lane"}
                          catalog={catalog}
                          label={`${name}, ${lane.name}`}
                          onClick={() => openFor(step.status_key, lane.key)}
                        />
                      ) : (
                        <span className="block px-2.5 text-caption text-muted-foreground/55">{t(($) => $.setting.table.skipped)}</span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mx-auto mt-10 grid max-w-265 gap-3">
        <div className="rounded-xl border border-surface-border bg-card/85 divide-y divide-surface-border">
          <div className="flex min-h-13 items-center gap-3.25 px-4 py-3">
            <ArrowLeftRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p id="verify-other-model">{t(($) => $.setting.table.verify)}</p>
              <p className="text-caption text-muted-foreground">{t(($) => $.setting.table.verify_hint)}</p>
            </div>
            <Switch
              aria-labelledby="verify-other-model"
              checked={!!workflow.verify_other_model}
              disabled={!canEdit || save.isPending}
              onCheckedChange={(verify_other_model) => change({ verify_other_model })}
            />
          </div>
          {workflow.verify_other_model && (
            <>
              <StepChips title={t(($) => $.setting.table.writes)} role="write" steps={rows} name={statusLabel} disabled={!canEdit || save.isPending} onToggle={mark} />
              <StepChips title={t(($) => $.setting.table.checks)} role="check" steps={rows} name={statusLabel} disabled={!canEdit || save.isPending} onToggle={mark} />
              {(!marked("write") || !marked("check")) && (
                <p className="px-4 py-3 text-caption text-muted-foreground">{t(($) => $.setting.table.pick)}</p>
              )}
              {clashes.map((clash) => {
                const steps = list.format(clash.steps.map((key) => statusLabel(key)));
                const lane = lanes.find((l) => l.key === clash.laneKey);
                return (
                  <div key={clash.laneKey} data-slot="model-clash" className="flex min-h-13 items-center gap-3.25 px-4 py-3">
                    <AlertCircle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p>{lane ? t(($) => $.setting.table.clash, { lane: lane.name, steps }) : steps}</p>
                      <p className="text-caption text-muted-foreground">
                        {clash.covered ? t(($) => $.setting.table.covered) : t(($) => $.setting.table.uncovered)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
        {lanes.length > 0 && <p className="text-caption text-muted-foreground">{t(($) => $.setting.table.legend)}</p>}
      </div>
      {dialog}
    </div>
  );
}
