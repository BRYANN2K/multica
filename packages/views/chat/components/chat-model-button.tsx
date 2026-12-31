"use client";

import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { toast } from "sonner";
import { ChevronDown } from "@multica/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { refreshFeaturesOnLockedError } from "@multica/core/billing";
import { useWorkspaceId } from "@multica/core/hooks";
import { useAgentPermissions } from "@multica/core/permissions";
import { isRuntimeUsableForUser, runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent, UpdateAgentRequest } from "@multica/core/types";
import { cacheAgentResponse, workspaceKeys } from "@multica/core/workspace/queries";
import { findModelCapabilityEntry } from "../../agents/components/inspector/model-capability";
import { pickModelEntry } from "../../agents/components/inspector/thinking-prop-row";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { usePaidFeatureErrorMessage } from "../../billing";
import { ConstructMark } from "../../common/construct-mark";
import { useT } from "../../i18n";
import { ModelPanel, type ModelPanelHandle } from "./model-panel/model-panel";
import { useModelPanelHost } from "./model-panel/panel-host";
import { Unfold } from "./model-panel/unfold";

/**
 * The bot's model and effort, beside Send. There is no model per chat: a choice
 * here changes the bot itself, so the panel says that before anything is picked.
 * In a message box that has room it unfolds inside the box, elsewhere it is a popover.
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
  const panelId = useId();
  const host = useModelPanelHost();
  const inline = !!host?.inline && !!host.slot;
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState<{ x: number; y: number }>();
  // What was just picked, shown while the server saves it.
  const [pending, setPending] = useState<Partial<Agent> | null>(null);
  const [inFlight, setInFlight] = useState(0);
  const panel = useRef<ModelPanelHandle>(null);
  const shown = pending ? { ...agent, ...pending } : agent;

  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes.find((r) => r.id === shown.runtime_id) ?? null;
  const update = useCallback(
    async (data: Record<string, unknown>) => {
      setPending((before) => ({ ...before, ...data }));
      setInFlight((n) => n + 1);
      try {
        const saved = await api.updateAgent(agent.id, data as UpdateAgentRequest);
        cacheAgentResponse(qc, wsId, saved, { insertIntoList: false });
      } catch (e) {
        refreshFeaturesOnLockedError(qc, wsId, e);
        toast.error(
          paidFeatureError(e, e instanceof Error ? e.message : tAgents(($) => $.detail.update_failed_toast)),
        );
      } finally {
        setInFlight((n) => n - 1);
        void qc.invalidateQueries({ queryKey: workspaceKeys.agents(wsId) });
      }
    },
    [agent.id, paidFeatureError, qc, tAgents, wsId],
  );
  if (pending && inFlight === 0) setPending(null);
  const { qoderRuntime, canDiscoverRuntimeModels, runtimeOptions } = useExecutionControls({
    agent: shown,
    runtime,
    runtimes,
    currentUserId: userId,
    update,
  });
  const catalog = useQuery(runtimeModelsOptions(canDiscoverRuntimeModels ? shown.runtime_id : null));

  const offered = runtimeOptions.filter(
    (r) => r.id === shown.runtime_id || (r.provider !== "qoder_cloud" && isRuntimeUsableForUser(r, userId)),
  );
  const elsewhere = offered.some((r) => r.id !== shown.runtime_id && r.status === "online");
  // Someone who may not edit the bot, or nothing to move to from a computer that
  // is off or picks its own model: the value is worth reading, there is nothing to pick.
  const readOnly =
    !canEdit.allowed || qoderRuntime || !runtime ||
    (!elsewhere && (!canDiscoverRuntimeModels || catalog.data?.supported === false));

  const setPhase = host?.setPhase;
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false);
      setPhase?.("closing");
      if (refocus) host?.focusText();
    },
    [host, setPhase],
  );
  useEffect(() => (setPhase ? () => setPhase("closed") : undefined), [setPhase]);

  // The message leaves with the model on screen: the choice is over.
  const whenSent = host?.whenSent;
  useEffect(() => (open ? whenSent?.(() => close(false)) : undefined), [open, whenSent, close]);

  // Inside the box there is no popover to say when to leave: a click outside it, or Escape.
  useEffect(() => {
    if (!open || !inline || !host) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !host.contains(e.target)) close(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (e.target !== document.body && !(e.target instanceof Node && host.contains(e.target))) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, inline, host, close]);

  useEffect(() => {
    if (readOnly && open) close(false);
  }, [readOnly, open, close]);

  const provider = runtime?.provider ?? "";
  const models = catalog.data?.models ?? [];
  const entry = pickModelEntry(models, shown.model, provider);
  const levels = entry?.thinking?.supported_levels ?? [];
  const level = shown.thinking_level ?? "";
  const modelLabel =
    findModelCapabilityEntry(models, shown.model, provider)?.label ||
    shown.model ||
    tAgents(($) => $.pickers.model_default);
  const levelLabel = levels.find((l) => l.value === level)?.label ?? level;
  const rank = levels.findIndex((l) => l.value === level);
  const awake = levels.length > 1 ? (rank < 0 ? 0 : (rank + 1) / levels.length) : 1;

  const value = (
    <>
      <ConstructMark model={entry?.id || shown.model || provider} awake={awake} className="hidden h-3 w-5 text-foreground @xs:block" />
      <span className="min-w-0 truncate font-medium text-foreground">{modelLabel}</span>
      {levelLabel && <span className="hidden shrink-0 @sm:inline">{levelLabel}</span>}
    </>
  );
  const valueClass = cn(
    "flex h-7 min-w-0 max-w-28 items-center gap-1.5 text-caption text-muted-foreground @xs:max-w-36 @sm:max-w-64",
    inline ? "rounded-lg border border-surface-border bg-surface-hover px-2" : "px-1.5",
  );

  if (readOnly) {
    return <span data-slot="chat-model" className={valueClass}>{value}</span>;
  }

  const label = t(($) => $.model_menu.current, {
    label: t(($) => $.model_menu.label),
    value: [modelLabel, levelLabel].filter(Boolean).join(" "),
  });
  const triggerClass = cn(
    valueClass,
    "cursor-pointer outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
    !inline && "rounded-md hover:bg-accent data-[popup-open]:bg-accent",
    inline && "hover:border-foreground/40 aria-expanded:border-foreground/40",
  );
  const show = (e: MouseEvent) => {
    // A click made by the keyboard has no place on screen.
    setOpenedAt(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined);
    host?.setPhase("open");
    setOpen(true);
  };
  const content = (
    <ModelPanel
      key={agent.id}
      ref={panel}
      agent={shown}
      runtimes={offered}
      currentUserId={userId}
      saving={inFlight > 0}
      inSession={!!host?.inSession}
      noteId={noteId}
      autoFocus={inline}
      openedAt={openedAt}
      onSave={(data) => void update(data)}
      onDone={() => (inline ? close(true) : (setOpen(false), host?.setPhase("closed")))}
    />
  );

  if (inline && host?.slot) {
    return (
      <>
        <button
          type="button"
          data-slot="chat-model"
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          className={triggerClass}
          onClick={(e) => (open ? close(true) : show(e))}
        >
          {value}
        </button>
        {createPortal(
          <AnimatePresence onExitComplete={() => host.setPhase("closed")}>
            {open && (
              <Unfold key="model-panel" id={panelId}>
                {content}
              </Unfold>
            )}
          </AnimatePresence>,
          host.slot,
        )}
      </>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setOpenedAt(undefined);
        host?.setPhase(next ? "open" : "closed");
      }}
    >
      <PopoverTrigger data-slot="chat-model" aria-label={label} className={triggerClass}>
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
        initialFocus={() => panel.current?.target() ?? true}
        className="max-h-[min(26.25rem,var(--available-height))] w-[34rem] max-w-(--available-width) gap-0 overflow-y-auto p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}
