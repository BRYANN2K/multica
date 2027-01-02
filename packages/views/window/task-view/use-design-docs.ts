"use client";

/**
 * What the design documents are made of, each from where it really is: the
 * frames the task links, the canvas's own components and tokens, and the files
 * of the task's pull request.
 */
import { useEffect, useMemo } from "react";
import { queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  canvasLink,
  designFileOf,
  extractTaskFrameRefs,
  fileChange,
  isAllowedCanvasOrigin,
  matchBriefStatesForFrame,
  normalizeCanvasUrl,
  parseBriefExpectedStates,
  parseCanvasLocation,
  resolveFrameStatus,
  selectProjectCanvas,
} from "@multica/core/design-canvas";
import { issuePullRequestsOptions, pullRequestDiffOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { projectResourcesOptions } from "@multica/core/projects";
import type { Issue, ProjectResource, TimelineEntry } from "@multica/core/types";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useDesignCanvasHost, type DesignCanvasErrorKind, type DesignCanvasHost } from "../../platform";
import { shownPull } from "./changes-view";

const NO_RESOURCES: ProjectResource[] = [];
const NO_TIMELINE: TimelineEntry[] = [];
/** Frames linked by a task beyond these are read only from the canvas's list. */
const MAX_SINGLE_READS = 20;
/** GitHub lists at most 3,000 files of a pull request, 100 at a time. */
const MAX_DIFF_PAGES = 30;

export class CanvasReadError extends Error {
  constructor(readonly kind: DesignCanvasErrorKind) {
    super(kind);
  }
}

export const designCanvasKeys = { canvas: (canvasUrl: string) => ["design-canvas", canvasUrl] as const };

/** What the canvas shows belongs to the person signed in to it: never kept on disk. */
const PRIVATE = { staleTime: 30_000, retry: false, refetchOnWindowFocus: false, meta: { persist: false } } as const;

export const overviewOptions = (host: DesignCanvasHost, canvasUrl: string, canvasId: string) =>
  queryOptions({
    queryKey: [...designCanvasKeys.canvas(canvasUrl), "overview"],
    queryFn: async () => {
      const result = await host.readCanvasFrames!(canvasUrl, canvasId);
      if (!result.ok) throw new CanvasReadError(result.kind);
      return result.overview;
    },
    ...PRIVATE,
  });

export function useProjectCanvas(issue: Issue) {
  const wsId = useWorkspaceId();
  const workflow = useTaskWorkflow(issue);
  const resources = useQuery({
    ...projectResourcesOptions(wsId, issue.project_id ?? ""),
    enabled: !!issue.project_id,
  });
  const resource = resources.data ? selectProjectCanvas(resources.data, workflow?.id) : null;
  const url = resource ? normalizeCanvasUrl(resource.resource_ref.url) : null;
  const canvasUrl = url && isAllowedCanvasOrigin(url) ? url : null;
  return {
    resources,
    workflow,
    canvasUrl,
    canvasId: canvasUrl ? (parseCanvasLocation(canvasUrl, canvasUrl)?.canvasId ?? null) : null,
  };
}

/** The frames the task links, with their state and what its request still misses. */
export function useTaskScreens(issue: Issue, { canvasUrl, canvasId }: Pick<ReturnType<typeof useProjectCanvas>, "canvasUrl" | "canvasId">) {
  const host = useDesignCanvasHost();
  const { data: timeline = NO_TIMELINE, isPending: timelinePending } = useQuery(issueTimelineOptions(issue.id));
  const linked = useMemo(
    () => (canvasUrl ? extractTaskFrameRefs([issue.description, ...timeline.map((entry) => entry.content)], canvasUrl) : []),
    [issue.description, timeline, canvasUrl],
  );
  const readable = !!canvasUrl && !!canvasId && !!host.readCanvasFrames;
  const overview = useQuery({
    ...overviewOptions(host, canvasUrl ?? "", canvasId ?? ""),
    enabled: readable && linked.length > 0,
  });

  // A frame drawn since the canvas was read is not in its list yet.
  const absent = overview.data ? linked.filter((id) => !overview.data.frames.some((f) => f.id === id)).slice(0, MAX_SINGLE_READS) : [];
  const singles = useQuery({
    queryKey: [...designCanvasKeys.canvas(canvasUrl ?? ""), "frames", absent],
    queryFn: async () => {
      const reads = await Promise.all(absent.map((id) => host.readFrame!(canvasUrl!, id)));
      return reads.flatMap((read) => (read.ok && read.frame.canvasId === canvasId ? [read.frame] : []));
    },
    enabled: readable && absent.length > 0 && !!host.readFrame,
    ...PRIVATE,
  });

  const data = overview.data;
  const more = singles.data;
  const screens = useMemo(() => {
    if (!data || !canvasUrl || !canvasId) return [];
    const visible = data.frames.filter((f) => !f.hidden);
    const byId = new Map([...visible, ...(more ?? [])].map((f) => [f.id, f]));
    const names = [...byId.values()].map((f) => f.name);
    const expected = parseBriefExpectedStates(issue.description);
    return linked.flatMap((id) => {
      const frame = byId.get(id);
      if (!frame) return [];
      const states = matchBriefStatesForFrame(frame.name, expected, names);
      return [
        {
          frame,
          states,
          status: resolveFrameStatus(frame.approval, data.frameStatuses),
          missing: states.filter((s) => !s.present).map((s) => s.state),
          link: canvasLink(canvasUrl, { canvasId, frameId: id }) ?? canvasUrl,
        },
      ];
    });
  }, [data, more, linked, canvasUrl, canvasId, issue.description]);

  return {
    /** False in the web app, which has no canvas session of its own. */
    readable,
    linked,
    screens,
    overview: data,
    loading: timelinePending || (overview.isLoading && readable) || singles.isLoading,
    error: overview.error ? (overview.error instanceof CanvasReadError ? overview.error.kind : "server-error") : null,
    retry: () => void overview.refetch(),
  };
}
export type TaskScreens = ReturnType<typeof useTaskScreens>;

/** The project's design file, and what the task's pull request does to it. */
export function useDesignFile(issue: Issue, resources: readonly ProjectResource[] | undefined, enabled: boolean) {
  const wsId = useWorkspaceId();
  const pulls = useQuery({ ...issuePullRequestsOptions(issue.id), enabled });
  const pull = enabled ? shownPull(pulls.data?.pull_requests ?? []) : null;
  const file = designFileOf(resources ?? NO_RESOURCES, pull);

  const diff = useInfiniteQuery({
    ...pullRequestDiffOptions(wsId, issue.id, pull?.id ?? "", pull?.diff_head_sha ?? ""),
    enabled: !!pull?.diff_head_sha && !!file,
  });
  const files = useMemo(() => diff.data?.pages.flatMap((page) => page.files) ?? [], [diff.data]);
  const found = file ? fileChange(files, file.path) : null;
  // The file can be on any page of a long pull request.
  const searching = !!file && !found?.file && diff.hasNextPage && (diff.data?.pages.length ?? 0) < MAX_DIFF_PAGES;
  const { fetchNextPage, isFetchingNextPage, isFetchNextPageError } = diff;
  useEffect(() => {
    if (searching && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [searching, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  return {
    file,
    pull,
    files,
    change: found,
    loading: (enabled && pulls.isPending) || diff.isLoading || (searching && !isFetchNextPageError),
    failed: pulls.isError || diff.isError || (!!pull && !pull.diff_head_sha),
    retry: () => {
      void pulls.refetch();
      if (pull?.diff_head_sha) void diff.refetch();
    },
  };
}
export type TaskDesignFile = ReturnType<typeof useDesignFile>;
