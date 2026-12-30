import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "../types";
import { DEFAULT_VERDICT_TABLE as WORDS, readCriteria as read, readVerdictTable, readVerdictRows } from "./criteria";

const readCriteria = (timeline: TimelineEntry[]) => read(timeline, WORDS);
const at = (n: number) => `2030-01-01T10:${String(n).padStart(2, "0")}:00Z`;
const says = (n: number, content: string, actor_type = "agent") =>
  ({ type: "comment", id: `c${n}`, actor_type, actor_id: "x", created_at: at(n), content }) as TimelineEntry;
const table = (...rows: string[]) => ["**Check**", "", "| AC | Verdict | Preuve |", "|---|---|---|", ...rows, "", "Done."].join("\n");

const FULL = table("| **AC-1, AC-2** | Tenu | test |", "| `AC-3` | Pas tenu | shot |", "| AC-4 à AC-6 | Pas prouvé | none |");

describe("readCriteria", () => {
  it("AC-P1-8: reads the full table", () => {
    expect(readCriteria([says(1, FULL)])).toMatchObject({ commentId: "c1", result: { met: 2, total: 6 } });
  });

  it("AC-P1-8: corrects it with a later partial check", () => {
    const reading = readCriteria([says(1, FULL), says(2, table("| AC-3 | Tenu | shot |"))]);
    expect(reading).toMatchObject({ commentId: "c2", result: { met: 3, total: 6 } });
    expect(reading!.result!.verdicts.get("AC-4")).toBe("not_proven");
  });

  it("AC-P1-8: gives a link and no number when a row is not clear", () => {
    expect(readCriteria([says(1, table("| AC-1 | Tenu, sauf un cas | test |"))])).toEqual({ commentId: "c1", result: null });
    expect(readCriteria([says(1, FULL), says(2, table("| the rest | Tenu | test |"))])).toEqual({ commentId: "c2", result: null });
  });

  it("does not take a partial check for the full one after an unclear table", () => {
    const unclear = table("| AC-1 | maybe | test |");
    expect(readCriteria([says(1, FULL), says(2, unclear), says(3, table("| AC-1 | Tenu | t |"))])!.result).toBeNull();
    expect(readCriteria([says(1, FULL), says(2, unclear), says(3, FULL)])!.result).toMatchObject({ total: 6 });
  });

  it("ignores free text, other tables and people", () => {
    expect(readCriteria([says(1, "All good, 10 of 10")])).toBeNull();
    expect(readVerdictTable("| AC | Verdict of X | Missing |\n|---|---|---|\n| AC-1 | Tenu | x |", WORDS)).toBeNull();
    expect(readCriteria([says(1, FULL, "member")])).toBeNull();
  });

  it("reads the titles and words the workspace chose, in any column", () => {
    const words = { criterion: "Critère", verdict: "État", held: "OK, Bon", notHeld: "KO", notProven: "?" };
    const content = "| Preuve | Critère | État |\n|---|---|---|\n| test | R-1 | ok |\n| shot | R-2 | KO |\n| none | R-3 | ? |";
    expect(read([says(1, content)], words)!.result).toMatchObject({ met: 1, total: 3 });
    expect(readCriteria([says(1, content)])).toBeNull();
  });
});

describe("readVerdictRows", () => {
  it("counts verdicts whatever the rows are called, with or without pipes at the ends", () => {
    const words = WORDS;
    expect(readVerdictRows("| AC | Verdict |\n|---|---|\n| Lot 1 (1.1 to 1.4) | **Held** |\n| 8 | Not held, round 1/3 |\n| x | Later |", words)).toEqual(["held", "not_held"]);
    expect(readVerdictRows("Two tables.\n\nAC | Verdict\n---|---\nA | Held\n\nAC | Verdict\n---|---\nB | Not proven", words)).toEqual(["held", "not_proven"]);
    expect(readVerdictRows("Held | Not held, as text", words)).toEqual([]);
  });

  it("reads a table without pipes at the ends, criterion by criterion", () => {
    expect(readVerdictTable("AC | Verdict\n---|---\nAC-1 | Held", WORDS)).toEqual(new Map([["AC-1", "held"]]));
  });
});
