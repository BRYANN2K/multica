import { expect, it } from "vitest";
import type { OpenPullFiles } from "./open-pulls";
import { readingOrder } from "./reading-order";

const paths = (from: number, count: number) => Array.from({ length: count }, (_, i) => `src/${from + i}.ts`);
const pull = (number: number, files: string[], builtOn: number[] = []): OpenPullFiles => ({ number, files, builtOn });
/** Cards are named by the number of their pull request, 0 for none. */
function order(cards: number[], pulls: OpenPullFiles[]) {
  const { items, notes } = readingOrder(cards, (number) => (number ? { repo: "acme/shop", number } : null), new Map([["acme/shop", pulls]]));
  return { items, notes: Object.fromEntries(notes) };
}

it("AC-P4-1: puts the one with fewer files first, and counts what they share", () => {
  expect(order([1, 0, 2], [pull(1, paths(0, 40)), pull(2, paths(35, 32))])).toEqual({
    items: [2, 0, 1],
    notes: { 2: { kind: "first", files: 5, numbers: [1] }, 1: { kind: "after", files: 5, numbers: [2] } },
  });
});

it("AC-P4-2: puts one that is built on another after it, even when it is smaller", () => {
  expect(order([1, 2], [pull(1, paths(0, 3), [2]), pull(2, paths(0, 40))])).toEqual({
    items: [2, 1],
    notes: { 2: { kind: "first", files: 3, numbers: [1] }, 1: { kind: "built", numbers: [2] } },
  });
});

it("AC-P4-3: leaves one whose files are not known in its place, and says nothing", () => {
  expect(order([3, 1, 2], [pull(1, paths(0, 9)), pull(2, paths(0, 4))])).toMatchObject({ items: [3, 2, 1] });
  expect(order([1, 2], [pull(1, paths(0, 9))])).toEqual({ items: [1, 2], notes: {} });
});

it("groups what is linked through another one, and claims only what is shared directly", () => {
  const { items, notes } = order([1, 2, 3, 4], [pull(1, paths(0, 10)), pull(2, paths(9, 6)), pull(3, paths(14, 3)), pull(4, paths(50, 1))]);
  expect(items).toEqual([3, 2, 1, 4]);
  expect(notes).toEqual({ 3: { kind: "first", files: 1, numbers: [2] }, 2: { kind: "after", files: 1, numbers: [3] }, 1: { kind: "after", files: 1, numbers: [2] } });
});

it("keeps the order they had when nothing tells them apart, and ends when two hold each other", () => {
  expect(order([5, 4], [pull(4, paths(0, 2)), pull(5, paths(0, 2))]).items).toEqual([5, 4]);
  expect(order([5, 4], [pull(4, paths(0, 2), [5]), pull(5, paths(0, 2), [4])]).items).toEqual([5, 4]);
});

it("does not compare two pull requests of different repositories", () => {
  const read = new Map([["acme/shop", [pull(1, paths(0, 3))]], ["acme/web", [pull(1, paths(0, 2))]]]);
  expect(readingOrder(["acme/shop", "acme/web"], (repo) => ({ repo, number: 1 }), read).notes.size).toBe(0);
});
