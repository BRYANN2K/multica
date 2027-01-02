"use client";

/**
 * The model screens on synthetic data, for looking at them without a server:
 * `apps/desktop/test/model-harness`.
 */

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { configStore } from "@multica/core/config";
import { useWorkspaceId } from "@multica/core/hooks";
import type { SupportedLocale } from "@multica/core/i18n";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import type { AgentTask, FactoryWorkflow } from "@multica/core/types";
import { MapScreen } from "../factory/map-screen";
import { RESOURCES } from "../locales";
import type { NavigationAdapter } from "../navigation";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { modelFixture, type ModelFixtureOptions } from "./fixtures";
import { RunModelLine } from "./run-line";
import { TaskModelChip } from "./chip";

const SCENES: Record<string, { options?: ModelFixtureOptions; query?: string; task?: boolean }> = {
  table: { query: "show=models" },
  map: {},
  task: { task: true },
  one: {
    query: "show=models",
    options: { lanes: [], zones: [], agents: ["Ota"], steps: [{ key: "x1", name: "Seule étape", agent: 0, code: "write" }] },
  },
  missing: { task: true, options: { tools: ["claude", "codex"] } },
  member: { query: "show=models", options: { role: "member" } },
};

const row = (provider: string, model: string) => ({ provider, model, thinking_level: "" });

const RUNS: Partial<AgentTask>[] = [
  { status: "completed", run_model: { source: "step", ran: row("claude", "atlas-small") } },
  {
    status: "completed",
    run_model: {
      source: "lane",
      ran: row("codex", "cobalt"),
      switches: [{ provider: "claude", model: "atlas-large", reason: "agent_error.provider_quota_limit" }],
    },
  },
  { status: "completed", run_model: { ran: row("codex", "cobalt"), check: "other" } },
  { status: "completed", run_model: { ran: row("claude", "atlas-large"), ignored: "old_daemon" } },
  { status: "queued", run_model: { source: "task", wait_until: new Date(Date.now() + 3 * 3_600_000).toISOString() } },
];

function Studio() {
  const workflow = useQuery(issueWorkflowListOptions(useWorkspaceId())).data?.[0] as FactoryWorkflow | undefined;
  return workflow ? <MapScreen workflow={workflow} /> : null;
}

export function ModelWorkspace({
  fixture,
  locale,
  query = "",
  children,
}: {
  fixture: ReturnType<typeof modelFixture>;
  locale: SupportedLocale;
  query?: string;
  children?: ReactNode;
}) {
  const [search, setSearch] = useState(query);
  useState(() => configStore.setState({ modelSettingsSupported: true }));
  const navigation = useMemo<NavigationAdapter>(() => {
    const go = (path: string) => setSearch(path.split("?")[1] ?? "");
    return {
      push: go,
      replace: go,
      back: () => {},
      pathname: "/synthetic/factory",
      searchParams: new URLSearchParams(search),
      hash: "",
      getShareableUrl: (path) => `https://app.example.com${path}`,
    };
  }, [search]);
  return (
    <FixtureWorkspace api={fixture.api} locale={locale} resources={{ [locale]: RESOURCES[locale] }} navigation={navigation}>
      {children ?? <Studio />}
    </FixtureWorkspace>
  );
}

export function ModelHarness({
  scene = "table",
  locale = "fr",
  width = 1440,
  height = 801,
}: {
  scene?: string;
  locale?: SupportedLocale;
  width?: number;
  height?: number;
}) {
  const chosen = SCENES[scene] ?? SCENES.table!;
  const [fixture] = useState(() => modelFixture(chosen.options));
  return (
    <ModelWorkspace fixture={fixture} locale={locale} query={chosen.query}>
      <div className="flex flex-col overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        {chosen.task ? (
          <div className="flex flex-col gap-3 p-6">
            <div className="flex"><TaskModelChip issueId="issue-1" /></div>
            {RUNS.map((run, i) => (
              <RunModelLine key={i} task={run as AgentTask} />
            ))}
          </div>
        ) : (
          <Studio />
        )}
      </div>
    </ModelWorkspace>
  );
}
