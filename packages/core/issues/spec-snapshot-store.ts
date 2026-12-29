"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { TimelineEntry } from "../types";
import { defaultStorage } from "../platform";
import type { Criterion } from "./proofs";

/** What the criteria of a card said when its last proofs were posted. */
export interface SpecSnapshot {
  /** The time of those proofs. */
  at: string;
  /** A short print of each sentence, by criterion. */
  prints: Readonly<Record<string, number>>;
}

/** Cards remembered on this computer. The ones looked at longest ago leave first. */
const KEPT = 200;

interface SpecSnapshotState {
  byIssue: Readonly<Record<string, SpecSnapshot>>;
  keep: (issueId: string, snapshot: SpecSnapshot) => void;
}

export const useSpecSnapshotStore = create<SpecSnapshotState>()(
  persist(
    (set) => ({
      byIssue: {},
      keep: (issueId, snapshot) =>
        set((s) => {
          const others = Object.entries(s.byIssue).filter(([id]) => id !== issueId);
          return { byIssue: Object.fromEntries([...others.slice(1 - KEPT), [issueId, snapshot]]) };
        }),
    }),
    { name: "multica_spec_snapshots", storage: createJSONStorage(() => defaultStorage) },
  ),
);

function print(text: string): number {
  let hash = 0;
  for (const char of text.replace(/\s+/g, " ")) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return hash;
}

export const snapshotOf = (at: string, criteria: readonly Criterion[]): SpecSnapshot => ({
  at,
  prints: Object.fromEntries(criteria.map((c) => [c.id, print(c.text ?? "")])),
});

/**
 * What moved in the spec since the proofs. The server says that a description
 * changed, not what: only a card seen at the time can name the criteria.
 */
export function specChange(
  provedAt: string | null,
  criteria: readonly Criterion[],
  timeline: readonly TimelineEntry[],
  kept: SpecSnapshot | undefined,
): { state: "same" } | { state: "changed"; ids: ReadonlySet<string> } | { state: "unknown" } {
  if (!provedAt) return { state: "same" };
  if (kept?.at === provedAt) {
    const ids = new Set(criteria.filter((c) => kept.prints[c.id] !== print(c.text ?? "")).map((c) => c.id));
    return ids.size > 0 ? { state: "changed", ids } : { state: "same" };
  }
  const edited = timeline.some((e) => e.type === "activity" && e.action === "description_updated" && e.created_at > provedAt);
  return { state: edited ? "unknown" : "same" };
}
