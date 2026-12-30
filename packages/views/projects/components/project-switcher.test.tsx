import { cleanup, fireEvent, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { projectListOptions } from "@multica/core/projects/queries";
import { renderWithI18n } from "../../test/i18n";
import { ProjectSwitcher } from "./project-switcher";

vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws-1" }));
afterEach(cleanup);

const project = (id: string, title: string, archived_at: string | null = null) => ({ id, title, icon: null, archived_at });

function mount(props: Partial<Parameters<typeof ProjectSwitcher>[0]> = {}, projects = [
  project("p1", "Shop"), project("p2", "Site"), project("p3", "Old", "2026-01-01T00:00:00Z"),
]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(projectListOptions("ws-1").queryKey, { projects, total: projects.length } as never);
  const onSelect = vi.fn();
  renderWithI18n(
    <QueryClientProvider client={qc}>
      <ProjectSwitcher projectId="p2" openTabs={new Map([[null, 1], ["p2", 3]])} onSelect={onSelect} {...props} />
    </QueryClientProvider>,
  );
  return onSelect;
}

it("names the project on screen, and lists the ones with open tabs first", () => {
  const onSelect = mount();
  fireEvent.click(screen.getByRole("button", { name: "Switch project: Site" }));
  const rows = [...document.querySelectorAll("[data-picker-item]")];
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/General.*1 open tab$/), expect.stringMatching(/Site.*3 open tabs$/), expect.stringContaining("Shop"),
  ]);
  fireEvent.click(rows[0]!);
  expect(onSelect).toHaveBeenCalledWith(null);
});

it("still names a project that is not in the list, so its tabs can be reached", () => {
  mount({ projectId: null, openTabs: new Map([[null, 1], ["gone", 2]]) }, []);
  fireEvent.click(screen.getByRole("button", { name: "Switch project: General" }));
  expect(document.querySelectorAll("[data-picker-item]")[1]?.textContent).toContain("Project");
});

it("has nothing to offer in a workspace without projects", () => {
  mount({ projectId: null, openTabs: new Map([[null, 1]]) }, []);
  expect(screen.queryByRole("button")).toBeNull();
});
