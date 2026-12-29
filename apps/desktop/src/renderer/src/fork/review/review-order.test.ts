import { expect, it } from "vitest";
import type { ForkChangedFile } from "@shared/fork-workbench";
import { readingOrder, sharedFiles } from "./review-order";

const file = (path: string, size = 1, patch: Partial<ForkChangedFile> = {}): ForkChangedFile => ({
  path, status: "M", additions: size, deletions: 0, binary: false, signature: "1", ...patch,
});
const none = { viewed: {}, refused: [], shared: new Map() };
const told = (lines: ReturnType<typeof readingOrder>) => lines.map(({ file: { path }, reason }) => [path, reason.kind]);

it("AC-N6-1: every file of a change of 60 appears once, with a reason", () => {
  const files = Array.from({ length: 60 }, (_, i) => file(`src/part-${i}.${i % 3 ? "ts" : "test.ts"}`, i));
  const lines = readingOrder(files, none);
  expect(new Set(lines.map((l) => l.file.path)).size).toBe(60);
  expect(lines).toHaveLength(60);
  expect(lines.every(({ reason }) => reason.kind)).toBe(true);
});

it("puts refused files first, then shared ones, then those without a test", () => {
  const files = [
    file("pnpm-lock.yaml", 900), file("docs/cart.md", 5), file("src/cart/total.test.ts", 9), file("src/cart/total.ts", 3),
    file("src/cart/view.tsx", 40), file("src/pay.ts", 2), file("src/api/client.ts", 7), file("src/old.ts", 80, { status: "D" }),
  ];
  const lines = readingOrder(files, {
    viewed: {},
    refused: [{ id: "AC-3", text: "| AC-3 | Not held | `src/pay.ts:12` rounds down |" }],
    shared: sharedFiles([{ number: 184, files: ["src/api/client.ts", "other.ts"] }, { number: 190, files: ["src/api/client.ts"] }]),
  });
  expect(told(lines)).toEqual([
    ["src/pay.ts", "refused"], ["src/api/client.ts", "shared"], ["src/cart/view.tsx", "untested"], ["src/cart/total.ts", "tested"],
    ["src/cart/total.test.ts", "test"], ["docs/cart.md", "supporting"], ["src/old.ts", "deleted"], ["pnpm-lock.yaml", "generated"],
  ]);
  expect(lines[1]!.reason).toEqual({ kind: "shared", numbers: [184, 190] });
});

it("finds the code a refused criterion names by its test, and nothing by a part of a name", () => {
  const refused = [{ id: "AC-1", text: "To redo: `bun test src/cart/total.test.ts`" }];
  expect(told(readingOrder([file("src/cart/total.ts"), file("src/subtotal.ts"), file("src/total.tsx.bak")], { ...none, refused }))).toEqual([
    ["src/cart/total.ts", "refused"], ["src/subtotal.ts", "untested"], ["src/total.tsx.bak", "untested"],
  ]);
});

it("AC-N6-2: 10 read and 2 pushed give 2 first and 8 still read", () => {
  const files = Array.from({ length: 10 }, (_, i) => file(`src/f${i}.ts`, 10 - i));
  const viewed = Object.fromEntries(files.map(({ path }) => [path, "1"]));
  const pushed = files.map((f, i) => (i === 7 || i === 9 ? { ...f, signature: "2" } : f));
  const lines = readingOrder(pushed, { ...none, viewed });
  expect(told(lines).slice(0, 2)).toEqual([["src/f7.ts", "moved"], ["src/f9.ts", "moved"]]);
  expect(lines.filter(({ read }) => read)).toHaveLength(8);
});
