import { describe, expect, it } from "vitest";
import type { CriterionState } from "../issues/proofs";
import {
  addPromises,
  checksOf,
  daysSince,
  isRegisterOf,
  keepPromises,
  newRegister,
  notePromise,
  promiseKey,
  promisesOf,
  readRegister,
  replacedBy,
  standingOf,
  type KeptPromise,
  type PromiseCode,
} from "./promises";

const WORDS = { intro: "Kept.", columns: ["Promise", "Card", "Code", "Command", "Since", "Note"] as const };
const EMPTY = newRegister({ id: "p-1", title: "Shop [new]" }, WORDS);
const CODE: PromiseCode = { repo: "acme/shop", number: 12, url: "https://github.com/acme/shop/pull/12", branch: "next", commit: "a".repeat(40) };

const row = (id: string, over: Partial<CriterionState> = {}, redo = "", isCommand = true): CriterionState => ({
  id,
  text: `The ${id} page opens`,
  verdict: { value: "held", commentId: "c", by: "a" },
  proof: { commentId: "c", at: "", by: "a", text: "", redo, redoIsCommand: isCommand && redo !== "", commit: null, files: [] },
  ...over,
});
const card = { id: "i-1", identifier: "EX-1" };
const promise = (id: string, over: Partial<KeptPromise> = {}): KeptPromise => ({ ...promisesOf(card, [row(id)], CODE, "2026-12-01")[0]!, ...over });

describe("the register", () => {
  it("reads back what it wrote", () => {
    const kept = [
      promise("AC-1", { command: "bun test a | tail -1", sentence: "a | b" }),
      promise("AC-2", { code: null, note: { kind: "seen", on: "2026-12-09" } }),
    ];
    const text = addPromises(EMPTY, kept);
    expect(readRegister(text)).toEqual({ promises: kept, unread: 0 });
    expect(isRegisterOf(text, "p-1")).toBe(true);
    expect(isRegisterOf(text, "p-2")).toBe(false);
  });

  it("adds a card once, however often it is finished", () => {
    const once = keepPromises(EMPTY, [promise("AC-1"), promise("AC-2")], "Replaces");
    expect(keepPromises(once, [promise("AC-1"), promise("AC-2")], "Replaces")).toBe(once);
    expect(readRegister(once)!.promises).toHaveLength(2);
  });

  it("keeps what people wrote around the table, and the rows it cannot read", () => {
    const text = `${addPromises(EMPTY, [promise("AC-1")])}\nMy own words.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n`;
    const edited = text.replace("| **AC-1**", "| by hand | x | | | | |\n| **AC-1**");
    const next = addPromises(edited, [promise("AC-2")]);
    expect(readRegister(next)).toMatchObject({ unread: 1, promises: [{ id: "AC-1" }, { id: "AC-2" }] });
    expect(next).toContain("| by hand | x | | | | |");
    expect(next).toContain("My own words.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  it("counts once a promise two computers added", () => {
    const text = addPromises(EMPTY, [promise("AC-1")]);
    const line = text.split("\n").find((l) => l.includes("AC-1"))!;
    expect(readRegister(text.replace(line, `${line}\n${line}`))!.promises).toHaveLength(1);
  });

  it("takes only held criteria with a sentence", () => {
    const rows = [
      row("AC-1"),
      row("AC-2", { verdict: { value: "not_held", commentId: "c", by: "a" } }),
      row("AC-3", { verdict: null }),
      row("AC-4", { text: null }),
    ];
    expect(promisesOf(card, rows, CODE, "2026-12-01").map((p) => p.id)).toEqual(["AC-1"]);
  });

  it("keeps a command only when it is one and its code is known", () => {
    const rows = [row("AC-1", {}, "bun test a"), row("AC-2", {}, "open the page", false)];
    expect(promisesOf(card, rows, CODE, "2026-12-01").map((p) => p.command)).toEqual(["bun test a", null]);
    expect(promisesOf(card, rows, null, "2026-12-01").map((p) => p.command)).toEqual([null, null]);
  });
});

describe("a promise that goes away", () => {
  it("is replaced only by a criterion that names it", () => {
    expect(replacedBy("Remplace DIA-12 AC-3. La page…", "Remplace, Replaces")).toEqual([{ card: "DIA-12", id: "AC-3" }]);
    expect(replacedBy("replaces: EX-1 AC-N2-3, and more", "Remplace, Replaces")).toEqual([{ card: "EX-1", id: "AC-N2-3" }]);
    expect(replacedBy("Like DIA-12 AC-3", "Remplace, Replaces")).toEqual([]);
    expect(replacedBy("Replaces DIA-12 AC-3", "")).toEqual([]);

    const before = addPromises(EMPTY, [promise("AC-1"), promise("AC-2")]);
    const newer = promise("AC-9", { issueId: "i-2", card: "EX-2", sentence: "Replaces EX-1 AC-1: it opens faster" });
    const { promises } = readRegister(keepPromises(before, [newer], "Replaces"))!;
    expect(promises.map((p) => p.note)).toEqual([{ kind: "replaced", by: "EX-2 AC-9" }, { kind: "none" }, { kind: "none" }]);
  });

  it("is no longer tried", () => {
    const one = promise("AC-1", { command: "x" });
    const text = notePromise(addPromises(EMPTY, [one, promise("AC-2", { command: "y" })]), promiseKey(one), { kind: "withdrawn", on: "2026-12-30" });
    expect(checksOf(readRegister(text)!.promises).map((c) => c.command)).toEqual(["y"]);
  });
});

describe("where a promise stands", () => {
  const result = { key: "i-1:AC-1", command: "x", verdict: "held" as const, sha: "", at: 0, good: null, culprit: null, output: "" };
  it("is never held by a machine when a person has to look", () => {
    expect(standingOf(promise("AC-1"), new Map([["i-1:AC-1", result]]))).toBe("look");
  });
  it("forgets the result of another command", () => {
    expect(standingOf(promise("AC-1", { command: "x" }), new Map([["i-1:AC-1", result]]))).toBe("held");
    expect(standingOf(promise("AC-1", { command: "z" }), new Map([["i-1:AC-1", result]]))).toBe("waiting");
  });
  it("counts whole days", () => {
    expect(daysSince("2026-12-28", new Date(2026, 11, 30, 23, 59).getTime())).toBe(2);
    expect(daysSince("2026-12-30", new Date(2026, 11, 30, 0, 1).getTime())).toBe(0);
  });
});
