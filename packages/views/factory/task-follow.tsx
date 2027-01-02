"use client";

import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useAuthStore } from "@multica/core/auth";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import { issueCardFactsOptions } from "@multica/core/factory/card-facts";
import { useWorkspaceId } from "@multica/core/hooks";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { childIssuesOptions } from "@multica/core/issues/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import type { FactoryTaskState, Issue, UpdateIssueRequest } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { CheckCircle2, Circle, CircleAlert, CircleDashed, Square } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { AssigneePicker } from "../issues/components/pickers/assignee-picker";
import { StatusPicker } from "../issues/components/pickers/status-picker";
import { HoldNotice } from "../issues/components/task-flow";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import { durationText, sinceSeconds } from "./format";
import { returnsSince, type TaskHistory } from "./history";
import { lanePath, type FactoryModel } from "./model";
import { SidePanel, type PanelSide } from "./side-panel";
import { useWho, type FollowInfo } from "./step-card";
import { useFactoryNames } from "./use-factory";

/** What each step of the map says while one task is followed. */
export function useFollowInfo(model: FactoryModel, issue: Issue | undefined, history: TaskHistory | undefined, locale: string) {
  const { t } = useT("factory");
  const whoOf = useWho();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const info = new Map<string, FollowInfo>();
  const lane = issue ? ((issue as { lane_key?: string | null }).lane_key ?? model.defaultLane) : null;
  const keys = lanePath(model, lane);
  if (!issue || !history) return { info, keys, lane };
  const at = keys.indexOf(issue.status);
  for (const step of [...model.path, ...(model.done ? [model.done] : [])]) {
    const visit = history.steps.get(step.key);
    const returns = history.returns.get(step.key) ?? 0;
    const position = keys.indexOf(step.key);
    const who = whoOf(step, me);
    let state: FollowInfo["state"];
    if (step.key === issue.status) state = "now";
    else if (position < 0) state = "skipped";
    else if (at >= 0 && position < at) state = "done";
    else if (at >= 0 && position === at + 1) state = "next";
    else state = visit ? "done" : "later";
    const time = visit ? durationText(visit.seconds, locale) : "";
    const words =
      state === "skipped"
        ? t(($) => $.follow.skipped)
        : state === "now"
          ? [who, durationText(sinceSeconds(new Date(history.since).toISOString()), locale)].filter(Boolean).join(" · ")
          : state === "done"
            ? [who, time].filter(Boolean).join(" · ")
            : state === "next"
              ? [t(($) => $.follow.next), who].filter(Boolean).join(" · ")
              : who;
    info.set(step.key, { state, line: returns ? `${words} · ${t(($) => $.follow.returns, { count: returns })}` : words, alert: false });
  }
  return { info, keys, lane };
}

function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className="flex shrink-0 items-center gap-2">
        {max <= 10 && (
          <span aria-hidden className="flex gap-1">
            {Array.from({ length: max }, (_, i) => (
              <span key={i} className={cn("h-1 w-3.5 rounded-full", i < value ? "bg-destructive" : "bg-muted")} />
            ))}
          </span>
        )}
        <span className="tabular-nums">{value}/{max}</span>
      </span>
    </div>
  );
}

export function TaskFollow({
  model,
  issue,
  history,
  state,
  locale,
  side,
  onClose,
}: {
  model: FactoryModel;
  issue: Issue;
  history: TaskHistory | undefined;
  state: FactoryTaskState;
  locale: string;
  side: PanelSide;
  onClose: () => void;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const names = useFactoryNames();
  const startChat = useStartChatWithDraft();
  const update = useUpdateIssue();
  const change = (patch: Partial<UpdateIssueRequest>) =>
    update.mutate({ id: issue.id, ...patch }, { onError: () => toast.error(t(($) => $.sheet.move_failed)) });
  const verdicts = useQuery(issueVerdictsOptions(wsId, issue.id));
  const children = useQuery(childIssuesOptions(wsId, issue.id));
  const runs = useQuery(agentTaskSnapshotOptions(wsId));
  const active = (runs.data ?? []).filter((r) => r.issue_id === issue.id && ["running", "queued", "dispatched", "waiting_local_directory"].includes(r.status));
  const running = active.find((r) => r.status === "running");
  const step = model.path.find((s) => s.key === issue.status) ?? model.aside.find((s) => s.key === issue.status);
  const back = step?.backKey ?? issue.status;
  const backName = [...model.path, ...model.aside].find((s) => s.key === back)?.status.name ?? names.labelOf(back);
  const agentId = running?.agent_id ?? (issue.assignee_type === "agent" ? (issue.assignee_id ?? undefined) : undefined);
  const agentName = agentId ? (names.agents.find((a) => a.id === agentId)?.name ?? "") : "";
  const since = history ? durationText(sinceSeconds(new Date(history.since).toISOString()), locale) : "";
  const stateLine =
    state === "working" && agentName ? t(($) => $.follow.running, { name: agentName }) : t(($) => $.follow[state === "working" ? "queued" : state === "waits" ? "waiting" : state]);
  const list = verdicts.data?.verdicts ?? [];
  const failed = list.filter((v) => v.result === "fail");
  // The limit shown is the one that would stop the task next: of the step it is
  // sent back to from here, else of the step it is on.
  const limitKey = step?.backKey ?? step?.key;
  const maxReturns = model.path.find((s) => s.key === limitKey)?.step.max_returns;
  const facts = useQuery(issueCardFactsOptions(wsId, [issue.id])).data?.byId.get(issue.id);
  const returns = history && limitKey ? returnsSince(history, limitKey, facts?.returns_since ?? null) : 0;
  const stop = () =>
    void Promise.all(active.map((run) => api.cancelTask(issue.id, run.id))).then(
      () => toast.success(t(($) => $.sheet.stopped, { id: issue.identifier })),
      () => toast.error(t(($) => $.sheet.stop_failed)),
    );

  return (
    <SidePanel
      label={t(($) => $.follow.label, { id: issue.identifier })}
      overlay
      side={side}
      onClose={onClose}
      header={
        <div className="space-y-1">
          <p className="font-mono text-caption text-muted-foreground">{issue.identifier}</p>
          <h2 className="text-title font-semibold break-words">{issue.title}</h2>
        </div>
      }
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-5 text-body">
        <div className="flex items-center gap-2">
          {agentId && <ActorAvatar actorType="agent" actorId={agentId} size="sm" activity={state === "working" ? "running" : state === "waits" ? "waiting" : undefined} />}
          <span className={cn("min-w-0 flex-1 truncate", state === "failed" && "text-destructive", state === "waits" && "text-warning")}>{stateLine}</span>
          {since && <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{since}</span>}
        </div>

        <HoldNotice issue={issue} />

        {(children.data?.length ?? 0) > 0 && (
          <section className="space-y-1.5">
            <h3 className="flex justify-between gap-2 text-caption font-semibold">
              <span>{t(($) => $.follow.steps)}</span>
              <span className="font-normal text-muted-foreground tabular-nums">
                {children.data!.filter((c) => c.status_category === "done").length}/{children.data!.length}
              </span>
            </h3>
            <ul>
              {children.data!.map((child) => {
                const laneKey = (child as { lane_key?: string | null }).lane_key;
                const Mark = child.status_category === "done" ? CheckCircle2 : child.status_category === "started" ? CircleDashed : Circle;
                return (
                  <li key={child.id}>
                    <AppLink href={paths.issueDetail(child.identifier as never)} className="flex items-center gap-2 rounded-xs py-1 hover:underline">
                      <Mark aria-hidden className={cn("size-3.5 shrink-0", child.status_category === "done" ? "text-success" : "text-muted-foreground")} />
                      <span className="min-w-0 flex-1 truncate">{child.title}</span>
                      <span className="shrink-0 text-caption text-muted-foreground">{model.lanes.find((l) => l.key === laneKey)?.name}</span>
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="space-y-1.5">
          <h3 className="text-caption font-semibold">{t(($) => $.follow.verdicts)}</h3>
          {list.length === 0 ? (
            <p className="text-caption text-muted-foreground">{t(($) => $.follow.no_verdicts)}</p>
          ) : (
            <ul className="space-y-1.5">
              {[...failed, ...list.filter((v) => v.result !== "fail")].map((verdict) => {
                const Mark = verdict.result === "pass" ? CheckCircle2 : verdict.result === "fail" ? CircleAlert : CircleDashed;
                return (
                  <li key={verdict.id} className={cn("rounded-md", verdict.result === "fail" && "border border-destructive/40 p-2")}>
                    <p className="flex items-start gap-2">
                      <Mark aria-label={t(($) => $.follow.verdict[verdict.result === "running" ? "unknown" : verdict.result])} className={cn("mt-0.5 size-3.5 shrink-0", verdict.result === "pass" ? "text-success" : verdict.result === "fail" ? "text-destructive" : "text-muted-foreground")} />
                      <span className="min-w-0 break-words">{verdict.criterion}</span>
                    </p>
                    {verdict.note && <p className="pl-5.5 text-caption break-words whitespace-pre-wrap text-muted-foreground">{verdict.note}</p>}
                    {verdict.failures > 1 && <p className="pl-5.5 text-caption text-destructive">{t(($) => $.follow.failures, { count: verdict.failures })}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {!!maxReturns && (
          <section className="space-y-1">
            <h3 className="text-caption font-semibold">{t(($) => $.follow.limits)}</h3>
            <Meter value={returns} max={maxReturns} label={t(($) => $.follow.limit_returns, { step: backName })} />
            <p className="text-caption text-muted-foreground">{t(($) => $.follow.limit_note)}</p>
          </section>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" nativeButton={false} render={<AppLink href={paths.issueDetail(issue.identifier as never)} />}>
            {t(($) => $.follow.open_task)}
          </Button>
          <AssigneePicker
            assigneeType={issue.assignee_type}
            assigneeId={issue.assignee_id}
            onUpdate={change}
            triggerRender={<Button variant="ghost" size="sm">{t(($) => $.sheet.assign)}</Button>}
          />
          <StatusPicker
            status={issue.status}
            projectId={issue.project_id}
            onUpdate={change}
            triggerRender={<Button variant="ghost" size="sm">{t(($) => $.sheet.move)}</Button>}
          />
          {agentName && startChat && (
            <Button variant="ghost" size="sm" onClick={() => startChat(t(($) => $.follow.write_prompt, { id: issue.identifier, title: issue.title }))}>
              {t(($) => $.follow.write_to, { name: agentName })}
            </Button>
          )}
          {active.length > 0 && (
            <Button variant="ghost" size="sm" onClick={stop}>
              <Square aria-hidden />
              {t(($) => $.follow.stop)}
            </Button>
          )}
        </div>
      </div>
    </SidePanel>
  );
}
