import { mockApiObj, mockIssue, renderIssueDetail, resetIssueDetailTestState } from "../../test/issue-detail-harness";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useWindowStore } from "@multica/core/window";

const whole = "Sign in is slow.\n\n## Acceptance\n\n- AC-1: the form opens\n- AC-2: it keeps the address\n";

const reading = () => document.querySelector('[data-slot="description-reading"]');
const editor = async () => {
  const fields = await screen.findAllByTestId("rich-text-editor");
  return fields.find((f) => (f as HTMLTextAreaElement).placeholder === "Add description...") as HTMLTextAreaElement;
};
const load = (description: string) => {
  mockApiObj.getIssue.mockResolvedValue({ ...mockIssue, description });
  renderIssueDetail();
};

describe("the task page: a description that states the criteria", () => {
  beforeEach(() => {
    resetIssueDetailTestState();
    useWindowStore.setState({ enabled: true });
    return () => useWindowStore.setState({ enabled: false });
  });

  it("reads without the block the Criteria section shows", async () => {
    load(whole);
    await waitFor(() => expect(reading()).not.toBeNull());
    expect(reading()).toHaveTextContent("Sign in is slow.");
    expect(reading()).not.toHaveTextContent("AC-1");
    expect(reading()).not.toHaveTextContent("Acceptance");
    expect(await editor()).not.toBeVisible();
  });

  it("edits the whole text, byte for byte", async () => {
    load(whole);
    fireEvent.click(await screen.findByRole("button", { name: "Edit description" }));
    const field = await editor();
    expect(field).toBeVisible();
    expect(field.value).toBe(whole);
    expect(reading()).toBeNull();
    expect(mockApiObj.updateIssue).not.toHaveBeenCalled();

    fireEvent.blur(field, { relatedTarget: null });
    await waitFor(() => expect(reading()).not.toBeNull());
    expect(field.value).toBe(whole);
    expect(mockApiObj.updateIssue).not.toHaveBeenCalled();
  });

  it("leaves mixed text whole", async () => {
    load("## Acceptance\n\n- AC-1: the form opens\n\nAsk before shipping.");
    const field = await editor();
    await screen.findByText("the form opens");
    expect(field).toBeVisible();
    expect(reading()).toBeNull();
  });

  it("keeps a way in when the description is only criteria", async () => {
    load("- AC-1: the form opens");
    const button = await screen.findByRole("button", { name: "Edit description" });
    expect(reading()).toHaveTextContent(/^Edit description$/);
    fireEvent.click(button);
    expect((await editor()).value).toBe("- AC-1: the form opens");
  });
});
