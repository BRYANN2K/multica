import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { DEFAULT_FORK_SETTINGS } from "@shared/fork-settings";
import { englishT } from "../shared/english-t";
import { useForkSettings } from "../shared/settings-store";
import BrowserPage, { describeSites } from "./browser-page";
import RunningAppsPage from "./running-apps-page";
import TerminalsPage from "./terminals-page";
import TicketsPage from "./tickets-page";

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const none = { linear: null, linearError: null, github: null };
const kim = { ...none, linear: { id: "u1", name: "kim", teams: ["ABC"] } };
const kept = (inUse: boolean) => ({ name: "acme-app-12", label: "acme-app #12", bytes: 5_000_000, usedAt: 0, inUse });

const api = {
  settings: {
    set: vi.fn(async () => DEFAULT_FORK_SETTINGS),
    browserSites: vi.fn(async () => ["a.com", "b.com"]),
    clearBrowser: vi.fn(async () => {}),
  },
  tickets: { accounts: vi.fn(async () => none as typeof kim | typeof none), connectLinear: vi.fn() },
  runs: { kept: vi.fn(async () => [kept(false)]), remove: vi.fn(async () => {}) },
  getTerminalAppearance: vi.fn(async () => ({ fontSize: 15 })),
  listTerminalTargets: vi.fn(async () => [
    { id: "local", label: "Home folder", kind: "local", detail: "zsh" },
    { id: "custom:1", label: "Staging", kind: "custom", detail: "ssh staging" },
  ]),
  removeTerminalTarget: vi.fn(async () => {}),
};

const show = (page: ReactElement) =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>
    </I18nProvider>,
  );
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  useForkSettings.setState(DEFAULT_FORK_SETTINGS);
  window.desktopAPI = { forkWorkbench: api } as never;
  setApiInstance({
    listProjects: async () => ({ projects: [{ id: "p1", title: "Shop" }], total: 1 }),
    listProjectResources: async () => ({ resources: [], total: 0 }),
    listIssues: async () => ({ issues: [], total: 0 }),
  } as never);
});

it("connects Linear, saying why when it is refused", async () => {
  api.tickets.connectLinear.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: Linear refused the key"));
  show(<TicketsPage />);
  await press("Connect");
  fireEvent.change(screen.getByLabelText("Personal API key"), { target: { value: "bad" } });
  await press("Connect");
  expect((await screen.findByRole("alert")).textContent).toBe("Linear refused the key");
  api.tickets.connectLinear.mockResolvedValueOnce(kim);
  await press("Connect");
  expect(await screen.findByText("Connected as kim")).toBeTruthy();
  expect(screen.queryByLabelText("Personal API key")).toBeNull();
});

it("disconnects Linear once confirmed", async () => {
  api.tickets.accounts.mockResolvedValueOnce(kim);
  api.tickets.connectLinear.mockResolvedValueOnce(none);
  show(<TicketsPage />);
  await press("Disconnect");
  expect(api.tickets.connectLinear).not.toHaveBeenCalled();
  fireEvent.click((await screen.findAllByRole("button", { name: "Disconnect" })).at(-1)!);
  await waitFor(() => expect(api.tickets.connectLinear).toHaveBeenCalledWith(""));
  expect((await screen.findAllByText("Not connected")).length).toBe(2);
});

it("saves a choice, and puts it back when it cannot be saved", async () => {
  show(<BrowserPage />);
  const agents = screen.getByRole("switch", { name: "Let agents use the browser" });
  fireEvent.click(agents);
  expect(api.settings.set).toHaveBeenCalledWith({ agentBrowser: false });
  expect(agents.getAttribute("aria-checked")).toBe("false");
  api.settings.set.mockRejectedValueOnce(new Error("disk full"));
  fireEvent.click(agents);
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(agents.getAttribute("aria-checked")).toBe("false");
});

it("clears the browser once confirmed", async () => {
  show(<BrowserPage />);
  expect(await screen.findByText("a.com, b.com")).toBeTruthy();
  await press("Clear browsing data");
  await press("Clear");
  await waitFor(() => expect(api.settings.clearBrowser).toHaveBeenCalled());
  expect(describeSites(englishT, ["a", "b", "c", "d", "e", "f"])).toBe("a, b, c, d and 2 more");
});

it("lists saved commands only, and removes one", async () => {
  show(<TerminalsPage />);
  expect(await screen.findByText("ssh staging")).toBeTruthy();
  expect(screen.queryByText("Home folder")).toBeNull();
  expect(await screen.findByText("Ghostty (15)")).toBeTruthy();
  await press("Remove Staging");
  await press("Remove");
  await waitFor(() => expect(api.removeTerminalTarget).toHaveBeenCalledWith("custom:1"));
});

it("deletes the folder of an app that is not running", async () => {
  show(<RunningAppsPage />);
  await press("Delete acme-app #12");
  await press("Delete");
  await waitFor(() => expect(api.runs.remove).toHaveBeenCalledWith("acme-app-12"));
});

it("does not offer to delete an app that is running", async () => {
  api.runs.kept.mockResolvedValueOnce([kept(true)]);
  show(<RunningAppsPage />);
  expect((await screen.findByRole("button", { name: "Delete acme-app #12" })).hasAttribute("disabled")).toBe(true);
});

it("puts the tickets of a team in a project, or leaves them out", async () => {
  api.tickets.accounts.mockResolvedValue(kim);
  show(<TicketsPage />);
  const choice = await screen.findByRole("combobox", { name: "ABC" });
  expect(screen.getByText("Linear team · No project")).toBeTruthy();
  fireEvent.keyDown(choice, { key: "ArrowDown" });
  const shop = await screen.findByRole("option", { name: "Shop" });
  fireEvent.pointerDown(shop, { pointerType: "touch" });
  fireEvent.click(shop);
  await waitFor(() => expect(api.settings.set).toHaveBeenLastCalledWith({ ticketProjects: { "ws/linear:ABC": "p1" } }));
});
