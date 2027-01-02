"use client";

// What can be chosen, from what the machines report: the models and efforts of
// each tool on the machine of the agent that will run, and what is left of its
// plan. Nothing here knows a model by name.

import { useCallback, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { agentSetting } from "@multica/core/model-settings";
import { runtimeModelsOptions } from "@multica/core/runtimes";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { Agent, AgentRuntime, ModelRow, ModelSetting, RuntimeModelThinkingLevel, Squad } from "@multica/core/types";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { useMinuteTick } from "../runtimes/components/rate-limit-section";
import { runtimeDeviceName, runtimeMachineId } from "../runtimes/components/runtime-machines";
import { buildPlans, isLow } from "../window/plan-model";
import { modelLabel, useEffortName } from "./names";

export interface CatalogModel {
  provider: string;
  /** "" is the tool's own default. */
  id: string;
  label: string;
  levels: RuntimeModelThinkingLevel[];
}

export interface ModelCatalog {
  /** The agent's own model and backups. */
  own: ModelSetting;
  agentName: string;
  /** Every model of the tools of the agent's machine. */
  models: CatalogModel[];
  /** The machine, for saying what it lacks. */
  machine: string;
  /** False only when the machine is known not to run the tool. */
  installed: (provider: string) => boolean;
  /** Share left of the tool's plan, when a machine said. */
  remaining: (provider: string) => number | undefined;
  low: (provider: string) => boolean;
  labelOf: (row: ModelRow) => string;
  levelsOf: (row: ModelRow) => RuntimeModelThinkingLevel[];
  effortOf: (row: ModelRow) => string;
  loading: boolean;
}

const NO_AGENTS: Agent[] = [];
const NO_RUNTIMES: AgentRuntime[] = [];
const NO_SQUADS: Squad[] = [];

/** Who runs a handler or an assignee: the agent, or its squad's leader. */
export function useRunningAgent() {
  const wsId = useWorkspaceId();
  const squads = useQuery(squadListOptions(wsId)).data ?? NO_SQUADS;
  return useCallback(
    (type: string | null | undefined, id: string | null | undefined): string | undefined => {
      if (type === "agent") return id ?? undefined;
      if (type === "squad") return squads.find((squad) => squad.id === id)?.leader_id;
      return undefined;
    },
    [squads],
  );
}

/** What is left of the plan that pays a turn on this machine, when a machine said. */
export function usePlanLeft(runtime: AgentRuntime | null): { remaining?: number; low: boolean } {
  const wsId = useWorkspaceId();
  const now = useMinuteTick();
  const runtimes = useQuery(runtimeListOptions(wsId)).data ?? NO_RUNTIMES;
  const reports = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled: !!runtime }).data?.rate_limits;
  return useMemo(() => {
    const remaining = runtime ? buildPlans(runtimes, reports ?? {}, runtime.owner_id, now).find((plan) => plan.provider === runtime.provider)?.remaining : undefined;
    return { remaining, low: isLow(remaining) };
  }, [runtime, runtimes, reports, now]);
}

/** The catalog of each of these agents' machines. */
export function useModelCatalogs(agentIds: readonly (string | undefined)[]): (agentId: string | undefined) => ModelCatalog {
  const wsId = useWorkspaceId();
  const now = useMinuteTick();
  const effortName = useEffortName();
  const agents = useQuery(agentListOptions(wsId)).data ?? NO_AGENTS;
  const runtimeList = useQuery(runtimeListOptions(wsId));
  const runtimes = runtimeList.data ?? NO_RUNTIMES;
  const reports = useQuery({ ...workspaceRuntimeRateLimitsOptions(wsId), enabled: runtimes.length > 0 }).data?.rate_limits;

  const machineOf = useCallback(
    (agentId: string | undefined) => {
      const agent = agents.find((a) => a.id === agentId);
      const runtime = runtimes.find((r) => r.id === agent?.runtime_id);
      const machine = runtime ? runtimeMachineId(runtime) : null;
      return { agent, runtime, tools: machine ? runtimes.filter((r) => runtimeMachineId(r) === machine) : [] };
    },
    [agents, runtimes],
  );
  const asked = [...new Set(agentIds.flatMap((id) => machineOf(id).tools.filter((r) => r.status === "online").map((r) => r.id)))].sort();
  const results = useQueries({ queries: asked.map((id) => runtimeModelsOptions(id)) });
  const stamp = `${asked.join()} ${results.map((r) => r.dataUpdatedAt).join()} ${results.some((r) => r.isLoading)}`;
  const discovered = useMemo(
    () => new Map(asked.map((id, i) => [id, results[i]?.data])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stamp` stands for the results
    [stamp],
  );

  return useCallback(
    (agentId: string | undefined): ModelCatalog => {
      const { agent, runtime, tools } = machineOf(agentId);
      const own = agentSetting(agent, runtime?.provider ?? "");
      const models: CatalogModel[] = [];
      const seen = new Set<string>();
      // The agent's own tool first.
      const ordered = [...tools].sort((a, b) => Number(b.id === runtime?.id) - Number(a.id === runtime?.id));
      for (const tool of ordered) {
        if (seen.has(tool.provider)) continue;
        seen.add(tool.provider);
        const found = discovered.get(tool.id);
        const listed = found?.supported === false ? [] : (found?.models ?? []);
        if (!listed.length) models.push({ provider: tool.provider, id: "", label: modelLabel(tool.provider, ""), levels: [] });
        for (const model of listed) {
          const levels = (model.thinking?.supported_levels ?? []).map((level) => ({ ...level, label: effortName(level.value, level.label) }));
          models.push({ provider: tool.provider, id: model.id, label: modelLabel(tool.provider, model.id, model.label), levels });
        }
      }
      const plans = buildPlans(runtimes, reports ?? {}, runtime?.owner_id ?? null, now);
      const remaining = (provider: string) => plans.find((plan) => plan.provider === provider)?.remaining;
      const found = (row: ModelRow) => models.find((m) => m.provider === row.provider && m.id === row.model);
      const levelsOf = (row: ModelRow) => found(row)?.levels ?? [];
      return {
        own,
        agentName: agent?.name ?? "",
        models,
        machine: runtime ? (runtimeDeviceName(runtime) ?? runtime.name) : "",
        installed: (provider) => !tools.length || seen.has(provider),
        remaining,
        low: (provider) => isLow(remaining(provider)),
        labelOf: (row) => found(row)?.label ?? modelLabel(row.provider, row.model),
        levelsOf,
        effortOf: (row) => effortName(row.thinking_level, levelsOf(row).find((l) => l.value === row.thinking_level)?.label),
        loading: runtimeList.isPending || results.some((r) => r.isLoading),
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stamp` stands for the results
    [machineOf, discovered, runtimes, reports, now, runtimeList.isPending, stamp, effortName],
  );
}
