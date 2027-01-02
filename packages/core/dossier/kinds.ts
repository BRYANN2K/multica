/** What each kind of section holds, read from and written to its Markdown. */
import { DEFAULT_VERDICT_TABLE, rawCells, type VerdictTableWords } from "../issues/criteria";
import { readSpecCriteria } from "../issues/proofs";
import { scanLines, trimBlank } from "./format";

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/** The description editor writes `<`, `>` and `&` of plain words as entities. */
const ENTITY: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&" };
const withoutEntities = (text: string) => text.replace(/&(?:lt|gt|amp);/g, (entity) => ENTITY[entity]!);

export const unescapeMarkdown = (text: string) => withoutEntities(text.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1"));

/** The items of a list section; a line that goes on belongs to its item. */
export function parseItems(body: string): string[] {
  const out: string[] = [];
  let open = false;
  scanLines(body, (line, _at, fenced) => {
    const item = fenced ? null : ITEM.exec(line);
    if (item) {
      out.push(item[1]!.trim());
      open = true;
    } else if (!line.trim()) open = false;
    else if (open) out[out.length - 1] += ` ${line.trim()}`;
    else out.push(line.trim());
  });
  return out.filter(Boolean);
}

/** The items of a list, and the words that stand outside it, which belong to no item. */
export function splitList(body: string): { items: string[]; around: string } {
  const list: string[] = [];
  const around: string[] = [];
  let open = false;
  scanLines(body, (line, _at, fenced) => {
    const item = !fenced && ITEM.test(line);
    open = item || (open && !fenced && !!line.trim());
    (open ? list : around).push(line);
  });
  return { items: parseItems(list.join("\n")).map(withoutEntities), around: trimBlank(around.join("\n")) };
}

/** Numbered as every criterion is read (`AC-3: …`), so a number keeps its place from one studio to the next. */
export const parseCriteria = (body: string, table: VerdictTableWords = DEFAULT_VERDICT_TABLE): { number: string; text: string }[] =>
  readSpecCriteria(body, table).map((c) => ({ number: c.id, text: c.text }));

export interface DossierSource {
  label: string;
  /** Only an http or https address; anything else is shown as text. */
  url: string | null;
  note: string;
  /** Null when the line does not say. */
  type: SourceType | null;
}

/** What a source is, as the word its line carries right after the link: `(doc)`. */
export const SOURCE_TYPES = ["doc", "official", "code", "issue"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
const SOURCE_TYPE = new RegExp(`^[\\s:,;–—-]*\\\\?\\(\\s*(${SOURCE_TYPES.join("|")})\\s*\\\\?\\)`, "i");

const LINK = /\[((?:\\.|[^\]\\])*)\]\((<[^>]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/;
const BARE = /\bhttps?:\/\/[^\s<>()[\]]+/i;

const web = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
};

/** Sources are links written by others: shown as plain text, opened outside. */
export function parseSources(body: string): DossierSource[] {
  return parseItems(body).map((item) => {
    const link = LINK.exec(item);
    const bare = link ? null : BARE.exec(item);
    const found = link ?? bare;
    const url = link ? link[2]!.replace(/^<|>$/g, "") : (bare?.[0] ?? "");
    const after = found ? item.slice(found.index + found[0].length) : "";
    const typed = SOURCE_TYPE.exec(after);
    const type = (typed?.[1]!.toLowerCase() as SourceType | undefined) ?? null;
    const rest = found ? item.slice(0, found.index) + after.slice(typed?.[0].length ?? 0) : item;
    const note = unescapeMarkdown(rest.replace(/^[\s:,;–—-]+|[\s:,;–—-]+$/g, ""));
    if (!found) return { label: note, url: null, note: "", type: null };
    const safe = web(url);
    return { label: unescapeMarkdown(link?.[1]?.trim() || url), url: safe, note: safe ? note : `${url} ${note}`.trim(), type };
  });
}

export interface DossierOption {
  title: string;
  /** Markdown of the option, without the reason of a choice. */
  body: string;
  chosen: boolean;
  /** Why it was chosen. */
  reason: string;
}

const OPTION = /^ {0,3}###[ \t]+(.*?)[ \t]*(\\?\{\\?\.chosen\\?\})?[ \t]*#*[ \t]*$/;

export function parseOptions(body: string): { intro: string; options: DossierOption[] } {
  const lines = body.split("\n");
  const heads: { at: number; title: string; chosen: boolean }[] = [];
  scanLines(body, (line, at, fenced) => {
    const found = fenced ? null : OPTION.exec(line);
    if (found) heads.push({ at, title: found[1]!.trim(), chosen: !!found[2] });
  });
  const options = heads.map((head, i) => {
    let rest = trimBlank(lines.slice(head.at + 1, heads[i + 1]?.at ?? lines.length).join("\n"));
    let reason = "";
    if (head.chosen) {
      const quoted = /^(?:>(?![ \t]*Objection\b[^\n(]*\()[^\n]*(?:\n|$))+/i.exec(rest)?.[0] ?? "";
      reason = quoted.replace(/^> ?/gm, "").trim();
      rest = trimBlank(rest.slice(quoted.length));
    }
    return { title: unescapeMarkdown(head.title), body: rest, chosen: head.chosen, reason };
  });
  return { intro: trimBlank(lines.slice(0, heads[0]?.at ?? lines.length).join("\n")), options };
}

export function writeOptions(intro: string, options: readonly DossierOption[]): string {
  const parts = [intro];
  for (const option of options) {
    parts.push(`### ${option.title.replace(/[\r\n]+/g, " ")}${option.chosen ? " {.chosen}" : ""}`);
    if (option.chosen && option.reason.trim()) {
      parts.push(option.reason.trim().split("\n").map((line) => `> ${line}`).join("\n"));
    }
    parts.push(option.body);
  }
  return parts.filter((part) => part.trim()).join("\n\n");
}

/** Records one choice and why; the other options lose theirs. */
export function chooseOption(body: string, index: number, reason: string): string {
  const { intro, options } = parseOptions(body);
  return writeOptions(
    intro,
    options.map((option, i) => ({
      ...option,
      chosen: i === index,
      reason: i === index ? reason : "",
    })),
  );
}

export const SEVERITIES = ["high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Finding {
  /** Stable in its dossier; the linked task is keyed by it. */
  id: string;
  severity: Severity | "";
  title: string;
  source: string;
  evidence: string;
  /** Name of the studio proposed for it. */
  studio: string;
  kept: boolean;
}

/** Column order of a findings table. Titles are free; the places are not. */
export const FINDING_COLUMNS = ["#", "Severity", "Finding", "Source", "Evidence", "Studio", "Keep"] as const;

const DIVIDER = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;

export function parseFindings(body: string): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  let titled = false;
  scanLines(body, (line, _at, fenced) => {
    if (fenced || !line.trim().startsWith("|")) {
      titled = false;
      return;
    }
    if (DIVIDER.test(line)) return;
    const cells = rawCells(line);
    if (!cells) return;
    if (!titled) {
      titled = true;
      return;
    }
    const [id = "", severity = "", title = "", source = "", evidence = "", studio = "", keep = ""] = cells.map(
      unescapeMarkdown,
    );
    if (!title.trim()) return;
    let name = id.trim() || `F${out.length + 1}`;
    while (seen.has(name)) name = `${name}+`;
    seen.add(name);
    const level = severity.trim().toLowerCase();
    out.push({
      id: name,
      severity: (SEVERITIES as readonly string[]).includes(level) ? (level as Severity) : "",
      title: title.trim(),
      source: source.trim(),
      evidence: evidence.trim(),
      studio: studio.trim(),
      kept: keep.trim().toLowerCase() !== "no",
    });
  });
  return out;
}

/** A bar would end the cell, and the description editor drops its escape: it is written full width. */
const cell = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/\|/g, "｜").trim();

/** The table with these findings; what stood around it is kept. */
export function writeFindings(body: string, findings: readonly Finding[]): string {
  const around: [string[], string[]] = [[], []];
  let table = false;
  scanLines(body, (line, _at, fenced) => {
    if (!fenced && line.trim().startsWith("|")) table = true;
    else around[table ? 1 : 0].push(line);
  });
  const rows = [
    `| ${FINDING_COLUMNS.join(" | ")} |`,
    `|${FINDING_COLUMNS.map(() => " --- |").join("")}`,
    ...findings.map(
      (f) =>
        `| ${[f.id, f.severity, f.title, f.source, f.evidence, f.studio, f.kept ? "yes" : "no"].map(cell).join(" | ")} |`,
    ),
  ];
  return [trimBlank(around[0].join("\n")), rows.join("\n"), trimBlank(around[1].join("\n"))]
    .filter(Boolean)
    .join("\n\n");
}

/** Highest first; the order written holds inside one severity. */
export function bySeverity(findings: readonly Finding[]): Finding[] {
  const rank = (f: Finding) => (f.severity ? SEVERITIES.indexOf(f.severity) : SEVERITIES.length);
  return [...findings].sort((a, b) => rank(a) - rank(b));
}

/** What a file or a box is, as the word its line carries: `(exists)`, `(change)` or `(create)`. */
export const PART_STATES = ["exists", "change", "create"] as const;
export type PartState = (typeof PART_STATES)[number];

const STATE = new RegExp(`\\s*\\(\\s*(${PART_STATES.join("|")})\\s*\\)`, "i");
const LEAD = /^[\s:,;–—-]+/;

/** The line without its state, and that state. Only the first one counts; other brackets are words. */
function takeState(text: string): { state: PartState | null; before: string; after: string } {
  const found = STATE.exec(text);
  return found
    ? { state: found[1]!.toLowerCase() as PartState, before: text.slice(0, found.index), after: text.slice(found.index + found[0].length) }
    : { state: null, before: text, after: "" };
}

export interface CodeFile {
  path: string;
  /** Null when the line does not say. */
  state: PartState | null;
  note: string;
}

const PATH = /^(`+)\s*(.+?)\s*\1/;

/** One file a line: `` - `src/note.go` (change) what it does ``. */
export function parseCode(body: string): CodeFile[] {
  return splitList(body).items.map((item) => {
    const quoted = PATH.exec(item);
    // Without its quotes, the path is the first word.
    const path = quoted ? quoted[2]! : unescapeMarkdown(/^\S+/.exec(item)![0]).replace(/[:,;]+$/, "");
    const rest = item.slice(quoted ? quoted[0].length : /^\S+/.exec(item)![0].length);
    // The state stands beside the path; further on, the same word is a word.
    const beside = /^[\s:,;–—-]*\(/.test(rest) ? takeState(rest) : { state: null, before: rest, after: "" };
    const stated = beside.state && !beside.before.replace(LEAD, "") ? beside : { state: null, before: rest, after: "" };
    return { path, state: stated.state, note: unescapeMarkdown((stated.state ? stated.after : rest).replace(LEAD, "").trim()) };
  });
}

export interface DiagramBox {
  title: string;
  note: string;
  state: PartState | null;
  /** Positions of the boxes its arrows reach. */
  to: number[];
}

const ARROW = /\s*(?:-+\\?>|=+\\?>|→)\s*/;
const BOLD = /^(\*\*|__)(.+?)\1/;
const plain = (text: string) => unescapeMarkdown(text.replace(/(\*\*|__|`)(.+?)\1/g, "$2")).replace(/\s+/g, " ").trim();
const sameName = (text: string) => plain(text).toLowerCase();

/**
 * One box a line, in the order they are met: `- **Title** (create) a short line`.
 * A box leads to the next one. One that leads elsewhere, or to several, ends
 * with `-> Title; Other title`; a bare `->` leads nowhere. A name no box has
 * becomes a box, so no arrow is lost.
 */
export function parseDiagram(body: string): DiagramBox[] {
  const ends: (string[] | null)[] = [];
  const boxes: DiagramBox[] = splitList(body).items.map((item) => {
    const bold = BOLD.exec(item);
    const rest = bold ? item.slice(bold[0].length) : item;
    const arrow = ARROW.exec(rest);
    ends.push(arrow ? rest.slice(arrow.index + arrow[0].length).split(";").map(plain).filter(Boolean) : null);
    const own = arrow ? rest.slice(0, arrow.index) : rest;
    const { state, before, after } = takeState(own);
    if (bold) return { title: plain(bold[2]!), note: plain(`${before} ${after}`.replace(LEAD, "")), state, to: [] };
    // Without bold, the title ends at the state or at the first colon.
    const colon = state ? -1 : before.indexOf(": ");
    const title = colon < 0 ? before : before.slice(0, colon);
    const note = state ? after : colon < 0 ? "" : before.slice(colon + 1);
    return { title: plain(title), note: plain(note.replace(LEAD, "")), state, to: [] };
  });
  const written = boxes.length;
  for (let i = 0; i < written; i++) {
    const names = ends[i];
    if (!names) {
      if (i + 1 < written) boxes[i]!.to.push(i + 1);
      continue;
    }
    for (const name of names) {
      const same = (b: DiagramBox, at: number) => sameName(b.title) === sameName(name) && at !== i;
      let at = boxes.findIndex(same);
      if (at < 0 && sameName(boxes[i]!.title) === sameName(name)) at = i;
      if (at < 0) at = boxes.push({ title: name, note: "", state: null, to: [] }) - 1;
      if (!boxes[i]!.to.includes(at)) boxes[i]!.to.push(at);
    }
  }
  return boxes;
}

/** Places on rows that turn at their end, so each box stands beside the one before it. */
export function diagramPlaces(count: number, columns: number): { row: number; column: number }[] {
  const wide = Math.max(1, Math.floor(columns));
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / wide);
    return { row, column: row % 2 === 0 ? i % wide : wide - 1 - (i % wide) };
  });
}
