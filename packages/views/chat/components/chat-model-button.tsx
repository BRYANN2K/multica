"use client";

import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { toast } from "sonner";
import { ChevronDown } from "@multica/ui/icons";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { nextChatModel, useDraftChatModel } from "@multica/core/chat/model";
import { useSetChatSessionModel } from "@multica/core/chat/mutations";
import { refreshFeaturesOnLockedError } from "@multica/core/billing";
import { useWorkspaceId } from "@multica/core/hooks";
import { useAgentPermissions } from "@multica/core/permissions";
import { isRuntimeUsableForUser, runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent, ChatModelOverride, UpdateAgentRequest } from "@multica/core/types";
import { cacheAgentResponse, workspaceKeys } from "@multica/core/workspace/queries";
import { findModelCapabilityEntry } from "../../agents/components/inspector/model-capability";
import { pickModelEntry } from "../../agents/components/inspector/thinking-prop-row";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { usePaidFeatureErrorMessage } from "../../billing";
import { useT } from "../../i18n";
import { usePlanLeft } from "../../model-setting/catalog";
import { ModelChipFace } from "../../model-setting/chip";
import { modelLabel as shortLabel, useEffortName } from "../../model-setting/names";
import { ModelPanel, type ModelPanelHandle } from "./model-panel/model-panel";
import { useModelPanelHost } from "./model-panel/panel-host";
import { Unfold } from "./model-panel/unfold";
import { modelName, rememberModelNames } from "./model-panel/recent-models";
import { useDiscussionModel } from "./model-panel/use-discussion-model";

/**
 * Model and effort, beside Send. In a discussion's box the choice is that
 * discussion's alone. Elsewhere, and on a server that keeps no model per
 * discussion, it changes the agent itself and the button says so.
 * In a message box that has room it unfolds inside the box, elsewhere it is a popover.
 */
export function ChatModelButton({ agent, compact = false }: { agent: Agent; compact?: boolean }) {
  const { t } = useT("chat");
  const { t: common } = useT("common");
  const [proposed, setProposed] = useState<Record<string, string> | null>(null);
  const { t: tAgents } = useT("agents");
  const { t: tModel } = useT("model");
  const effortName = useEffortName();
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
  const discussionId = host?.discussionId;
  const discussion = useDiscussionModel(agent, discussionId);
  const { perDiscussion, override } = discussion;
  const shown = perDiscussion ? (discussion.agent ?? agent) : pending ? { ...agent, ...pending } : agent;

  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes.find((r) => r.id === shown.runtime_id) ?? null;
  const update = useCallback(
    async (data: Record<string, unknown>) => {
      setPending((before) => ({ ...before, ...data }));
      setInFlight((n) => n + 1);
      try {
        const saved = await api.updateAgent(agent.id, data as UpdateAgentRequest);
        cacheAgentResponse(qc, wsId, saved, { insertIntoList: false });
        return true;
      } catch (e) {
        refreshFeaturesOnLockedError(qc, wsId, e);
        toast.error(
          paidFeatureError(e, e instanceof Error ? e.message : tAgents(($) => $.detail.update_failed_toast)),
        );
        return false;
      } finally {
        setInFlight((n) => n - 1);
        void qc.invalidateQueries({ queryKey: workspaceKeys.agents(wsId) });
      }
    },
    [agent.id, paidFeatureError, qc, tAgents, wsId],
  );
  if (pending && inFlight === 0) setPending(null);

  const { mutateAsync: storeChoice, isPending: storing } = useSetChatSessionModel();
  const setDraftModel = useDraftChatModel((s) => s.setDraft);
  const choose = useCallback(
    (next: ChatModelOverride | null) => {
      if (!discussionId) return setDraftModel(next);
      // Not per call: the panel can be gone before the server answers.
      storeChoice({ workspaceId: wsId, sessionId: discussionId, override: next }).catch((e: unknown) =>
        toast.error(e instanceof Error ? e.message : tAgents(($) => $.detail.update_failed_toast)),
      );
    },
    [discussionId, setDraftModel, storeChoice, tAgents, wsId],
  );
  const save = async (data: Record<string, string>) => {
    if (perDiscussion) choose(nextChatModel(agent, shown, data, runtimes));
    else if (compact) setProposed(data);
    else await update(data);
  };
  const makeAgentModel = async () => {
    if (!override) return;
    const saved = await update({
      ...(override.runtime_id ? { runtime_id: override.runtime_id } : {}),
      model: override.model,
      thinking_level: override.thinking_level,
      service_tier: override.service_tier,
    });
    if (saved) choose(null);
  };
  const { qoderRuntime, canDiscoverRuntimeModels, runtimeOptions } = useExecutionControls({
    agent: shown,
    runtime,
    runtimes,
    currentUserId: userId,
    update: async (data) => void (await update(data)),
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
  useEffect(() => rememberModelNames(provider, catalog.data?.models ?? []), [provider, catalog.data]);
  const entry = pickModelEntry(models, shown.model, provider);
  const levels = entry?.thinking?.supported_levels ?? [];
  const level = shown.thinking_level ?? "";
  const reported =
    findModelCapabilityEntry(models, shown.model, provider)?.label ||
    // A machine that is off serves no list: the name it gave before.
    modelName(provider, shown.model ?? "");
  // Nobody chose one: the tool picks its own, so it is the tool that is named.
  const modelLabel =
    provider || shown.model ? shortLabel(provider, shown.model ?? "", reported) : tAgents(($) => $.pickers.model_default);
  const levelLabel = effortName(level, levels.find((l) => l.value === level)?.label);
  const left = usePlanLeft(runtime);

  const scope = perDiscussion ? null : t(($) => $.model_menu.everywhere, { name: agent.name });
  const value = (
    <>
      {override && <span aria-hidden data-slot="chat-model-own" className="size-1.5 shrink-0 rounded-full bg-brand" />}
      <ModelChipFace provider={provider} label={modelLabel} effort={levelLabel} remaining={left.remaining} low={left.low} />
      {scope && !compact && (
        <>
          <span className="hidden min-w-0 truncate border-l border-surface-border pl-1.5 @lg:inline">{scope}</span>
          <span className="shrink-0 border-l border-surface-border pl-1.5 @lg:hidden">
            {t(($) => $.model_menu.everywhere_short)}
          </span>
        </>
      )}
    </>
  );
  const valueClass = cn(
    "flex h-7 min-w-0 items-center gap-1.5 text-caption text-muted-foreground",
    scope && !compact ? "max-w-44 @xs:max-w-56 @sm:max-w-80 @lg:max-w-96" : "max-w-full",
    inline || compact ? "rounded-lg border border-surface-border bg-surface-hover px-2" : "px-1.5",
  );

  if (readOnly) {
    return (
      <span data-slot="chat-model" title={scope ?? undefined} className={valueClass}>
        {value}
      </span>
    );
  }

  const label = t(($) => $.model_menu.current, {
    label: scope ?? (override ? t(($) => $.model_menu.here) : t(($) => $.model_menu.label)),
    value: [modelLabel, levelLabel].filter(Boolean).join(" "),
  });
  const inSession = !!host?.inSession;
  // Where a session cannot take the change, say a new one starts.
  const revertRestarts =
    !!override &&
    inSession &&
    (!!override.runtime_id || (!!override.model && !agent.model) || (!!override.thinking_level && !agent.thinking_level));
  const note = !perDiscussion
    ? undefined
    : [
        discussion.stale
          ? t(($) => $.model_menu.discussion_stale, { name: agent.name })
          : t(($) => $.model_menu.discussion_note, { name: agent.name }),
        inSession && provider === "openclaw" ? tModel(($) => $.new_session) : null,
        revertRestarts ? t(($) => $.model_menu.revert_restarts) : null,
      ]
        .filter(Boolean)
        .join(" ");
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
  const panelContent = (
    <ModelPanel
      key={agent.id}
      ref={panel}
      agent={shown}
      runtimes={offered}
      currentUserId={userId}
      saving={inFlight > 0 || storing}
      inSession={inSession}
      noteId={noteId}
      note={note}
      actions={
        override ? (
          <>
            <Button variant="outline" size="sm" disabled={storing} onClick={() => choose(null)}>
              {t(($) => $.model_menu.revert)}
            </Button>
            <Button variant="ghost" size="sm" disabled={inFlight > 0} onClick={() => void makeAgentModel()}>
              {t(($) => $.model_menu.make_agent_model)}
            </Button>
          </>
        ) : null
      }
      autoFocus={inline}
      openedAt={openedAt}
      onSave={(data) => void save(data)}
      onDone={() => (inline ? close(true) : (setOpen(false), host?.setPhase("closed")))}
    />
  );

  const content = compact ? (
    <>
      {panelContent}
      <AlertDialog open={!!proposed} onOpenChange={(next) => { if (!next) setProposed(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{scope}</AlertDialogTitle>
            <AlertDialogDescription>{t(($) => $.model_menu.note, { name: agent.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{common(($) => $.cancel)}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (proposed) void update(proposed); }}>
              {common(($) => $.confirm)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  ) : panelContent;

  if (inline && host?.slot) {
    return (
      <>
        <button
          type="button"
          data-slot="chat-model"
          aria-label={label}
          title={compact ? label : undefined}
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
      <PopoverTrigger data-slot="chat-model" title={compact ? label : undefined} aria-label={label} className={triggerClass}>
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
