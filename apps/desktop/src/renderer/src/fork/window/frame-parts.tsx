// The pieces of the full window that the shell places around its page.

import { isV1SettingsPath } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { V1SettingsSidebar } from "@multica/views/layout";
import { useRenderedRouteStore } from "@/stores/rendered-route-store";
import { useBesideReturn, useModeMemory, useViewProject } from "./frame";
import { useModeKeys } from "./keys";
import { RecentSwitcher } from "./recent-switcher";
import { TopBar } from "./top-bar";

export function FrameTop() {
  useModeMemory();
  useViewProject();
  useModeKeys();
  useBesideReturn();
  return (
    <>
      <TopBar />
      <RecentSwitcher />
    </>
  );
}

/** The settings pages have no list of their own: the sidebar held it. */
export function FrameSettingsNav() {
  const paths = useWorkspacePaths();
  const pathname = useRenderedRouteStore((state) => state.pathname);
  const { isCompact } = useSidebar();
  if (isCompact || !pathname || !isV1SettingsPath(pathname, paths)) return null;
  return (
    <div data-slot="window-settings-nav" className="flex w-60 shrink-0 flex-col border-r pt-2">
      <V1SettingsSidebar showCollapseButton={false} />
    </div>
  );
}
