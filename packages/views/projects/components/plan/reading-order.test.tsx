import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import type { OpenPullFiles } from "@multica/core/projects/open-pulls";
import { DEFAULT_PLAN_SETTINGS, usePlanStore } from "@multica/core/projects/plan-store";
import { NavigationProvider } from "../../../navigation";
import { renderWithI18n } from "../../../test/i18n";
import { planData, seedPlan } from "./plan.fixture";

vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api: new Proxy({ getBaseUrl: () => "" }, { get: (o, k) => o[k as keyof typeof o] ?? (async () => { throw new Error(`not read: ${String(k)}`); }) }) }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => false }));

import { PlanHostProvider } from "./plan-host";
import { PlanView } from "./plan-view";

const files = (from: number, count: number) => Array.from({ length: count }, (_, i) => `src/${from + i}.ts`);

/** EX-31 has #183 and EX-32 has #184, both to read. */
function mount(read: OpenPullFiles[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  seedPlan(qc, planData());
  const readOpenPulls = vi.fn(async () => read);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab: vi.fn() };
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>
          <PlanHostProvider value={{ readOpenPulls }}>
            <PlanView />
          </PlanHostProvider>
        </NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return readOpenPulls;
}
const rows = () => [...document.querySelectorAll('[data-plan-ask="review"]')].map((row) => row.textContent!);

beforeEach(() => usePlanStore.setState({ settings: DEFAULT_PLAN_SETTINGS, notices: {}, restarted: {}, madeLabels: {} }));

it("AC-P4-1: reads the smaller one first, and says how many files they share", async () => {
  const read = mount([{ number: 183, files: files(0, 40), builtOn: [] }, { number: 184, files: files(35, 32), builtOn: [] }]);
  await waitFor(() => expect(rows()[0]).toContain("Read PR #184"));
  expect(read).toHaveBeenCalledWith("acme/shop", [183, 184]);
  expect(rows()[0]).toContain("Shares 5 files with #183, so read this one first.");
  expect(rows()[1]).toContain("Shares 5 files with #184: read it after.");
});

it("AC-P4-2: says what one is built on", async () => {
  mount([{ number: 183, files: files(0, 2), builtOn: [184] }, { number: 184, files: files(0, 30), builtOn: [] }]);
  await waitFor(() => expect(rows()[1]).toContain("Built on #184: read it after."));
});

it("AC-P4-3: claims nothing when the files of one are not known", async () => {
  const read = mount([{ number: 184, files: files(0, 30), builtOn: [] }]);
  await waitFor(() => expect(read).toHaveBeenCalled());
  await Promise.resolve();
  expect(rows()[0]).toContain("Read PR #183");
  expect(document.querySelector('[data-testid="reading-reason"]')).toBeNull();
});
