import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Command } from "cmdk";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { layOut, mountPage } from "../test/window-pages";
import { pagesData, pagesDecisions } from "../window/pages-fixture";
import { ForYouGroup } from "./for-you";
import { PaletteContext } from "./palette-context";

const LONG = { timeout: 20_000 };
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => {
  layOut();
  HTMLElement.prototype.scrollIntoView ??= () => {};
});
afterEach(cleanup);

const navigate = vi.fn();
const mount = (state?: ReturnType<typeof pagesDecisions>) =>
  mountPage(
    <PaletteContext.Provider value={{ close: vi.fn(), push: vi.fn(), navigate, openHostDialog: vi.fn() }}>
      <Command shouldFilter={false}>
        <Command.List>
          <ForYouGroup />
        </Command.List>
      </Command>
    </PaletteContext.Provider>,
    { state },
  );
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-type="for-you"]')];

it("shows the first of what waits, counts the rest, and opens the one picked", async () => {
  mount(pagesDecisions(pagesData()));
  await waitFor(() => expect(rows()).toHaveLength(5), LONG);
  await waitFor(() => expect(screen.getByText("For you").parentElement).toHaveTextContent("10"), LONG);
  for (const row of rows()) expect(row.textContent).not.toBe("");
  const first = rows().find((row) => row.dataset.prefetchIssueIdentifier)!;
  fireEvent.click(first);
  expect(navigate).toHaveBeenCalledWith(expect.stringContaining(`/issues/${first.dataset.prefetchIssueIdentifier}`));
});
