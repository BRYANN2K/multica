"use client";

import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { agentTaskSnapshotOptions, agentTasksKeys, useWorkspacePresenceMap } from "@multica/core/agents";
import { api } from "@multica/core/api";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { PlanCard } from "@multica/core/projects/plan";
import type { Agent, AgentTask } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../../common/actor-avatar";
import { BotRing } from "../../../common/bot-ring";
import { useDurationFormat } from "../../../common/duration";
import { useViewingTimezone } from "../../../common/use-viewing-timezone";
import { useLocale, useT } from "../../../i18n";
import { useIssuePeekActions } from "../../../issues/surface/peek-context";
import { useNavigation } from "../../../navigation";
import { dayFrom, dayStart, hourMarks, ridge, runsOfDay, type DayRun } from "./pilot-day";
import { useFirstRows } from "./show-more";

const SLICES = 72;
const WIDTH = 360;
const HEIGHT = 62;
const BASE = 60;
const RISE = 54;
/** The outline, and the softer ones under it that give it depth. */
const LAYERS = [
  { scale: 1, opacity: 1 },
  { scale: 0.76, opacity: 0.35 },
  { scale: 0.52, opacity: 0.25 },
  { scale: 0.3, opacity: 0.18 },
];
const ROW = "grid grid-cols-[6rem_minmax(0,1fr)_8rem] items-center gap-3";
const PAGES = 4;

/** An agent's runs back to the start of the day, a few pages at most. */
async function runsSince(agentId: string, since: number, signal: AbortSignal): Promise<AgentTask[]> {
  const all: AgentTask[] = [];
  let before: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const { tasks, nextCursor } = await api.listAgentTasksPage(agentId, { limit: 50, before, signal });
    all.push(...tasks);
    const oldest = tasks.at(-1);
    if (!nextCursor || !oldest || Date.parse(oldest.created_at) < since) break;
    before = nextCursor;
  }
  return all;
}

const dataOf = (results: UseQueryResult<AgentTask[]>[]) => results.map(({ data }) => data);

/** Ticks each second while something runs. */
function useSecond(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  return now;
}

/**
 * The day of each agent: when it ran, what it delivered, and what it does now.
 * Drawn from its runs; with none, a flat line.
 */
export function PilotRidges({ wsId, agents, cards, now }: { wsId: string; agents: readonly Agent[]; cards: readonly PlanCard[]; now: number }) {
  const { t } = useT("pilot");
  const locale = useLocale();
  const timeZone = useViewingTimezone();
  const { shown, button } = useFirstRows(agents);
  const start = dayStart(now, timeZone);
  const history = useQueries({
    queries: shown.map((agent) => ({
      // Under the agent's runs, so that every change of one reads it again.
      queryKey: [...agentTasksKeys.detail(wsId, agent.id), "day", start],
      queryFn: ({ signal }: { signal: AbortSignal }) => runsSince(agent.id, start, signal),
      staleTime: 30_000,
    })),
    combine: dataOf,
  });
  const days = useMemo(() => history.map((tasks) => runsOfDay(tasks ?? [], start, now)), [history, start, now]);

  if (agents.length === 0) return null;
  const from = dayFrom(days, start, now);
  const values = days.map((runs) => ridge(runs, from, now, SLICES));
  const peak = Math.max(1, ...values.flat());
  const hour = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone });

  return (
    <section aria-label={t(($) => $.day.title)}>
      <ul>
        {shown.map((agent, i) => (
          <Ridge
            key={agent.id}
            wsId={wsId}
            agent={agent}
            runs={days[i]!}
            values={values[i]!.map((v) => v / peak)}
            from={from}
            now={now}
            cards={cards}
          />
        ))}
      </ul>
      <div aria-hidden className={cn(ROW, "pt-1 text-caption text-faint-foreground tabular-nums")}>
        <span />
        <span className="@container relative h-4">
          {hourMarks(from, now).map((at) => {
            const share = (at - from) / (now - from);
            // An hour this close to the end would print over the word that says now.
            if (share > 0.78) return null;
            return (
              // Where the drawing is narrow, the last hours make room for the word that says now.
              <span key={at} className={cn("absolute top-0", share > 0.6 && "hidden @md:inline")} style={{ left: `${share * 100}%` }}>
                {hour.format(at)}
              </span>
            );
          })}
          <span className="absolute top-0 right-0">{t(($) => $.day.now)}</span>
        </span>
        <span />
      </div>
      {button}
    </section>
  );
}

function Ridge({
  wsId,
  agent,
  runs,
  values,
  from,
  now,
  cards,
}: {
  wsId: string;
  agent: Agent;
  runs: readonly DayRun[];
  values: readonly number[];
  from: number;
  now: number;
  cards: readonly PlanCard[];
}) {
  const fade = useId();
  const line = (scale: number) =>
    values.map((v, i) => `${i === 0 ? "M" : "L"}${((i / (values.length - 1)) * WIDTH).toFixed(1)} ${(BASE - v * RISE * scale).toFixed(1)}`).join("");
  const busy = runs.length > 0;

  return (
    <li className={cn(ROW, "h-10")}>
      <span className="flex min-w-0 items-center gap-2">
        <AgentFace wsId={wsId} agentId={agent.id} />
        <span className="truncate text-body text-foreground">{agent.name}</span>
      </span>
      <span className="relative -mt-6 h-16 min-w-0">
        <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="size-full overflow-visible text-info">
          <defs>
            <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.3" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {busy && <path d={`${line(1)}L${WIDTH} ${BASE}L0 ${BASE}Z`} fill={`url(#${fade})`} />}
          {(busy ? LAYERS : LAYERS.slice(0, 1)).map(({ scale, opacity }) => (
            <path key={scale} d={line(scale)} fill="none" stroke="currentColor" strokeWidth="1.25" strokeOpacity={busy ? opacity : 0.35} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <Deliveries wsId={wsId} runs={runs} values={values} from={from} now={now} cards={cards} agent={agent.name} />
      </span>
      <Doing wsId={wsId} agentId={agent.id} ran={busy} cards={cards} />
    </li>
  );
}

function AgentFace({ wsId, agentId }: { wsId: string; agentId: string }) {
  const { byAgent } = useWorkspacePresenceMap(wsId);
  const working = byAgent.get(agentId)?.workload === "working";
  return (
    <span className="relative flex shrink-0">
      <ActorAvatar actorType="agent" actorId={agentId} size="sm" />
      <BotRing state={working ? "work" : "rest"} small />
    </span>
  );
}

/** A dot where a run on an issue ended well. One stop for Tab, arrows go from dot to dot. */
function Deliveries({
  wsId,
  runs,
  values,
  from,
  now,
  cards,
  agent,
}: {
  wsId: string;
  runs: readonly DayRun[];
  values: readonly number[];
  from: number;
  now: number;
  cards: readonly PlanCard[];
  agent: string;
}) {
  const done = runs.filter((run) => run.delivered).sort((a, b) => a.end - b.end);
  const [stop, setStop] = useState(0);
  if (done.length === 0) return null;
  const last = done.length - 1;

  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const to = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!to) return;
    event.preventDefault();
    const dots = event.currentTarget.querySelectorAll("button");
    const at = [...dots].indexOf(event.target as HTMLButtonElement);
    const next = Math.max(0, Math.min(last, at + to));
    setStop(next);
    dots[next]?.focus();
  };

  return (
    <span onKeyDown={onKeyDown}>
      {done.map((run, i) => {
        const share = (run.end - from) / (now - from);
        const value = values[Math.min(values.length - 1, Math.max(0, Math.round(share * (values.length - 1))))] ?? 0;
        return (
          <Delivery
            key={`${run.delivered}-${run.end}`}
            wsId={wsId}
            issueId={run.delivered!}
            at={run.end}
            left={share}
            top={(BASE - value * RISE) / HEIGHT}
            tabIndex={i === Math.min(stop, last) ? 0 : -1}
            cards={cards}
            agent={agent}
          />
        );
      })}
    </span>
  );
}

function Delivery({
  wsId,
  issueId,
  at,
  left,
  top,
  tabIndex,
  cards,
  agent,
}: {
  wsId: string;
  issueId: string;
  at: number;
  left: number;
  top: number;
  tabIndex: number;
  cards: readonly PlanCard[];
  agent: string;
}) {
  const { t } = useT("pilot");
  const locale = useLocale();
  const timeZone = useViewingTimezone();
  const peek = useIssuePeekActions();
  const { push } = useNavigation();
  const paths = useWorkspacePaths();
  const card = cards.find((c) => c.issue.id === issueId)?.issue;
  // An issue that is done left the plan: its name is read apart.
  const { data } = useQuery({ ...issueDetailOptions(wsId, issueId), enabled: !card });
  const issue = card ?? data;
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(at);
  const label = issue
    ? t(($) => $.day.delivered, { agent, issue: `${issue.identifier} ${issue.title}`, time })
    : t(($) => $.day.delivered_unnamed, { agent, time });

  return (
    <button
      type="button"
      tabIndex={tabIndex}
      aria-label={label}
      title={label}
      onClick={() => (peek ? peek.open(issueId) : issue && push(paths.issueDetail(issueRouteRef(issue))))}
      className="absolute flex size-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
      style={{ left: `${left * 100}%`, top: `${top * 100}%` }}
    >
      <span aria-hidden className="size-2 rounded-full bg-foreground ring-2 ring-background" />
    </button>
  );
}

function Doing({ wsId, agentId, ran, cards }: { wsId: string; agentId: string; ran: boolean; cards: readonly PlanCard[] }) {
  const { t } = useT("pilot");
  const { byAgent } = useWorkspacePresenceMap(wsId);
  const { data: snapshot } = useQuery(agentTaskSnapshotOptions(wsId));
  const running = snapshot?.find((task) => task.agent_id === agentId && task.status === "running");
  const { formatSince } = useDurationFormat();
  const second = useSecond(!!running);
  const presence = byAgent.get(agentId);
  const issueId = running?.issue_id;
  const card = cards.find((c) => c.issue.id === issueId)?.issue;
  const { data } = useQuery({ ...issueDetailOptions(wsId, issueId ?? ""), enabled: !!issueId && !card });
  const title = (card ?? data)?.title;

  if (running) {
    const what = title ?? (running.chat_session_id ? t(($) => $.day.replying) : t(($) => $.day.working));
    return (
      <span className="truncate text-caption text-muted-foreground" title={what}>
        {running.started_at && <span className="mr-1 text-success tabular-nums">{formatSince(running.started_at, second)}</span>}
        {what}
      </span>
    );
  }
  // Until the presence is read, nothing is said of it.
  if (!presence) return <span />;
  const state =
    presence.workload === "queued" ? "queued" : presence.availability === "offline" ? "offline" : ran ? "ready" : "rest";
  return <span className="truncate text-caption text-muted-foreground">{t(($) => $.day.state[state])}</span>;
}
