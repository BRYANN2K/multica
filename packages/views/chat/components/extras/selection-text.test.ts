// @vitest-environment node
import { describe, expect, it } from "vitest";
import { issueDraftFrom, quoteBlock } from "./selection-text";

describe("selection text", () => {
  it("quotes every line", () => {
    expect(quoteBlock(" one\n\ntwo \n")).toBe("> one\n>\n> two\n\n");
  });

  it("names a task from the first line and links back", () => {
    const draft = issueDraftFrom(`${"a".repeat(100)}\nmore`, "[Chat](/acme/chat?session=s)");
    expect(draft.initial_title).toHaveLength(80);
    expect(draft.initial_description.endsWith("> more\n\n[Chat](/acme/chat?session=s)")).toBe(true);
  });
});
