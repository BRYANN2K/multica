import { screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import { mountInWorkspace } from "../../../test/studio-mount";
import { StudioSteps } from "./studio-steps";

const host = vi.hoisted(() => ({ projectId: "shop" as string | null }));
vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("../../../window/window-host", async (original) => ({ ...(await original<object>()), useWindowHost: () => host }));

const studio = (key: string, workflowId: string, name: string) => ({
  step_key: key, workflow_id: workflowId, workflow_name: name, name, own_name: name, own_icon: "", total: 0, open: 0,
});
const step = (key: string) => ({ status_key: key, handler: { type: "none" }, instructions: "" });

function mount() {
  return mountInWorkspace(<StudioSteps />, (qc) => {
    qc.setQueryData(projectListOptions("ws").queryKey, { projects: [{ id: "shop", title: "Shop", pipeline_workflow_id: "p" }], total: 1 } as never);
    qc.setQueryData(projectPipelineOptions("ws", "shop").queryKey, { studios: [studio("a", "wa", "Shape"), studio("b", "wb", "Make")] } as never);
    qc.setQueryData(issueWorkflowListOptions("ws").queryKey, {
      workflows: [
        { id: "wa", name: "Shape", steps: [step("x"), step("y"), step("blocked"), step("done")], starting_points: [{ key: "bug", name: "Bug" }, { key: "idea", name: "Idea" }] },
        { id: "wb", name: "Make", steps: [step("z")] },
      ],
      total: 2,
    } as never);
  });
}

it("lists the chain of the project in view, then how a task begins, then what tasks share", async () => {
  host.projectId = "shop";
  mount();
  const chain = await screen.findByRole("region", { name: "Chain of Shop" });
  expect(within(chain).getAllByRole("link").map((link) => link.textContent)).toEqual(["Shape2 steps", "Make1 step"]);
  expect(within(chain).getByRole("link", { name: /Make/ })).toHaveAttribute("href", "/acme/factory?project=shop&factory=wb&edit=1");
  // Only the studio whose workflow says how a task begins.
  const starts = screen.getByRole("region", { name: "Starting points" });
  expect(within(starts).getAllByRole("link").map((link) => link.textContent)).toEqual([expect.stringMatching(/^Shape.*2 types$/)]);
  const shared = screen.getByRole("region", { name: "Tasks" });
  expect(within(shared).getByRole("link", { name: "Labels, fields and statuses" }).getAttribute("href")).toContain("tab=taxonomy");
  expect(within(shared).getByRole("link", { name: "Quick actions" }).getAttribute("href")).toContain("tab=quick-actions");
});

it("leads to the workflows when no project is in view", () => {
  host.projectId = null;
  mount();
  expect(screen.queryByRole("region", { name: /^Chain of/ })).toBeNull();
  expect(screen.getAllByRole("link")[0]).toHaveAttribute("href", "/acme/factory?edit=1");
});
