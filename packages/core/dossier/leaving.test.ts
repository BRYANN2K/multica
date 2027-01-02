// @vitest-environment node
import { describe, expect, it } from "vitest";
import { composeDossier, parseDossier } from "./format";
import { dossierContract, dossierLeaving } from "./leaving";

const sectionsOf = (...sections: { key: string; title: string; kind?: string; body?: string }[]) =>
  parseDossier(composeDossier("", sections)).sections;

describe("what leaves with a dossier", () => {
  it("is read by the kind of a section, never by its name", () => {
    const leaving = dossierLeaving(
      sectionsOf(
        { key: "k1", title: "合格の条件", kind: "criteria", body: "| AC | 条件 |\n| --- | --- |\n| AC-7 | 動く |" },
        { key: "k2", title: "Wege", kind: "options", body: "### A\n\nx\n\n### B {.chosen}\n\n> kürzer\n\ny" },
        { key: "k3", title: "Autres pistes", kind: "options", body: "### C\n\n### D" },
        { key: "k4", title: "Non vérifié", kind: "unchecked", body: "- hors ligne" },
        { key: "k5", title: "Appétit", body: "Deux jours" },
        { key: "k6", title: "Liens", kind: "sources", body: "- [a](https://example.com/a)\n- [b](javascript:alert(1))" },
        { key: "k7", title: "Vide" },
      ),
    );
    expect(leaving).toMatchObject({
      criteria: [{ number: "AC-7", text: "動く" }],
      decided: [{ section: "Wege", choice: "B", reason: "kürzer" }],
      open: ["Autres pistes"],
      unchecked: ["hors ligne"],
      links: [{ label: "a", url: "https://example.com/a" }],
      empty: ["Vide"],
    });
    expect(leaving.texts.map((t) => t.key)).toEqual(["k5"]);
    expect(dossierContract(leaving, [{ key: "k5" }, { key: "unknown" }])).toEqual({
      criteria: [{ number: "AC-7", text: "動く" }],
      decided: ["Wege: B (kürzer)"],
      links: [{ label: "a", url: "https://example.com/a" }],
      not_checked: ["hors ligne"],
      fields: { k5: "Deux jours" },
    });
  });

  it("leaves the criteria out when there are none, so the received ones go on", () => {
    expect(dossierContract(dossierLeaving([]))).toEqual({ decided: [], links: [], not_checked: [] });
  });

  it("stays inside what the server takes", () => {
    const rows = Array.from({ length: 130 }, (_, i) => `| AC-${i} | ${"x".repeat(1500)} |`).join("\n");
    const contract = dossierContract(
      dossierLeaving(
        sectionsOf(
          { key: "c", title: "C", kind: "criteria", body: `| AC | C |\n| --- | --- |\n${rows}` },
          { key: "u", title: "U", kind: "unchecked", body: Array.from({ length: 70 }, () => `- ${"y".repeat(2500)}`).join("\n") },
        ),
      ),
    );
    expect(contract.criteria).toHaveLength(100);
    expect(Math.max(...contract.criteria!.map((c) => c.text.length))).toBe(1000);
    expect(contract.not_checked).toHaveLength(50);
    expect(contract.not_checked![0]).toHaveLength(2000);
  });
});
