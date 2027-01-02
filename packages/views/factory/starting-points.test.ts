// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryWorkflow, StartingPoint } from "@multica/core/types";
import enDossier from "../locales/en/dossier.json";
import frDossier from "../locales/fr/dossier.json";
import jaDossier from "../locales/ja/dossier.json";
import { changes, documentOf, draftOf, removeLane, writeOf } from "./draft";
import { addPoint, movePoint, patchPoint, startingProblem, toKey } from "./starting-points-draft";
import { STARTING_TEMPLATES, templatePoint } from "./starting-templates";

const points: StartingPoint[] = [{ key: "a", name: "Une", lane_key: "short" }, { key: "b", name: "二" }];

const workflow = {
  name: "Flux",
  description: "",
  steps: [
    { status_key: "todo", handler: { type: "none" as const }, instructions: "" },
    { status_key: "done", handler: { type: "none" as const }, instructions: "" },
    { status_key: "cancelled", handler: { type: "none" as const }, instructions: "" },
  ],
  lanes: [{ key: "short", name: "Court" }],
  starting_points: points,
} satisfies Partial<FactoryWorkflow>;

describe("starting points of a draft", () => {
  it("are saved, drafted and counted as a change", () => {
    const base = draftOf(workflow);
    expect(writeOf(base).starting_points?.map((p) => p.key)).toEqual(["a", "b"]);
    expect(documentOf(base).starting_points?.map((p) => p.key)).toEqual(["a", "b"]);
    const moved = movePoint(base, 0, 1);
    expect(moved.starting_points?.map((p) => p.key)).toEqual(["b", "a"]);
    expect(changes(base, moved)).toEqual([{ kind: "starting_points" }]);
  });

  it("are left alone on a workflow that never said them", () => {
    const old = draftOf({ ...workflow, starting_points: undefined });
    expect(writeOf(old)).not.toHaveProperty("starting_points");
    expect(changes(old, old)).toEqual([]);
  });

  it("lose a removed lane, take their own key and say what is missing", () => {
    const base = draftOf(workflow);
    expect(removeLane(base, "short").starting_points?.[0]?.lane_key).toBeUndefined();
    const twice = addPoint(base, { key: "a", name: "Encore", lane_key: "gone" });
    expect(twice.starting_points?.[2]).toMatchObject({ key: "a-2", lane_key: undefined });
    expect(startingProblem(twice.starting_points!)).toBeNull();
    expect(startingProblem(patchPoint(base, 1, { name: " " }).starting_points!)).toBe("b");
    expect(toKey("Hors sujet !")).toBe("hors-sujet-");
  });

  it.each([enDossier, frDossier, jaDossier])("offers templates in the reader's language", (locale) => {
    const words = (path: string) => path.split(".").reduce<any>((at, key) => at?.[key], locale.templates) as string;
    for (const template of STARTING_TEMPLATES) {
      const point = templatePoint(template.id, words);
      expect(point.name).toBeTruthy();
      for (const part of [...(point.sections ?? []), ...(point.fields ?? []), ...(point.audit?.areas ?? [])]) {
        expect(Object.values(part).every((value) => value !== undefined)).toBe(true);
      }
      expect(startingProblem([point])).toBeNull();
    }
  });
});
