"use client";

// The studios of the project in view, named and drawn by the pipeline, else from the status catalog.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { paletteColor } from "@multica/core/appearance";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import type { IssueStatusCategory, ProjectStudio } from "@multica/core/types";
import { useStatusLabel } from "../../issues/utils/status-label";

export interface Studio {
  /** The pipeline's step, which is a status key. */
  key: string;
  workflowId: string;
  label: string;
  /** False for a status the catalog does not hold: drawn neutral. */
  known: boolean;
  category: IssueStatusCategory;
  icon: string | null;
  /** The custom color as CSS; absent for a built-in, which keeps its token. */
  color: string | undefined;
  /** `#rrggbb` of the catalog, for what is not painted with CSS. */
  hex: string | null;
  /** How many tasks of the project it holds. */
  total: number;
}

export interface ProjectStudios {
  projectId: string;
  studios: Studio[];
}

/** What the catalog says of each studio of a pipeline. */
export function useStudioList(wsId: string, raw: readonly ProjectStudio[] | undefined): Studio[] {
  const catalog = useIssueStatuses(wsId);
  const labelOf = useStatusLabel(wsId);
  return useMemo(
    () =>
      (raw ?? []).map((studio) => {
        const key = studio.step_key;
        const entry = catalog.entryOf(key);
        const known = !!entry || isBuiltInIssueStatus(key);
        return {
          key,
          workflowId: studio.workflow_id,
          label: studio.own_name || (known ? labelOf(key) : studio.name || studio.workflow_name || key),
          known,
          category: catalog.categoryOf(key),
          icon: studio.own_icon || catalog.iconOf(key),
          color: paletteColor(catalog.colorOf(key)) ?? undefined,
          hex: entry?.color ?? null,
          total: studio.open ?? studio.total,
        };
      }),
    [raw, catalog, labelOf],
  );
}

/**
 * The studios to show for `projectId`. Null without a project, a pipeline or the
 * endpoint. While another project's pipeline loads, the former one stays, with
 * the project it belongs to, so that nothing jumps.
 */
export function useProjectStudios(wsId: string, projectId: string | null): ProjectStudios | null {
  const { data, isError } = useQuery(projectPipelineOptions(wsId, projectId ?? ""));
  const [kept, setKept] = useState<{ wsId: string; projectId: string; raw: ProjectStudio[] } | null>(null);
  let now = kept?.wsId === wsId ? kept : null;
  if (!projectId || isError) now = null;
  else if (data) now = data.studios.length > 0 ? { wsId, projectId, raw: data.studios } : null;
  if (now?.projectId !== kept?.projectId || now?.raw !== kept?.raw) setKept(now);
  const studios = useStudioList(wsId, now?.raw);
  return useMemo(() => (now ? { projectId: now.projectId, studios } : null), [now?.projectId, studios]); // eslint-disable-line react-hooks/exhaustive-deps
}
