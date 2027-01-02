// What a task leaves its studio with, read from the task's own data.

import type { CriterionState } from "../issues/proofs";
import type { ContractField } from "../types/handoff";
import type { Contract, ContractCriterion, IssueLink } from "./types";

const RESULT = { held: "pass", not_held: "fail", not_proven: "unknown" } as const;

/** The criteria the task states, with their numbers and their verdicts. */
export function contractCriteria(rows: readonly CriterionState[], received: readonly ContractCriterion[] = []): ContractCriterion[] {
  const known = new Map(received.map((c) => [c.number.toLowerCase(), c.text]));
  return rows.map((row) => ({
    number: row.id,
    text: row.text ?? known.get(row.id.toLowerCase()) ?? row.id,
    ...(row.verdict ? { result: RESULT[row.verdict.value] } : {}),
  }));
}

/** What nobody found to hold: the starting text of "not checked". */
export const uncheckedOf = (criteria: readonly ContractCriterion[]): string[] =>
  criteria.filter((c) => c.result !== "pass").map((c) => `${c.number} ${c.text}`);

export const toLines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** The contract the task was made with, when it was passed or born from a finding. */
export function receivedContract(cameFrom: readonly IssueLink[]): Contract | null {
  return cameFrom.findLast((link) => (link.kind === "passed" || link.kind === "finding") && link.contract)?.contract ?? null;
}

/** What a workflow says of its tasks that are passed on. */
export function passingOf(workflow: object | null | undefined): { handedStatusKey: string; fields: ContractField[] } {
  const w = (workflow ?? {}) as { handed_status_key?: unknown; contract_fields?: unknown };
  const fields = Array.isArray(w.contract_fields) ? w.contract_fields : [];
  return {
    handedStatusKey: typeof w.handed_status_key === "string" ? w.handed_status_key : "",
    fields: fields.flatMap((f: unknown) => {
      const field = f as { key?: unknown; name?: unknown; source?: unknown } | null;
      return field && typeof field.key === "string" && typeof field.name === "string" 
        ? [{ key: field.key, name: field.name, ...(typeof field.source === "string" ? { source: field.source } : {}) }]
        : [];
    }),
  };
}

/** What fills a field of the contract by itself: the approved screens, by name. Their addresses leave as links. */
export const sourcedValue = (field: { source?: string }, screens: readonly { label: string }[]): string =>
  field.source === "screens" ? screens.map((s) => s.label).join("\n") : "";
