// `/autopilots` in the Studio frame: the automations of the project in view,
// with the one shown in the address. Elsewhere, and for a guest, the page as it was.

import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { AutopilotsPage } from "@multica/views/autopilots/components";
import { useNavigation } from "@multica/views/navigation";
import { AutomationsPage } from "@multica/views/window/automations";
import { useActiveGroup } from "@/stores/tab-store";
import { useStudioFrame } from "./routes";

const SHOWN = "automation";

export function AutomationsRoute() {
  const studio = useStudioFrame();
  const guest = useIsGuest(useWorkspaceId());
  const projectId = useActiveGroup()?.projectId ?? null;
  const paths = useWorkspacePaths();
  const { push, searchParams } = useNavigation();
  if (!studio || guest) return <AutopilotsPage />;
  return (
    <AutomationsPage
      projectId={projectId}
      selectedId={searchParams.get(SHOWN)}
      onSelect={(id) => push(id ? `${paths.autopilots()}?${new URLSearchParams({ [SHOWN]: id })}` : paths.autopilots())}
    />
  );
}
