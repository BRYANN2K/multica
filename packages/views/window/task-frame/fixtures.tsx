/** A fake workspace behind the task frame's components, for their tests. */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RenderResult } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";

export const WS = "ws-1";

export const status = (key: string, name: string, more: Record<string, unknown> = {}) => ({
  id: key,
  workspace_id: WS,
  key,
  name,
  description: "",
  category: "started",
  color: "#3b82f6",
  icon: "hammer",
  is_system: false,
  position: 0,
  archived_at: null,
  ...more,
});

export const workflow = (id: string, name: string, steps: Record<string, unknown>[], more: Record<string, unknown> = {}) => ({
  id,
  workspace_id: WS,
  name,
  description: "",
  is_default: false,
  owner_id: null,
  project_ids: [],
  created_at: "",
  updated_at: "1",
  steps: steps.map((step) => ({ handler: { type: "none" }, instructions: "", ...step })),
  ...more,
});

export const factoryTask = (n: number, statusKey: string, more: Record<string, unknown> = {}) => ({
  id: `task-${n}`,
  identifier: `ABC-${n}`,
  title: `Synthetic task ${n}`,
  project_id: "project-1",
  status_key: statusKey,
  state: "idle",
  assignee_type: "agent",
  assignee_id: "agent-1",
  running_agent_id: null,
  entered_at: "2027-01-01T00:00:00Z",
  returns: 0,
  ...more,
});

export function renderInWorkspace(ui: ReactNode): RenderResult & { client: QueryClient } {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { client, ...renderWithI18n(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}
