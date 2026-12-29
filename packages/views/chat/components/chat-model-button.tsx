"use client";

import { useCallback, useId, useState } from "react";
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
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../agents/components/inspector/model-capability";
import { pickModelEntry } from "../../agents/components/inspector/thinking-prop-row";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { usePaidFeatureErrorMessage } from "../../billing";
import { EffortSlider } from "../../common/effort-slider";
import { useT } from "../../i18n";
import { PickerItem } from "../../issues/components/pickers";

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
  const modelLabel =
    findModelCapabilityEntry(models, agent.model, provider)?.label ||
    agent.model ||
    tAgents(($) => $.pickers.model_default);
  const levelLabel = levels.find((l) => l.value === level)?.label ?? level;

  const value = (
    <>
      <span className="min-w-0 truncate font-medium text-foreground">{modelLabel}</span>
      {levelLabel && <span className="hidden shrink-0 @sm:inline">{levelLabel}</span>}
    </>
  );
  const valueClass = "flex h-7 min-w-0 max-w-28 items-center gap-1.5 px-1.5 text-caption text-muted-foreground @sm:max-w-56";

  // Someone who may not edit the bot, a computer that is off, or a runtime that
  // picks its own model: the value is worth reading, there is nothing to pick.
  if (!canEdit.allowed || !canDiscoverRuntimeModels || catalog.data?.supported === false) {
    return <span data-slot="chat-model" className={valueClass}>{value}</span>;
  }

  const query = search.trim().toLowerCase();
  const shown = models.filter(
    (m) => !query || m.id.toLowerCase().includes(query) || m.label.toLowerCase().includes(query),
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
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
        className="max-h-[min(30rem,var(--available-height))] w-80 gap-0 overflow-hidden p-1"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {models.length >= SEARCH_FROM && (
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(($) => $.model_menu.search)}
              aria-label={t(($) => $.model_menu.search)}
              className="mb-1 h-8 shrink-0"
            />
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {shown.map((m) => (
              <PickerItem
                key={m.id}
                selected={m.id === agent.model}
                disabled={saving}
                onClick={() => {
                  if (m.id === agent.model) setOpen(false);
                  else void changeModel(m.id);
                }}
                truncationTooltip={m.label}
              >
                <span className="min-w-0 truncate">{m.label}</span>
              </PickerItem>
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
        {levels.length > 1 && (
          <div className="mt-1 shrink-0 border-t border-surface-border px-1 pt-2 pb-3">
            <EffortSlider
              levels={levels}
              value={level}
              restingLevel={entry?.thinking?.default_level}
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
          </div>
        )}
        <p id={noteId} className="shrink-0 border-t border-surface-border px-2 py-2 text-caption text-muted-foreground">
          {t(($) => $.model_menu.note, { name: agent.name })}
        </p>
      </PopoverContent>
    </Popover>
  );
}
