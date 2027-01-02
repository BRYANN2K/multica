import { isDeletedComment } from "../issues/comment-deletion";
import type { Issue, IssueBlocker, IssueWorkflow, IssueWorkflowStep, TimelineEntry } from "../types";
import { isAbandoned, workflowStep, type CardOwner } from "./owner";

/** The groups of the Plan page. An open card is in exactly one, first match wins. */
export const PLAN_GROUPS = ["you", "nobody", "running", "blocked", "no_spec", "queued"] as const;
export type PlanGroup = (typeof PLAN_GROUPS)[number];

/** What the viewer has to do on a card. */
export type PlanAsk = "answer" | "decide" | "review" | "approve" | "unblock" | "work";

export interface PlanCard {
  issue: Issue;
  owner: CardOwner;
  group: PlanGroup;
  /** Set for the cards that wait for the viewer. */
  ask: PlanAsk | null;
  step: IssueWorkflowStep | null;
}

export interface PlanCardInput {
  issue: Issue;
  owner: CardOwner;
  workflow: IssueWorkflow | null;
  /** The signed-in member. */
  userId: string | null;
  /** An agent asked the viewer something that is still open. */
  hasQuestion: boolean;
  hasPullRequest: boolean;
  /** The work has a pull request, open or not. */
  hasChanges?: boolean;
  /** Statuses that stand outside every workflow's main path, besides the built-in ones. */
  isAside?: (status: string) => boolean;
  /** Only a member can settle it, any of them unless it is assigned to one. */
  isDecision?: boolean;
  now: number;
  /** How long a card may stay with nobody before it is reported, in milliseconds. */
  nobodyAfter: number;
}

/** A step a task may pass by: nobody is sure to look again there. */
const mayBeSkipped = (step: IssueWorkflowStep & { optional?: boolean }) => step.optional === true;
const runs = (step: IssueWorkflowStep) => step.handler.type === "agent" || step.handler.type === "squad";

/** Built-in statuses a task only reaches when its path broke. */
const ASIDE: ReadonlySet<string> = new Set(["blocked", "cancelled"]);
const never = () => false;

/** Whether a step stands outside the main path: an earlier step sends its failures there, or its status says so. */
function offPath(steps: readonly IssueWorkflowStep[], i: number, aside: (status: string) => boolean): boolean {
  const key = steps[i]!.status_key;
  return ASIDE.has(key) || aside(key) || steps.slice(0, i).some((s) => s.back_status_key === key);
}

/**
 * What a person does at a step of theirs. Statuses and their names belong to
 * the workspace, so only the order of the steps tells:
 * - a step off the main path: unblock;
 * - the first time a person is asked after agents worked, with agents taking
 *   over next and a person sure to look again later: approve;
 * - agents worked before it: review.
 * Steps off the main path take no part in the last two.
 */
export function stepAsk(workflow: IssueWorkflow | null, status: string, aside: (status: string) => boolean = never): "unblock" | "approve" | "review" | null {
  const steps = workflow?.steps ?? [];
  const at = steps.findIndex((s) => s.status_key === status);
  if (steps[at]?.handler.type !== "member") return null;
  if (offPath(steps, at, aside)) return "unblock";
  const main = steps.map((s, i) => ({ s, i })).filter(({ i }) => !offPath(steps, i, aside));
  const before = main.filter(({ i }) => i < at).map(({ s }) => s);
  if (!before.some(runs)) return null;
  const seen = before.some((s, i) => s.handler.type === "member" && before.slice(0, i).some(runs));
  const after = main.filter(({ s, i }) => i > at && s.handler.type !== "none").map(({ s }) => s);
  const next = stepExits(workflow, status, aside).next;
  const nextStep = steps.find((s) => s.status_key === next);
  return !seen && !!nextStep && runs(nextStep) && after.some((s) => s.handler.type === "member" && !mayBeSkipped(s)) ? "approve" : "review";
}

/**
 * Where a person can send a task from a step: on, to the step's next status
 * (else the one that follows it on the main path), and back, to the one it
 * returns work to. A step off the path only goes where it says.
 */
export function stepExits(
  workflow: IssueWorkflow | null,
  status: string,
  aside: (status: string) => boolean = never,
): { next: string | null; back: string | null } {
  const steps = workflow?.steps ?? [];
  const at = steps.findIndex((s) => s.status_key === status);
  const step = steps[at];
  if (!step) return { next: null, back: null };
  const follows = offPath(steps, at, aside) ? undefined : steps.find((_, i) => i > at && !offPath(steps, i, aside));
  const next = step.next_status_key || follows?.status_key || null;
  const back = step.back_status_key || null;
  return { next: next === status ? null : next, back: back === status ? null : back };
}

/** The step an approval moves the task to, and who takes it: the agent's or squad's step that comes next. */
export function approvalTarget(
  workflow: IssueWorkflow | null,
  status: string,
  aside: (status: string) => boolean = never,
): { status: string; type: "agent" | "squad"; id: string } | null {
  const next = stepExits(workflow, status, aside).next;
  const handler = workflow?.steps.find((s) => s.status_key === next)?.handler;
  if (!next || !handler?.id || (handler.type !== "agent" && handler.type !== "squad")) return null;
  return { status: next, type: handler.type, id: handler.id };
}

/**
 * Who the server starts when a person moves a task to `status`: the agent or
 * squad that holds that step, else, leaving a parked step for one that nobody
 * holds, the one that has the task. Nobody on a closing or parked step, or
 * while the task is blocked.
 */
export function startedByMove({
  workflow,
  issue,
  status,
  lead,
  isParked,
  closes,
}: {
  workflow: IssueWorkflow | null;
  issue: Pick<Issue, "status" | "assignee_type" | "assignee_id" | "creator_type" | "creator_id" | "blocked_count">;
  status: string;
  /** The lead of the task's project. */
  lead: { type: string | null; id: string | null } | null;
  isParked: (status: string) => boolean;
  closes: (status: string) => boolean;
}): { type: "agent" | "squad"; id: string } | null {
  if (closes(status) || isParked(status) || (issue.blocked_count ?? 0) > 0) return null;
  const handler = workflow?.steps.find((s) => s.status_key === status)?.handler;
  const named =
    handler?.type === "agent" || handler?.type === "squad" || handler?.type === "member"
      ? { type: handler.type, id: handler.id }
      : handler?.type === "project_lead"
        ? lead
        : handler?.type === "creator"
          ? { type: issue.creator_type, id: issue.creator_id }
          : null;
  const who = named?.id ? named : isParked(issue.status) ? { type: issue.assignee_type, id: issue.assignee_id } : null;
  return who?.id && (who.type === "agent" || who.type === "squad") ? { type: who.type, id: who.id } : null;
}

/** Where a card starts once it is no longer put aside: the first step that parks nothing. */
export function entryStep(workflow: IssueWorkflow | null, isParked: (status: string) => boolean): IssueWorkflowStep | null {
  return workflow?.steps.find((s) => !isParked(s.status_key)) ?? null;
}

function askFor(issue: Issue, workflow: IssueWorkflow | null, hasPullRequest: boolean, hasChanges: boolean, aside?: (status: string) => boolean): PlanAsk {
  const ask = stepAsk(workflow, issue.status, aside);
  // Once the work produced changes, there is something to look at rather than a proposal to accept.
  if (ask === "approve" && (hasChanges || hasPullRequest)) return "review";
  return ask ?? (hasPullRequest ? "review" : "work");
}

export function planCard({ issue, owner, workflow, userId, hasQuestion, hasPullRequest, hasChanges, isAside, isDecision, now, nobodyAfter }: PlanCardInput): PlanCard {
  const step = workflowStep(workflow, issue.status);
  const decide = !!isDecision && userId !== null && (issue.assignee_type !== "member" || issue.assignee_id === userId);
  const mine =
    hasQuestion ||
    decide ||
    (userId !== null &&
      ((owner.kind === "person" && owner.memberId === userId) ||
        (owner.kind === "agent" && step?.handler.type === "member" && step.handler.id === userId)));
  const card = { issue, owner, step, ask: hasQuestion ? ("answer" as const) : decide ? ("decide" as const) : mine ? askFor(issue, workflow, hasPullRequest, !!hasChanges, isAside) : null };
  if (mine) return { ...card, group: "you" };
  if (isAbandoned(owner, now, nobodyAfter)) return { ...card, group: "nobody" };
  if (owner.kind === "agent" && owner.started) return { ...card, group: "running" };
  if (owner.kind === "waits") return { ...card, group: "blocked" };
  if (owner.kind === "backlog") return { ...card, group: "no_spec" };
  return { ...card, group: "queued" };
}

export function countPlan(cards: readonly PlanCard[]): Record<PlanGroup, number> {
  const counts = Object.fromEntries(PLAN_GROUPS.map((g) => [g, 0])) as Record<PlanGroup, number>;
  for (const card of cards) counts[card.group] += 1;
  return counts;
}

const ASK_ORDER: Record<PlanAsk, number> = { answer: 0, decide: 1, review: 2, unblock: 3, approve: 4, work: 5 };

/** What waits for the viewer: answers first, then what nothing holds, then the oldest. */
export function forYou(cards: readonly PlanCard[]): PlanCard[] {
  const held = (c: PlanCard) => ((c.issue.blocked_count ?? 0) > 0 ? 1 : 0);
  return cards
    .filter((c) => c.ask !== null)
    .sort((a, b) => ASK_ORDER[a.ask!] - ASK_ORDER[b.ask!] || held(a) - held(b) || a.issue.number - b.issue.number);
}

/** The agent whose step comes before the viewer's: the one who wrote the spec. */
export function specAgent(workflow: IssueWorkflow | null, status: string): string | null {
  const steps = workflow?.steps ?? [];
  const at = steps.findIndex((s) => s.status_key === status);
  for (let i = at - 1; i >= 0; i--) {
    const { handler } = steps[i]!;
    if (handler.type === "agent" && handler.id) return handler.id;
  }
  return null;
}

/** Whether the member wrote to this agent and nobody answered or moved the card since. */
export function saidLast(timeline: readonly TimelineEntry[], userId: string, agentId: string): boolean {
  const last = timeline
    .filter((e) => (e.type === "comment" ? !isDeletedComment(e) : e.action === "status_changed"))
    .reduce<TimelineEntry | null>((a, b) => (a && a.created_at > b.created_at ? a : b), null);
  return last?.type === "comment" && last.actor_type === "member" && last.actor_id === userId && (last.content ?? "").includes(`mention://agent/${agentId}`);
}

/** A finished card that other cards of the group came after. */
export type PlanDone = Pick<IssueBlocker, "id" | "identifier" | "title">;

export interface PlanSection {
  key: string;
  /** What the titles of the group share, or its first card's title. */
  title: string;
  cards: PlanCard[];
  done: PlanDone[];
  /** Identifiers of the cards that block each other in a circle. */
  loop: string[];
}

export interface ProjectPlan {
  sections: PlanSection[];
  /** Cards linked to no other one, being worked on or ready to be. */
  alone: PlanCard[];
  /** Cards in the backlog, linked to no other one. */
  noSpec: PlanCard[];
}

const byNumber = (a: PlanCard, b: PlanCard) => a.issue.number - b.issue.number;

/**
 * Groups the cards linked by blockers or by the same parent, in the order they can be done.
 * A start of title that is only the project's name says nothing, so it names no group.
 */
export function planSections(cards: readonly PlanCard[], projectTitle?: string): ProjectPlan {
  const byId = new Map(cards.map((c) => [c.issue.id, c]));
  const parent = new Map(cards.map((c) => [c.issue.id, c.issue.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const link = (a: string, b: string) => parent.set(find(a), find(b));
  // Open siblings, and open cards after the same finished one, belong together.
  const anchors = new Map<string, string>();
  const anchor = (key: string, id: string) => {
    const first = anchors.get(key);
    if (first) link(id, first);
    else anchors.set(key, id);
  };
  for (const { issue } of cards) {
    if (issue.parent_issue_id) {
      if (byId.has(issue.parent_issue_id)) link(issue.id, issue.parent_issue_id);
      else anchor(issue.parent_issue_id, issue.id);
    }
    for (const b of issue.blocked_by ?? []) {
      if (byId.has(b.id)) link(issue.id, b.id);
      else anchor(b.id, issue.id);
    }
  }
  const groups = new Map<string, PlanCard[]>();
  for (const card of cards) {
    const root = find(card.issue.id);
    const group = groups.get(root);
    if (group) group.push(card);
    else groups.set(root, [card]);
  }

  const sections: PlanSection[] = [];
  const alone: PlanCard[] = [];
  const noSpec: PlanCard[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      (group[0]!.group === "no_spec" ? noSpec : alone).push(group[0]!);
      continue;
    }
    const { ordered, loop } = orderCards(group);
    const done = new Map<string, PlanDone>();
    for (const { issue } of group) {
      for (const b of issue.blocked_by ?? []) if (b.closed && !byId.has(b.id)) done.set(b.id, b);
    }
    sections.push({
      key: ordered[0]!.issue.id,
      title: sharedStart(ordered.map((c) => c.issue.title), projectTitle) ?? ordered[0]!.issue.title,
      cards: ordered,
      done: [...done.values()],
      loop,
    });
  }
  sections.sort((a, b) => a.cards[0]!.issue.number - b.cards[0]!.issue.number);
  return { sections, alone: alone.sort(byNumber), noSpec: noSpec.sort(byNumber) };
}

/** Blockers first. Cards in a circle come last, once each, and are named in `loop`. */
function orderCards(group: readonly PlanCard[]): { ordered: PlanCard[]; loop: string[] } {
  const ids = new Set(group.map((c) => c.issue.id));
  const blockersOf = new Map(
    group.map((c) => [c.issue.id, (c.issue.blocked_by ?? []).filter((b) => ids.has(b.id) && !b.closed).map((b) => b.id)]),
  );
  const left = [...group].sort(byNumber);
  const placed = new Set<string>();
  const ordered: PlanCard[] = [];
  while (left.length > 0) {
    const ready = left.findIndex((c) => blockersOf.get(c.issue.id)!.every((id) => placed.has(id)));
    // Nothing is ready: a circle. Take the first card of it and go on.
    const [card] = left.splice(ready === -1 ? firstOfLoop(left, blockersOf) : ready, 1);
    placed.add(card!.issue.id);
    ordered.push(card!);
  }
  const loop = ordered.filter((c) => reaches(c.issue.id, blockersOf)).map((c) => c.issue.identifier);
  return { ordered, loop };
}

function firstOfLoop(left: readonly PlanCard[], blockersOf: ReadonlyMap<string, string[]>): number {
  return Math.max(0, left.findIndex((c) => reaches(c.issue.id, blockersOf)));
}

/** Whether a card ends up waiting for itself. */
function reaches(id: string, blockersOf: ReadonlyMap<string, string[]>): boolean {
  const seen = new Set<string>();
  const stack = [...blockersOf.get(id)!];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (next === id) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(blockersOf.get(next) ?? []));
  }
  return false;
}

/** Where a title can be cut without cutting a word group: after `:`, `,` or a dash. */
const TITLE_CUT = /\s*[:,;|·–—]\s*|\s+-\s+/g;

function cutStarts(title: string): string[] {
  return [...title.matchAll(TITLE_CUT)].map((m) => title.slice(0, m.index)).filter((s) => s.trim().length >= 3);
}

/** The longest start of title that more than half of the cards share. */
export function sharedStart(titles: readonly string[], ignore?: string): string | null {
  const counts = new Map<string, number>();
  for (const title of titles) for (const start of new Set(cutStarts(title))) counts.set(start, (counts.get(start) ?? 0) + 1);
  let best: string | null = null;
  for (const [start, count] of counts) {
    if (start.toLowerCase() === ignore?.toLowerCase()) continue;
    if (count >= 2 && count * 2 > titles.length && start.length > (best?.length ?? 0)) best = start;
  }
  return best;
}

/** A title without the start already said by the heading above it. */
export function withoutStart(title: string, start: string | null | undefined): string {
  if (!start || title.length <= start.length) return title;
  if (title.slice(0, start.length).toLowerCase() !== start.toLowerCase()) return title;
  const rest = title.slice(start.length);
  const cut = /^(?:\s*[:,;|·–—]\s*|\s+-\s+)/.exec(rest);
  if (!cut || cut[0].length === rest.length) return title;
  const kept = rest.slice(cut[0].length);
  return kept.charAt(0).toLocaleUpperCase() + kept.slice(1);
}
