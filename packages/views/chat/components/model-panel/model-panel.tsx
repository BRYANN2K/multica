"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Loader2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@multica/ui/components/ui/tabs";
import { useWorkspaceId } from "@multica/core/hooks";
import {
  isRuntimeUsableForUser,
  runtimeModelsOptions,
  workspaceRuntimeRateLimitsOptions,
} from "@multica/core/runtimes";
import type { Agent, AgentRuntime, RuntimeModel } from "@multica/core/types";
import {
  antigravityInheritedThinkingLevel,
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../../agents/components/inspector/model-capability";
import { pickModelEntry } from "../../../agents/components/inspector/thinking-prop-row";
import { SegmentedToggle } from "../../../common/segmented-toggle";
import type { EffortSliderHandle } from "../../../common/effort-slider";
import { useT } from "../../../i18n";
import { modelLabel, useEffortName } from "../../../model-setting/names";
import { ProviderLogo } from "../../../runtimes/components/provider-logo";
import { buildPickUpdate, carriedLevel, groupProviders, machineLabels, type ProviderGroup } from "./choices";
import { ModelList, SEARCH_FROM } from "./model-list";
import { ModelStage, type SpeedOption } from "./model-stage";
import { recentModels, rememberModel } from "./recent-models";
import { UnavailableRuntime } from "./unavailable-runtime";

export interface ModelPanelHandle {
  /** What takes the focus when the panel opens. */
  target: () => HTMLElement | null;
}

interface Target {
  runtimeId: string;
  model: string;
  /** Already the agent's: its effort is saved as it changes. */
  saved: boolean;
}

export function ModelPanel({
  ref,
  agent,
  runtimes,
  currentUserId,
  saving,
  inSession,
  noteId,
  note,
  actions,
  autoFocus = false,
  openedAt,
  onSave,
  onDone,
}: {
  ref?: Ref<ModelPanelHandle>;
  agent: Agent;
  /** The runtimes this agent may be on, its own included. */
  runtimes: AgentRuntime[];
  currentUserId: string | null;
  saving: boolean;
  inSession: boolean;
  noteId: string;
  /** Says what a choice changes; without it, the agent itself. */
  note?: string;
  /** Under the note: what to do with a choice already made. */
  actions?: ReactNode;
  autoFocus?: boolean;
  /** Where the pointer was when it asked for the panel. */
  openedAt?: { x: number; y: number };
  onSave: (update: Record<string, string>) => void;
  onDone: () => void;
}) {
  const { t, i18n } = useT("model");
  const { t: tChat } = useT("chat");
  const { t: tAgents } = useT("agents");
  const wsId = useWorkspaceId();

  const current = runtimes.find((r) => r.id === agent.runtime_id);
  const groups = useMemo(() => groupProviders(runtimes), [runtimes]);
  const machines = useMemo(() => machineLabels(runtimes, currentUserId), [runtimes, currentUserId]);
  // Looking around: nothing here is saved until a model is picked.
  const [viewed, setViewed] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const runtimeOf = (group: ProviderGroup) =>
    group.runtimes.find((r) => r.id === chosen[group.provider]) ??
    group.runtimes.find((r) => r.id === agent.runtime_id) ??
    group.runtimes.find((r) => r.status === "online") ??
    group.runtimes[0]!;

  const { data: quotas } = useQuery(workspaceRuntimeRateLimitsOptions(wsId));
  const blockedBy = (r: AgentRuntime): "offline" | "signed_out" | null =>
    r.status !== "online" ? "offline" : quotas?.rate_limits[r.id]?.unavailable === "signed_out" ? "signed_out" : null;
  const readable = (r: AgentRuntime) =>
    r.status === "online" && r.provider !== "qoder_cloud" && isRuntimeUsableForUser(r, currentUserId);

  const shownRuntimes = groups.map(runtimeOf);
  const catalogs = useQueries({
    queries: shownRuntimes.map((r) => runtimeModelsOptions(readable(r) ? r.id : null)),
  });

  const provider = viewed ?? current?.provider ?? groups[0]?.provider ?? "";
  const index = Math.max(0, groups.findIndex((g) => g.provider === provider));
  const group = groups[index];
  const runtime = group && runtimeOf(group);
  const catalog = catalogs[index];
  const effortName = useEffortName();
  // Called as everywhere else; kept between renders, the slider compares its levels.
  const models = useMemo(
    () =>
      (runtime ? (catalog?.data?.models ?? []) : []).map((one) => ({
        ...one,
        label: modelLabel(provider, one.id, one.label),
        ...(one.thinking
          ? { thinking: { ...one.thinking, supported_levels: one.thinking.supported_levels.map((l) => ({ ...l, label: effortName(l.value, l.label) })) } }
          : {}),
      })),
    [runtime, catalog?.data, provider, effortName],
  );

  const [search, setSearch] = useState("");
  const [look, setLook] = useState<string | null>(null);
  const [recent, setRecent] = useState<Record<string, string[]>>({});
  const recentOf = recent[provider] ?? recentModels(provider);
  // A level set for a model that is only being looked at waits for its pick.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const mine = !!runtime && runtime.id === agent.runtime_id;
  const own = mine ? pickModelEntry(models, agent.model, provider) : undefined;
  const picked = mine ? findModelCapabilityEntry(models, agent.model, provider) : undefined;
  // An older setting can name a model with its effort; the list shows the model alone.
  const currentId = mine ? (picked?.id ?? agent.model) : null;
  const base: RuntimeModel | undefined = mine
    ? own
    : (models.find((m) => m.id === recentOf[0]) ?? pickModelEntry(models, "", provider) ?? models[0]);
  const entry = models.find((m) => m.id === look) ?? base;
  const saved = mine && entry?.id === own?.id;
  const model = entry?.id || (mine ? agent.model : "") || provider;
  const target: Target = { runtimeId: runtime?.id ?? "", model: entry?.id ?? "", saved };
  const keyOf = (at: Target) => `${at.runtimeId} ${at.model}`;
  const agentLevel = agent.thinking_level ?? "";
  const level = drafts[keyOf(target)] ?? (saved ? agentLevel : carriedLevel(agentLevel, entry, provider));
  const levels = entry?.thinking?.supported_levels ?? [];
  const [speedDrafts, setSpeedDrafts] = useState<Record<string, string>>({});
  const speed = speedDrafts[keyOf(target)] ?? (saved ? (agent.service_tier ?? "") : "");
  // The tiers the runtime lists for this model, after its own setting.
  const standard = models.some((m) => m.supports_explicit_standard_service_tier === true);
  const tiers = [
    ...(standard
      ? [
          {
            id: "default",
            name: tAgents(($) => $.pickers.service_tier_standard),
            description: tAgents(($) => $.pickers.service_tier_standard_description),
          },
        ]
      : []),
    ...(entry?.service_tiers ?? []).filter((tier) => !standard || tier.id !== "default"),
  ];
  const speeds: SpeedOption[] =
    tiers.length > 0 || speed
      ? [{ id: "", name: tAgents(($) => $.pickers.service_tier_default) }, ...tiers]
      : [];
  // A saved tier the catalog no longer lists stays visible, so it can be cleared.
  if (speed && !speeds.some((option) => option.id === speed)) speeds.push({ id: speed, name: speed });

  const effort = useRef<EffortSliderHandle>(null);
  // The slider saves a moment late: it must land on the model it was moved for.
  const touched = useRef<Target | null>(null);
  const setLevel = (next: string) => {
    const at = touched.current ?? target;
    if (at.saved) onSave({ thinking_level: next });
    else setDrafts((all) => ({ ...all, [keyOf(at)]: next }));
  };
  const setSpeed = (next: string) => {
    if (target.saved) onSave({ service_tier: next });
    else setSpeedDrafts((all) => ({ ...all, [keyOf(target)]: next }));
  };

  const pick = (id: string) => {
    if (!runtime || saving) return;
    if (mine && id === agent.model) return onDone();
    const at = { runtimeId: runtime.id, model: id, saved: false };
    onSave(
      buildPickUpdate({
        agent,
        runtime,
        model: id,
        level: drafts[keyOf(at)],
        speed: speedDrafts[keyOf(at)],
        catalog: catalog?.data?.supported ? models : null,
      }),
    );
    rememberModel(provider, id);
    setRecent((all) => ({ ...all, [provider]: recentModels(provider) }));
  };

  const show = (next: string) => {
    setViewed(next);
    setSearch("");
    setLook(null);
  };

  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-model-row]") ?? [])];
  const initialTarget = () =>
    searchField.current ??
    rows().find((row) => row.getAttribute("aria-current")) ??
    rows()[0] ??
    root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
    null;
  useImperativeHandle(ref, () => ({ target: initialTarget }));

  const loading = !!runtime && readable(runtime) && catalog?.isLoading === true;
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || loading) return;
    arrived.current = true;
    const at = list.current;
    const row = at?.querySelector<HTMLElement>("[aria-current]");
    if (at && row) at.scrollTop = row.offsetTop - at.offsetTop - at.clientHeight / 2;
    // Someone already back in the text keeps typing there.
    if (autoFocus && !(document.activeElement as HTMLElement | null)?.isContentEditable) {
      initialTarget()?.focus({ preventScroll: true });
    }
  });

  // A list that slides under a still pointer is not a pointer asking for a preview.
  const pointer = useRef(openedAt);
  const lookAtPointer = (id: string, e: PointerEvent) => {
    const from = pointer.current;
    if (e.pointerType !== "touch" && from && (from.x !== e.clientX || from.y !== e.clientY)) setLook(id);
  };

  /** Up and down go through the models, left and right through the effort. */
  const walk = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    const on = e.target as HTMLElement;
    if (on.closest('[role="tablist"]')) {
      if (e.key !== "ArrowDown") return;
      e.preventDefault();
      initialTarget()?.focus();
      return;
    }
    const field = on instanceof HTMLInputElement;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if ((field && search) || on.closest("[data-model-machines], [data-model-speed]") || !effort.current) return;
      e.preventDefault();
      touched.current = target;
      effort.current.step(e.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (e.key === "Enter" && field) {
      e.preventDefault();
      rows()[0]?.click();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = rows();
    if (all.length === 0) return;
    e.preventDefault();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowUp" && at === 0 && searchField.current) return searchField.current.focus();
    const next = at < 0 ? (e.key === "ArrowDown" ? 0 : all.length - 1) : at + (e.key === "ArrowDown" ? 1 : -1);
    all[Math.min(all.length - 1, Math.max(0, next))]?.focus();
  };

  const number = new Intl.NumberFormat(i18n.language);
  const blocked = runtime ? blockedBy(runtime) : null;
  const status = loading ? (
    <p className="flex items-center gap-2 px-2 py-2 text-caption text-muted-foreground">
      <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
      {tAgents(($) => $.pickers.model_discovering)}
    </p>
  ) : catalog?.isError ? (
    <div role="alert" className="px-2 py-2 text-caption text-muted-foreground">
      <p className="font-medium text-foreground">{tAgents(($) => $.pickers.model_discovery_failed_title)}</p>
      {catalog.error instanceof Error && <p className="mt-1 break-words select-text">{catalog.error.message}</p>}
    </div>
  ) : null;

  return (
    <div
      ref={root}
      data-slot="model-panel"
      role="group"
      aria-label={tChat(($) => $.model_menu.label)}
      aria-describedby={noteId}
      className="@container flex min-h-0 flex-col"
      onKeyDown={walk}
      onPointerMove={(e) => (pointer.current = { x: e.clientX, y: e.clientY })}
    >
      <Tabs value={provider} onValueChange={(next) => show(String(next))} className="min-h-0 flex-1 gap-0">
        <TabsList
          activateOnFocus
          aria-label={t(($) => $.providers)}
          className="w-full shrink-0 justify-start gap-0.5 overflow-x-auto rounded-none border-b border-surface-border bg-transparent px-2 py-1 group-data-horizontal/tabs:h-auto [scrollbar-width:none] *:data-[slot=tabs-indicator]:bg-surface-hover *:data-[slot=tabs-indicator]:shadow-none dark:*:data-[slot=tabs-indicator]:bg-surface-hover"
        >
          {groups.map((g, i) => {
            const count = catalogs[i]?.data?.models.length ?? 0;
            const away = blockedBy(shownRuntimes[i]!);
            return (
              <TabsTrigger
                key={g.provider}
                value={g.provider}
                title={g.label}
                className="h-8 flex-none gap-2 rounded-lg px-2"
              >
                <ProviderLogo provider={g.provider} className={away ? "size-4 opacity-40" : "size-4"} />
                {/* The chosen provider says its name; the others are their logo. */}
                <span className={g.provider === provider ? (away ? "opacity-60" : undefined) : "sr-only"}>{g.label}</span>
                {g.provider === provider && count >= SEARCH_FROM && (
                  <span className="text-micro font-normal tabular-nums text-muted-foreground">{number.format(count)}</span>
                )}
                {away && <span className="sr-only">{away === "offline" ? t(($) => $.offline_short) : t(($) => $.signed_out_short)}</span>}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {group && runtime && (
          <TabsContent value={provider} keepMounted className="flex min-h-0 flex-col overflow-y-auto @[28rem]:h-76 @[28rem]:flex-none">
            {group.runtimes.length > 1 && (
              <div data-model-machines className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pt-2">
                <span className="shrink-0 text-micro text-muted-foreground">{t(($) => $.machine)}</span>
                <SegmentedToggle
                  value={runtime.id}
                  equalWidth={false}
                  buttonClassName="px-2 py-1 text-caption focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
                  options={group.runtimes.map((r) => [
                    r.id,
                    <span key={r.id} className={blockedBy(r) ? "opacity-60" : undefined}>
                      {machines.get(r.id) ?? r.name}
                      {blockedBy(r) === "offline" && <span className="sr-only"> {t(($) => $.offline_short)}</span>}
                    </span>,
                  ] as const)}
                  onChange={(id) => {
                    setChosen((all) => ({ ...all, [group.provider]: id }));
                    setLook(null);
                  }}
                />
              </div>
            )}
            {blocked ? (
              <UnavailableRuntime
                runtimeId={runtime.id}
                reason={blocked}
                provider={group.label}
                machine={machines.get(runtime.id) ?? runtime.name}
              />
            ) : catalog?.data?.supported === false ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                <p className="text-caption text-muted-foreground">{tAgents(($) => $.pickers.model_managed_by_runtime)}</p>
                {!mine && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => onSave({ runtime_id: runtime.id, model: "", thinking_level: "", service_tier: "" })}
                  >
                    {t(($) => $.use_runtime, { provider: group.label })}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex shrink-0 flex-col @[28rem]:grid @[28rem]:min-h-0 @[28rem]:flex-1 @[28rem]:shrink @[28rem]:grid-cols-[13rem_minmax(0,1fr)] @[28rem]:grid-rows-[minmax(0,1fr)]">
                <ModelList
                  key={runtime.id}
                  models={models}
                  recent={recentOf}
                  current={currentId}
                  search={search}
                  onSearch={(value) => {
                    setSearch(value);
                    setLook(null);
                  }}
                  searchRef={searchField}
                  listRef={list}
                  disabled={saving}
                  onPick={pick}
                  onLook={setLook}
                  onPointerMoveRow={lookAtPointer}
                  onPointerLeave={() => {
                    if (!list.current?.contains(document.activeElement)) setLook(null);
                  }}
                  onBlur={(e) => {
                    // Tabbing to the effort keeps the model it was on.
                    const to = e.relatedTarget as HTMLElement | null;
                    if (!to?.closest('[data-model-row], [data-slot="model-stage"]')) setLook(null);
                  }}
                  status={status}
                />
                <ModelStage
                  model={model}
                  name={entry?.label ?? (mine && agent.model ? modelLabel(provider, agent.model) : tAgents(($) => $.pickers.model_default))}
                  speeds={speeds}
                  speed={speed}
                  onSpeed={setSpeed}
                  levels={levels}
                  level={level}
                  restingLevel={
                    antigravityInheritedThinkingLevel(entry, mine ? agent.model : "", provider)?.value ??
                    entry?.thinking?.default_level
                  }
                  clearable={!thinkingLevelRequiredForProvider(provider)}
                  limits={quotas?.rate_limits[runtime.id]}
                  effortRef={effort}
                  onTouch={() => (touched.current = target)}
                  onLevel={setLevel}
                />
              </div>
            )}
          </TabsContent>
        )}
      </Tabs>
      <p id={noteId} className="shrink-0 border-t border-surface-border px-4 py-2 text-caption text-muted-foreground">
        {note ?? tChat(($) => $.model_menu.note, { name: agent.name })}
        {inSession && runtime && !mine && ` ${t(($) => $.new_session)}`}
      </p>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 px-4 pb-2">{actions}</div>}
    </div>
  );
}
