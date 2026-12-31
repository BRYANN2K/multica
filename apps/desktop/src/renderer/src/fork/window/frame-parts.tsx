// The pieces of the full window that the shell places around its page.

import { isV1SettingsPath } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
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

/**
 * The settings pages have no list of their own: the sidebar held it. It stays in
 * a narrow window, where the side list is a sheet; under `md` the page has its
 * own picker.
 */
export function FrameSettingsNav() {
  const paths = useWorkspacePaths();
  const pathname = useRenderedRouteStore((state) => state.pathname);
  if (!pathname || !isV1SettingsPath(pathname, paths)) return null;
  return (
    <div data-slot="window-settings-nav" className="hidden w-52 shrink-0 flex-col border-r pt-2 md:flex min-[901px]:w-60">
      <V1SettingsSidebar showCollapseButton={false} />
    </div>
  );
}
