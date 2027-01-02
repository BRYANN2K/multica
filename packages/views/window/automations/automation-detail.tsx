"use client";

/** One automation: when it runs, who runs it, what it does, and where its tasks go. */

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseWorkspaceAutomationSettings, resolveEffectiveQuietHours, useUpdateAutopilot } from "@multica/core/autopilots";
import { autopilotDetailOptions } from "@multica/core/autopilots/queries";
import { automationWatchOptions, DRAFT_PAUSE_REASON } from "@multica/core/autopilots/watch";
import { isRunSkippedByLimit } from "@multica/core/billing";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import type { Autopilot, AutomationRun, GetAutopilotResponse, UpdateAutopilotRequest } from "@multica/core/types";
import { Clock, MoreHorizontal, Pencil, Play, Settings, Sparkles, Trash2, Zap } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Switch } from "@multica/ui/components/ui/switch";
import { AutopilotDialog } from "../../autopilots/components/autopilot-dialog";
import { DeleteAutopilotsDialog } from "../../autopilots/components/autopilot-list-actions";
import { useAutomationTime } from "../../autopilots/components/automation-time";
import { AgentPicker } from "../../autopilots/components/pickers/agent-picker";
import { useRunAutopilotNow } from "../../autopilots/components/use-run-autopilot-now";
import { useFormatLimitDate } from "../../billing/autopilot-limit";
import { ActorAvatar } from "../../common/actor-avatar";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";
import { FindingRules } from "./finding-rules";
import { Road } from "./road";
import { Runs } from "./runs";
import { Section } from "./section";
import { useWhenWords, WhenDialog } from "./when";
import { useSaveFailed } from "./words";

/** The one place where the model of an automation's own run is chosen. */
export type AutomationModelSlot = (automation: {
  id: string;
  /** The agent that runs it: the leader when a squad has it. */
  agentId: string | null;
  canWrite: boolean;
}) => ReactNode;

const CARD_BUTTON =
  "-m-1 min-w-0 rounded-md p-1 text-left outline-none transition-colors enabled:hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

export function AutomationDetail({
  autopilot,
  resumeAt,
  renderModel,
  onDeleted,
}: {
  autopilot: Autopilot;
  /** When a used-up run allowance resets; runs due before that are skipped. */
  resumeAt: string | null;
  renderModel?: AutomationModelSlot;
  onDeleted: () => void;
}) {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const { getActorName } = useActorName();
  const time = useAutomationTime();
  const formatLimitDate = useFormatLimitDate();
  const when = useWhenWords();
  const detail = useQuery(autopilotDetailOptions(wsId, autopilot.id));
  const watch = useQuery(automationWatchOptions(wsId, autopilot.id));
  const update = useUpdateAutopilot();
  const failed = useSaveFailed();
  const { runNow, isPending: starting } = useRunAutopilotNow();
  const [dialog, setDialog] = useState<"edit" | "when" | "delete" | null>(null);

  // Absent on older servers, which stay the gate themselves.
  const canWrite = autopilot.can_write !== false;
  const on = autopilot.status === "active";
  const draft = autopilot.pause_reason === DRAFT_PAUSE_REASON && !on;
  const change = (fields: UpdateAutopilotRequest) =>
    void update.mutateAsync({ id: autopilot.id, ...fields }).catch(failed);

  const triggers = detail.data?.triggers ?? [];
  const events = triggers.flatMap((trigger) =>
    trigger.kind === "event" && trigger.enabled && trigger.app_event ? [trigger.app_event] : [],
  );
  const { hours } = resolveEffectiveQuietHours(
    autopilot.quiet_hours,
    parseWorkspaceAutomationSettings(workspace?.settings).quietHours,
  );
  const next = autopilot.next_run_at;
  const nextText = !on
    ? draft
      ? t(($) => $.draft.off)
      : t(($) => $.detail.off)
    : !next
      ? t(($) => $.detail.no_next)
      : t(($) => $.detail.next, {
          time: isRunSkippedByLimit(next, resumeAt)
            ? formatLimitDate(resumeAt)
            : time(next).replace(/^./u, (first) => first.toLocaleLowerCase()),
        });
  const name = getActorName(autopilot.assignee_type, autopilot.assignee_id);

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <article aria-label={autopilot.title} className="flex flex-col gap-6.5 px-7 pt-5.5 pb-10">
        <header className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 dir="auto" className="text-title font-semibold text-balance">
              {autopilot.title}
            </h2>
            <p className="mt-0.5 text-label text-muted-foreground">{nextText}</p>
          </div>
          {canWrite && (
            <Button
              size="sm"
              variant="outline"
              disabled={!on || starting}
              onClick={() => void runNow(autopilot.id)}
            >
              {starting ? <Spinner aria-hidden className="size-3.5" /> : <Play aria-hidden />}
              {t(($) => $.detail.run_now)}
            </Button>
          )}
          <Switch
            checked={on}
            disabled={!canWrite || update.isPending}
            aria-label={t(($) => $.detail.on, { title: autopilot.title })}
            onCheckedChange={(checked) => change({ status: checked ? "active" : "paused" })}
          />
          <Menu autopilot={autopilot} canWrite={canWrite} onOpen={setDialog} />
        </header>

        {draft && (
          <Draft
            run={watch.data?.runs.find((run) => run.draft)}
            canWrite={canWrite}
            busy={update.isPending}
            onAccept={() => change({ status: "active" })}
            onEdit={() => setDialog("edit")}
          />
        )}

        <div className="-mt-1 grid divide-y overflow-hidden rounded-card border bg-card shadow-surface @min-[800px]/automations:grid-cols-3 @min-[800px]/automations:divide-x @min-[800px]/automations:divide-y-0">
          <Fact title={t(($) => $.detail.when)}>
            <button type="button" className={CARD_BUTTON} disabled={!detail.data} onClick={() => setDialog("when")}>
              <span className="flex items-start gap-2 text-label font-semibold">
                {events.length > 0 && !(autopilot.schedules ?? []).length ? (
                  <Zap aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Clock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0">{when(autopilot, events)}</span>
              </span>
            </button>
            {hours?.enabled && (
              <span className="text-caption text-muted-foreground">
                {t(($) => $.detail.quiet, { start: hours.start, end: hours.end })}
              </span>
            )}
          </Fact>
          <Fact title={t(($) => $.detail.who)}>
            <AgentPicker
              assignee={{ type: autopilot.assignee_type, id: autopilot.assignee_id }}
              onChange={(next) => {
                if (next.type === autopilot.assignee_type && next.id === autopilot.assignee_id) return;
                change({ assignee_type: next.type, assignee_id: next.id });
              }}
              triggerRender={<button type="button" disabled={!canWrite} className={CARD_BUTTON} />}
              trigger={
                <span className="flex min-w-0 items-center gap-2 text-label font-semibold">
                  <ActorAvatar
                    actorType={autopilot.assignee_type}
                    actorId={autopilot.assignee_id}
                    size="sm"
                    profileLink={false}
                  />
                  <span className="truncate">{name}</span>
                </span>
              }
            />
            <Model autopilot={autopilot} canWrite={canWrite} render={renderModel} />
          </Fact>
          <Fact title={t(($) => $.detail.what)}>
            <button
              type="button"
              className={CARD_BUTTON}
              disabled={!canWrite || !detail.data}
              onClick={() => setDialog("edit")}
            >
              <span dir="auto" className="line-clamp-4 text-label whitespace-pre-line">
                {autopilot.description || t(($) => $.detail.nothing_asked)}
              </span>
            </button>
          </Fact>
        </div>

        {watch.data?.supported === false ? (
          <p role="status" className="text-label text-muted-foreground">
            {t(($) => $.older_server)}
          </p>
        ) : watch.isError && !watch.data ? (
          <p role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
            {t(($) => $.load_failed)}
            <Button size="xs" variant="outline" onClick={() => void watch.refetch()}>
              {t(($) => $.retry)}
            </Button>
          </p>
        ) : !watch.data ? (
          <Skeleton className="h-48 w-full rounded-card" />
        ) : (
          <>
            <Section title={t(($) => $.found.title)}>
              <FindingRules autopilot={autopilot} policy={watch.data.policy} canWrite={canWrite} />
            </Section>
            {autopilot.execution_mode !== "run_only" && <Road autopilot={autopilot} canWrite={canWrite} />}
            <Section title={t(($) => $.runs.title)}>
              <Runs runs={watch.data.runs} mode={autopilot.execution_mode} />
            </Section>
          </>
        )}
      </article>

      {dialog === "when" && detail.data && (
        <WhenDialog
          autopilot={autopilot}
          triggers={triggers}
          canWrite={canWrite}
          resumeAt={resumeAt}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "edit" && detail.data && <Edit data={detail.data} canWrite={canWrite} onClose={() => setDialog(null)} />}
      {dialog === "delete" && (
        <DeleteAutopilotsDialog
          rows={[autopilot]}
          open
          onOpenChange={(open) => !open && setDialog(null)}
          onDeleted={onDeleted}
        />
      )}
    </div>
  );
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col items-start gap-1.5 px-4 py-3">
      <h3 className="text-caption text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Model({ autopilot, canWrite, render }: { autopilot: Autopilot; canWrite: boolean; render?: AutomationModelSlot }) {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const agents = useQuery(agentListOptions(wsId)).data;
  const squad = autopilot.assignee_type === "squad";
  const squads = useQuery({ ...squadListOptions(wsId), enabled: squad }).data;
  const agentId = squad ? (squads?.find((s) => s.id === autopilot.assignee_id)?.leader_id ?? null) : autopilot.assignee_id;
  if (render) return render({ id: autopilot.id, agentId, canWrite });
  const agent = agents?.find((a) => a.id === agentId);
  if (!agent) return null;
  return (
    <span className="max-w-full truncate text-caption text-muted-foreground">
      {agent.model ? [agent.model, agent.thinking_level].filter(Boolean).join(" · ") : t(($) => $.detail.agent_model)}
    </span>
  );
}

/** What an agent prepared, and the person's word on it. */
function Draft({
  run,
  canWrite,
  busy,
  onAccept,
  onEdit,
}: {
  run: AutomationRun | undefined;
  canWrite: boolean;
  busy: boolean;
  onAccept: () => void;
  onEdit: () => void;
}) {
  const { t } = useT("automations");
  const preparing = run?.status === "running";
  const ready = run?.status === "completed";
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-card border border-brand/45 bg-brand/5 px-4 py-3">
      {preparing ? <Spinner aria-hidden className="size-4" /> : <Sparkles aria-hidden className="size-4 shrink-0 text-brand" />}
      <div className="min-w-48 flex-1">
        <p className="text-label font-semibold">
          {preparing ? t(($) => $.draft.preparing) : ready ? t(($) => $.draft.ready) : t(($) => $.draft.not_prepared)}
        </p>
        <p dir="auto" className="text-caption text-muted-foreground">
          {(ready && run.headline) || t(($) => $.draft.note)}
        </p>
      </div>
      {canWrite && !preparing && (
        <>
          <Button size="sm" variant="outline" onClick={onEdit}>
            {t(($) => $.detail.edit)}
          </Button>
          <Button size="sm" disabled={busy} onClick={onAccept}>
            {t(($) => $.draft.accept)}
          </Button>
        </>
      )}
    </div>
  );
}

function Menu({
  autopilot,
  canWrite,
  onOpen,
}: {
  autopilot: Autopilot;
  canWrite: boolean;
  onOpen: (dialog: "edit" | "when" | "delete") => void;
}) {
  const { t } = useT("automations");
  const { t: tCommon } = useT("common");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<IconButton variant="ghost" size="icon-sm" label={tCommon(($) => $.more_actions)} className="-mx-1 text-muted-foreground" />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        {canWrite && (
          <DropdownMenuItem onClick={() => onOpen("edit")}>
            <Pencil className="size-3.5" />
            {t(($) => $.detail.edit)}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => onOpen("when")}>
          <Clock className="size-3.5" />
          {t(($) => $.when.title)}
        </DropdownMenuItem>
        {/* Subscribers, access, webhooks with their deliveries and signatures, and the whole history. */}
        <DropdownMenuItem onClick={() => push(paths.autopilotDetail(autopilot.id))}>
          <Settings className="size-3.5" />
          {t(($) => $.detail.everything)}
        </DropdownMenuItem>
        {canWrite && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onOpen("delete")}>
              <Trash2 className="size-3.5" />
              {t(($) => $.detail.delete)}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Edit({ data, canWrite, onClose }: { data: GetAutopilotResponse; canWrite: boolean; onClose: () => void }) {
  const { autopilot, triggers } = data;
  return (
    <AutopilotDialog
      mode="edit"
      open
      onOpenChange={(open) => !open && onClose()}
      autopilotId={autopilot.id}
      initial={{
        title: autopilot.title,
        description: autopilot.description ?? "",
        project_id: autopilot.project_id ?? null,
        assignee_type: autopilot.assignee_type,
        assignee_id: autopilot.assignee_id,
        execution_mode: autopilot.execution_mode,
        quiet_hours: autopilot.quiet_hours ?? null,
        subscriber_user_ids: (autopilot.subscribers ?? []).filter((s) => s.user_type === "member").map((s) => s.user_id),
      }}
      triggers={triggers}
      collaborators={data.collaborators ?? []}
      canManageAccess={autopilot.can_manage_access ?? canWrite}
    />
  );
}
