import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { BlockGrid } from "./block-grid";

function Reading() {
  useQuery({ queryKey: ["pending"], queryFn: () => new Promise<never>(() => {}) });
  return null;
}

const grid = (children?: React.ReactNode) =>
  renderWithI18n(
    <QueryClientProvider client={new QueryClient()}>
      {children}
      <BlockGrid blocks={[]} onChange={() => {}} />
    </QueryClientProvider>,
  );

it("holds the place of the blocks while something is still being read", async () => {
  grid(<Reading />);
  expect(await screen.findByTestId("panel-blocks-loading")).toBeInTheDocument();
});

it("says there is nothing once nothing is being read", () => {
  grid();
  expect(screen.queryByTestId("panel-blocks-loading")).toBeNull();
});
