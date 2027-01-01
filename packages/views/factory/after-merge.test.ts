// @vitest-environment node
import { describe, expect, it } from "vitest";
import { afterMergeSteps, blankStep, changes, documentOf, draftOf, emptyDraft, pointsAtNew, removeStep, replaceStatus, writeOf, type Draft } from "./draft";
import { actorOf, statusOf, WORDS } from "./fixtures";
import { buildModel } from "./model";

const person = { type: "member" as const, id: "m1" };
const agent = { type: "agent" as const, id: "a1" };
const draft = (rest: Partial<Draft> = {}): Draft => ({
  ...emptyDraft("Delivery"),
  steps: [
    blankStep("todo"),
    blankStep("build", { handler: agent }),
    blankStep("review", { handler: person, next_status_key: "learn" }),
    blankStep("online", { handler: agent }),
    blankStep("learn", { handler: agent, next_status_key: "done" }),
    blankStep("blocked"),
    blankStep("done"),
    blankStep("cancelled"),
  ],
  merged_status_key: "learn",
  released_status_key: "online",
  ...rest,
});

describe("where a merge leads", () => {
  it("is saved, drafted and read back", () => {
    for (const sent of [writeOf(draft()), documentOf(draft())]) {
      expect(sent).toMatchObject({ merged_status_key: "learn", released_status_key: "online" });
    }
    expect(writeOf(draft({ merged_status_key: undefined }))).toMatchObject({ merged_status_key: "" });
    expect(draftOf(draft())).toMatchObject({ merged_status_key: "learn", released_status_key: "online" });
  });

  it("offers every step of the path and the finished one", () => {
    expect(afterMergeSteps(draft())).toEqual(["build", "review", "online", "learn", "done"]);
  });

  it("follows a step that is switched or removed", () => {
    expect(replaceStatus(draft(), "learn", "retro").merged_status_key).toBe("retro");
    expect(removeStep(draft(), "online")).toMatchObject({ merged_status_key: "learn", released_status_key: undefined });
  });

  it("counts as one change", () => {
    expect(changes(draft(), draft({ merged_status_key: "done" }))).toEqual([{ kind: "after_merge" }]);
    expect(changes(draft({ released_status_key: undefined }), draft({ released_status_key: "" }))).toEqual([]);
  });

  it("goes through a saved draft when its status does not exist yet", () => {
    expect(pointsAtNew(draft())).toBe(false);
    expect(pointsAtNew(draft({ released_status_key: "new:1" }))).toBe(true);
  });

  it("keeps where a person's step leads", () => {
    expect(writeOf(draft()).steps?.find((s) => "status_key" in s && s.status_key === "review")).toMatchObject({ next_status_key: "learn" });
  });

  it("draws the way to the release step from where the merge happens", () => {
    const edges = (d: Draft) => buildModel(d, statusOf(), actorOf(), WORDS).edges.filter((e) => e.label === WORDS.published);
    expect(edges(draft())).toEqual([{ from: "review", to: "online", kind: "route", label: WORDS.published }]);
    expect(edges(draft({ released_status_key: undefined }))).toEqual([]);
    expect(edges(draft({ released_status_key: "gone" }))).toEqual([]);
  });
});
