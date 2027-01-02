"use client";

/**
 * What a merge is called, on its button and in the line that asks for it: a
 * version goes to the next place of its road, anything else into a branch.
 */
import { useQuery } from "@tanstack/react-query";
import { issueVersionOptions } from "@multica/core/delivery/queries";
import { versionStops } from "@multica/core/delivery/roads";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Issue } from "@multica/core/types";
import { useT } from "../i18n";

export interface MergeWords {
  /** Of the button; absent while nobody knows where it goes. */
  label?: string;
  question?: string;
  /** The merge sends a version on its road. */
  promotes: boolean;
}

export function useMergeWords(issue: Pick<Issue, "id"> | null | undefined, branch?: string): MergeWords {
  const { t } = useT("delivery");
  const { t: tWindow } = useT("window");
  const { t: tPilot } = useT("pilot");
  const { data } = useQuery({ ...issueVersionOptions(useWorkspaceId(), issue?.id ?? ""), enabled: !!issue });
  const version = data?.version;
  const stop = version ? versionStops(version.road, version.arrivals).find((one) => one.state === "next") : undefined;
  if (stop) {
    return {
      label: stop.name ? t(($) => $.version.promote_named, { name: stop.name }) : t(($) => $.version.promote, { branch: stop.branch }),
      question: stop.name ? t(($) => $.version.promote_question_named, { name: stop.name }) : t(($) => $.version.promote_question, { branch: stop.branch }),
      promotes: true,
    };
  }
  if (!branch) return { promotes: false };
  return { label: tWindow(($) => $.task.merge_into, { branch }), question: tPilot(($) => $.desk.line.review_into, { branch }), promotes: false };
}
