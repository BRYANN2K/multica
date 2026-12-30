"use client";

import { useMemo, type CSSProperties } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Plus, X } from "@multica/ui/icons";
import type { Agent, AgentRuntime } from "@multica/core/types";
import {
  FALLBACK_CONDITIONS,
  MAX_MODEL_FALLBACKS,
  type FallbackCondition,
  type ModelRow,
  machineTools,
  modelOrderUpdate,
  parseModelFallbacks,
  quotaEmptyUntil,
  runtimeSupportsModelFallback,
  withModelFallbacks,
} from "@multica/core/agents";
import {
  isRuntimeUsableForUser,
  providerDisplayName,
  runtimeModelsOptions,
  runtimeRateLimitsOptions,
} from "@multica/core/runtimes";
import { runtimeReportsRateLimits } from "@multica/core/runtimes/rate-limits";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Switch } from "@multica/ui/components/ui/switch";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { cn } from "@multica/ui/lib/utils";
import { ProviderLogo } from "../../../runtimes/components/provider-logo";
import { runtimeDeviceName } from "../../../runtimes/components/runtime-machines";
import { useLocale, useT } from "../../../i18n";
import {
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../inspector/model-capability";
import { ModelPicker } from "../inspector/model-picker";
import { ThinkingPicker } from "../inspector/thinking-picker";

/**
 * The agent's models in the order they are tried. The first row is the agent's
 * own runtime, model and effort; the others are backups in `runtime_config`.
 * Every change saves on its own, like the pickers of the properties panel.
 */
export function ModelsTab({
  agent,
  runtime,
  runtimes,
  currentUserId,
  canEdit,
  onSave,
}: {
  agent: Agent;
  runtime: AgentRuntime | null;
  runtimes: AgentRuntime[];
  currentUserId: string | null;
  canEdit: boolean;
  onSave: (updates: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useT("agents");
  const locale = useLocale();
  const { rows: backups, on } = useMemo(
    () => parseModelFallbacks(agent.runtime_config),
    [agent.runtime_config],
  );
  const tools = useMemo(() => machineTools(runtimes, runtime), [runtimes, runtime]);
  const own: ModelRow = {
    provider: runtime?.provider ?? "",
    model: agent.model ?? "",
    thinking_level: agent.thinking_level ?? "",
  };
  const rows = [own, ...backups];
  const runtimeFor = (index: number): AgentRuntime | null =>
    index === 0
      ? runtime
      : (tools.find((tool) => tool.provider === rows[index]!.provider) ?? null);

  const limits = useQueries({
    queries: rows.map((row, index) => ({
      ...runtimeRateLimitsOptions(runtimeFor(index)?.id ?? ""),
      enabled: runtimeFor(index) !== null && runtimeReportsRateLimits(row.provider),
    })),
  });
  const now = Date.now();
  const emptyUntil = rows.map((row, index) =>
    quotaEmptyUntil(limits[index]?.data?.rate_limits, row.model, now),
  );
  const usable = (index: number) =>
    runtimeFor(index)?.status === "online" && !(on.quota && emptyUntil[index]);
  const current = rows.findIndex((_, index) => usable(index));

  // The page shows the failure and puts the previous value back.
  const save = (updates: Record<string, unknown>) => void onSave(updates).catch(() => {});
  const saveBackups = (next: ModelRow[], conditions = on) =>
    save({
      runtime_config: withModelFallbacks(agent.runtime_config, { rows: next, on: conditions }),
    });

  // A custom profile has no backup form to become (see modelOrderUpdate).
  const canMoveOwn = Boolean(runtime?.daemon_id) && !runtime?.profile_id;
  const saveOrder = (next: ModelRow[]) => {
    const update = modelOrderUpdate(agent.runtime_config, runtime, tools, own, next);
    if (update) save(update);
  };

  const updateRow = (index: number, change: Partial<ModelRow>) => {
    if (index === 0) {
      save({
        ...change,
        ...(change.model === undefined ? {} : { service_tier: "" }),
      });
      return;
    }
    saveBackups(backups.map((row, i) => (i === index - 1 ? { ...row, ...change } : row)));
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = rows.map((_, index) => `model-${index}`);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    saveOrder(arrayMove(rows, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  const machine = (runtime && runtimeDeviceName(runtime)) ?? "";
  const time = (date: Date) => {
    const sameDay = date.toDateString() === new Date(now).toDateString();
    return date.toLocaleString(locale, {
      ...(sameDay ? {} : { weekday: "short" }),
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  const status = (index: number): { text: string; tone?: "warning" | "error" } => {
    const rowRuntime = runtimeFor(index);
    const until = emptyUntil[index];
    if (!rowRuntime) return { text: t(($) => $.models_tab.not_installed), tone: "error" };
    if (until) {
      return { text: t(($) => $.models_tab.quota_empty, { time: time(until) }), tone: "warning" };
    }
    if (rowRuntime.status !== "online") return { text: t(($) => $.models_tab.offline) };
    if (index === current) {
      return { text: index === 0 ? t(($) => $.models_tab.first) : t(($) => $.models_tab.takes_over) };
    }
    return { text: t(($) => $.models_tab.ready) };
  };

  const conditionLabels: Record<FallbackCondition, string> = {
    quota: t(($) => $.models_tab.when_quota),
    outage: t(($) => $.models_tab.when_outage),
    access: t(($) => $.models_tab.when_access),
    refusal: t(($) => $.models_tab.when_refusal),
  };

  return (
    <div className="space-y-6">
      <p className="-mt-4 text-caption text-muted-foreground">
        {t(($) => $.models_tab.description)}
      </p>
      {backups.length > 0 && runtime?.status === "online" && !runtimeSupportsModelFallback(runtime) ? (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-caption">
          {t(($) => $.models_tab.old_daemon, { machine: machine || providerDisplayName(own.provider) })}
        </p>
      ) : null}

      <div className="divide-y divide-surface-border overflow-hidden rounded-xl border border-surface-border bg-card">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {rows.map((row, index) => (
              <ModelRowItem
                key={ids[index]}
                id={ids[index]!}
                position={index + 1}
                row={row}
                runtime={runtimeFor(index)}
                canRead={runtimeFor(index) !== null && isRuntimeUsableForUser(runtimeFor(index)!, currentUserId)}
                machine={machine}
                status={status(index)}
                sharesQuota={index > 0 && rows.slice(0, index).some((other) => other.provider === row.provider)}
                canEdit={canEdit}
                canReorder={canEdit && rows.length > 1 && (index > 0 || canMoveOwn)}
                onChange={(change) => updateRow(index, change)}
                onRemove={
                  index > 0 ? () => saveBackups(backups.filter((_, i) => i !== index - 1)) : undefined
                }
              />
            ))}
          </SortableContext>
        </DndContext>
        {canEdit && backups.length < MAX_MODEL_FALLBACKS && tools.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-label text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                />
              }
            >
              <Plus className="size-4" aria-hidden="true" />
              {t(($) => $.models_tab.add)}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {tools.map((tool) => (
                <DropdownMenuItem
                  key={tool.id}
                  onClick={() =>
                    saveBackups([...backups, { provider: tool.provider, model: "", thinking_level: "" }])
                  }
                >
                  <ProviderLogo provider={tool.provider} className="size-4" />
                  {providerDisplayName(tool.provider)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      <fieldset className="space-y-1" disabled={!canEdit}>
        <legend className="pb-2 text-label font-medium">{t(($) => $.models_tab.when_title)}</legend>
        {FALLBACK_CONDITIONS.map((condition) => (
          <label key={condition} className="flex min-h-8 items-center justify-between gap-4 text-label">
            <span>{conditionLabels[condition]}</span>
            <Switch
              checked={on[condition]}
              disabled={!canEdit}
              onCheckedChange={(checked) => saveBackups(backups, { ...on, [condition]: checked })}
            />
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function ModelRowItem({
  id,
  position,
  row,
  runtime,
  canRead,
  machine,
  status,
  sharesQuota,
  canEdit,
  canReorder,
  onChange,
  onRemove,
}: {
  id: string;
  position: number;
  row: ModelRow;
  runtime: AgentRuntime | null;
  canRead: boolean;
  machine: string;
  status: { text: string; tone?: "warning" | "error" };
  sharesQuota: boolean;
  canEdit: boolean;
  canReorder: boolean;
  onChange: (change: Partial<ModelRow>) => void;
  onRemove?: () => void;
}) {
  const { t } = useT("agents");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !canReorder,
  });
  const online = runtime?.status === "online" && canRead;
  const catalog = useQuery(runtimeModelsOptions(online ? runtime.id : null));
  const models = catalog.isSuccess ? catalog.data.models : [];
  const entry = row.model
    ? findModelCapabilityEntry(models, row.model, row.provider)
    : undefined;
  // Only a list the tool just gave can say a model is gone.
  const missing =
    Boolean(row.model) && catalog.isSuccess && catalog.data.supported && models.length > 0 && !entry;
  const levels = entry?.thinking?.supported_levels ?? [];
  const tool = providerDisplayName(row.provider);
  const name = entry?.label || row.model || tool;
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group/row relative bg-card px-4 py-3 motion-reduce:transition-none!",
        isDragging && "z-10 shadow-surface",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          disabled={!canReorder}
          aria-label={t(($) => $.models_tab.reorder, { name })}
          className="-ml-1.5 flex size-6 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-faint-foreground focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing disabled:invisible"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
        <span className="w-3 shrink-0 text-label tabular-nums text-muted-foreground">{position}</span>
        <ProviderLogo provider={row.provider} className="size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0">
            <ModelPicker
              runtimeId={runtime?.id ?? null}
              runtimeOnline={online}
              value={row.model}
              canEdit={canEdit && runtime !== null}
              variant="title"
              onChange={(model) => onChange({ model, thinking_level: "" })}
            />
          </div>
          <p className="truncate text-caption text-muted-foreground">
            {[tool, machine].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span
          className={cn(
            "min-w-0 shrink truncate text-caption",
            missing || status.tone === "error"
              ? "text-destructive"
              : status.tone === "warning"
                ? "text-warning"
                : "text-muted-foreground",
          )}
        >
          {missing ? t(($) => $.models_tab.model_missing) : status.text}
        </span>
        <span className="flex max-w-36 shrink-0 items-center rounded-md border border-surface-border px-0.5 py-0.5 [&_span]:font-sans [&_span]:text-caption">
          {levels.length > 0 || row.thinking_level ? (
            <ThinkingPicker
              value={row.thinking_level}
              levels={levels}
              canEdit={canEdit && runtime !== null}
              allowClear={!thinkingLevelRequiredForProvider(row.provider)}
              onChange={(thinking_level) => onChange({ thinking_level })}
            />
          ) : (
            <TooltipHint label={t(($) => $.models_tab.effort_included_hint)}>
              <span className="px-1.5 py-0.5 text-caption">
                {t(($) => $.models_tab.effort_included)}
              </span>
            </TooltipHint>
          )}
        </span>
        {onRemove && canEdit ? (
          <TooltipHint label={t(($) => $.models_tab.remove, { name })}>
            <button
              type="button"
              onClick={onRemove}
              aria-label={t(($) => $.models_tab.remove, { name })}
              className="-mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3.5" />
            </button>
          </TooltipHint>
        ) : canEdit ? (
          // Keeps the efforts in one column.
          <span className="-mr-1.5 size-6 shrink-0" aria-hidden="true" />
        ) : null}
      </div>
      {sharesQuota ? (
        <p className="pl-[5.125rem] pt-1 text-caption text-warning">
          {t(($) => $.models_tab.shared_quota, { tool })}
        </p>
      ) : null}
    </div>
  );
}
