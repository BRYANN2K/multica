// What came back, why, and the rules drawn from it. The returns are read from
// the cards, every time. What a person decided about them is kept in one
// document of the workspace. A rule is one line of a skill.

import { isDeletedComment } from "../issues/comment-deletion";
import { cells, identifiers, isOneOf, looseVerdictOf, rawCells, type VerdictTableWords } from "../issues/criteria";
import { plainSentence } from "../issues/proofs";
import type { Issue, IssueWorkflow, TimelineEntry } from "../types";
import { workflowStep } from "./owner";

export const CAUSES = ["proof_missing", "spec_unclear", "wrong_behaviour", "side_effect", "look", "environment"] as const;
export type Cause = (typeof CAUSES)[number];

/** How a checker writes why it refused. Each field takes several words, separated by commas. */
export interface ReturnWords {
  /** Title of the column that holds the cause. */
  cause: string;
  /** Title of the column that holds the rule a checker suggests. */
  rule: string;
  causes: Record<Cause, string>;
}

export const DEFAULT_RETURN_WORDS: ReturnWords = {
  cause: "Cause",
  rule: "Règle, Rule",
  causes: {
    proof_missing: "Preuve manquante, Proof missing",
    spec_unclear: "Spec pas claire, Spec unclear",
    wrong_behaviour: "Mauvais comportement, Wrong behaviour",
    side_effect: "Effet de bord, Side effect",
    look: "Apparence, Look",
    environment: "Environnement, Environment",
  },
};

export type ReturnCard = Pick<Issue, "id" | "identifier" | "title">;

/** One refused criterion, or one correction of a person. */
export interface ReturnLine {
  /** The same every time the card is read. */
  key: string;
  card: ReturnCard;
  /** The comment it was said in. Null when a person sent the card back without a word. */
  commentId: string | null;
  at: number;
  /** Null for a correction, which is about the whole card. */
  criterion: string | null;
  what: string;
  /** Null when nobody said it: it is counted for no cause. */
  cause: Cause | null;
  by: { type: "agent" | "member"; id: string };
  /** The rule the checker suggests. */
  suggestion: string;
}

const ms = (at: string) => Date.parse(at);

function causeOf(cell: string | undefined, words: ReturnWords): Cause | null {
  return CAUSES.find((cause) => isOneOf(cell, words.causes[cause])) ?? null;
}

function refusalsIn(card: ReturnCard, entry: TimelineEntry, table: VerdictTableWords, words: ReturnWords): ReturnLine[] {
  const found: ReturnLine[] = [];
  let titles: string[] | null = null;
  for (const line of (entry.content ?? "").split("\n")) {
    const row = cells(line);
    if (!row) titles = null;
    else if (!titles) titles = row.some((c) => isOneOf(c, table.verdict)) ? row : null;
    else {
      const raw = rawCells(line)!;
      const at = (title: string) => titles!.findIndex((c) => isOneOf(c, title));
      const [idAt, verdictAt, causeAt, ruleAt] = [table.criterion, table.verdict, words.cause, words.rule].map(at) as [number, number, number, number];
      const verdict = looseVerdictOf(row[verdictAt], table);
      if (!verdict || verdict === "held") continue;
      const what = raw.filter((text, i) => text && ![idAt, verdictAt, causeAt, ruleAt].includes(i)).join(" ");
      // One that is not proven has no proof: the verdict says its cause.
      const cause = causeOf(row[causeAt], words) ?? (verdict === "not_proven" && !row[causeAt] ? "proof_missing" : null);
      const ids = (idAt !== -1 && identifiers(row[idAt] ?? "")) || [row[idAt] || null];
      for (const criterion of ids) {
        found.push({
          key: `${entry.id}:${criterion ?? found.length}`,
          card,
          commentId: entry.id,
          at: ms(entry.created_at),
          criterion,
          what: plainSentence(what),
          cause,
          by: { type: "agent", id: entry.actor_id },
          suggestion: plainSentence(raw[ruleAt] ?? ""),
        });
      }
    }
  }
  return found;
}

/** The step before which a person sent a card back to an agent. */
function sentBack(entry: TimelineEntry, workflow: IssueWorkflow | null): string | null {
  if (entry.action !== "status_changed" || entry.actor_type !== "member") return null;
  const from = String(entry.details?.from ?? "");
  const to = String(entry.details?.to ?? "");
  const steps = workflow?.steps ?? [];
  const back = steps.findIndex((s) => s.status_key === to) < steps.findIndex((s) => s.status_key === from);
  const held = workflowStep(workflow, from)?.handler.type === "member";
  const works = ["agent", "squad"].includes(workflowStep(workflow, to)?.handler.type ?? "");
  return back && held && works ? from : null;
}

/** Everything that was refused on a card, by an agent that checks or by a person. Oldest first. */
export function readReturns(
  card: ReturnCard,
  timeline: readonly TimelineEntry[],
  workflow: IssueWorkflow | null,
  table: VerdictTableWords,
  words: ReturnWords,
): ReturnLine[] {
  const entries = timeline.filter((e) => !isDeletedComment(e)).toSorted((a, b) => a.created_at.localeCompare(b.created_at));
  let entered = 0;
  return entries.flatMap((entry, i) => {
    if (entry.type === "comment") return entry.actor_type === "agent" ? refusalsIn(card, entry, table, words) : [];
    if (entry.action !== "status_changed") return [];
    const since = entered;
    entered = i;
    if (!sentBack(entry, workflow)) return [];
    // What was said while the card was with the person.
    const said = entries.slice(since, i).findLast((e) => e.type === "comment" && e.actor_type === "member");
    return [{
      key: entry.id,
      card,
      commentId: said?.id ?? null,
      at: ms(entry.created_at),
      criterion: null,
      what: plainSentence(said?.content ?? ""),
      cause: null,
      by: { type: "member" as const, id: entry.actor_id },
      suggestion: "",
    }];
  });
}

// --- What people decided --------------------------------------------------

export type RuleState = "accepted" | "refused" | "removed";

export interface Decision {
  /** Names it for good. */
  id: string;
  state: RuleState;
  cause: Cause;
  /** When it was proposed and answered. Older returns are not proposed again. */
  at: number;
  /** The cards it came from. */
  cards: Pick<Issue, "id" | "identifier">[];
  /** The line of the skill. Empty for a refusal. */
  rule: string;
  skill: { id: string; name: string } | null;
}

export interface Decisions {
  rules: Decision[];
  /** Causes a person gave, by return. */
  causes: ReadonlyMap<string, Cause>;
}

const cell = (text: string) => text.replace(/\s+/g, " ").replace(/(?<!\\)\|/g, "\\|").trim();
const row = (parts: readonly string[]) => `| ${parts.map(cell).join(" | ")} |`;
/** The names in the document stay the same in every language. */
const written = (cause: Cause) => cause.replace("_", " ");
const causeNamed = (text: string): Cause | null => CAUSES.find((c) => written(c) === text) ?? null;
const code = (text: string | undefined) => /^`(.+)`$/.exec(text ?? "")?.[1];
const stamp = (at: number) => new Date(at).toISOString();

const RULE_CELLS = 6;
const CAUSE_CELLS = 3;
const STATES: readonly string[] = ["accepted", "refused", "removed"] satisfies RuleState[];

function writeDecision({ id, state, cause, at, cards, rule, skill }: Decision): string {
  return row([
    `\`${id}\` ${state}`,
    written(cause),
    cards.map((c) => `[${c.identifier}](mention://issue/${c.id})`).join(", "),
    rule,
    skill ? `${skill.name} \`${skill.id}\`` : "",
    stamp(at),
  ]);
}

function readDecision(parts: readonly string[]): Decision | null {
  const [head, cause, cards, rule, skill, at] = parts as [string, string, string, string, string, string];
  const [, id, state] = /^`([^`]+)` (\w+)$/.exec(head) ?? [];
  const named = causeNamed(cause);
  const held = /^(.*) `([^`]+)`$/.exec(skill);
  if (!id || !STATES.includes(state!) || !named || Number.isNaN(Date.parse(at))) return null;
  return {
    id,
    state: state as RuleState,
    cause: named,
    at: Date.parse(at),
    cards: [...cards.matchAll(/\[([^\]]+)\]\(mention:\/\/issue\/([^)\s]+)\)/g)].map((m) => ({ identifier: m[1]!, id: m[2]! })),
    rule,
    skill: held && { name: held[1]!, id: held[2]! },
  };
}

const isRule = (parts: readonly string[] | null) => !!parts?.every((c) => /^:?-+:?$/.test(c));

/** The lines of a table of that many columns, without its two first ones. */
function tableOf(lines: readonly string[], columns: number): { from: number; to: number } | null {
  const rule = lines.findIndex((line, i) => i > 0 && isRule(rawCells(line)) && rawCells(line)!.length === columns);
  if (rule === -1) return null;
  let to = rule + 1;
  while (to < lines.length && lines[to]!.trim().startsWith("|")) to++;
  return { from: rule + 1, to };
}

/** Null when the document holds no decisions. */
export function readDecisions(content: string): Decisions | null {
  const lines = content.split("\n");
  const rules = tableOf(lines, RULE_CELLS);
  const causes = tableOf(lines, CAUSE_CELLS);
  if (!rules || !causes) return null;
  const partsOf = ({ from, to }: { from: number; to: number }, columns: number) =>
    lines.slice(from, to).map((line) => rawCells(line) ?? []).filter((parts) => parts.length === columns);
  return {
    rules: partsOf(rules, RULE_CELLS).flatMap((parts) => readDecision(parts) ?? []),
    // The last one given counts.
    causes: new Map(
      partsOf(causes, CAUSE_CELLS).flatMap(([key, , cause]): [string, Cause][] => {
        const [id, named] = [code(key), causeNamed(cause ?? "")];
        return id && named ? [[id, named]] : [];
      }),
    ),
  };
}

export interface DecisionWords {
  intro: string;
  rules: readonly [state: string, cause: string, cards: string, rule: string, skill: string, at: string];
  causes: readonly [key: string, card: string, cause: string];
}

/** What finds the document again, wherever people moved it. */
const markOf = (wsId: string) => `\`returns ${wsId}\``;
export const isDecisionsOf = (content: string, wsId: string): boolean => content.includes(markOf(wsId)) && readDecisions(content) !== null;

export function newDecisions(wsId: string, words: DecisionWords): string {
  const head = (titles: readonly string[]) => [row(titles), row(titles.map(() => "---"))];
  return [words.intro, "", markOf(wsId), "", ...head(words.rules), "", ...head(words.causes), ""].join("\n");
}

/** Adds a decision, or writes the one of the same name again. */
export function writeRule(content: string, decision: Decision): string {
  const lines = content.split("\n");
  const at = tableOf(lines, RULE_CELLS);
  if (!at) throw new Error("no decisions");
  const known = lines.findIndex((line, i) => i >= at.from && i < at.to && readDecision(rawCells(line) ?? [])?.id === decision.id);
  if (known === -1) lines.splice(at.to, 0, writeDecision(decision));
  else lines[known] = writeDecision(decision);
  return lines.join("\n");
}

export function writeCause(content: string, line: Pick<ReturnLine, "key" | "card">, cause: Cause): string {
  const lines = content.split("\n");
  const at = tableOf(lines, CAUSE_CELLS);
  if (!at) throw new Error("no decisions");
  lines.splice(at.to, 0, row([`\`${line.key}\``, `[${line.card.identifier}](mention://issue/${line.card.id})`, written(cause)]));
  return lines.join("\n");
}

/** The returns with the causes people gave. */
export const withCauses = (returns: readonly ReturnLine[], { causes }: Pick<Decisions, "causes">): ReturnLine[] =>
  returns.map((line) => (causes.has(line.key) ? { ...line, cause: causes.get(line.key)! } : line));

// --- From returns to a rule ----------------------------------------------

/** Refused criteria of one check are one return: the card came back once. */
export const checkOf = ({ key, commentId }: ReturnLine): string => commentId ?? key;

export interface Proposal {
  cause: Cause;
  /** The newest return of each check, newest first. */
  cases: ReturnLine[];
  suggestion: string;
}

/** A rule to think about, for each cause that came back `enough` times since the last answer about it. */
export function proposals(returns: readonly ReturnLine[], rules: readonly Decision[], enough: number): Proposal[] {
  return CAUSES.flatMap((cause) => {
    const answered = Math.max(0, ...rules.filter((r) => r.cause === cause).map((r) => r.at));
    const since = returns.filter((line) => line.cause === cause && line.at > answered).toSorted((a, b) => b.at - a.at);
    const cases = [...new Map(since.toReversed().map((line) => [checkOf(line), line])).values()].toSorted((a, b) => b.at - a.at);
    return cases.length >= enough ? [{ cause, cases, suggestion: since.find((line) => line.suggestion)?.suggestion ?? "" }] : [];
  });
}

export interface CheckedCard {
  id: string;
  /** Its first check. */
  at: number;
}

export interface Effect {
  before: { cards: number; returns: number };
  after: { cards: number; returns: number };
  /** Null while there are too few cards on one side to say. */
  works: boolean | null;
}

/** The returns of a rule's cause in the last cards checked before it, and in the first ones after. */
export function effectOf(rule: Decision, returns: readonly ReturnLine[], cards: readonly CheckedCard[], span: number): Effect {
  const sorted = cards.toSorted((a, b) => a.at - b.at);
  const count = (side: readonly CheckedCard[]) => {
    const ids = new Set(side.map(({ id }) => id));
    return {
      cards: side.length,
      returns: new Set(returns.filter((line) => line.cause === rule.cause && ids.has(line.card.id)).map(checkOf)).size,
    };
  };
  const before = count(sorted.filter(({ at }) => at < rule.at).slice(-span));
  const after = count(sorted.filter(({ at }) => at >= rule.at).slice(0, span));
  return { before, after, works: before.cards < span || after.cards < span ? null : after.returns < before.returns };
}

// --- The rules in a skill -------------------------------------------------

const isTitle = (line: string, title: string) => /^#+\s/.test(line) && line.replace(/^#+\s+/, "").trim().toLowerCase() === title.trim().toLowerCase();
const HEAD = (title: string) => `## ${title.trim()}\n\n`;

function sectionOf(lines: readonly string[], title: string): { from: number; to: number } | null {
  const from = lines.findIndex((line) => isTitle(line, title));
  if (from === -1) return null;
  const next = lines.findIndex((line, i) => i > from && /^#+\s/.test(line));
  return { from, to: next === -1 ? lines.length : next };
}

/** The rules of a skill, one line each. */
export function rulesIn(content: string, title: string): string[] {
  const lines = content.split("\n");
  const at = sectionOf(lines, title);
  return at ? lines.slice(at.from, at.to).flatMap((line) => /^- (.+)$/.exec(line)?.[1] ?? []) : [];
}

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Adds a rule at the end of its section, made first when the skill has none. */
export function addRule(content: string, title: string, rule: string): string {
  const line = `- ${oneLine(rule)}`;
  const lines = content.split("\n");
  const at = sectionOf(lines, title);
  if (!at) return content.endsWith("\n") || content === "" ? `${content}\n${HEAD(title)}${line}\n` : `${content}\n\n${HEAD(title)}${line}`;
  const last = lines.findLastIndex((text, i) => i > at.from && i < at.to && text.trim() !== "");
  lines.splice((last === -1 ? at.from : last) + 1, 0, ...(last === -1 ? ["", line] : [line]));
  return lines.join("\n");
}

/** The skill as it was before the rule. The same text when the rule is not there. */
export function dropRule(content: string, title: string, rule: string): string {
  const lines = content.split("\n");
  const at = sectionOf(lines, title);
  const line = `- ${oneLine(rule)}`;
  const index = at ? lines.findIndex((text, i) => i > at.from && i < at.to && text === line) : -1;
  if (index === -1) return content;
  // The section goes with its last rule, when nobody wrote anything else in it.
  const alone = lines.slice(at!.from + 1, at!.to).every((text, i) => text.trim() === "" || at!.from + 1 + i === index);
  if (!alone) return lines.toSpliced(index, 1).join("\n");
  const block = `${lines[at!.from]}\n\n${line}`;
  for (const whole of [`\n${block}\n`, `\n\n${block}`]) {
    if (content.endsWith(whole)) return content.slice(0, -whole.length);
  }
  return lines.toSpliced(at!.from, index - at!.from + 1).join("\n");
}
