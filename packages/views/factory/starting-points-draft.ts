/** Pure operations on the starting points of a workflow being edited. */

import type { StartingPoint } from "@multica/core/types";
import type { Draft } from "./draft";

const KEY = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** `base`, or `base-2`, `base-3`… that none of the keys has. */
export function freshKey(base: string, taken: readonly { key: string }[]): string {
  const clean = toKey(base) || "item";
  let key = clean;
  for (let n = 2; taken.some((t) => t.key === key); n++) key = `${clean.slice(0, 28)}-${n}`;
  return key;
}

/** What a typed key may be: lowercase letters, digits, - and _. */
export const toKey = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 32);

export const validKey = (key: string) => KEY.test(key);

export const pointsOf = (draft: Draft): StartingPoint[] => draft.starting_points ?? [];

const withPoints = (draft: Draft, starting_points: StartingPoint[]): Draft => ({ ...draft, starting_points });

export const addPoint = (draft: Draft, point: StartingPoint): Draft => {
  const points = pointsOf(draft);
  const lane = draft.lanes.some((l) => l.key === point.lane_key) ? point.lane_key : undefined;
  return withPoints(draft, [...points, { ...point, lane_key: lane, key: freshKey(point.key, points) }]);
};

export const patchPoint = (draft: Draft, index: number, patch: Partial<StartingPoint>): Draft =>
  withPoints(draft, pointsOf(draft).map((p, i) => (i === index ? { ...p, ...patch } : p)));

export const removePoint = (draft: Draft, index: number): Draft =>
  withPoints(draft, pointsOf(draft).filter((_, i) => i !== index));

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (to < 0 || to >= out.length || from === to) return out;
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item!);
  return out;
}

export const movePoint = (draft: Draft, from: number, to: number): Draft =>
  withPoints(draft, moveItem(pointsOf(draft), from, to));

/** What the server would refuse: the key or name that is missing or repeated. */
export function startingProblem(points: readonly StartingPoint[]): string | null {
  const twice = <T extends { key: string }>(list: readonly T[]) => list.find((x, i) => list.findIndex((y) => y.key === x.key) !== i);
  const repeated = twice(points);
  if (repeated) return repeated.name;
  for (const p of points) {
    const parts = [...(p.sections ?? []), ...(p.fields ?? []), ...(p.audit?.areas ?? [])];
    const called = p.name.trim() || p.key;
    if (!p.name.trim() || !validKey(p.key) || parts.some((x) => !validKey(x.key))) return called;
    if ((p.sections ?? []).some((s) => !s.title.trim()) || (p.fields ?? []).some((f) => !f.label.trim())) return p.name;
    if ((p.audit?.areas ?? []).some((a) => !a.name.trim())) return p.name;
    if (twice(p.sections ?? []) || twice(p.fields ?? []) || twice(p.audit?.areas ?? [])) return p.name;
  }
  return null;
}
