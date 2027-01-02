import type { TimelineEntry } from "../types";
import { isDeletedComment } from "./comment-deletion";

/** Titles of the section where an agent says what it decided alone, separated by commas. */
export const DEFAULT_CHOICE_WORDS =
  "Choix, Choices, Décidé sans vous, Decided without you, Choix faits sans vous, Choices made without you";
/** The default of earlier versions, which a saved setting may still hold. */
export const FORMER_CHOICE_WORDS = "Choix, Choices";

export interface Choices {
  commentId: string;
  by: string;
  at: string;
  /** What the section says, as it is written. */
  text: string;
}

const titleOf = (line: string): { level: number; text: string } | null => {
  const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
  if (heading) return { level: heading[1]!.length, text: heading[2]!.replace(/[*_`]/g, "") };
  // A line in bold alone is a title too, under every heading.
  const bold = /^\s{0,3}\*\*([^*]+)\*\*\s*:?\s*$/.exec(line);
  return bold ? { level: 7, text: bold[1]! } : null;
};

/** The section of one text. Null when it has none, empty when it says nothing. */
export function choicesIn(content: string, words: string): string | null {
  const wanted = new Set(words.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean));
  let level: number | null = null;
  let fence = "";
  const kept: string[] = [];
  for (const line of content.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark?.startsWith(fence)) fence = "";
    const title = fence || mark ? null : titleOf(line);
    if (title) {
      if (level !== null && title.level <= level) break;
      if (level === null) {
        if (wanted.has(title.text.replace(/\s*:\s*$/, "").trim().toLowerCase())) level = title.level;
        continue;
      }
    }
    if (level !== null) kept.push(line);
  }
  return level === null ? null : kept.join("\n").trim();
}

/** The choices of the newest report that declares some. Null when no agent declared any. */
export function readChoices(timeline: readonly TimelineEntry[], words: string): Choices | null {
  const reports = timeline
    .filter((e) => e.type === "comment" && e.actor_type === "agent" && !isDeletedComment(e))
    .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
  for (const { id, actor_id: by, created_at: at, content } of reports) {
    const text = choicesIn(content ?? "", words);
    if (text) return { commentId: id, by, at, text };
  }
  return null;
}
