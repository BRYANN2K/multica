// Follows the tab in front: the project it belongs to decides which folders
// the workbench offers, and its issue is where notes go by default.

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCurrentWorkspace } from "@multica/core/paths";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { splitTabUrl, useActiveTabUrl } from "@/stores/tab-store";
import { useAgentTabs } from "./shared/agent-tabs";
import { useWorkbenchStore } from "./shared/workbench-store";
import { useFarewells } from "./terminal/farewells";
import { startTerminals } from "./terminal/terminal-registry";

/** The project or issue a tab address names. */
export function routeSubject(url: string): { projectId?: string; issueId?: string } {
  const { pathname, suffix } = splitTabUrl(url);
  const [, , segment, id] = pathname.split("/");
  if (segment === "projects" && id) return { projectId: id };
  if ((segment === "issues" || segment === "review") && id) return { issueId: id };
  if (segment === "inbox") {
    const issueId = new URLSearchParams(suffix.split("#")[0]).get("issue");
    if (issueId) return { issueId };
  }
  return {};
}

export function WorkbenchSync() {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const url = useActiveTabUrl() ?? "";
  const subject = useMemo(() => routeSubject(url), [url]);
  const lastProjectId = useWorkbenchStore((state) => state.lastProjectId);
  const setContext = useWorkbenchStore((state) => state.setContext);
  const setLastIssue = useWorkbenchStore((state) => state.setLastIssue);

  useAgentTabs();
  useEffect(startTerminals, []);
  useFarewells();

  const { data: issue } = useQuery({
    ...issueDetailOptions(wsId, subject.issueId ?? ""),
    enabled: Boolean(wsId && subject.issueId),
  });
  const { data: projects } = useQuery({ ...projectListOptions(wsId), enabled: Boolean(wsId) });

  // Tabs that belong to no project keep the last one: opening Diffs from an
  // issue must not switch folders.
  const wanted = subject.projectId ?? issue?.project_id ?? lastProjectId;
  const project = projects?.find((candidate) => candidate.id === wanted) ?? projects?.[0];
  const { data: resources } = useQuery({
    ...projectResourcesOptions(wsId, project?.id ?? ""),
    enabled: Boolean(wsId && project),
  });

  useEffect(() => {
    if (subject.issueId && issue) setLastIssue(issue.id);
  }, [subject.issueId, issue, setLastIssue]);

  useEffect(() => {
    if (!project || !resources) return;
    const values = (type: string, key: string) =>
      resources.flatMap((resource) => {
        const value = (resource.resource_ref as Record<string, unknown> | undefined)?.[key];
        return resource.resource_type === type && typeof value === "string" && value.trim() ? [value.trim()] : [];
      });
    setContext({
      projectId: project.id,
      title: project.title,
      repoUrls: values("github_repo", "url"),
      localDirs: values("local_directory", "local_path"),
    });
  }, [project, resources, setContext]);

  return null;
}
