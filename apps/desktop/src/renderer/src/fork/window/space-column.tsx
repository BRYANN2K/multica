// The list at the left of the Studio frame, beside the pages that are not a task.

import { useCurrentWorkspace } from "@multica/core/paths";
import { StudioSpaceList } from "@multica/views/window/studio";
import { useSpaceUrl } from "./studio";

export function SpaceColumn() {
  const wsId = useCurrentWorkspace()?.id;
  const url = useSpaceUrl();
  if (!wsId || !url) return null;
  return (
    <div data-slot="window-space" className="flex w-56 shrink-0 flex-col border-r border-border">
      <StudioSpaceList wsId={wsId} url={url} />
    </div>
  );
}
