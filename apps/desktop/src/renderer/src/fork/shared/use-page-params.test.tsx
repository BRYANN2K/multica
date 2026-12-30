import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { DesktopNavigationProvider } from "@/platform/navigation";
import { __resetTabCoordinatorForTests, getAppRouter, initTabCoordinator } from "@/platform/tab-coordinator";
import { getActiveTab, useTabStore } from "@/stores/tab-store";
import { usePageParams } from "./use-page-params";

let setLater: (next: Record<string, string | undefined>) => void = () => {};

function Page() {
  const [params, setParams] = usePageParams();
  setLater = setParams;
  return (
    <button type="button" onClick={() => setParams({ ...Object.fromEntries(params), view: "all" })}>
      {params.toString() || "none"}
    </button>
  );
}

// The real tabs and the real coordinator: they are what undoes a change made
// on the router alone.
vi.mock("@/routes", () => ({
  createAppRouter: () => createMemoryRouter([{ path: "/acme/tracker", element: <Page /> }, { path: "*", element: null }]),
}));

const url = () => getActiveTab(useTabStore.getState())?.url;

beforeEach(() => {
  Object.defineProperty(window, "desktopAPI", {
    configurable: true,
    value: { runtimeConfig: { ok: true, config: { appUrl: "https://app.example" } } },
  });
  __resetTabCoordinatorForTests();
  useTabStore.getState().reset();
  useTabStore.getState().switchWorkspace("acme");
  initTabCoordinator();
  useTabStore.getState().openTab("/acme/tracker?project=p1", "", { activate: true });
  render(
    <DesktopNavigationProvider>
      <RouterProvider router={getAppRouter()} />
    </DesktopNavigationProvider>,
  );
});

it("changes the page and the address of its tab", async () => {
  fireEvent.click(await screen.findByRole("button", { name: "project=p1" }));
  expect(await screen.findByRole("button", { name: "project=p1&view=all" })).toBeTruthy();
  expect(url()).toBe("/acme/tracker?project=p1&view=all");
});

it("drops what is empty", async () => {
  await screen.findByRole("button", { name: "project=p1" });
  act(() => setLater({ project: undefined }));
  expect(await screen.findByRole("button", { name: "none" })).toBeTruthy();
  expect(url()).toBe("/acme/tracker");
});

it("leaves the address of another tab alone", async () => {
  await screen.findByRole("button", { name: "project=p1" });
  act(() => {
    useTabStore.getState().openTab("/acme/agents", "", { activate: true });
  });
  act(() => setLater({ view: "all" }));
  expect(url()).toBe("/acme/agents");
});
