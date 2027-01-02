import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { useStudioPage } from "../studio/store";
import { BesideButton, ToolTab } from "./beside-button";

const putBeside = vi.hoisted(() => vi.fn());
vi.mock("./frame", () => ({ putBeside, closeBeside: vi.fn(), useFramed: () => true }));
vi.mock("@/stores/tab-store", () => ({ useActiveGroup: () => ({ activeTabId: "page-tab" }) }));

const show = (tool: string | null) =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <ToolTab.Provider value={tool}>
        <BesideButton />
      </ToolTab.Provider>
    </I18nProvider>,
  );

beforeEach(() => {
  putBeside.mockClear();
  useStudioPage.setState({ shown: "browser" });
});

it("moves the tool it heads, and gives the viewer back to the step", () => {
  show("tool-tab");
  fireEvent.click(screen.getByRole("button"));
  expect(putBeside).toHaveBeenCalledWith("tool-tab");
  expect(useStudioPage.getState().shown).toBe("view");
});

it("moves the page in front anywhere else, and leaves the viewer alone", () => {
  show(null);
  fireEvent.click(screen.getByRole("button"));
  expect(putBeside).toHaveBeenCalledWith("page-tab");
  expect(useStudioPage.getState().shown).toBe("browser");
});
