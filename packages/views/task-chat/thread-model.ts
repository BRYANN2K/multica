/**
 * A task read as one conversation: comments, runs and verdicts in the order
 * they happened, cut by the steps the task went through. Runs are placed by the
 * task page's own index, so both screens agree on which run answers what.
 */
import { isDeletedComment } from "@multica/core/issues/comment-deletion";
import type { AgentTask, IssueVerdict, TimelineEntry } from "@multica/core/types";
import { commentRunOutput, isActiveCommentRun, isRunFailureNotice, type CommentRun } from "../issues/components/comment-runs";
import type { IssueTimelineIndex } from "../issues/components/issue-timeline-index";
import { deriveThreadResolution } from "../issues/components/thread-utils";
import type { Visit } from "../issues/utils/workflow-history";

export interface TaskStep {
  /** Stable for one stay in a step; a task sent back gets a new one. */
  id: string;
  statusKey: string;
  /** Who held the step, when the history says. */
  owner: { type: string; id: string } | null;
  /** How long agents worked in the step; null for the current one and where none did. */
  durationMs: number | null;
  current: boolean;
}

export type ThreadItem =
  | {
      kind: "comment";
      key: string;
      entry: TimelineEntry;
      rootId: string;
      /** The comment this one answers. */
      parent?: TimelineEntry;
      /** The run whose answer starts here. */
      run?: CommentRun;
    }
  | { kind: "run"; key: string; run: CommentRun; rootId?: string }
  | { kind: "verdicts"; key: string; authorType: string; authorId: string; verdicts: IssueVerdict[] };

export type ThreadRow =
  | { kind: "step"; key: string; step: TaskStep; open: boolean }
  | { kind: "now"; key: string; step: TaskStep }
  | { kind: "empty"; key: string }
  | { kind: "resolved"; key: string; root: TimelineEntry; replies: TimelineEntry[] }
  | { kind: "replies-fold"; key: string; root: TimelineEntry; replies: TimelineEntry[] }
  | (ThreadItem & { stepId: string; collapsible?: boolean });

export interface ThreadLayout {
  steps: { step: TaskStep; items: ThreadItem[] }[];
  /** Where each comment and run stands, to bring one into view. */
  places: ReadonlyMap<string, { stepId: string; rootId?: string; key: string }>;
  /** Roots whose thread is folded, whole or around its resolution. */
  resolutions: ReadonlyMap<string, { kind: "root" | "reply"; resolutionId?: string; root: TimelineEntry; replies: TimelineEntry[] }>;
}

/** Verdicts recorded this close together by one author read as one report. */
const VERDICT_BURST_MS = 2 * 60 * 1000;

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0) || 0;

/** The steps of a task, oldest first. The last one is the current one. */
export function taskSteps(visits: readonly Visit[], statusKey: string): (TaskStep & { start: number })[] {
  // A visit whose status the history cannot tell is no step of its own.
  const known = visits.filter((visit) => visit.status);
  const steps = known.map((visit, index) => ({
    id: `${visit.id}`,
    statusKey: visit.status!,
    owner: visit.owner ?? null,
    durationMs: null,
    current: index === known.length - 1,
    // A visit with no known start takes nothing from the one before it.
    start: visit.start ?? (index === 0 ? 0 : Number.POSITIVE_INFINITY),
  }));
  if (steps.length > 0) return steps;
  return [{ id: "current", statusKey, owner: null, durationMs: null, current: true, start: 0 }];
}

/** A run that ended well and left nothing to read: its log stays with the task's own history. */
const isQuiet = (item: ThreadItem) =>
  item.kind === "run" && item.run.task.status === "completed" && !commentRunOutput(item.run.task);

/** The time these runs took, one after the other. */
function workedIn(tasks: readonly AgentTask[]): number | null {
  const spent = tasks.reduce((sum, { started_at, completed_at }) =>
    sum + (started_at && completed_at ? Math.max(0, time(completed_at) - time(started_at)) : 0), 0);
  return spent || null;
}

function allRuns(index: IssueTimelineIndex): CommentRun[] {
  const runs = new Map<string, CommentRun>();
  for (const group of index.timelineView.groups) {
    if (group.type === "run") runs.set(group.run.task.id, group.run);
    if (group.type === "activities") {
      for (const event of group.events) if (event.kind === "quiet-run") runs.set(event.run.task.id, event.run);
    }
  }
  for (const list of index.commentRuns.values()) for (const run of list) runs.set(run.task.id, run);
  return [...runs.values()];
}

export function layoutThread(
  index: IssueTimelineIndex,
  visits: readonly Visit[],
  statusKey: string,
  verdicts: readonly IssueVerdict[] = [],
): ThreadLayout {
  const comments = index.displayTimeline.filter((entry) => entry.type === "comment");
  const byId = new Map(comments.map((entry) => [entry.id, entry]));
  const rootOf = (entry: TimelineEntry) => {
    const seen = new Set<string>();
    let current = entry;
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent_id)!;
    }
    return current.id;
  };

  const runs = allRuns(index);
  const tasks = new Map<string, AgentTask>(runs.map((run) => [run.task.id, run.task]));
  const answered = new Set<string>();
  for (const entry of comments) if (entry.parent_id && !isDeletedComment(entry)) answered.add(entry.parent_id);
  // The platform's failure notice says what the run's own block already says.
  const restated = new Set<string>();
  // The first answer of each run: its steps are read above it.
  const firstReply = new Map<string, TimelineEntry>();
  for (const entry of comments) {
    const task = entry.source_task_id ? tasks.get(entry.source_task_id) : undefined;
    if (!task || entry.actor_type !== "agent") continue;
    if (isRunFailureNotice(entry, task) && !answered.has(entry.id)) {
      restated.add(entry.id);
      continue;
    }
    if (isDeletedComment(entry)) continue;
    const first = firstReply.get(task.id);
    if (!first || time(entry.created_at) < time(first.created_at)) firstReply.set(task.id, entry);
  }
  const runOfReply = new Map(runs.flatMap((run) => {
    const reply = firstReply.get(run.task.id);
    return reply ? [[reply.id, run] as const] : [];
  }));
  const threadOfRun = new Map<string, string>();
  for (const [rootId, list] of index.commentRuns) for (const run of list) threadOfRun.set(run.task.id, rootId);

  type Timed = { at: number; item: ThreadItem };
  const timed: Timed[] = [];
  for (const entry of comments) {
    if (restated.has(entry.id)) continue;
    // A deleted comment stays only as the head of what was said under it.
    if (isDeletedComment(entry) && !answered.has(entry.id)) continue;
    const run = runOfReply.get(entry.id);
    timed.push({
      at: time(entry.created_at),
      item: {
        kind: "comment",
        key: `comment:${entry.id}`,
        entry,
        rootId: rootOf(entry),
        parent: entry.parent_id ? byId.get(entry.parent_id) : undefined,
        run,
      },
    });
  }
  const live: Timed[] = [];
  for (const run of runs) {
    if (firstReply.has(run.task.id)) continue;
    const item: ThreadItem = { kind: "run", key: `run:${run.task.id}`, run, rootId: threadOfRun.get(run.task.id) };
    if (isActiveCommentRun(run.task)) live.push({ at: time(run.task.created_at), item });
    else timed.push({ at: time(run.task.completed_at ?? run.task.created_at), item });
  }
  let burst: (ThreadItem & { kind: "verdicts" }) | null = null;
  let burstAt = 0;
  // What is still being checked has no verdict to tell yet.
  for (const verdict of verdicts.filter((v) => v.result !== "running").sort((a, b) => time(a.updated_at) - time(b.updated_at) || a.position - b.position)) {
    const at = time(verdict.updated_at);
    if (burst && burst.authorId === verdict.author_id && at - burstAt <= VERDICT_BURST_MS) {
      burst.verdicts.push(verdict);
    } else {
      burst = { kind: "verdicts", key: `verdicts:${verdict.id}`, authorType: verdict.author_type, authorId: verdict.author_id, verdicts: [verdict] };
      timed.push({ at, item: burst });
    }
    burstAt = at;
  }
  timed.sort((a, b) => a.at - b.at);
  live.sort((a, b) => a.at - b.at);

  const steps = taskSteps(visits, statusKey);
  const grouped = steps.map(({ start: _start, ...step }) => ({ step: step as TaskStep, items: [] as ThreadItem[] }));
  const places = new Map<string, { stepId: string; rootId?: string; key: string }>();
  const put = (item: ThreadItem, at: number) => {
    const { step, items } = grouped[at]!;
    items.push(item);
    if (item.kind === "comment") {
      places.set(item.entry.id, { stepId: step.id, rootId: item.rootId, key: item.key });
      if (item.run) places.set(item.run.task.id, { stepId: step.id, rootId: item.rootId, key: item.key });
    }
    if (item.kind === "run") places.set(item.run.task.id, { stepId: step.id, rootId: item.rootId, key: item.key });
  };
  const stepAt = (when: number) => Math.max(0, steps.findLastIndex((step) => step.start <= when));
  const startedIn = ({ started_at, created_at }: AgentTask) => stepAt(time(started_at ?? created_at));
  for (const { at: when, item } of timed) {
    const heard = stepAt(when);
    const taskId = item.kind === "run" ? item.run.task.id : item.kind === "comment" && item.entry.actor_type === "agent" ? item.entry.source_task_id : null;
    const task = taskId ? tasks.get(taskId) : undefined;
    // An agent moves the task, then says its last words: they belong to the step it worked in,
    // unless the thread stands on the next one, where they are what the person decides on.
    put(item, task && heard < steps.length - 1 ? Math.min(heard, startedIn(task)) : heard);
  }
  // What still runs is read last, whenever it was asked for.
  for (const { item } of live) put(item, grouped.length - 1);
  const worked = Map.groupBy(runs.map((run) => run.task), startedIn);
  for (const [i, group] of grouped.entries()) {
    if (!group.step.current) group.step = { ...group.step, durationMs: workedIn(worked.get(i) ?? []) };
  }
  // A step whose history names no holder was held by the last agent heard in it, or that worked in it.
  for (const [i, group] of grouped.entries()) {
    if (group.step.owner) continue;
    const agentId = group.items.reduceRight<string | null>((found, item) =>
      found ?? (item.kind === "run" ? item.run.task.agent_id
        : item.kind === "comment" && item.entry.actor_type === "agent" ? item.entry.actor_id : null), null) ?? (group.step.current ? undefined : worked.get(i)?.at(-1)?.agent_id);
    if (agentId) group.step = { ...group.step, owner: { type: "agent", id: agentId } };
  }
  // A run that ended with nothing to read says something only while nothing follows it.
  for (const { step, items } of grouped) {
    const kept = items.filter((item, i) => !isQuiet(item) || (step.current && i === items.length - 1));
    items.splice(0, items.length, ...kept);
  }

  const resolutions = new Map<string, ThreadLayout["resolutions"] extends ReadonlyMap<string, infer V> ? V : never>();
  for (const [rootId, replies] of index.timelineView.threadReplies) {
    const root = byId.get(rootId);
    if (!root) continue;
    const resolution = deriveThreadResolution(root, replies);
    if (resolution.kind === "none") continue;
    resolutions.set(rootId, {
      kind: resolution.kind,
      resolutionId: resolution.kind === "reply" ? resolution.resolutionId : undefined,
      root,
      replies,
    });
  }
  return { steps: grouped, places, resolutions };
}

/** What the thread shows with these steps and resolved threads open. */
export function threadRows(
  { steps, resolutions }: ThreadLayout,
  isStepOpen: (step: TaskStep) => boolean,
  openThreads: ReadonlySet<string>,
): ThreadRow[] {
  const rows: ThreadRow[] = [];
  const barred = new Set<string>();
  for (const { step, items } of steps) {
    // A step nobody held and where nothing was said is not worth a line.
    if (!step.current && !step.owner && items.length === 0) continue;
    const open = step.current || isStepOpen(step);
    rows.push(step.current ? { kind: "now", key: `now:${step.id}`, step } : { kind: "step", key: `step:${step.id}`, step, open });
    if (!open) continue;
    const before = rows.length;
    for (const item of items) {
      const rootId = item.kind === "comment" || item.kind === "run" ? item.rootId : undefined;
      const resolution = rootId ? resolutions.get(rootId) : undefined;
      const live = item.kind === "run" && isActiveCommentRun(item.run.task);
      if (!resolution || live) {
        rows.push({ ...item, stepId: step.id });
        continue;
      }
      const { root, replies } = resolution;
      const expanded = openThreads.has(root.id);
      const isRoot = item.kind === "comment" && item.entry.id === root.id;
      if (expanded) {
        rows.push({ ...item, stepId: step.id, collapsible: isRoot });
        continue;
      }
      if (resolution.kind === "root") {
        if (!barred.has(root.id)) rows.push({ kind: "resolved", key: `resolved:${root.id}`, root, replies });
        barred.add(root.id);
        continue;
      }
      // Resolved by a reply: the question and that answer stay, the rest folds.
      const isResolution = item.kind === "comment" && item.entry.id === resolution.resolutionId;
      if (!isRoot && !isResolution) continue;
      rows.push({ ...item, stepId: step.id });
      const folded = replies.filter((reply) => reply.id !== resolution.resolutionId && !isDeletedComment(reply));
      if (isRoot && folded.length > 0) rows.push({ kind: "replies-fold", key: `fold:${root.id}`, root, replies: folded });
    }
    if (rows.length === before && !step.current) rows.push({ kind: "empty", key: `empty:${step.id}` });
  }
  return rows;
}
