/**
 * A factory written as text: one step per line, `Name : who`, and `# Zone`
 * before the steps that belong to it. Nothing is guessed: a name nobody
 * answers to is reported, and the step keeps "nobody".
 */

import type { IssueWorkflowHandler } from "@multica/core/types";
import { blankStep, emptyDraft, order, type Draft, type DraftStep } from "./draft";

export interface WrittenLine {
  zone?: string;
  name: string;
  who: string;
}

export function parseLines(text: string): WrittenLine[] {
  let zone: string | undefined;
  const out: WrittenLine[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "");
    if (!line) continue;
    const heading = /^#+\s*(.*)$/.exec(line);
    if (heading) {
      zone = heading[1]!.trim() || undefined;
      continue;
    }
    // Full-width colon too, for Japanese and Chinese keyboards.
    const split = /^(.*?)(?:\s*[:：]\s*)([^:：]*)$/.exec(line);
    const name = (split ? split[1]! : line).trim();
    if (name) out.push({ zone, name, who: split ? split[2]!.trim() : "" });
  }
  return out;
}

export interface WrittenContext {
  /** Words that mean nobody, the writer or the project lead, in the reader's language. */
  nobody: readonly string[];
  me: readonly string[];
  lead: readonly string[];
  /** Who is writing: the server hands a step to a person, not to "me". */
  author: string | null;
  actors: readonly { type: "agent" | "squad" | "member"; id: string; name: string }[];
  statuses: readonly { key: string; name: string; label: string }[];
}

export interface WrittenFactory {
  draft: Draft;
  /** Names on the right of a colon that answer to nobody here. */
  unknown: string[];
  /** Step names cut to the longest a status can be. */
  cut: string[];
  /** Lines beyond the most steps a workflow holds. */
  dropped: number;
}

export const STEP_NAME_LIMIT = 64;
const fold = (value: string) => value.trim().toLocaleLowerCase().normalize("NFC");

/** A written factory is called after the words of its request: where it starts and where it ends. */
function nameFrom(titles: readonly string[]): string {
  const short = (title: string) => {
    const letters = Array.from(title);
    return letters.length > 30 ? `${letters.slice(0, 29).join("").trimEnd()}…` : title;
  };
  const first = titles[0]!;
  return titles.length > 1 ? `${short(first)} → ${short(titles.at(-1)!)}` : short(first);
}

export function draftFromText(text: string, name: string, context: WrittenContext): WrittenFactory {
  const draft = emptyDraft(name);
  const unknown: string[] = [];
  const cut: string[] = [];
  const middle: DraftStep[] = [];
  const zones = new Map<string, string>();
  const used = new Set<string>(["todo", "done", "cancelled"]);
  const names = new Map<string, number>();
  let dropped = 0;
  let todo: DraftStep | undefined;
  const titles: string[] = [];

  const handlerOf = (who: string): IssueWorkflowHandler => {
    const wanted = fold(who.replace(/^@/, ""));
    if (!wanted || context.nobody.some((w) => fold(w) === wanted)) return { type: "none" };
    if (context.author && context.me.some((w) => fold(w) === wanted)) return { type: "member", id: context.author };
    if (context.lead.some((w) => fold(w) === wanted)) return { type: "project_lead" };
    const actor = context.actors.find((a) => fold(a.name) === wanted) ?? context.actors.find((a) => fold(a.name).split(/\s+/)[0] === wanted);
    if (actor) return { type: actor.type, id: actor.id };
    unknown.push(who);
    return { type: "none" };
  };

  for (const line of parseLines(text)) {
    // Room is kept for the three required statuses.
    if (middle.length >= 47) {
      dropped++;
      continue;
    }
    let title = Array.from(line.name).slice(0, STEP_NAME_LIMIT).join("");
    if (title !== line.name) cut.push(title);
    const count = (names.get(fold(title)) ?? 0) + 1;
    names.set(fold(title), count);
    if (count > 1) title = `${Array.from(title).slice(0, STEP_NAME_LIMIT - 4).join("")} ${count}`;
    const handler = handlerOf(line.who);
    let zoneKey: string | undefined;
    if (line.zone) {
      zoneKey = zones.get(fold(line.zone));
      if (!zoneKey) {
        zoneKey = `zone-${zones.size + 1}`;
        zones.set(fold(line.zone), zoneKey);
        draft.zones.push({ key: zoneKey, name: line.zone });
      }
    }
    const status = context.statuses.find((s) => fold(s.label) === fold(title) || fold(s.name) === fold(title));
    if (status?.key === "todo" && !todo) {
      todo = blankStep("todo", { handler, zone_key: zoneKey });
      continue;
    }
    const free = status && !used.has(status.key) && !["backlog", "blocked"].includes(status.key) ? status.key : null;
    if (free) used.add(free);
    titles.push(title);
    middle.push(
      blankStep(free ?? `new:${middle.length}:${title}`, {
        handler,
        zone_key: zoneKey,
        ...(free ? {} : { new_status: { name: title, category: "started" as const } }),
      }),
    );
  }
  draft.steps = order([todo ?? blankStep("todo"), ...middle, blankStep("done"), blankStep("cancelled")]);
  if (titles.length) draft.name = nameFrom(titles);
  return { draft, unknown: [...new Set(unknown)], cut, dropped };
}

/** The reverse, for "edit as text" and copying. */
export function textOfDraft(draft: Draft, label: (step: DraftStep) => string, who: (step: DraftStep) => string): string {
  let zone = "";
  const lines: string[] = [];
  for (const step of draft.steps) {
    if (["backlog", "blocked", "done", "cancelled"].includes(step.status_key)) continue;
    const name = draft.zones.find((z) => z.key === step.zone_key)?.name ?? "";
    if (name && name !== zone) lines.push(`# ${name}`);
    zone = name;
    const by = who(step);
    lines.push(by ? `${label(step)} : ${by}` : label(step));
  }
  return lines.join("\n");
}
