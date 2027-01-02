// The rules of the Studio dock, with nothing drawn: what is lit, how it folds,
// which floor a studio stands on, and whether a task changed studio.

import type { PlaceOrder, WindowMode } from "@multica/core/window";

export type LitEntry = "home" | "inbox" | "issues" | "automations" | "factory" | "pipeline" | { studio: string } | null;

export interface LitInput {
  /** The address of the page in front. */
  pathname: string;
  search: URLSearchParams;
  home: boolean;
  /** The mode the address belongs to, as the former frame lights it. */
  mode: WindowMode | null;
  /** The project the dock is about, and its studios; none without a pipeline. */
  projectId: string | null;
  studios: readonly { key: string; workflowId: string }[];
  /** The studio of the task the page is about, as its workflow. */
  taskWorkflowId?: string | null;
}

/** The entry the address says one is on. Nothing is kept: Back and Forward follow. */
export function litEntry({ pathname, search, home, mode, projectId, studios, taskWorkflowId }: LitInput): LitEntry {
  if (home) return "home";
  // The numbers are a page of the space, though the factory draws them.
  if (search.get("measures") === "1") return null;
  if (mode === "pilot") return "inbox";
  if (pathname.split("/")[2] === "tracker") return "issues";
  if (pathname.split("/")[2] === "autopilots") return "automations";
  if (studios.length === 0) return mode === "tasks" ? "factory" : null;
  const [, , page, id, sub] = pathname.split("/");
  if (page === "issues" && id) {
    const around = studios.find((candidate) => candidate.workflowId === taskWorkflowId);
    return around ? { studio: around.key } : null;
  }
  const own = page === "projects" && !!id && (!sub || sub === "factory");
  // `/issues` is the factory's page under its older address.
  const factory = (page === "factory" || page === "issues") && !id;
  const project = own ? decodeURIComponent(id) : factory ? search.get("project") : null;
  if (!project || project !== projectId) return null;
  // The project's own page says no studio: only its factory reads the parameter.
  const wanted = page === "projects" && sub !== "factory" ? null : search.get("factory");
  const studio = studios.find((candidate) => candidate.workflowId === wanted);
  return studio ? { studio: studio.key } : "pipeline";
}

export type DockFold = "full" | "compact" | "menu";

/**
 * How the dock fits in `room` pixels, from the widths it has unfolded and with
 * only the active label. Unmeasured, it is unfolded.
 */
export function foldOf(room: number, full: number, compact: number): DockFold {
  if (room <= 0 || full <= room) return "full";
  return compact <= room ? "compact" : "menu";
}

/** The floors a studio can stand on: all but the hall, which is the home's. */
const FLOORS = ["chat", "review", "tasks", "pilot"] as const satisfies readonly PlaceOrder[];

/** A studio's floor is that of its rank in the chain, never of its name. */
export const floorOfRank = (rank: number): PlaceOrder => FLOORS[rank % FLOORS.length]!;

/** The studio a task left and the one it entered, by how many each one holds. */
export function studioMove(
  before: readonly { key: string; total: number }[],
  after: readonly { key: string; total: number }[],
): { from: string; to: string } | null {
  const held = new Map(before.map((studio) => [studio.key, studio.total]));
  const from = after.find((studio) => studio.total < (held.get(studio.key) ?? studio.total));
  const to = after.find((studio) => studio.total > (held.get(studio.key) ?? studio.total));
  return from && to ? { from: from.key, to: to.key } : null;
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** The angle of a `#rrggbb` on the oklch wheel, which the place's waves take. */
export function hueOfHex(hex: string | null | undefined): number | undefined {
  const found = /^#?([0-9a-f]{6})$/i.exec(hex?.trim() ?? "");
  if (!found) return undefined;
  const n = parseInt(found[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => linear(c / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
}
