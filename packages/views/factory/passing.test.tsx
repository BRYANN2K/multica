// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { blankStep, changes, documentOf, draftOf, emptyDraft, handedSteps, pointsAtNew, removeStep, replaceStatus, writeOf, type Draft } from "./draft";
import { MAX_CONTRACT_FIELDS, PassingFields } from "./passing-fields";

const draft = (rest: Partial<Draft> = {}): Draft => ({
  ...emptyDraft("Ateliers"),
  steps: ["backlog", "todo", "build", "handed", "blocked", "done", "cancelled"].map((key) => blankStep(key)),
  handed_status_key: "handed",
  contract_fields: [{ key: "promise", name: "約束" }],
  ...rest,
});
const unsaid = { handed_status_key: undefined, contract_fields: undefined };

afterEach(cleanup);

describe("what passing a task does, in a draft", () => {
  it("is saved, drafted and read back", () => {
    for (const sent of [writeOf(draft()), documentOf(draft()), draftOf(draft())]) {
      expect(sent).toMatchObject({ handed_status_key: "handed", contract_fields: [{ key: "promise", name: "約束" }] });
    }
    expect(writeOf(draft({ handed_status_key: "", contract_fields: [] }))).toMatchObject({ handed_status_key: "", contract_fields: [] });
  });

  it("is left alone by a draft that does not say it, and shown as published", () => {
    for (const sent of [writeOf(draft(unsaid)), documentOf(draft(unsaid))]) {
      expect(sent).not.toHaveProperty("handed_status_key");
      expect(sent).not.toHaveProperty("contract_fields");
    }
    expect(changes(draft(), draft(unsaid))).toEqual([]);
    expect(draftOf(draft(unsaid), draft())).toMatchObject({ handed_status_key: "handed", contract_fields: [{ key: "promise" }] });
  });

  it("offers the statuses the server takes and follows a step switched or removed", () => {
    expect(handedSteps(draft())).toEqual(["build", "handed", "done", "cancelled"]);
    expect(replaceStatus(draft(), "handed", "sent").handed_status_key).toBe("sent");
    expect(writeOf(removeStep(draft(), "handed"))).toMatchObject({ handed_status_key: "" });
    expect(pointsAtNew(draft({ handed_status_key: "new:1" }))).toBe(true);
  });

  it("counts as one change", () => {
    expect(changes(draft(), draft({ handed_status_key: "", contract_fields: [] }))).toEqual([{ kind: "passing" }]);
    expect(changes(draft(unsaid), draft({ handed_status_key: "", contract_fields: [] }))).toEqual([]);
  });
});

describe("its fields", () => {
  let now: Draft;
  function Host({ start, canEdit = true }: { start: Draft; canEdit?: boolean }) {
    const [value, set] = useState(start);
    now = value;
    return <PassingFields draft={value} edit={(next) => set(next)} canEdit={canEdit} nameOf={(key) => key} />;
  }

  it("adds, names, keys and removes a field", () => {
    renderWithI18n(<Host start={draft(unsaid)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a field" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a field" }));
    expect(now.contract_fields?.map((f) => f.key)).toEqual(["field", "field-2"]);
    fireEvent.change(screen.getAllByLabelText("Name of the field")[0]!, { target: { value: "Éprouvé avec" } });
    fireEvent.change(screen.getAllByLabelText("Key for agents and the CLI")[0]!, { target: { value: "Éprouvé avec" } });
    expect(now.contract_fields?.[0]).toEqual({ key: "eprouve-avec", name: "Éprouvé avec" });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Éprouvé avec" }));
    expect(now.contract_fields?.map((f) => f.key)).toEqual(["field-2"]);
  });

  it.each([
    [[{ key: "a", name: " " }]],
    [[{ key: "", name: "A" }]],
    [[{ key: "a", name: "A" }, { key: "a", name: "B" }]],
  ])("says what the server would refuse: %j", (contract_fields) => {
    renderWithI18n(<Host start={draft({ contract_fields })} />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("stops at the most the server takes, and only shows to a reader", () => {
    const many = Array.from({ length: MAX_CONTRACT_FIELDS }, (_, i) => ({ key: `f${i}`, name: `F${i}` }));
    renderWithI18n(<Host start={draft({ contract_fields: many })} />);
    expect(screen.queryByRole("button", { name: "Add a field" })).toBeNull();
    cleanup();
    renderWithI18n(<Host start={draft()} canEdit={false} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect((screen.getByLabelText("Name of the field") as HTMLInputElement).readOnly).toBe(true);
  });
});
