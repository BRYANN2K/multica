import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";
import { retryServerErrors } from "../factory/queries";
import { deliveryClient } from "./client";

export const deliveryKeys = {
  all: (wsId: string) => ["delivery", wsId] as const,
  linkLists: (wsId: string) => [...deliveryKeys.all(wsId), "links"] as const,
  links: (wsId: string, issueId: string) => [...deliveryKeys.linkLists(wsId), issueId] as const,
  passed: (wsId: string, ids: readonly string[]) => [...deliveryKeys.linkLists(wsId), "passed", ids] as const,
  projects: (wsId: string) => [...deliveryKeys.all(wsId), "versions"] as const,
  versions: (wsId: string, projectId: string) => [...deliveryKeys.projects(wsId), projectId] as const,
  labels: (wsId: string, ids: readonly string[]) => [...deliveryKeys.all(wsId), "labels", ids] as const,
  issueVersions: (wsId: string) => [...deliveryKeys.all(wsId), "issue-version"] as const,
  issueVersion: (wsId: string, issueId: string) => [...deliveryKeys.issueVersions(wsId), issueId] as const,
};

/** Where a task came from, what came out of it and its whole path. */
export function issueLinksOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: deliveryKeys.links(wsId, issueId),
    queryFn: ({ signal }) => deliveryClient().readLinks(wsId, issueId, signal),
    enabled: !!issueId,
    staleTime: 30_000,
    retry: retryServerErrors,
  });
}

/** The lines that tasks of a list belong to, each passed from studio to studio. */
export function passedIssuesOptions(wsId: string, issueIds: readonly string[]) {
  const ids = [...issueIds].sort();
  return queryOptions({
    queryKey: deliveryKeys.passed(wsId, ids),
    queryFn: async ({ signal }) => (await api.listPassedIssues(wsId, ids, signal)).issues,
    enabled: ids.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function projectVersionsOptions(wsId: string, projectId: string) {
  return queryOptions({
    queryKey: deliveryKeys.versions(wsId, projectId),
    queryFn: ({ signal }) => deliveryClient().readVersions(wsId, projectId, signal),
    enabled: !!projectId,
    staleTime: 30_000,
    retry: retryServerErrors,
  });
}

export function issueVersionOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: deliveryKeys.issueVersion(wsId, issueId),
    queryFn: ({ signal }) => deliveryClient().readIssueVersion(wsId, issueId, signal),
    enabled: !!issueId,
    staleTime: 30_000,
    retry: retryServerErrors,
  });
}

/** The server gives at most this many tasks at once. */
const LABELS_PAGE = 100;

/** The labels of several tasks, in as few reads as the server allows. */
export function taskLabelsOptions(wsId: string, issueIds: readonly string[]) {
  const ids = [...new Set(issueIds)].sort();
  return queryOptions({
    queryKey: deliveryKeys.labels(wsId, ids),
    queryFn: async () => {
      const pages = Array.from({ length: Math.ceil(ids.length / LABELS_PAGE) }, (_, i) => ids.slice(i * LABELS_PAGE, (i + 1) * LABELS_PAGE));
      const read = await Promise.all(pages.map((page) => api.listIssues({ ids: page, limit: page.length })));
      return new Map(read.flatMap(({ issues }) => issues.map((issue) => [issue.id, issue.labels ?? []] as const)));
    },
    enabled: ids.length > 0,
    staleTime: 60_000,
    retry: retryServerErrors,
  });
}
