// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSendBackStore } from "@multica/core/panel";
import type { IssueEnvironment, IssueEnvironmentActionRecord } from "@multica/core/types";
import { getTestResources } from "../../test/i18n";
import { FixtureWorkspace } from "./fixture-workspace";
import { fixtureApi, fixtureData, type Fixture, type FixtureOptions, type FixtureStep } from "./fixtures";
import { previewState } from "./preview-state";
import { TaskCentre } from "./task-view";

afterEach(cleanup);
beforeEach(() => useSendBackStore.setState({ drafts: {}, target: null }));

const env = (patch: Partial<IssueEnvironment>): IssueEnvironment => ({ ...(fixtureData().env as unknown as IssueEnvironment), ...patch });
const AT = "2027-01-01T08:00:00Z";
const LATER = "2027-01-01T09:00:00Z";
const start = (patch: Partial<IssueEnvironmentActionRecord>): IssueEnvironmentActionRecord =>
  ({ id: "s1", action: "start", status: "pending", created_at: LATER, completed_at: null, error: "", ...patch }) as IssueEnvironmentActionRecord;

describe("previewState", () => {
  it.each([
    ["none", { environments: [] }],
    ["starting", { environments: [], pending_starts: [start({})] }],
    ["live", { environments: [env({})] }],
    ["stopped", { environments: [env({ ended_at: AT, state: "stopped" })] }],
    ["stopped", { environments: [env({ ended_at: AT, state: "exited", detail: "exit status 0" })] }],
    ["expired", { environments: [env({ ended_at: AT, state: "stopped", detail: "expired" })] }],
    ["failed", { environments: [env({ ended_at: AT, state: "exited", detail: "exit status 2", excerpt: "boom" })] }],
    ["failed", { environments: [env({ ended_at: AT, state: "stopped" })], failed_starts: [start({ status: "failed", error: "no port" })] }],
    ["unanswered", { environments: [], failed_starts: [start({ status: "expired" })] }],
  ] as const)("is %s", (kind, data) => {
    expect(previewState(data as never).kind).toBe(kind);
  });

  it("forgets an old failure once something ran after it", () => {
    const data = { environments: [env({ ended_at: LATER, state: "stopped" })], failed_starts: [start({ status: "failed", created_at: AT })] };
    expect(previewState(data as never).kind).toBe("stopped");
  });
});

const STEPS: FixtureStep[] = [
  { key: "atelier", name: "Atelier" },
  { key: "essai", name: "Essai", view: "preview", mine: true, back: "atelier" },
  { key: "regard", name: "Regard" },
];

function mount({ steps = STEPS, status = "essai", role = "owner" as const, overrides = {}, declared }: {
  steps?: FixtureStep[];
  status?: string;
  role?: "owner" | "member";
  declared?: FixtureOptions["declared"];
  overrides?: Record<string, (...args: never[]) => unknown>;
} = {}) {
  const data: Fixture = fixtureData({ steps, status, role, running: false, declared });
  const api = fixtureApi(data, overrides);
  const calls: [string, unknown[]][] = [];
  const spied = new Proxy(api, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof prop !== "string" || typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push([prop, args]);
        return (value as (...a: unknown[]) => unknown)(...args);
      };
    },
  });
  const view = render(
    <FixtureWorkspace api={spied as typeof api} locale="en" resources={getTestResources("en")}>
      <TaskCentre issueId="issue-1" lookedAt={null} onLook={() => {}} sheet={false} onSheetChange={() => {}} />
    </FixtureWorkspace>,
  );
  const called = (name: string) => calls.filter(([n]) => n === name).map(([, args]) => args);
  return { ...view, called, data };
}

const listing = (environments: IssueEnvironment[], more: Record<string, unknown> = {}) => ({
  listIssueEnvironments: () => ({ environments, configs: [], pending_starts: [], failed_starts: [], ...more }),
});

describe("an environment that does not run", () => {
  it.each([
    ["No environment is running for this task.", listing([])],
    ["The environment is starting.", listing([], { pending_starts: [start({})] })],
    ["The environment did not start, or stopped with an error.", listing([env({ ended_at: AT, state: "exited", detail: "exit status 1", excerpt: "no database" })])],
    ["The environment expired and was stopped.", listing([env({ ended_at: AT, state: "stopped", detail: "expired" })])],
    ["The environment was stopped.", listing([env({ ended_at: AT, state: "stopped" })])],
    ["The machine did not answer the start.", listing([], { failed_starts: [start({ status: "expired" })] })],
  ])("says: %s", async (says, overrides) => {
    mount({ overrides });
    expect((await screen.findAllByText(says)).length).toBeGreaterThan(0);
    // The verdict stays at hand whatever became of the environment.
    expect(await screen.findByRole("button", { name: "It's fine" })).toBeTruthy();
  });
});

describe("the verdict", () => {
  it("moves the task on with the task's own write", async () => {
    const { called } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "It's fine" }));
    await waitFor(() => expect(called("updateIssue")).toHaveLength(1));
    expect(called("updateIssue")[0]![1]).toMatchObject({ status: "regard" });
  });

  it("sends the task back with the words, as the send back dialog does", async () => {
    const { called } = mount({
      overrides: {
        previewCommentTriggers: () => ({ agents: [] }),
        previewIssueTrigger: () => ({ triggers: [], total_count: 0 }),
        createComment: () => ({}),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Redo" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What should change?" }), { target: { value: "The total is wrong." } });
    fireEvent.click(screen.getByRole("button", { name: "Send back to Atelier" }));
    await waitFor(() => expect(called("updateIssue")).toHaveLength(1));
    expect(called("createComment")[0]![1]).toContain("The total is wrong.");
    expect(called("updateIssue")[0]![1]).toMatchObject({ status: "atelier" });
  });

  it("keeps the words typed when the box is closed and when the screen is left", async () => {
    const first = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Redo" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Half a sentence" } });
    first.unmount();
    mount();
    expect(await screen.findByRole("textbox")).toHaveProperty("value", "Half a sentence");
  });

  it("is not asked of someone the step does not wait for", async () => {
    mount({ steps: STEPS.map((s) => ({ ...s, mine: false })), declared: { data: "Demo data" } });
    await screen.findByText("What to try");
    await waitFor(() => expect(screen.queryByText("This environment")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "It's fine" })).toBeNull();
  });
});
