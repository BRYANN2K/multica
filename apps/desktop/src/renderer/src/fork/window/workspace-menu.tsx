// The workspace menu of the top bar: the workspaces. The pages are reached from
// the switch, the side list and the search.

import type { CSSProperties } from "react";
import { RailWorkspaces } from "@multica/views/layout";

export function WorkspaceMenu() {
  return (
    <div className="min-w-0" style={{ WebkitAppRegion: "no-drag" } as CSSProperties}>
      <RailWorkspaces
        variant="row"
        // Below 901 px there is no room for the name: the avatar stands for it, alone,
        // so nothing spills onto the buttons beside it.
        className="max-[900px]:gap-0 max-[900px]:px-0.5 max-[900px]:[&>.truncate]:sr-only max-[900px]:[&>svg]:hidden"
      />
    </div>
  );
}
