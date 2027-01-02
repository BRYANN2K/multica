// Where a notification of the system leads in the Studio frame: to the task it
// is about, in its studio, and to the Inbox for everything else.

import type { QueryClient } from "@tanstack/react-query";
import type { SystemNotificationPayload } from "@multica/core/platform";
import { issueRouteRef, paths } from "@multica/core/paths";
import { useWindowStore } from "@multica/core/window";
import { workspaceListOptions } from "@multica/core/workspace";
import { readTaskStudio } from "@multica/views/window/studio-task";

type Notified = Pick<SystemNotificationPayload, "slug" | "issueKey">;

/** `path` is where it leads in the other frame, and what is left when the task cannot be read. */
export async function openNotified(client: QueryClient, { slug, issueKey }: Notified, path: string): Promise<string> {
  const { enabled, frame } = useWindowStore.getState();
  if (!enabled || frame !== "studio" || !issueKey || path !== `${paths.workspace(slug).inbox()}?issue=${encodeURIComponent(issueKey)}`) {
    return path;
  }
  try {
    const workspace = (await client.ensureQueryData(workspaceListOptions())).find((entry) => entry.slug === slug);
    const at = workspace && (await readTaskStudio(client, workspace.id, issueKey));
    return at ? paths.workspace(slug).issueDetail(issueRouteRef(at.issue)) : path;
  } catch {
    return path;
  }
}
