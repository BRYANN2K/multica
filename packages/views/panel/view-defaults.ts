import type { PanelBlock, PanelPlaceKind } from "@multica/core/panel";
import type { BlockType } from "./block-types";

const full = (type: BlockType): PanelBlock => ({ id: type, type, size: "full" });
const half = (type: BlockType): PanelBlock => ({ id: type, type, size: "half" });

/**
 * The usual view of each place, before anyone arranges it. A block with nothing
 * true to say stays hidden, so a list may name more than a screen shows.
 */
export const DEFAULT_BLOCKS: Record<PanelPlaceKind, PanelBlock[]> = {
  overview: [
    full("counts"),
    half("machines"),
    half("quotas"),
    half("release"),
    half("terminals"),
    full("nobody"),
    full("train"),
    full("agents"),
  ],
  issue: [
    full("properties"),
    half("pull_requests"),
    half("try"),
    full("runs"),
    full("linked"),
    full("relations"),
    full("deliverables"),
    full("wakeups"),
    full("time"),
  ],
  chat: [full("pull_requests"), full("tasks"), full("wakeups"), full("files")],
  terminal: [full("terminals"), full("machines")],
  browser: [full("terminals"), full("machines")],
  file: [full("runs"), full("agents")],
};
