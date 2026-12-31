// Everything the Issues page shows: the open issues of the trackers, for the
// projects of the workspace, beside the tasks they are linked to.

import { useMemo, useState } from "react";
import { queryOptions, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useGradual, UNWATCHED_AFTER_MS } from "@multica/views/common/use-gradual";
import { useWorkspaceId } from "@multica/core/hooks";
import { listAllIssues } from "@multica/core/issues/list-all";
import { issueKeys } from "@multica/core/issues/queries";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import type { Project, ProjectResource } from "@multica/core/types";
import { HIDDEN_SOURCE } from "@shared/fork-settings";
import type { ForkTicketAccounts, ForkTicketsOpen } from "@shared/fork-tickets";
import { useForkSettings } from "../shared/settings-store";
import { openTicketsOptions, ticketAccountsOptions } from "../tickets/ticket-queries";
import { projectsOfTeams, reposOf, sourceKey, trackerRows, type SourceProjects, type TrackerRow } from "./tracker-model";

const NO_PROJECTS: Project[] = [];
const NO_ROWS: TrackerRow[] = [];

/** Every task, finished ones too: their issue may still be open. Under the table keys, so each change of one refreshes it. */
export const trackerTasksOptions = (wsId: string) =>
  queryOptions({
    queryKey: [...issueKeys.tableAll(wsId), "tracker"] as const,
    queryFn: () => listAllIssues(),
    enabled: wsId !== "",
  });

const joinResources = (results: UseQueryResult<ProjectResource[]>[]) => ({
  resources: results.flatMap(({ data }) => data ?? []),
  pending: results.some(({ isPending }) => isPending),
  finished: results.filter(({ isPending }) => !isPending).length,
});

/**
 * The sources of issues, and the project each is for. The tasks follow each
 * change, or with `everyMs` are read again only once they are that old. `after`
 * is for a number no screen waits for: the reads then start late, and the
 * projects go a few at a time.
 */
export function useSources(everyMs?: number, after = 0) {
  const wsId = useWorkspaceId();
  const projects = useQuery(projectListOptions(wsId));
  const list = projects.data ?? NO_PROJECTS;
  const [finished, setFinished] = useState(0);
  const gradual = useGradual(finished, after);
  const limit = after > 0 ? gradual : list.length;
  const read = useQueries({
    queries: list.map(({ id }, i) => ({ ...projectResourcesOptions(wsId, id), enabled: i < limit })),
    combine: joinResources,
  });
  const { resources, pending } = read;
  if (read.finished !== finished) setFinished(read.finished);
  const awake = after <= 0 || gradual > 0;
  const tasks = useQuery({
    ...trackerTasksOptions(wsId),
    enabled: ({ state }) =>
      awake && wsId !== "" && (everyMs === undefined || state.data === undefined || Date.now() - state.dataUpdatedAt > everyMs),
  });
  const accounts = useQuery(ticketAccountsOptions());
  const chosen = useForkSettings((state) => state.ticketProjects);

  const repos = useMemo(() => reposOf(resources), [resources]);
  const sourceProjects = useMemo<SourceProjects>(
    () => ({
      workspaceId: wsId,
      chosen,
      found: new Map([...[...repos].map(([repo, project]) => [`github:${repo}`, project] as const), ...projectsOfTeams(tasks.data ?? [])]),
    }),
    [wsId, chosen, repos, tasks.data],
  );
  return { wsId, projects: list, repos, tasks, accounts, sourceProjects, ready: projects.isSuccess && !pending };
}

export interface Tracker {
  rows: TrackerRow[];
  projects: readonly Project[];
  accounts: ForkTicketAccounts | undefined;
  /** What could not be read, and what was left out. */
  problems: Pick<ForkTicketsOpen, "errors" | "unread" | "cut">;
  /** The tasks could not be read: nobody can say what is already one. */
  tasksError: Error | null;
  loading: boolean;
  fetching: boolean;
  refresh: () => void;
}

const NO_PROBLEMS: Tracker["problems"] = { errors: {}, unread: [], cut: [] };

/** `quiet` is for a number in a corner: it does not follow every change of a task. */
export function useTracker({ quiet = false } = {}): Tracker {
  const qc = useQueryClient();
  const minutes = useForkSettings((state) => state.ticketRefreshMinutes);
  const { wsId, projects, repos, tasks, accounts, sourceProjects, ready } = useSources(
    quiet ? minutes * 60_000 || Infinity : undefined,
    quiet ? UNWATCHED_AFTER_MS : 0,
  );

  const request = useMemo(() => {
    const isHidden = (source: string) => sourceProjects.chosen[sourceKey(wsId, source)] === HIDDEN_SOURCE;
    const teams = accounts.data?.linear?.teams ?? [];
    return {
      repos: [...repos.keys()].filter((repo) => !isHidden(`github:${repo}`)),
      hiddenTeams: teams.filter((team) => isHidden(`linear:${team}`)),
    };
  }, [wsId, sourceProjects.chosen, repos, accounts.data]);
  const connected = Boolean(accounts.data?.linear || accounts.data?.github);
  const open = useQuery({ ...openTicketsOptions(request, minutes), enabled: ready && connected });

  const tickets = open.data?.tickets;
  // Without the tasks, every issue would look free.
  const rows = useMemo(
    () => (tickets && tasks.data ? trackerRows(tickets, tasks.data, sourceProjects) : NO_ROWS),
    [tickets, tasks.data, sourceProjects],
  );
  return {
    rows,
    projects,
    accounts: accounts.data,
    problems: open.data ?? NO_PROBLEMS,
    tasksError: tasks.data ? null : tasks.error,
    loading: accounts.isPending || (connected && !tasks.error && (open.isPending || tasks.isPending)),
    fetching: open.isFetching || tasks.isFetching,
    refresh: () => {
      void qc.invalidateQueries({ queryKey: ticketAccountsOptions().queryKey });
      void tasks.refetch();
      if (ready && connected) void open.refetch();
    },
  };
}
