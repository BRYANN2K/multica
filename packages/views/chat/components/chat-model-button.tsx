"use client";

import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Loader2, RotateCcw } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Input } from "@multica/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { refreshFeaturesOnLockedError } from "@multica/core/billing";
import { useWorkspaceId } from "@multica/core/hooks";
import { useAgentPermissions } from "@multica/core/permissions";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent, UpdateAgentRequest } from "@multica/core/types";
import { cacheAgentResponse, workspaceKeys } from "@multica/core/workspace/queries";
import {
  antigravityInheritedThinkingLevel,
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../agents/components/inspector/model-capability";
import { pickModelEntry } from "../../agents/components/inspector/thinking-prop-row";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { usePaidFeatureErrorMessage } from "../../billing";
import { ConstructMark } from "../../common/construct-mark";
import { EffortSlider, type EffortSliderHandle } from "../../common/effort-slider";
import { StillConstruct } from "../../common/still-construct";
import { useT } from "../../i18n";
import { PickerItem } from "../../issues/components/pickers";
import { ProviderLogo } from "../../runtimes/components/provider-logo";

/** Below this many models the list reads at a glance and needs no search. */
const SEARCH_FROM = 8;

/**
 * The bot's model and effort, beside Send. There is no model per chat: a choice
 * here changes the bot itself, so the menu says that before anything is picked.
 */
export function ChatModelButton({ agent }: { agent: Agent }) {
  const { t } = useT("chat");
  const { t: tAgents } = useT("agents");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const paidFeatureError = usePaidFeatureErrorMessage();
  const { canEdit } = useAgentPermissions(agent, wsId);
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  // The model under the pointer or the keyboard takes the stage before it is chosen.
  const [looking, setLooking] = useState<string | null>(null);
  const effort = useRef<EffortSliderHandle>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  // The level just picked, shown while the server saves it.
  const [pickedLevel, setPickedLevel] = useState<string | null>(null);

  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes.find((r) => r.id === agent.runtime_id) ?? null;
  const update = useCallback(
    async (data: Record<string, unknown>) => {
      setSaving(true);
      try {
        const saved = await api.updateAgent(agent.id, data as UpdateAgentRequest);
        cacheAgentResponse(qc, wsId, saved, { insertIntoList: false });
      } catch (e) {
        refreshFeaturesOnLockedError(qc, wsId, e);
        toast.error(
          paidFeatureError(e, e instanceof Error ? e.message : tAgents(($) => $.detail.update_failed_toast)),
        );
      } finally {
        setSaving(false);
        void qc.invalidateQueries({ queryKey: workspaceKeys.agents(wsId) });
      }
    },
    [agent.id, paidFeatureError, qc, tAgents, wsId],
  );
  const { canDiscoverRuntimeModels, changeModel } = useExecutionControls({
    agent,
    runtime,
    runtimes,
    currentUserId: userId,
    update,
  });
  const catalog = useQuery(runtimeModelsOptions(canDiscoverRuntimeModels ? agent.runtime_id : null));

  const provider = runtime?.provider ?? "";
  const models = catalog.data?.models ?? [];
  const level = pickedLevel ?? agent.thinking_level ?? "";
  const entry = pickModelEntry(models, agent.model, provider);
  const levels = entry?.thinking?.supported_levels ?? [];
  const changeLevel = (next: string) => {
    setPickedLevel(next);
    void update({ thinking_level: next }).finally(() =>
      setPickedLevel((picked) => (picked === next ? null : picked)),
    );
  };
  const picked = findModelCapabilityEntry(models, agent.model, provider);
  // An older setting can name a model with its effort; the menu lists the model alone.
  const pickedId = picked?.id ?? agent.model;
  const modelLabel =
    picked?.label ||
    agent.model ||
    tAgents(($) => $.pickers.model_default);
  const levelLabel = levels.find((l) => l.value === level)?.label ?? level;

  const onStage = models.find((m) => m.id === looking);
  const stageModel = onStage?.id ?? (entry?.id || agent.model || provider);
  const rank = levels.findIndex((l) => l.value === level);
  const awake = levels.length > 1 ? (rank < 0 ? 0 : (rank + 1) / levels.length) : 1;

  const value = (
    <>
      <ConstructMark model={entry?.id || agent.model || provider} awake={awake} className="hidden h-3 w-5 text-foreground @xs:block" />
      <span className="min-w-0 truncate font-medium text-foreground">{modelLabel}</span>
      {levelLabel && <span className="hidden shrink-0 @sm:inline">{levelLabel}</span>}
    </>
  );
  const valueClass = "flex h-7 min-w-0 max-w-28 items-center gap-1.5 px-1.5 text-caption text-muted-foreground @xs:max-w-36 @sm:max-w-64";

  // Someone who may not edit the bot, a computer that is off, or a runtime that
  // picks its own model: the value is worth reading, there is nothing to pick.
  if (!canEdit.allowed || !canDiscoverRuntimeModels || catalog.data?.supported === false) {
    return <span data-slot="chat-model" className={valueClass}>{value}</span>;
  }

  const query = search.trim().toLowerCase();
  const shown = models.filter(
    (m) => !query || m.id.toLowerCase().includes(query) || m.label.toLowerCase().includes(query),
  );
  /** Up and down go through the models, left and right through the effort. */
  const walk = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !(typing && search)) {
      if (!effort.current) return;
      e.preventDefault();
      effort.current.step(e.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    if (rows.length === 0) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : at + (e.key === "ArrowDown" ? 1 : -1);
    rows[Math.min(rows.length - 1, Math.max(0, next))]?.focus();
  };
  const title = (
    <span className="flex h-6 min-w-0 flex-1 items-center gap-2">
      <ProviderLogo provider={provider} className="size-4 shrink-0" />
      <span className="min-w-0 truncate text-body font-semibold">{onStage?.label ?? modelLabel}</span>
    </span>
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setLooking(null);
        if (next) setSearch("");
      }}
    >
      <PopoverTrigger
        data-slot="chat-model"
        aria-label={`${t(($) => $.model_menu.label)}: ${[modelLabel, levelLabel].filter(Boolean).join(" ")}`}
        className={cn(
          valueClass,
          "cursor-pointer rounded-md outline-none transition-colors hover:bg-accent data-[popup-open]:bg-accent focus-visible:ring-1 focus-visible:ring-ring",
        )}
      >
        {value}
        <ChevronDown aria-hidden className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        sideOffset={8}
        aria-label={t(($) => $.model_menu.label)}
        aria-describedby={noteId}
        // Both choices are at hand from there: up and down, left and right.
        initialFocus={() => searchField.current ?? list.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? true}
        className="max-h-[min(36rem,var(--available-height))] w-92 gap-0 overflow-hidden p-0"
      >
        <div className="shrink-0 border-b border-surface-border">
          {levels.length > 1 ? (
            <EffortSlider
              handleRef={effort}
              model={stageModel}
              title={title}
              levels={levels}
              value={level}
              restingLevel={antigravityInheritedThinkingLevel(entry, agent.model, provider)?.value ?? entry?.thinking?.default_level}
              label={t(($) => $.model_menu.effort)}
              unsetLabel={t(($) => $.model_menu.effort_default)}
              startLabel={t(($) => $.model_menu.effort_start)}
              endLabel={t(($) => $.model_menu.effort_end)}
              action={
                level && !thinkingLevelRequiredForProvider(provider) ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    className="-mr-1 text-muted-foreground"
                    label={t(($) => $.model_menu.effort_clear)}
                    onClick={() => changeLevel("")}
                  >
                    <RotateCcw aria-hidden />
                  </IconButton>
                ) : undefined
              }
              onChange={changeLevel}
            />
          ) : (
            <div className="relative pt-9 pb-2">
              <div className="absolute inset-x-0 top-0 z-10 flex px-4 pt-3">{title}</div>
              <StillConstruct model={stageModel} className="h-40" />
              <p className="px-4 pt-4 text-micro text-muted-foreground">{t(($) => $.model_menu.effort_none)}</p>
            </div>
          )}
        </div>
        {/* The arrows do the same from the search field and from any row. */}
        <div className="flex min-h-0 flex-1 flex-col p-1" onKeyDown={walk}>
          {models.length >= SEARCH_FROM && (
            <Input
              ref={searchField}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(($) => $.model_menu.search)}
              aria-label={t(($) => $.model_menu.search)}
              className="mb-1 h-8 shrink-0"
            />
          )}
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto" onPointerLeave={() => setLooking(null)}>
            {shown.map((m) => (
              <div
                key={m.id}
                onPointerEnter={(e) => e.pointerType === "mouse" && setLooking(m.id)}
                onFocus={() => setLooking(m.id)}
                onBlur={() => setLooking(null)}
              >
                <PickerItem
                  selected={m.id === pickedId}
                  disabled={saving}
                  onClick={() => {
                    if (m.id === agent.model) setOpen(false);
                    else void changeModel(m.id);
                  }}
                  truncationTooltip={m.label}
                >
                  <ConstructMark model={m.id} className={m.id === pickedId ? "text-foreground" : "text-muted-foreground"} />
                  <span className="min-w-0 truncate">{m.label}</span>
                </PickerItem>
              </div>
            ))}
            {catalog.isLoading && (
              <div className="flex items-center gap-2 px-2 py-1.5 text-caption text-muted-foreground">
                <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
                {tAgents(($) => $.pickers.model_discovering)}
              </div>
            )}
            {!catalog.isLoading && shown.length === 0 && (
              <p className="px-2 py-1.5 text-caption text-muted-foreground">
                {catalog.isError
                  ? tAgents(($) => $.pickers.model_discovery_failed_title)
                  : t(($) => $.model_menu.empty)}
              </p>
            )}
          </div>
        </div>
        <p id={noteId} className="shrink-0 border-t border-surface-border px-4 py-2 text-caption text-muted-foreground">
          {t(($) => $.model_menu.note, { name: agent.name })}
        </p>
      </PopoverContent>
    </Popover>
  );
}
