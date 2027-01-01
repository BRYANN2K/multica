/** What each kind of section holds, read from and written to its Markdown. */
import { DEFAULT_VERDICT_TABLE, rawCells, type VerdictTableWords } from "../issues/criteria";
import { readSpecCriteria } from "../issues/proofs";
import { scanLines, trimBlank } from "./format";

const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

const unescapeMarkdown = (text: string) => text.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1");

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

/** Numbered as every criterion is read (`AC-3: …`), so a number keeps its place from one studio to the next. */
export const parseCriteria = (body: string, table: VerdictTableWords = DEFAULT_VERDICT_TABLE): { number: string; text: string }[] =>
  readSpecCriteria(body, table).map((c) => ({ number: c.id, text: c.text }));

export interface DossierSource {
  label: string;
  /** Only an http or https address; anything else is shown as text. */
  url: string | null;
  note: string;
}

const LINK = /\[((?:\\.|[^\]\\])*)\]\((<[^>]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"]*")?\)/;
const BARE = /\bhttps?:\/\/[^\s<>()\[\]]+/i;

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
    const rest = found ? item.slice(0, found.index) + item.slice(found.index + found[0].length) : item;
    const note = unescapeMarkdown(rest.replace(/^[\s:,;–—-]+|[\s:,;–—-]+$/g, ""));
    if (!found) return { label: note, url: null, note: "" };
    const safe = web(url);
    return { label: unescapeMarkdown(link?.[1]?.trim() || url), url: safe, note: safe ? note : `${url} ${note}`.trim() };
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
      const quoted = /^(?:>[^\n]*(?:\n|$))+/.exec(rest)?.[0] ?? "";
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
