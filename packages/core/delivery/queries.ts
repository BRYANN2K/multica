import { queryOptions } from "@tanstack/react-query";
import { retryServerErrors } from "../factory/queries";
import { deliveryClient } from "./client";

export const deliveryKeys = {
  all: (wsId: string) => ["delivery", wsId] as const,
  linkLists: (wsId: string) => [...deliveryKeys.all(wsId), "links"] as const,
  links: (wsId: string, issueId: string) => [...deliveryKeys.linkLists(wsId), issueId] as const,
  projects: (wsId: string) => [...deliveryKeys.all(wsId), "versions"] as const,
  versions: (wsId: string, projectId: string) => [...deliveryKeys.projects(wsId), projectId] as const,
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
