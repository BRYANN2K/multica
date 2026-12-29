import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { ForkRun } from "@shared/fork-runs";
import { useIssueRuns } from "./issue-runs";

const HEAD = "b".repeat(40);
const openLink = vi.hoisted(() => vi.fn());
vi.mock("../shared/open-tab", () => ({ openLink }));
vi.mock("@multica/views/i18n", async (original) => ({ ...(await original<object>()), useTimeAgo: () => () => "4 min" }));
vi.mock("../shared/issue-pulls", async (original) => ({
  ...(await original<object>()),
  useIssuePulls: () => ({
    pulls: [
      {
        key: "acme/app#7",
        open: true,
        root: "/repo",
        pr: { number: 7, title: "Zoom", state: "open", author_login: "ada", merged_at: null },
        code: { ok: true, headSha: "b".repeat(40) },
      },
    ],
  }),
}));

let emit: (runs: ForkRun[]) => void = () => {};
const api = {
  can: vi.fn(async () => true),
  list: vi.fn(async (): Promise<ForkRun[]> => []),
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  log: vi.fn(async () => "no database"),
  onChange: (callback: typeof emit) => {
    emit = callback;
    return () => (emit = () => {});
  },
};
const run = (over: Partial<ForkRun>): ForkRun => ({
  key: "acme/app#7",
  sha: HEAD,
  phase: "running",
  url: "http://localhost:4700",
  startedAt: 0,
  reason: "",
  ...over,
});

function Section() {
  const runs = useIssueRuns("i1");
  return runs && <div data-testid="live" data-live={runs.live}>{runs.rows}</div>;
}
const show = () =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Section />
      </QueryClientProvider>
    </I18nProvider>,
  );
/** What the main process says, and answers from then on. */
const tell = (runs: ForkRun[]) => {
  api.list.mockResolvedValue(runs);
  act(() => emit(runs));
};

beforeEach(() => {
  vi.clearAllMocks();
  api.can.mockResolvedValue(true);
  api.list.mockResolvedValue([]);
  vi.stubGlobal("desktopAPI", { forkWorkbench: { runs: api, tickets: { accounts: async () => ({ linear: null, github: { name: "ada" } }) } } });
});

it("runs the newest commit and shows the page once it answers", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Run #7 Zoom" }));
  expect(api.start).toHaveBeenCalledWith({ key: "acme/app#7", root: "/repo", sha: HEAD });
  tell([run({ phase: "install", url: "" })]);
  expect(await screen.findByText("Installing")).toBeTruthy();
  expect(openLink).not.toHaveBeenCalled();
  tell([run({})]);
  expect(openLink).toHaveBeenCalledExactlyOnceWith({ url: "http://localhost:4700" });
  expect(await screen.findByText("bbbbbbbb, 4 min")).toBeTruthy();
  expect(screen.getByTestId("live").dataset.live).toBe("1");
  tell([run({})]);
  expect(openLink).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Stop"));
  expect(api.stop).toHaveBeenCalledWith("acme/app#7");
});

it("does not open what was started before the issue was on screen", async () => {
  api.list.mockResolvedValue([run({ sha: "a".repeat(40) })]);
  show();
  expect(await screen.findByText("aaaaaaaa, newer code to run")).toBeTruthy();
  tell([run({ sha: "a".repeat(40) })]);
  expect(openLink).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Open"));
  expect(openLink).toHaveBeenCalledTimes(1);
});

it("says why it failed, with the log", async () => {
  api.list.mockResolvedValue([run({ phase: "failed", url: "", reason: "It stopped while starting" })]);
  show();
  expect(await screen.findByText("It stopped while starting")).toBeTruthy();
  fireEvent.click(screen.getByText("Log"));
  expect(await screen.findByText("no database")).toBeTruthy();
});

it("shows nothing for a project that does not say how to start", async () => {
  api.can.mockResolvedValue(false);
  show();
  await waitFor(() => expect(api.can).toHaveBeenCalled());
  expect(screen.queryByTestId("live")).toBeNull();
});
