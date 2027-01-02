/** What a dossier hands to the next studio, read from its sections by their kind. No section is known by its name. */

import { sourcedValue } from "../delivery/contract";
import type { HandoffContractInput } from "../types";
import type { DossierSection } from "./format";
import { parseCriteria, parseItems, parseOptions, parseSources } from "./kinds";
import { splitObjections } from "./objections";

export interface Leaving {
  criteria: { number: string; text: string }[];
  decided: { section: string; choice: string; reason: string }[];
  /** Options nobody chose from. */
  open: string[];
  unchecked: string[];
  links: { label: string; url: string }[];
  /** The sections written as text or a list, whole. */
  texts: { key: string; title: string; body: string }[];
  /** What somebody still objects to. */
  contested: { section: string; by: string; text: string }[];
  /** Titles of what is still empty. */
  empty: string[];
}

export function dossierLeaving(sections: readonly DossierSection[]): Leaving {
  const out: Leaving = { criteria: [], decided: [], open: [], unchecked: [], links: [], texts: [], contested: [], empty: [] };
  for (const { key, title, kind, body: whole } of sections) {
    const { objections, rest: body } = splitObjections(whole);
    out.contested.push(...objections.filter((o) => !o.settled).map(({ by, text }) => ({ section: title, by, text })));
    if (!body.trim()) {
      out.empty.push(title);
      continue;
    }
    if (kind === "criteria") out.criteria.push(...parseCriteria(body));
    else if (kind === "unchecked") out.unchecked.push(...parseItems(body));
    else if (kind === "sources") out.links.push(...parseSources(body).flatMap((s) => (s.url ? [{ label: s.label, url: s.url }] : [])));
    else if (kind === "options") {
      const { options } = parseOptions(body);
      const chosen = options.find((o) => o.chosen);
      if (chosen) out.decided.push({ section: title, choice: chosen.title, reason: chosen.reason });
      else if (options.length > 0) out.open.push(title);
    } else if (kind !== "findings") out.texts.push({ key, title, body });
  }
  return out;
}

/** The limits of the contract; the whole dossier travels beside it, so nothing is lost by them. */
const MOST = { criteria: 100, items: 50, text: 1000, item: 2000, label: 200 };
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/**
 * `fields` are those the workflow names: a section of the same key fills one,
 * else what its source gives.
 */
export function dossierContract(leaving: Leaving, fields: readonly { key: string; source?: string }[] = [], screens: readonly { label: string }[] = []): HandoffContractInput {
  const seen = new Set<string>();
  const criteria = leaving.criteria
    .filter((c) => !seen.has(c.number.toLowerCase()) && !!seen.add(c.number.toLowerCase()))
    .slice(0, MOST.criteria)
    .map((c) => ({ number: c.number, text: cut(c.text, MOST.text) }));
  const named = fields.flatMap((field) => {
    const text = leaving.texts.find((t) => t.key === field.key)?.body ?? sourcedValue(field, screens);
    return text ? [[field.key, cut(text, MOST.item)] as const] : [];
  });
  return {
    // Without any, the next studio receives the ones this task was given.
    ...(criteria.length > 0 ? { criteria } : {}),
    decided: leaving.decided
      .slice(0, MOST.items)
      .map((d) => cut(`${d.section}: ${d.choice}${d.reason ? ` (${d.reason})` : ""}`, MOST.item)),
    links: leaving.links.slice(0, MOST.items).map((l) => ({ label: cut(l.label, MOST.label), url: l.url })),
    not_checked: leaving.unchecked.slice(0, MOST.items).map((u) => cut(u, MOST.item)),
    ...(named.length > 0 ? { fields: Object.fromEntries(named) } : {}),
  };
}
