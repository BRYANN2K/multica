// @vitest-environment node
import { describe, expect, it } from "vitest";
import { composeDossier, parseDossier } from "./format";
import { chooseOption, parseOptions, parseSources } from "./kinds";
import { dossierLeaving } from "./leaving";
import cases from "./objection-cases.json";
import { splitObjections } from "./objections";

const open = "> Objection 1 (open) **Ada**: no";

describe("objections to a section", () => {
  it.each(cases)("$name", ({ body, objections, rest }) => {
    expect(splitObjections(body)).toEqual({ objections, rest });
  });

  it("are never the reason of a choice, and stay when one is made", () => {
    const body = `### A\n\nx\n\n### B {.chosen}\n\n${open}\n\ny`;
    expect(parseOptions(body).options[1]).toMatchObject({ reason: "", body: `${open}\n\ny` });
    expect(parseOptions("### B {.chosen}\n\n> Objection to the other one was cost").options[0]!.reason).toBe("Objection to the other one was cost");
    expect(splitObjections(chooseOption(`${open}\n\n${body}`, 0, "ok")).objections).toHaveLength(2);
  });

  it("leave with the dossier while they are open, apart from its words", () => {
    const leaving = dossierLeaving(parseDossier(composeDossier("", [
      { key: "a", title: "提案", body: `${open}\n\nWords` },
      { key: "b", title: "B", kind: "criteria", body: `> Objection 1 (settled) **Ben**: x\n\n- AC-1: y` },
      { key: "c", title: "C", body: open },
    ])).sections);
    expect(leaving.contested).toEqual([{ section: "提案", by: "Ada", text: "no" }, { section: "C", by: "Ada", text: "no" }]);
    expect(leaving.texts).toEqual([{ key: "a", title: "提案", body: "Words" }]);
    expect(leaving).toMatchObject({ criteria: [{ number: "AC-1", text: "y" }], empty: ["C"] });
  });

  it("name what a source is only when the line says it, right after its link", () => {
    const type = (line: string) => parseSources(line)[0]!.type;
    expect(type("- [a](https://example.com) (doc) b")).toBe("doc");
    expect(type("- [a](https://example.com): what the (doc) says")).toBeNull();
    expect(type("- [a (doc)](https://example.com/doc)")).toBeNull();
    expect(parseSources("- [a](https://example.com) (memo) b")[0]).toMatchObject({ type: null, note: "(memo) b" });
  });
});
