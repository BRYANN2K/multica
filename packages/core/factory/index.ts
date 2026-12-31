// Stand-in until the server queries of the factory land here: with no counts,
// the window works them out from what it already has.

import type { WindowCounts } from "../types/factory";

export function useWindowCounts(_wsId: string): { data: WindowCounts | undefined } {
  return { data: undefined };
}
