import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import { I18nProvider } from "@multica/core/i18n/react";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { readDecisions } from "@multica/core/projects/returns";
import { RESOURCES } from "../../../locales";
import { NavigationProvider } from "../../../navigation";
import type { Scoreboard } from "../scoreboard/use-scoreboard";
import { ReturnsSection } from ".";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));
vi.mock("@multica/core/workspace/hooks", () => ({ useActorName: () => ({ getActorName: () => "Checker" }) }));

const DAY = 86_400_000;
const START = Date.now() - 30 * DAY;
const TEXT = "# Work\n\nBe kind.\n";
let skill = { id: "s1", name: "how-to-work", content: TEXT, revision: 1 };
let doc: { id: string; title: string; content: string; revision: number; createdAt: string } | null = null;
let failDoc = false;

const api = {
  listSkills: async () => [{ id: "s0", name: "a-rare-one" }, { id: "s1", name: "how-to-work" }],
  listAgents: async () => [{ id: "a1", archived_at: null, skills: [{ id: "s1" }] }],
  getSkill: async () => ({ ...skill, files: [] }),
  updateSkill: vi.fn(async (_id: string, { content, base_revision }: { content: string; base_revision: number }) => {
    if (base_revision !== skill.revision) throw new Error("moved");
    return (skill = { ...skill, content, revision: skill.revision + 1 });
  }),
  searchDocs: async () => ({ docs: doc ? [doc] : [] }),
  getDoc: async () => doc,
  createDoc: vi.fn(async ({ title, content }: { title: string; content: string }) => {
    if (failDoc) throw new Error("no room");
    return (doc = { id: "d1", title, content, revision: 1, createdAt: "2026-01-01" });
  }),
  updateDoc: vi.fn(async (_id: string, { content }: { content: string }) => (doc = { ...doc!, content, revision: doc!.revision + 1 })),
};

const board = (count: number, cause = "Look"): Scoreboard => {
  const cards = Array.from({ length: count }, (_, i) => ({ id: `i${i}`, identifier: `EX-${i}`, title: `Card ${i}`, status: "build", blocked_by: [] }));
  return {
    histories: cards.map((issue, i) => ({
      issue, tasks: [], workflow: null,
      timeline: [{
        id: `m${i}`, type: "comment", actor_type: "agent", actor_id: "a1", created_at: new Date(START + i * DAY).toISOString(),
        content: `| AC | Verdict | Cause | Detail |\n|---|---|---|---|\n| AC-1 | Not held | ${cause} | Too low on card ${i} |`,
      }],
    })),
    scores: cards.map((c, i) => ({ issueId: c.id, firstCheck: { at: START + i * DAY, held: false, runId: null, runMs: null }, checks: [], delivery: null, time: [] })),
  } as unknown as Scoreboard;
};

function show(value: Scoreboard) {
  return render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceSlugProvider slug="acme">
          <NavigationProvider value={{ push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/results", searchParams: new URLSearchParams(), getShareableUrl: (url: string) => url } as never}>
            <ReturnsSection board={value} />
          </NavigationProvider>
        </WorkspaceSlugProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  skill = { id: "s1", name: "how-to-work", content: TEXT, revision: 1 };
  doc = null;
  failDoc = false;
  usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, registers: {} });
  setApiInstance(api as never);
});

const pick = async (name: string) => {
  const option = await screen.findByRole("option", { name });
  // The list takes a click only once the pointer moved over it.
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.mouseMove(option);
  fireEvent.click(option);
};
const openDialog = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Add this rule..." }));
  return screen.findByRole("dialog");
};
const add = async (dialog: HTMLElement) => {
  const button = await waitFor(() => {
    const found = within(dialog).getByRole("button", { name: "Add to the skill" });
    expect(found).toBeEnabled();
    return found;
  });
  fireEvent.click(button);
  fireEvent.click(button);
};

it("AC-N7-2 and AC-N7-3: changes the skill after the click only, once, and gives the same text back", async () => {
  show(board(3));
  const box = await screen.findByTestId("rule-proposal");
  expect(within(box).getAllByRole("link").map((a) => a.textContent)).toEqual(["EX-2 AC-1", "EX-1 AC-1", "EX-0 AC-1"]);
  const dialog = await openDialog();
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Compare the two pictures" } });
  expect(api.updateSkill).not.toHaveBeenCalled();
  await add(dialog);

  const rule = await screen.findByTestId("rule-row");
  expect(rule).toHaveTextContent("Compare the two pictures");
  expect(api.updateSkill).toHaveBeenCalledTimes(1);
  expect(skill.content).toBe(`${TEXT}\n## Rules learned from returns\n\n- Compare the two pictures\n`);
  expect(readDecisions(doc!.content)!.rules).toMatchObject([{ state: "accepted", cause: "look", skill: { id: "s1" } }]);
  expect(screen.queryByTestId("rule-proposal")).toBeNull();

  fireEvent.click(within(rule).getByRole("button", { name: "Take out" }));
  await waitFor(() => expect(screen.queryByTestId("rule-row")).toBeNull());
  expect(skill.content).toBe(TEXT);
});

it("gives the skill its text back when the decision cannot be written", async () => {
  failDoc = true;
  show(board(3));
  const dialog = await openDialog();
  await add(dialog);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("no room");
  expect(skill.content).toBe(TEXT);
});

it("AC-N7-4: a refused rule stays away until there are new cases", async () => {
  show(board(3)).unmount();
  const first = show(board(3));
  fireEvent.click(await screen.findByRole("button", { name: "Refuse" }));
  await waitFor(() => expect(screen.queryByTestId("rule-proposal")).toBeNull());
  expect(skill.content).toBe(TEXT);
  first.unmount();
  show(board(4));
  await screen.findByRole("link", { name: "All decisions" });
  expect(screen.queryByTestId("rule-proposal")).toBeNull();
});

it("AC-N7-6: asks which rule leaves when the skill is full", async () => {
  const held = Array.from({ length: 40 }, (_, i) => `Rule ${i + 1}`);
  skill.content = `${TEXT}\n## Rules learned from returns\n\n${held.map((r) => `- ${r}`).join("\n")}\n`;
  show(board(3));
  const dialog = await openDialog();
  const leaves = await within(dialog).findByRole("combobox", { name: "The skill is full. Which rule leaves?" });
  expect(within(dialog).getByRole("button", { name: "Add to the skill" })).toBeDisabled();
  fireEvent.click(leaves);
  await pick("Rule 7");
  await add(dialog);
  await screen.findByTestId("rule-row");
  expect(skill.content).not.toContain("- Rule 7\n");
  expect(skill.content.match(/^- /gm)).toHaveLength(40);
});

it("lets a person say the cause nobody gave", async () => {
  show(board(1, ""));
  const row = await screen.findByTestId("return-row");
  fireEvent.click(await within(row).findByRole("combobox", { name: "Why?" }));
  await pick("Side effect");
  await waitFor(() => expect(within(screen.getByTestId("return-row")).queryByRole("combobox")).toBeNull());
  expect(screen.getByTestId("return-row")).toHaveTextContent("Side effect");
});
