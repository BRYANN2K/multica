"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { recordProjectUse } from "@multica/core/projects";
import { useNavigation } from "../../navigation";
import { useInWindow } from "../../window/window-host";

/**
 * In the full window a project is not a place of its own: its address leads to
 * the factory filtered on it. The page stays for the one thing only it has, the
 * discussion with the lead agent.
 */
export function ProjectWindowDoor({ projectId, children }: { projectId: string; children: ReactNode }) {
  const inWindow = useInWindow();
  const router = useNavigation();
  const paths = useWorkspacePaths();
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  // Read once: the page rewrites its own address while it is used.
  const [discussion] = useState(
    () => router.searchParams.has("chat") || router.searchParams.get("tab") === "chat",
  );
  const away = inWindow && !discussion;

  useEffect(() => {
    if (!away) return;
    recordProjectUse(userId, wsId, projectId);
    const asked = router.searchParams;
    const tab = asked.get("tab");
    const view = asked.get("view");
    const layout = asked.get("layout");
    const kept = new URLSearchParams(view ? { view } : { project: projectId });
    if (layout) kept.set("layout", layout);
    // A saved view belongs to the project's own board.
    router.replace(`${view ? paths.projectFactory(projectId) : paths.factory()}?${kept}`);
    // Its description and activity are in the settings now.
    if (tab === "overview" || tab === "activity") {
      useModalStore.getState().open("project-settings", { project_id: projectId });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival
  }, [away]);

  return away ? null : children;
}
