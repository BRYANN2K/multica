/**
 * A dossier is the task's description in sections. A section opens with a
 * level-2 heading that carries its stable key, and its kind when it is not
 * plain text: `## Criteria {#criteria .criteria}`. Everything above the first
 * one is the request itself. The server reads the same format
 * (`server/internal/dossier`); the shared cases are in `format-cases.json`.
 *
 * It stays ordinary Markdown, so agents, search, history, the CLI and the
 * description editor all keep seeing it.
 */
import { SECTION_KINDS, type SectionKind } from "../types/starting-point";

export interface DossierSection {
  key: string;
  title: string;
  kind: SectionKind;
  /** The section's Markdown without its heading, blank ends trimmed. */
  body: string;
}

export interface Dossier {
  preamble: string;
  sections: DossierSection[];
}

const HEADING = /^ {0,3}##[ \t]+(.*?)[ \t]*\\?\{\\?#([a-z0-9](?:[a-z0-9-]|\\?_){0,31})((?:[ \t]+\\?\.[a-z][a-z0-9-]*)*)[ \t]*\\?\}[ \t]*#*[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Calls `line` with each line and whether it sits inside a code fence. */
export function scanLines(text: string, line: (value: string, at: number, fenced: boolean) => void): void {
  let fence = "";
  text.split("\n").forEach((value, at) => {
    const mark = FENCE.exec(value)?.[1];
    if (fence) {
      line(value, at, true);
      // Only a bare run of the same character closes a fence.
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && value.trim() === mark) fence = "";
    } else if (mark) {
      fence = mark;
      line(value, at, true);
    } else line(value, at, false);
  });
}

export const kindOf = (value: string | undefined): SectionKind =>
  (SECTION_KINDS as readonly string[]).includes(value ?? "") ? (value as SectionKind) : "text";

export function trimBlank(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
}

export function parseDossier(markdown: string | null | undefined): Dossier {
  const lines = (markdown ?? "").split("\n");
  const heads: { at: number; key: string; title: string; kind: SectionKind }[] = [];
  const seen = new Set<string>();
  scanLines(markdown ?? "", (value, at, fenced) => {
    if (fenced) return;
    const found = HEADING.exec(value.replace(/\r$/, ""));
    if (!found) return;
    const key = found[2]!.replaceAll("\\", "");
    // A key written twice is the first section's; the repeat stays text.
    if (seen.has(key)) return;
    seen.add(key);
    const kind = kindOf(found[3]?.replaceAll("\\", "").trim().split(/\s+/)[0]?.slice(1));
    heads.push({ at, key, title: found[1]!.trim(), kind });
  });
  const slice = (from: number, to: number) => trimBlank(lines.slice(from, to).join("\n"));
  return {
    preamble: slice(0, heads[0]?.at ?? lines.length),
    sections: heads.map((head, i) => ({
      key: head.key,
      title: head.title,
      kind: head.kind,
      body: slice(head.at + 1, heads[i + 1]?.at ?? lines.length),
    })),
  };
}

/** What one section says, empty when the text has none of that key. */
export const sectionBody = (markdown: string | null | undefined, key: string): string =>
  parseDossier(markdown).sections.find((section) => section.key === key)?.body ?? "";

/** The text without one of its sections. */
export function withoutSection(markdown: string | null | undefined, key: string): string {
  const { preamble, sections } = parseDossier(markdown);
  if (!sections.some((section) => section.key === key)) return markdown ?? "";
  return composeDossier(preamble, sections.filter((section) => section.key !== key));
}

/** The key and kind a heading carries, or the mark of a chosen option: for machines, not for readers. */
export const HEADING_MARK = /[ \t]*\\?\{\\?(?:#[a-z0-9](?:[a-z0-9-]|\\?_){0,31}(?:[ \t]+\\?\.[a-z][a-z0-9-]*)*|\.chosen)[ \t]*\\?\}[ \t]*$/;
const MARKED = /^ {0,3}#{2,3}[ \t]/;

/** The text as it is read, line for line, without the marks of its headings. */
export function withoutHeadingMarks(markdown: string): string {
  if (!markdown.includes("{")) return markdown;
  const lines = markdown.split("\n");
  scanLines(markdown, (line, at, fenced) => {
    if (!fenced && MARKED.test(line)) lines[at] = line.replace(HEADING_MARK, "");
  });
  return lines.join("\n");
}

export const isDossier = (markdown: string | null | undefined): boolean =>
  !!markdown && markdown.includes("{") && parseDossier(markdown).sections.length > 0;

export function sectionHeading(section: { key: string; title: string; kind?: string }): string {
  const kind = kindOf(section.kind);
  return `## ${section.title.replace(/[\r\n{}]+/g, " ").replace(/\s+/g, " ").trim()} {#${section.key}${kind === "text" ? "" : ` .${kind}`}}`;
}

/** A dossier as it is first written: the request, then each section. */
export function composeDossier(
  preamble: string,
  sections: readonly { key: string; title: string; kind?: string; body?: string }[],
): string {
  const parts = [trimBlank(preamble)];
  for (const section of sections) {
    parts.push(sectionHeading(section));
    if (section.body?.trim()) parts.push(trimBlank(section.body));
  }
  return parts.filter(Boolean).join("\n\n");
}
