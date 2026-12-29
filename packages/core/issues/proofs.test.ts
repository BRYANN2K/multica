import { describe, expect, it } from "vitest";
import type { Attachment, TimelineEntry } from "../types";
import { DEFAULT_VERDICT_TABLE as TABLE } from "./criteria";
import { cardCriteria, countHeld, DEFAULT_PROOF_TABLE as PROOFS, isOlderCommit, readProofTable, readSpecCriteria, type Proof } from "./proofs";

const ids = (spec: string) => readSpecCriteria(spec, TABLE).map((c) => c.id);
const textOf = (spec: string, id: string) => readSpecCriteria(spec, TABLE).find((c) => c.id === id)?.text;

const file = (filename: string, id = filename): Attachment =>
  ({ id, filename, url: `/uploads/${id}`, markdown_url: `https://files.example.test/api/attachments/${id}/download`, content_type: "image/png" }) as Attachment;

let clock = 0;
const comment = (content: string, extra: Partial<TimelineEntry> = {}): TimelineEntry => ({
  type: "comment",
  id: `c${++clock}`,
  actor_type: "agent",
  actor_id: "builder",
  created_at: `2026-01-01T00:00:${String(clock).padStart(2, "0")}Z`,
  content,
  ...extra,
});

describe("the criteria of a spec", () => {
  it("reads a plain list, in its order", () => {
    expect(readSpecCriteria("- AC-2: The link opens.\n- AC-1 : The page is read only.", TABLE)).toEqual([
      { id: "AC-2", text: "The link opens." },
      { id: "AC-1", text: "The page is read only." },
    ]);
  });

  it("reads bold names, boxes, numbers of two parts and names with a lot", () => {
    const spec = "- [ ] **AC-1** The link opens\n- [x] **AC-2:** It closes\n- **124-24** : `Undo` keeps it\n- AC-N2-7: a button\n* AC-3a – not this\n";
    expect(ids(spec)).toEqual(["AC-1", "AC-2", "124-24", "AC-N2-7"]);
    expect(textOf(spec, "124-24")).toBe("Undo keeps it");
  });

  it("reads a table, and leaves a table of verdicts alone", () => {
    expect(ids("| AC | What |\n|---|---|\n| AC-1 | One |\n| AC-2 | Two |")).toEqual(["AC-1", "AC-2"]);
    expect(ids("| AC | Verdict |\n|---|---|\n| AC-1 | Held |")).toEqual([]);
  });

  it("keeps what is inside a criterion with it", () => {
    const spec = "- AC-1: The page shows\n  the names:\n  - the owner\n  - the date\n\n  And nothing else.\n- AC-2: Next\ncut by the editor.\n\nNot part of it.";
    expect(textOf(spec, "AC-1")).toBe("The page shows the names:\n- the owner\n- the date\nAnd nothing else.");
    expect(textOf(spec, "AC-2")).toBe("Next cut by the editor.");
  });

  it("invents nothing from cards, dates, code or prose", () => {
    const spec = "- **DIA-156** : a card\n**2026-01-02** : a day\n- 2026-01-02: a day\n```\nAC-9: in an example\n```\nAC-1 must hold first.\nSee AC-2.";
    expect(ids(spec)).toEqual([]);
  });

  it("keeps the first line about a criterion, not the one that says how to test it", () => {
    expect(readSpecCriteria("- AC-1: It opens.\n\n## Tests\n- AC-1: click. → It opens.\n  - twice", TABLE)).toEqual([{ id: "AC-1", text: "It opens." }]);
  });

  it("gives one sentence to the criteria it names together", () => {
    expect(readSpecCriteria("- AC-9 et AC-11 : each sheet is complete.", TABLE)).toEqual([
      { id: "AC-9", text: "each sheet is complete." },
      { id: "AC-11", text: "each sheet is complete." },
    ]);
  });

  it("takes the word of the tables from the settings", () => {
    expect(readSpecCriteria("- REQ-1: One\n- AC-1: Two", { ...TABLE, criterion: "REQ" }).map((c) => c.id)).toEqual(["REQ-1"]);
  });
});

describe("a proof table", () => {
  const read = (rows: string, files: Attachment[] = []) => readProofTable(`Commit \`abc1234\`\n\n| AC | Preuve | Pour refaire |\n|---|---|---|\n${rows}`, files, TABLE, PROOFS);

  it("puts each file on its criterion, by link or by name", () => {
    const [a, b, c] = [file("before.png", "f1"), file("after.png", "f2"), file("after.png.txt", "f3")];
    const rows = read(`| AC-1 | ![before](${a.markdown_url}) and after.png | open /share |\n| AC-2 | [out](${c.url}) 12 passed | \`bun test share_link\` |`, [a, b, c]);
    expect(rows).toBeInstanceOf(Map);
    const found = rows as Exclude<typeof rows, "unreadable" | null>;
    expect(found!.get("AC-1")).toEqual({ text: "", redo: "open /share", redoIsCommand: false, files: [a, b] });
    expect(found!.get("AC-2")).toEqual({ text: "out 12 passed", redo: "bun test share_link", redoIsCommand: true, files: [c] });
  });

  it("says a file once, by its picture and not by its name", () => {
    const files = [file("a.png", "f1"), file("log.txt", "f2")];
    const text = (cell: string) => (read(`| AC-1 | ${cell} | |`, files) as Map<string, { text: string }>).get("AC-1")!.text;
    expect(text("a.png, `log.txt`")).toBe("");
    expect(text("12 passed : log.txt")).toBe("12 passed");
    expect(text("The button turns grey (a.png), and says why")).toBe("The button turns grey and says why");
  });

  it("is not a table of verdicts, and says when it cannot be read", () => {
    expect(readProofTable("| AC | Verdict | Preuve |\n|---|---|---|\n| AC-1 | Tenu | x |", [], TABLE, PROOFS)).toBeNull();
    expect(read("| the first | x | y |")).toBe("unreadable");
    expect(read("| AC-1 | x | y |\n| AC-1 | z | y |")).toBe("unreadable");
  });

  it("does not count an empty cell as a proof", () => {
    expect([...(read("| AC-1 | | |\n| AC-2 | seen | |") as Map<string, unknown>).keys()]).toEqual(["AC-2"]);
  });
});

describe("the criteria of a card", () => {
  const spec = "- AC-1: One\n- AC-2: Two\n- AC-3: Three";
  const proof = (rows: string, head = "commit : `abc1234`") => comment(`${head}\n\n| AC | Preuve | Pour refaire |\n|---|---|---|\n${rows}`);
  const verdict = (rows: string) => comment(`| AC | Verdict |\n|---|---|\n${rows}`, { actor_id: "checker" });

  it("joins the sentence, the last proof and the last verdict", () => {
    const first = proof("| AC-1 | a | |\n| AC-2 | b | |");
    const second = proof("| AC-2 | better | |", "Refait. Commit `def5678`.");
    const check = verdict("| AC-1 | Tenu |\n| AC-2 | Pas tenu |\n| AC-3 | Pas prouvé |");
    const recheck = verdict("| AC-2 | Tenu |");
    const { rows, unread, provedAt } = cardCriteria(spec, [first, check, second, recheck], TABLE, PROOFS);
    expect(rows.map((r) => [r.id, r.proof?.text, r.proof?.commit, r.verdict?.value, r.verdict?.commentId])).toEqual([
      ["AC-1", "a", "abc1234", "held", check.id],
      ["AC-2", "better", "def5678", "held", recheck.id],
      ["AC-3", undefined, undefined, "not_proven", check.id],
    ]);
    expect(rows[0]!.verdict!.by).toBe("checker");
    expect(countHeld(rows)).toBe(2);
    expect(unread).toEqual([]);
    expect(provedAt).toBe(second.created_at);
  });

  it("points at a table it cannot read, until one takes its place", () => {
    const broken = proof("| first | a | |");
    expect(cardCriteria(spec, [broken], TABLE, PROOFS).unread).toEqual([{ commentId: broken.id, what: "proof" }]);
    expect(cardCriteria(spec, [broken, proof("| AC-1 | a | |")], TABLE, PROOFS).unread).toEqual([]);
    const check = verdict("| AC-1 | maybe |");
    expect(cardCriteria(spec, [check], TABLE, PROOFS)).toMatchObject({ unread: [{ commentId: check.id, what: "verdict" }], rows: [{ verdict: null }, {}, {}] });
  });

  it("names the criteria of a spec written on another card, without a sentence", () => {
    const { rows } = cardCriteria("See the other card.", [verdict("| AC-7 | Tenu |")], TABLE, PROOFS);
    expect(rows).toMatchObject([{ id: "AC-7", text: null, verdict: { value: "held" } }]);
  });

  it("does not take a member's table for a check, nor a criterion the spec does not have", () => {
    const { rows } = cardCriteria(spec, [comment("| AC | Verdict |\n|---|---|\n| AC-1 | Tenu |", { actor_type: "member" }), verdict("| AC-1 | Tenu |\n| AC-9 | Tenu |")], TABLE, PROOFS);
    expect(rows.map((r) => r.id)).toEqual(["AC-1", "AC-2", "AC-3"]);
  });
});

it("tells an older commit from the one on the branch, and says nothing when it cannot", () => {
  const at = (commit: string | null) => ({ commit }) as Proof;
  expect(isOlderCommit(at("abc1234"), ["abc1234def"])).toBe(false);
  expect(isOlderCommit(at("abc1234"), ["fff0000aaa"])).toBe(true);
  expect(isOlderCommit(at("abc1234"), ["fff0000aaa", "ABC1234def"])).toBe(false);
  expect(isOlderCommit(at(null), ["fff0000aaa"])).toBeNull();
  expect(isOlderCommit(at("abc1234"), [])).toBeNull();
});
