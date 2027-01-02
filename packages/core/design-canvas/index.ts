/**
 * Addresses of a project's design canvas: `<origin>/c/<canvas_id>`, optionally
 * pointing at one frame and one element with `?frame=<id>&element=<id>`.
 */
import type { DesignCanvasResourceRef, ProjectResource } from "../types";

export interface CanvasLocation {
  canvasId: string;
  frameId?: string;
  elementId?: string;
}

const ID = /^[A-Za-z0-9_-]+$/;
// Keep in sync with designCanvasPath in server/internal/handler/project_resource.go.
const CANVAS_PATH = /^\/c\/([A-Za-z0-9_-]+)\/?$/;

function parseCanvasUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const canvasId = CANVAS_PATH.exec(url.pathname)?.[1];
  return canvasId ? { origin: url.origin, canvasId, params: url.searchParams } : null;
}

/** `origin + /c/<id>` for an acceptable canvas address, else null. */
export function normalizeCanvasUrl(value: string): string | null {
  const parsed = parseCanvasUrl(value);
  return parsed ? `${parsed.origin}/c/${parsed.canvasId}` : null;
}

/**
 * What `currentUrl` shows, relative to the project's canvas. Null off the
 * canvas origin or off a canvas page. Another canvas of the same origin comes
 * back with its own `canvasId`, so callers can tell.
 */
export function parseCanvasLocation(currentUrl: string, canvasUrl: string): CanvasLocation | null {
  const current = parseCanvasUrl(currentUrl);
  if (!current || current.origin !== parseCanvasUrl(canvasUrl)?.origin) return null;

  const location: CanvasLocation = { canvasId: current.canvasId };
  const frameId = current.params.get("frame");
  if (frameId === null) return location;
  if (!ID.test(frameId)) return null;
  location.frameId = frameId;

  const elementId = current.params.get("element");
  if (elementId === null) return location;
  if (!ID.test(elementId)) return null;
  location.elementId = elementId;
  return location;
}

/** The exact address of a location on the project's canvas origin. */
export function canvasLink(canvasUrl: string, location: CanvasLocation): string | null {
  const canvas = parseCanvasUrl(canvasUrl);
  const { canvasId, frameId, elementId } = location;
  if (!canvas || !ID.test(canvasId)) return null;
  const url = new URL(`/c/${canvasId}`, canvas.origin);
  if (frameId !== undefined) {
    if (!ID.test(frameId)) return null;
    url.searchParams.set("frame", frameId);
    if (elementId !== undefined) {
      if (!ID.test(elementId)) return null;
      url.searchParams.set("element", elementId);
    }
  }
  return url.toString();
}

export type DesignCanvasResource = ProjectResource & { resource_ref: DesignCanvasResourceRef };

export function isDesignCanvasResource(resource: ProjectResource): resource is DesignCanvasResource {
  return (
    resource.resource_type === "design_canvas" &&
    typeof (resource.resource_ref as { url?: unknown }).url === "string"
  );
}

/**
 * The canvas a studio page shows: the first by position assigned to that
 * workflow, else the first assigned to none.
 */
export function selectProjectCanvas(
  resources: readonly ProjectResource[],
  workflowId?: string | null,
): DesignCanvasResource | null {
  const canvases = resources.filter(isDesignCanvasResource).sort((a, b) => a.position - b.position);
  return (
    (workflowId ? canvases.find((c) => c.resource_ref.workflow_id === workflowId) : undefined) ??
    canvases.find((c) => !c.resource_ref.workflow_id) ??
    null
  );
}

export {
  isLocalhostHost,
  isAllowedCanvasOrigin,
  canvasOriginOf,
  isCanvasAllowlistedRoute,
  validateCanvasRequestUrl,
  type CanvasRequestValidation,
} from "./origin";

export { sanitizeCanvasText, extractElementLabelFromHtml } from "./sanitize";

export {
  parseCanvasMe,
  parseCanvasMetaList,
  parseCanvasFrame,
  parseCanvasOverview,
  parseCanvasConflict,
  resolveFrameStatus,
  type CanvasFrameStatusCategory,
  type CanvasFrameStatusDef,
  type CanvasFrameApproval,
  type CanvasFrameSummary,
  type CanvasMetaSummary,
  type CanvasComponentSummary,
  type CanvasTokenSummary,
  type CanvasOverviewSummary,
  type CanvasUserSummary,
} from "./schemas";

export {
  MAX_LIVE_CANVASES,
  createCanvasPoolState,
  activateCanvas,
  deactivateCanvas,
  recordCanvasUrl,
  canvasTarget,
  evictCanvas,
  type CanvasPoolEntry,
  type CanvasPoolState,
} from "./pool";

export {
  createSelectionTracker,
  type CanvasLiveContextValue,
  type CanvasSelectionSnapshot,
  type CanvasPlainLabels,
  type FrameLookupResult,
  type CanvasNameLookupResult,
  type SelectionTrackerOptions,
  type SelectionTracker,
} from "./selection";

export {
  extractTaskFrameRefs,
  parseBriefExpectedStates,
  matchBriefStatesForFrame,
  type BriefScreenExpectation,
  type FrameStateStatus,
} from "./brief-states";

export {
  DEFAULT_DESIGN_FILE,
  designFileHasError,
  designFileOf,
  githubFileUrl,
  fileChange,
  proposedRules,
  type DesignFile,
  type FileChange,
} from "./design-file";

export {
  designHandoff,
  designSystemUse,
  studioAfter,
  type DesignHandoffContract,
  type HandoffScreen,
} from "./handoff";
