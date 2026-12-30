// What was approved and held when a card was done stays promised. The register
// of a project is one document of the workspace, so people and agents read the
// same one. The app adds rows to it and changes notes; every other line stays
// as people left it.

import { identifiers, rawCells } from "../issues/criteria";
import { plainSentence, type CriterionState } from "../issues/proofs";

/** Where a promise was merged. */
export interface PromiseCode {
  /** `owner/name`. */
  repo: string;
  number: number;
  url: string;
  /** The branch it went to. */
  branch: string;
  commit: string;
}

export type PromiseNote =
  | { kind: "none" }
  /** A person looked and it still held. */
  | { kind: "seen"; on: string }
  | { kind: "withdrawn"; on: string }
  /** `DIA-14 AC-2`: a newer approved criterion took its place. */
  | { kind: "replaced"; by: string };

export interface KeptPromise {
  /** The identifier of its criterion. */
  id: string;
  sentence: string;
  issueId: string;
  /** The identifier of its card. */
  card: string;
  code: PromiseCode | null;
  /** Null for one a person has to look at. */
  command: string | null;
  /** The day it joined, as `2026-12-30`. */
  since: string;
  note: PromiseNote;
}

export const promiseKey = ({ issueId, id }: Pick<KeptPromise, "issueId" | "id">): string => `${issueId}:${id}`;
export const isActive = ({ note }: KeptPromise): boolean => note.kind === "none" || note.kind === "seen";
/** The day someone, or a check, last saw it hold. */
export const lastSeen = ({ note, since }: KeptPromise): string => (note.kind === "seen" ? note.on : since);

/** A day on this computer's clock. */
export function dayOf(at: number): string {
  const date = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function daysSince(day: string, now: number): number {
  const at = (text: string) => Date.parse(`${text}T00:00:00Z`);
  return Math.max(0, Math.round((at(dayOf(now)) - at(day)) / 86_400_000));
}

const COLUMNS = 6;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CARD = /^\[([^\]]+)\]\(mention:\/\/issue\/([^)\s]+)\)$/;
const CODE = /^\[#(\d+)\]\((https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+)\)\s+`([^`]+)`\s+`([0-9a-f]{7,40})`$/;

const cell = (text: string) => text.replace(/\s+/g, " ").replace(/(?<!\\)\|/g, "\\|").trim();

function writeNote(note: PromiseNote): string {
  if (note.kind === "none") return "";
  return note.kind === "replaced" ? `replaced by ${note.by}` : `${note.kind} ${note.on}`;
}

function readNote(text: string): PromiseNote {
  const [, kind, on] = /^(seen|withdrawn) (\S+)$/i.exec(text) ?? [];
  if (kind && DAY.test(on!)) return { kind: kind.toLowerCase() as "seen" | "withdrawn", on: on! };
  const by = /^replaced by (.+)$/i.exec(text)?.[1];
  return by ? { kind: "replaced", by } : { kind: "none" };
}

function writeRow({ id, sentence, card, issueId, code, command, since, note }: KeptPromise): string {
  return `| ${[
    `**${id}** ${sentence}`,
    `[${card}](mention://issue/${issueId})`,
    code ? `[#${code.number}](${code.url}) \`${code.branch}\` \`${code.commit}\`` : "",
    command === null ? "" : `\`${command}\``,
    since,
    writeNote(note),
  ]
    .map(cell)
    .join(" | ")} |`;
}

function readRow(line: string): KeptPromise | null {
  const row = rawCells(line);
  if (row?.length !== COLUMNS) return null;
  const [text, card, code, command, since, note] = row as [string, string, string, string, string, string];
  const head = /^\*\*(.+?)\*\*\s*(.+)$/.exec(text);
  const ids = head && identifiers(head[1]!);
  const link = CARD.exec(card);
  if (ids?.length !== 1 || !link || !DAY.test(since)) return null;
  const merged = CODE.exec(code);
  return {
    id: ids[0]!,
    sentence: plainSentence(head![2]!),
    issueId: link[2]!,
    card: link[1]!,
    code: merged && { number: Number(merged[1]), url: merged[2]!, repo: merged[3]!, branch: merged[4]!, commit: merged[5]! },
    command: /^`(.+)`$/.exec(command)?.[1] ?? null,
    since,
    note: readNote(plainSentence(note)),
  };
}

export interface Register {
  promises: KeptPromise[];
  /** Rows a person wrote or changed in a way nobody can read with certainty. */
  unread: number;
}

/** The lines of the register's table, without its two first ones. */
function rowsOf(lines: readonly string[]): { from: number; to: number } | null {
  for (let i = 0; i + 1 < lines.length; i++) {
    const rule = rawCells(lines[i + 1]!);
    if (rule?.length !== COLUMNS || !rule.every((c) => /^:?-+:?$/.test(c)) || rawCells(lines[i]!)?.length !== COLUMNS) continue;
    let to = i + 2;
    while (to < lines.length && lines[to]!.trim().startsWith("|")) to++;
    return { from: i + 2, to };
  }
  return null;
}

/** Null when the document holds no register. */
export function readRegister(content: string): Register | null {
  const lines = content.split("\n");
  const at = rowsOf(lines);
  if (!at) return null;
  const found = new Map<string, KeptPromise>();
  let unread = 0;
  for (const line of lines.slice(at.from, at.to)) {
    const promise = readRow(line);
    if (!promise) unread++;
    // Two computers may have added the same one: it counts once.
    else if (!found.has(promiseKey(promise))) found.set(promiseKey(promise), promise);
  }
  return { promises: [...found.values()], unread };
}

export interface RegisterWords {
  /** What the document is, for whoever opens it. */
  intro: string;
  columns: readonly [promise: string, card: string, code: string, command: string, since: string, note: string];
}

const projectLink = (projectId: string) => `mention://project/${projectId}`;

export function newRegister(project: { id: string; title: string }, words: RegisterWords): string {
  const title = project.title.replace(/[[\]\\]/g, "\\$&");
  return [
    `[${title}](${projectLink(project.id)})`,
    "",
    words.intro,
    "",
    `| ${words.columns.map(cell).join(" | ")} |`,
    `| ${words.columns.map(() => "---").join(" | ")} |`,
    "",
  ].join("\n");
}

export const isRegisterOf = (content: string, projectId: string): boolean =>
  content.includes(projectLink(projectId)) && readRegister(content) !== null;

/** Adds the promises that are not there yet. The same text when there is nothing to add. */
export function addPromises(content: string, promises: readonly KeptPromise[]): string {
  const lines = content.split("\n");
  const at = rowsOf(lines);
  if (!at) throw new Error("no register");
  const known = new Set(readRegister(content)!.promises.map(promiseKey));
  const added = promises.filter((p) => !known.has(promiseKey(p)));
  if (added.length === 0) return content;
  lines.splice(at.to, 0, ...added.map(writeRow));
  return lines.join("\n");
}

/** Writes the note of one promise. Its other cells stay as they are. */
export function notePromise(content: string, key: string, note: PromiseNote): string {
  const lines = content.split("\n");
  const at = rowsOf(lines);
  if (!at) return content;
  for (let i = at.from; i < at.to; i++) {
    const promise = readRow(lines[i]!);
    if (!promise || promiseKey(promise) !== key) continue;
    const row = rawCells(lines[i]!)!.slice(0, -1);
    lines[i] = `| ${[...row, writeNote(note)].map(cell).join(" | ")} |`;
  }
  return lines.join("\n");
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The promises a criterion says it replaces: `Replaces DIA-12 AC-3`. */
export function replacedBy(sentence: string, words: string): { card: string; id: string }[] {
  const verbs = words.split(",").map((w) => escaped(w.trim())).filter(Boolean);
  if (verbs.length === 0) return [];
  const named = new RegExp(`(?<![\\p{L}])(?:${verbs.join("|")})\\s*:?\\s+([A-Z][A-Z0-9_]*-\\d+)[\\s,:/]+([A-Z0-9]+(?:-[A-Z0-9]+)*-\\d+[a-z]?)`, "giu");
  return [...sentence.matchAll(named)].map((m) => ({ card: m[1]!.toUpperCase(), id: m[2]!.toUpperCase() }));
}

/** The criteria of a done card that hold, as promises. */
export function promisesOf(
  card: { id: string; identifier: string },
  rows: readonly CriterionState[],
  code: PromiseCode | null,
  since: string,
): KeptPromise[] {
  return rows.flatMap(({ id, text, proof, verdict }) =>
    // Without its sentence nobody could say later what was promised.
    verdict?.value === "held" && text
      ? [{
          id,
          sentence: text.replace(/\s+/g, " "),
          issueId: card.id,
          card: card.identifier,
          code,
          // A command is only worth keeping where its code can be read again.
          command: code && proof?.redoIsCommand && proof.redo ? proof.redo : null,
          since,
          note: { kind: "none" } as const,
        }]
      : [],
  );
}

/** The register once a card is done: its promises, and those they replace put away. */
export function keepPromises(content: string, promises: readonly KeptPromise[], replaceWords: string): string {
  let next = addPromises(content, promises);
  const before = readRegister(next)!.promises;
  for (const promise of promises) {
    for (const old of replacedBy(promise.sentence, replaceWords)) {
      const gone = before.find((p) => isActive(p) && p.card.toUpperCase() === old.card && p.id.toUpperCase() === old.id && p.issueId !== promise.issueId);
      if (gone) next = notePromise(next, promiseKey(gone), { kind: "replaced", by: `${promise.card} ${promise.id}` });
    }
  }
  return next;
}

// --- What the desktop app does with the commands -------------------------

export interface PromiseCheck {
  key: string;
  repo: string;
  branch: string;
  /** The commit it was merged with. */
  commit: string;
  command: string;
}

export interface PromiseCulprit {
  sha: string;
  /** The first line of its message. */
  title: string;
}

/**
 * What the last check of a command says. `never` is one that has not passed on
 * this computer, even on the code it was merged with: it says nothing of the
 * promise. `unchecked` is one that could not be tried.
 */
export type PromiseVerdict = "held" | "unstable" | "broken" | "never" | "unchecked";

export interface PromiseResult {
  key: string;
  command: string;
  verdict: PromiseVerdict;
  /** The commit it was tried on. */
  sha: string;
  at: number;
  /** The last commit it passed on. */
  good: string | null;
  /** The merge it stopped with. Null when the same code passed before. */
  culprit: PromiseCulprit | null;
  /** The end of what the command said, when it did not pass. */
  output: string;
}

export interface PromiseRunState {
  results: PromiseResult[];
  /** Keys being tried now. */
  running: string[];
  waiting: number;
  /** An agent works on this computer: the commands wait for it to finish. */
  held: boolean;
  /** Repositories that could not be read, with why. */
  errors: { repo: string; message: string }[];
}

export interface MergedPull {
  repo: string;
  number: number;
  url: string;
  branch: string;
  commit: string;
}

/** What only the desktop app can do. */
export interface PromisesApi {
  /** Where merged pull requests went. Those that are not merged are left out. */
  merged: (pulls: { repo: string; number: number }[]) => Promise<MergedPull[]>;
  /** The commands of a workspace, tried again when their branch moves. 0 minutes never looks. */
  watch: (workspace: string, checks: PromiseCheck[], everyMinutes: number) => Promise<void>;
  /** Try everything again now. It still waits for the agents. */
  run: () => Promise<void>;
  state: () => Promise<PromiseRunState>;
  onChange: (callback: (state: PromiseRunState) => void) => () => void;
}

export function checksOf(promises: readonly KeptPromise[]): PromiseCheck[] {
  return promises.flatMap((p) =>
    isActive(p) && p.command !== null && p.code
      ? [{ key: promiseKey(p), repo: p.code.repo, branch: p.code.branch, commit: p.code.commit, command: p.command }]
      : [],
  );
}

/** Where a promise stands. `look` is one no machine can check, `waiting` one not tried yet. */
export type PromiseStanding = PromiseVerdict | "look" | "waiting";

export function standingOf(promise: KeptPromise, results: ReadonlyMap<string, PromiseResult>): PromiseStanding {
  if (promise.command === null || !promise.code) return "look";
  const result = results.get(promiseKey(promise));
  return result && result.command === promise.command ? result.verdict : "waiting";
}
