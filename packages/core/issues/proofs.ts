import type { Attachment, TimelineEntry } from "../types";
import { isDeletedComment } from "./comment-deletion";
import { cells, identifiers, isOneOf, rawCells, readCriteria, readVerdictTable, type Verdict, type VerdictTableWords } from "./criteria";

/** How a builder writes its proofs here. Each field takes several words, separated by commas. */
export interface ProofTableWords {
  /** Title of the column that shows the criterion holds. */
  proof: string;
  /** Title of the column that says how to see it again. */
  redo: string;
  /** Word before the commit the proofs were made on. */
  commit: string;
}

export const DEFAULT_PROOF_TABLE: ProofTableWords = {
  proof: "Preuve, Proof",
  redo: "Pour refaire, To redo",
  commit: "commit",
};

export interface Criterion {
  /** Null for one that only a table names: its sentence is somewhere else. */
  text: string | null;
  id: string;
}

export interface Proof {
  commentId: string;
  at: string;
  by: string;
  /** The cell without its files, which have their own place. */
  text: string;
  redo: string;
  /** The whole cell is one command, to copy and run. */
  redoIsCommand: boolean;
  /** Null when the comment does not say which commit it was made on. */
  commit: string | null;
  files: Attachment[];
}

export interface CriterionState extends Criterion {
  proof: Proof | null;
  verdict: { value: Verdict; commentId: string; by: string } | null;
}

export interface CardCriteria {
  rows: CriterionState[];
  /** Comments with a table nobody could read with certainty. No count goes with them. */
  unread: { commentId: string; what: "proof" | "verdict" }[];
  /** When the last proof was posted. */
  provedAt: string | null;
}

const words = (list: string) => list.split(",").map((w) => w.trim()).filter(Boolean);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What names a criterion: the word of the tables with a number (`AC-3`,
 * `AC-N2-3`), or two numbers (`124-24`). `DIA-124` is a card, a date is a date.
 */
function criterionId(table: VerdictTableWords): (id: string) => boolean {
  const named = new RegExp(`^(?:${words(table.criterion).map(escaped).join("|")})(?:-[A-Z0-9]+)*-\\d+[a-z]?$`, "i");
  return (id) => named.test(id) || /^\d+-\d+[a-z]?$/i.test(id);
}

/** Markdown as a sentence: links by their text, no marks. */
export function plainSentence(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

const LIST_MARK = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const SEPARATOR = /^\s*(?:[:：]|[–—-](?=\s))\s*/;

/** The criteria a spec lists, in its order. The first line about one is the one that counts. */
export function readSpecCriteria(spec: string, table: VerdictTableWords): { id: string; text: string }[] {
  const isId = criterionId(table);
  const found = new Map<string, string[]>();
  let fence = "";
  let titles: string[] | null = null;
  // The criterion the next lines may go on with.
  let open = null as { parts: string[]; indent: number; afterBlank: boolean } | null;

  const start = (ids: string[], text: string, indent: number) => {
    const parts = [plainSentence(text)];
    open = { parts, indent, afterBlank: false };
    for (const id of ids) if (!found.has(id)) found.set(id, parts);
  };

  for (const line of spec.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || mark) {
      if (!fence) fence = mark!;
      else if (mark?.startsWith(fence)) fence = "";
      open = null;
      continue;
    }
    if (line.trim() === "") {
      titles = null;
      if (open) open.afterBlank = true;
      continue;
    }

    const row = line.trim().startsWith("|") ? cells(line) : null;
    if (row) {
      open = null;
      if (!titles) titles = row;
      // A table of verdicts is about criteria; it does not state them.
      else if (!titles.some((c) => isOneOf(c, table.verdict))) {
        const ids = identifiers(row[0] ?? "");
        const text = rawCells(line)![1];
        if (ids?.every(isId) && text) start(ids, text, 0);
        open = null;
      }
      continue;
    }
    titles = null;

    const list = LIST_MARK.exec(line);
    const body = list ? line.slice(list[0].length) : line;
    const depth = /^\s*/.exec(line)![0].length;
    const head = readHead(body, isId);
    if (head) start(head.ids, head.text, depth);
    else if (open) {
      const inside = depth > open.indent;
      if (list && inside) open.parts.push(`\n- ${plainSentence(body)}`);
      else if (inside) open.parts.push(`${open.afterBlank ? "\n" : " "}${plainSentence(line)}`);
      // A sentence cut by the width of an editor goes on at the margin.
      else if (!list && !open.afterBlank && !/^#{1,6}\s/.test(line)) open.parts.push(` ${plainSentence(line)}`);
      else open = null;
      if (open) open.afterBlank = false;
    }
  }
  return [...found].map(([id, parts]) => ({ id, text: parts.join("").trim() }));
}

/** `**AC-3** The page opens`, `AC-3: the page opens`, `AC-9 et AC-11 : …`. */
function readHead(body: string, isId: (id: string) => boolean): { ids: string[]; text: string } | null {
  const marked = /^(\*\*|__|`)(.+?)\1/.exec(body);
  if (marked) {
    const ids = identifiers(marked[2]!.replace(/\s*[:：]\s*$/, ""));
    const text = body.slice(marked[0].length).replace(SEPARATOR, "").trim();
    return ids?.every(isId) && text ? { ids, text } : null;
  }
  const colon = /^([^:：]{3,80}?)\s*[:：]\s*(\S.*)$/.exec(body);
  const ids = colon && identifiers(colon[1]!);
  return ids?.every(isId) ? { ids, text: colon![2]! } : null;
}

const COMMIT = "[`*_\\s:(]*([0-9a-f]{7,40})\\b";

function commitOf(content: string, proofs: ProofTableWords): string | null {
  const named = new RegExp(`(?:${words(proofs.commit).map(escaped).join("|")})${COMMIT}`, "i").exec(content);
  return named?.[1]?.toLowerCase() ?? null;
}

function filesOf(cell: string, attachments: readonly Attachment[]): Attachment[] {
  const address = (url: string | undefined) => url?.split(/[?#]/)[0];
  const links = [...cell.matchAll(/\]\(<?([^)\s>]+)/g)].map((m) => address(m[1]));
  return attachments.filter(
    (file) =>
      links.some((link) => link === address(file.url) || link === address(file.markdown_url) || link?.includes(file.id)) ||
      new RegExp(`(?<![\\w.-])${escaped(file.filename)}(?![\\w-]|\\.\\w)`, "i").test(cell),
  );
}

type ProofRow = Pick<Proof, "text" | "redo" | "redoIsCommand" | "files">;

const GONE = "\uFFFC";

/** What a cell says once the names of its files are taken out. */
function withoutFiles(cell: string, files: readonly Attachment[]): string {
  const names = files.map((f) => escaped(f.filename)).join("|");
  let bare = cell.replace(/!\[[^\]]*\]\([^)]*\)/g, GONE);
  // `[after.png](address)`, `after.png` in marks, or the name alone.
  if (names) bare = bare.replace(new RegExp(`\\[?\`?(?<![\\w.-])(?:${names})(?![\\w-]|\\.\\w)\`?(?:\\]\\([^)]*\\))?`, "gi"), GONE);
  return plainSentence(
    bare
      .replace(new RegExp(`${GONE}(?:\\s*(?:,|;|et|and|→)\\s*${GONE})*`, "g"), GONE)
      .replace(new RegExp(`\\s*[:,;(]?\\s*${GONE}\\s*[),;]*`, "g"), " "),
  );
}

/** The proof table of a comment: `null` when it has none, `"unreadable"` when a row is not clear. */
export function readProofTable(
  content: string,
  attachments: readonly Attachment[],
  table: VerdictTableWords,
  proofs: ProofTableWords,
): Map<string, ProofRow> | "unreadable" | null {
  const lines = content.split("\n");
  let at = { id: -1, proof: -1, redo: -1 };
  const head = lines.findIndex((line) => {
    const titles = cells(line) ?? [];
    if (titles.some((c) => isOneOf(c, table.verdict))) return false;
    at = {
      id: titles.findIndex((c) => isOneOf(c, table.criterion)),
      proof: titles.findIndex((c) => isOneOf(c, proofs.proof)),
      redo: titles.findIndex((c) => isOneOf(c, proofs.redo)),
    };
    return at.id !== -1 && at.proof !== -1;
  });
  if (head === -1) return null;

  const found = new Map<string, ProofRow>();
  for (const line of lines.slice(head + 2)) {
    const row = cells(line);
    if (!row) break;
    const ids = identifiers(row[at.id] ?? "");
    if (!ids) return "unreadable";
    const written = rawCells(line)!;
    const cell = written[at.proof] ?? "";
    const files = filesOf(cell, attachments);
    const text = withoutFiles(cell, files);
    const again = written[at.redo] ?? "";
    const command = /^`([^`]+)`$/.exec(again)?.[1];
    const redo = command ?? plainSentence(again);
    for (const id of ids) {
      if (found.has(id)) return "unreadable";
      if (text || files.length > 0) found.set(id, { text, redo, redoIsCommand: command !== undefined, files });
    }
  }
  return found.size > 0 ? found : "unreadable";
}

/**
 * Each criterion of a card with its last proof and its last verdict. Proofs of
 * a later comment replace the earlier ones, criterion by criterion.
 */
export function cardCriteria(
  spec: string,
  timeline: readonly TimelineEntry[],
  table: VerdictTableWords,
  proofWords: ProofTableWords,
): CardCriteria {
  const comments = timeline
    .filter((e) => e.type === "comment" && e.actor_type === "agent" && !isDeletedComment(e))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const unread: CardCriteria["unread"] = [];

  const proofs = new Map<string, Proof>();
  let provedAt: string | null = null;
  let broken: string | null = null;
  for (const e of comments) {
    const content = e.content ?? "";
    const rows = readProofTable(content, e.attachments ?? [], table, proofWords);
    if (!rows) continue;
    provedAt = e.created_at;
    // One that can be read takes the place of a broken one before it.
    broken = rows === "unreadable" ? e.id : null;
    if (rows === "unreadable") continue;
    const commit = commitOf(content, proofWords);
    for (const [id, row] of rows) proofs.set(id, { ...row, commit, commentId: e.id, at: e.created_at, by: e.actor_id });
  }
  if (broken) unread.push({ commentId: broken, what: "proof" });

  const verdicts = new Map<string, NonNullable<CriterionState["verdict"]>>();
  const reading = readCriteria(timeline, table);
  if (reading && !reading.result) unread.push({ commentId: reading.commentId, what: "verdict" });
  else if (reading?.result) {
    const givenBy = new Map<string, TimelineEntry>();
    for (const e of comments) {
      const rows = readVerdictTable(e.content ?? "", table);
      if (rows instanceof Map) for (const id of rows.keys()) givenBy.set(id, e);
    }
    for (const [id, value] of reading.result.verdicts) {
      const from = givenBy.get(id);
      if (from) verdicts.set(id, { value, commentId: from.id, by: from.actor_id });
    }
  }

  const stated: Criterion[] = readSpecCriteria(spec, table);
  // The spec of some cards is on another one: the tables still name its criteria.
  const listed = stated.length > 0 ? stated : [...new Set([...verdicts.keys(), ...proofs.keys()])].map((id) => ({ id, text: null }));
  return {
    rows: listed.map((c) => ({ ...c, proof: proofs.get(c.id) ?? null, verdict: verdicts.get(c.id) ?? null })),
    unread,
    provedAt,
  };
}

/** Whether a proof was made on code the branch no longer has. Null when nobody can tell. */
export function isOlderCommit(proof: Proof, heads: readonly string[]): boolean | null {
  const { commit } = proof;
  if (!commit || heads.length === 0) return null;
  return !heads.some((head) => head.toLowerCase().startsWith(commit) || commit.startsWith(head.toLowerCase()));
}

export function countHeld(rows: readonly CriterionState[]): number {
  return rows.filter((r) => r.verdict?.value === "held").length;
}
