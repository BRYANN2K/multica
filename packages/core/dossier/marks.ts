/**
 * The words a dossier's lines carry for its readers by machine, `(change)`,
 * `(official)`, `Objection 1 (open)`, found in a line so that a page of plain
 * text can say them in the reader's language. The dossier's own view reads them
 * with `kinds` and `objections`; the line stays as it is written.
 */
import { kindOf, parseDossier, scanLines } from "./format";
import { PART_STATES, SOURCE_TYPES, type PartState, type SourceType } from "./kinds";
import type { SectionKind } from "../types/starting-point";

export type LineMark =
  | { type: "state"; value: PartState }
  | { type: "source"; value: SourceType }
  /** Before the name of who objects or answers. */
  | { type: "objection"; settled: boolean }
  | { type: "answer" }
  /** Between that name and the words. */
  | { type: "objection_says" }
  | { type: "answer_says" };

export interface FoundMark {
  from: number;
  to: number;
  mark: LineMark;
}

const STATES = PART_STATES.join("|");
const FILE = new RegExp(`^(\\s*(?:(\`+).+?\\2|\\S+)[\\s:,;–—-]*)(\\\\?\\(\\s*(${STATES})\\s*\\\\?\\))`, "i");
const BOX = new RegExp(`\\\\?\\(\\s*(${STATES})\\s*\\\\?\\)`, "i");
const SOURCE = new RegExp(`\\\\?\\(\\s*(${SOURCE_TYPES.join("|")})\\s*\\\\?\\)`, "i");
const ARROW = /-+\\?>|=+\\?>|→/;
// The name is bold in the text and bare in the editor, which keeps the weight apart.
const SAID = /^(\s*)(Objection(?:[ \t]+\d{1,4})?[ \t]*\\?\([ \t]*(open|settled)[ \t]*\\?\)[ \t]*|Answer[ \t]+)(\*\*(?:\\.|[^*\\])+\*\*|[^*:：]+?)([ \t]*[:：][ \t]*|$)/i;

/** The mark of an item of a list, in a section of this kind. */
export function itemMarks(text: string, kind: SectionKind | null): FoundMark[] {
  if (kind === "code") {
    const found = FILE.exec(text);
    return found ? [{ from: found[1]!.length, to: found[0].length, mark: { type: "state", value: found[4]!.toLowerCase() as PartState } }] : [];
  }
  const found = kind === "diagram" ? BOX.exec(text) : kind === "sources" ? SOURCE.exec(text) : null;
  if (!found) return [];
  if (kind === "sources") return [{ from: found.index, to: found.index + found[0].length, mark: { type: "source", value: found[1]!.toLowerCase() as SourceType } }];
  // What follows an arrow names other boxes.
  const arrow = ARROW.exec(text);
  return arrow && arrow.index < found.index
    ? []
    : [{ from: found.index, to: found.index + found[0].length, mark: { type: "state", value: found[1]!.toLowerCase() as PartState } }];
}

/** The marks of a quoted line that objects, or answers an objection. */
export function quoteMarks(text: string): FoundMark[] {
  const found = SAID.exec(text);
  if (!found) return [];
  const from = found[1]!.length;
  const name = from + found[2]!.length;
  const says = name + found[4]!.length;
  const answer = !found[3];
  return [
    { from, to: name, mark: answer ? { type: "answer" } : { type: "objection", settled: found[3]!.toLowerCase() === "settled" } },
    ...(found[5] ? [{ from: says, to: says + found[5].length, mark: { type: answer ? "answer_says" : "objection_says" } as LineMark }] : []),
  ];
}

/** The kind of the section a heading opens, null when it opens none. */
export const headingKind = (text: string): SectionKind | null => {
  const [section] = parseDossier(`## ${text}`).sections;
  return section ? kindOf(section.kind) : null;
};

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const QUOTE = /^ {0,3}>[ \t]?/;

/** The Markdown as it is read, line for line: each mark replaced by what `say` makes of it. */
export function withReadMarks(markdown: string, say: (mark: LineMark) => string): string {
  const lines = markdown.split("\n");
  let kind: SectionKind | null = null;
  scanLines(markdown, (line, at, fenced) => {
    if (fenced) return;
    const heading = /^ {0,3}##[ \t]+(.*)$/.exec(line);
    if (heading) {
      kind = headingKind(heading[1]!) ?? kind;
      return;
    }
    if (kind === null) return;
    const quote = QUOTE.exec(line)?.[0];
    const lead = quote ?? ITEM.exec(line)?.[0];
    if (lead === undefined) return;
    const text = line.slice(lead.length);
    const marks = quote === undefined ? itemMarks(text, kind) : quoteMarks(text);
    let read = text;
    for (const { from, to, mark } of marks.toReversed()) read = read.slice(0, from) + say(mark) + read.slice(to);
    lines[at] = lead + read;
  });
  return lines.join("\n");
}
