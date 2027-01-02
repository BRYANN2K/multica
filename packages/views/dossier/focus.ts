"use client";

/** The part of a dossier being talked about: picked in the centre, carried by the next message of the chat. */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseDossier } from "@multica/core/dossier";
import { useDossierFocus } from "@multica/core/dossier/focus-store";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { ChatLiveContext } from "../chat/components/chat-live-context";
import { useT } from "../i18n";
import { useNavigation } from "../navigation";

/** What `TaskChat` takes as `liveContext` beside a dossier; null while no part is picked. */
export function useDossierLiveContext(issueId: string): ChatLiveContext | null {
  const { t } = useT("dossier");
  const paths = useWorkspacePaths();
  const { getShareableUrl } = useNavigation();
  const key = useDossierFocus((s) => s.picked[issueId]) ?? null;
  const { data: issue } = useQuery(issueDetailOptions(useWorkspaceId(), issueId));
  return useMemo(() => {
    const section = key ? parseDossier(issue?.description).sections.find((s) => s.key === key) : undefined;
    if (!issue || !section) return null;
    return {
      key: `dossier:${issueId}:${section.key}`,
      label: section.title,
      detail: t(($) => $.view.chip),
      href: `${getShareableUrl(paths.issueDetail(issueRouteRef(issue)))}?section=${encodeURIComponent(section.key)}`,
    };
  }, [issue, issueId, key, paths, getShareableUrl, t]);
}
