"use client";

/** The roads of a repository beside its other settings, where the server knows them. */

import { useQuery } from "@tanstack/react-query";
import { projectVersionsOptions } from "@multica/core/delivery/queries";
import { roadsOf } from "@multica/core/delivery/roads";
import type { ProjectResource } from "@multica/core/types";
import { Milestone } from "@multica/ui/icons";
import { useT } from "../i18n";
import { openRoads } from "./open";

export function RoadsChip({ resource, className }: { resource: ProjectResource; className: string }) {
  const { t } = useT("delivery");
  const { data } = useQuery(projectVersionsOptions(resource.workspace_id, resource.project_id));
  if (!data?.supported) return null;
  const count = roadsOf(resource).length;
  return (
    <button type="button" title={t(($) => $.roads.title)} className={className} onClick={() => openRoads(resource.project_id)}>
      <Milestone aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{count ? t(($) => $.roads.count, { count }) : t(($) => $.roads.chip_none)}</span>
    </button>
  );
}
