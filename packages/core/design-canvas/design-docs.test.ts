// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { GitHubDiffFile, ProjectResource } from "../types";
import {
  designFileHasError,
  designFileOf,
  designHandoff,
  designSystemUse,
  fileChange,
  githubFileUrl,
  proposedRules,
  studioAfter,
} from "./index";

const repo = (url: string, position: number, design_file?: string) =>
  ({ id: url, resource_type: "github_repo", position, resource_ref: { url, design_file } }) as unknown as ProjectResource;

describe("the design file of a project", () => {
  it("is a path of a linked repository, with a plain default", () => {
    expect(designFileOf([])).toBeNull();
    expect(designFileOf([{ ...repo("x", 0), resource_type: "design_canvas" }])).toBeNull();
    expect(designFileOf([repo("https://github.com/example/shop", 0)])?.path).toBe("DESIGN.md");
    const two = [repo("https://github.com/example/api", 0), repo("git@github.com:Example/Shop.git", 1, "docs/regeln.md")];
    expect(designFileOf(two)?.path).toBe("docs/regeln.md");
    expect(designFileOf(two, { repo_owner: "example", repo_name: "shop" })?.path).toBe("docs/regeln.md");
    expect(designFileOf(two, { repo_owner: "example", repo_name: "api" })?.path).toBe("DESIGN.md");
  });

  it("never leaves the repository", () => {
    for (const bad of ["/etc/x", "../x", "a/../b", "a//b", "docs/", "./x", "a\\b", "a\u0000b", "é".repeat(200)])
      expect(designFileHasError(bad), bad).toBe(true);
    for (const good of ["", " DESIGN.md ", "docs/Règles UI.md", "設計.md"]) expect(designFileHasError(good), good).toBe(false);
  });

  it("links to the file only where it knows how", () => {
    expect(githubFileUrl("git@github.com:example/shop.git", "docs/a b.md", "feat/x")).toBe(
      "https://github.com/example/shop/blob/feat/x/docs/a%20b.md",
    );
    expect(githubFileUrl("https://git.example.com/example/shop", "DESIGN.md")).toBeNull();
    expect(githubFileUrl("https://github.com.evil.example/example/shop", "DESIGN.md")).toBeNull();
  });

  it("says what a pull request does to it", () => {
    const file = (filename: string, status: string, previous_filename?: string) =>
      ({ filename, status, previous_filename }) as GitHubDiffFile;
    expect(fileChange([file("a.ts", "modified")], "DESIGN.md").change).toBe("unchanged");
    expect(fileChange([file("DESIGN.md", "added")], "DESIGN.md").change).toBe("added");
    expect(fileChange([file("DESIGN.md", "modified")], "DESIGN.md").change).toBe("changed");
    expect(fileChange([file("docs/d.md", "renamed", "DESIGN.md")], "DESIGN.md").change).toBe("removed");
  });
});

describe("proposed rules", () => {
  it("are the lines the patch adds, as written, without titles", () => {
    expect(
      proposedRules(
        [
          "@@ -1,4 +1,9 @@ ## Fotos",
          " ## Fotos",
          "-- Ein Foto ist klein.",
          "+- **Ein Foto** nimmt die ganze Spalte ein,",
          "+  und wird mit einem Klick größer.",
          "+",
          "+### Neu",
          "+2) Ein unlesbares Zeichen wird\u200b gemeldet.",
          "+",
          "+| Farbe | `--ink` |",
          "+| --- | --- |",
          "+Ein Absatz.",
          "\\ No newline at end of file",
        ].join("\n"),
      ),
    ).toEqual([
      "Ein Foto nimmt die ganze Spalte ein, und wird mit einem Klick größer.",
      "Ein unlesbares Zeichen wird gemeldet.",
      "Farbe | --ink",
      "Ein Absatz.",
    ]);
    expect(proposedRules("@@ -1 +0,0 @@\n-- gone")).toEqual([]);
    expect(proposedRules(undefined)).toEqual([]);
  });
});

describe("what the following studio receives", () => {
  const words = { notApproved: (s: string) => `?${s}`, missing: (s: string, state: string) => `${s}!${state}` };
  it("carries only signed-off screens and says what is left", () => {
    const contract = designHandoff({
      screens: [
        { name: "A", url: "https://canvas.example.com/c/x?frame=a", category: "approved", missing: ["Leer"] },
        { name: "B", url: "https://canvas.example.com/c/x?frame=b", category: "review", missing: [] },
      ],
      criteria: [
        { id: "AC-1", text: "One", proof: null, verdict: { value: "held", commentId: "", by: "" } },
        { id: "AC-2", text: null, proof: null, verdict: null },
      ],
      choices: "- Short title\n\n2. No icon",
      words,
    });
    expect(contract).toEqual({
      schema_version: 1,
      criteria: [
        { number: "AC-1", text: "One", result: "pass" },
        { number: "AC-2", text: "", result: "unknown" },
      ],
      decided: ["Short title", "No icon"],
      links: [{ label: "A", url: "https://canvas.example.com/c/x?frame=a" }],
      not_checked: ["A!Leer", "?B"],
    });
  });

  it("finds the studio that follows by its workflow, in any pipeline", () => {
    const studios = ["w1", "w2", "w3"].map((workflow_id) => ({ workflow_id }));
    expect(studioAfter(studios, "w2")?.workflow_id).toBe("w3");
    expect(studioAfter(studios, "w3")).toBeNull();
    expect(studioAfter(studios, "elsewhere")).toBeNull();
    expect(studioAfter([{ workflow_id: "w1" }], "w1")).toBeNull();
    expect(studioAfter(undefined, "w1")).toBeNull();
    expect(studioAfter(studios, null)).toBeNull();
  });

  it("sorts components by what happened to them since the task began", () => {
    const c = (id: string, createdAt: number, updatedAt: number) => ({ id, createdAt, updatedAt });
    const use = designSystemUse(
      [{ componentIds: ["a", "b"] }, { componentIds: ["c", "b"] }, {}],
      [c("a", 1, 1), c("b", 1, 50), c("c", 20, 20), c("unused", 30, 30)],
      [{ updatedAt: 3 }, { updatedAt: 40 }],
      10,
    );
    expect([use.reused, use.changed, use.added].map((l) => l.map((x) => x.id))).toEqual([["a"], ["b"], ["c"]]);
    expect(use.changedTokens).toEqual([{ updatedAt: 40 }]);
  });
});
