// Where the Studio frame stands: the project in view, its studios, and the one
// the address is on.

import { useEffect, useRef, useState } from "react";
import { useChatStore } from "@multica/core/chat";
import { useTaskStudio } from "@multica/views/window/studio-task";
import { litEntry, spaceEntryOf, useProjectStudios, type LitEntry, type ProjectStudios } from "@multica/views/window/studio";
import { isHomeUrl } from "@/stores/home-url";
import { splitTabUrl, useActiveGroup, useTabStore } from "@/stores/tab-store";
import { isToolUrl, pageSessionOf } from "@/stores/window-tabs";
import { issueRefOf, modeOfUrl } from "./model";

/** The page's address: a tool in front leaves it as it was. */
function useLitUrl(): string {
  const group = useActiveGroup();
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  if (!group || !front) return "";
  return isToolUrl(front.url) ? (pageSessionOf(group)?.url ?? "") : front.url;
}

export function useStudio(wsId: string): { shown: ProjectStudios | null; projectId: string | null; lit: LitEntry } {
  const projectId = useActiveGroup()?.projectId ?? null;
  const shown = useProjectStudios(wsId, projectId);
  const url = useLitUrl();
  const { pathname, suffix } = splitTabUrl(url);
  const ref = pathname.split("/")[2] === "issues" ? issueRefOf(url) : null;
  const at = useTaskStudio(ref ?? "");
  // The last studio stays lit while the next task is read.
  const [around, setAround] = useState<string | null>(null);
  const settled = !ref || at.state === "none" ? null : at.state === "studio" ? at.workflowId : around;
  if (settled !== around) setAround(settled);
  const lit = url
    ? litEntry({
        pathname,
        search: new URLSearchParams(suffix.split("#")[0]),
        home: isHomeUrl(url),
        mode: modeOfUrl(url),
        projectId: shown?.projectId ?? null,
        studios: shown?.studios ?? [],
        taskWorkflowId: settled,
      })
    : null;
  return { shown, projectId, lit };
}

/** The address of the page in front when it is one of the space, else null. */
export function useSpaceUrl(): string | null {
  const group = useActiveGroup();
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  return front && !isToolUrl(front.url) && spaceEntryOf(front.url) ? front.url : null;
}

/**
 * On the home, "in which project" and the project in view are one: arriving, the
 * home takes the project in view, and choosing one there moves the dock to it.
 */
export function useHomeProject(): void {
  const group = useActiveGroup();
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  const home = !!front && isHomeUrl(front.url);
  const picked = useChatStore((state) => state.selectedProjectId);
  /** What the home said last; undefined while elsewhere. */
  const said = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!home) {
      said.current = undefined;
      return;
    }
    const { activeWorkspaceSlug: slug, byWorkspace, setViewProject } = useTabStore.getState();
    const viewed = slug ? (byWorkspace[slug]?.projectId ?? null) : null;
    if (said.current === undefined && viewed) {
      said.current = viewed;
      useChatStore.getState().setSelectedProjectId(viewed);
    } else if (picked !== said.current) {
      said.current = picked;
      setViewProject(picked);
    }
  }, [home, picked]);
}
