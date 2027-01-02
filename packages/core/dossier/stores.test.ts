// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../api/errors";
import { sectionConflict } from "./queries";
import { DossierVersionsSchema, IssueDossierSchema } from "./schema";
import { useDossierSectionStore } from "./section-store";
import { useStartDraftStore } from "./start-store";

beforeEach(() => {
  useStartDraftStore.setState({ drafts: {} });
  useDossierSectionStore.setState({ drafts: {}, seen: {} });
});

describe("what a person is starting", () => {
  const draft = (id = "w1") => useStartDraftStore.getState().drafts[id];
  const { edit, send, finish } = useStartDraftStore.getState();

  it("keeps one key for every try, and takes another once words follow a sending", () => {
    edit("w1", { text: "one" });
    edit("w1", { text: "one two" });
    const first = draft()!.requestKey;
    send("w1");
    expect(draft()!.requestKey).toBe(first);
    send("w1");
    expect(draft()!.requestKey).toBe(first);
    edit("w1", { text: "one two three" });
    expect(draft()!.requestKey).not.toBe(first);
    // The task of the first words exists now: what was typed since stays.
    finish("w1", first);
    expect(draft()!.text).toBe("one two three");
    finish("w1", draft()!.requestKey);
    expect(draft()).toBeUndefined();
  });

  it("is kept for each studio apart", () => {
    edit("w1", { text: "here" });
    edit("w2", { startKey: "p" });
    finish("w1", draft("w1")!.requestKey);
    expect(draft("w2")).toMatchObject({ startKey: "p", text: "" });
  });
});

describe("what a person writes in a section", () => {
  it("is kept until it is saved, without touching another section", () => {
    const { setDraft } = useDossierSectionStore.getState();
    const one = { text: "mine", base: "", version: "v1" };
    setDraft("i1", "a", one);
    setDraft("i1", "b", one);
    setDraft("i1", "a", null);
    expect(useDossierSectionStore.getState().drafts).toEqual({ i1: { b: one } });
    setDraft("i1", "b", null);
    expect(useDossierSectionStore.getState().drafts).toEqual({});
  });

  it("does not remember every dossier ever read", () => {
    for (let i = 0; i < 260; i++) useDossierSectionStore.getState().leave(`i${i}`, "2027-01-01T00:00:00Z");
    const seen = useDossierSectionStore.getState().seen;
    expect(Object.keys(seen)).toHaveLength(200);
    expect(seen.i259).toBeDefined();
  });
});

describe("answers this app cannot read", () => {
  it("reads a dossier with missing and unknown parts", () => {
    const read = IssueDossierSchema.parse({
      sections: [{ key: "a", kind: "hologram", content: null }, { key: "b", title: "B", content: "x", version: "v", updated_at: 3 }],
      areas: null,
    });
    expect(read.sections).toMatchObject([
      { key: "a", kind: "text", body: "", updated_by_id: null },
      { key: "b", body: "x", version: "v", updated_at: null },
    ]);
    expect(read).toMatchObject({ revision: 0, start_key: null, areas: [], preamble: "" });
    expect(DossierVersionsSchema.parse({ versions: "no" }).versions).toEqual([]);
  });

  it("takes only a whole refusal for a conflict", () => {
    const refusal = (status: number, body: unknown) => sectionConflict(new ApiError("x", status, "", body));
    expect(refusal(409, { code: "section_changed", content: "now", version: "v2" })).toMatchObject({ content: "now", version: "v2" });
    expect(refusal(409, { code: "duplicate" })).toBeNull();
    expect(refusal(500, { code: "section_changed", content: "now", version: "v2" })).toBeNull();
    expect(sectionConflict(new Error("offline"))).toBeNull();
  });
});
