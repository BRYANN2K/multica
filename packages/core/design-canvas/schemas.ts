/**
 * Lenient Zod schemas for every payload read from a design canvas server.
 *
 * Unknown fields are ignored, optional fields carry safe defaults, and unknown
 * status categories fall back to `"draft"`, so a newer canvas server never
 * breaks the desktop client.
 */
import { z } from "zod";
import { parseWithFallback } from "../api/schema";
import { sanitizeCanvasText } from "./sanitize";

export type CanvasFrameStatusCategory = "draft" | "review" | "approved" | "done";

export interface CanvasFrameStatusDef {
  id: string;
  name: string;
  category: CanvasFrameStatusCategory;
}

export interface CanvasFrameApproval {
  status: string;
  statusId?: string;
  category?: CanvasFrameStatusCategory;
  reopened?: boolean;
  approvedBy?: string;
  approvedAt?: number;
  approvedFrameUpdatedAt?: number;
}

export interface CanvasFrameSummary {
  id: string;
  canvasId: string;
  pageId?: string;
  name: string;
  width: number;
  height: number;
  updatedAt: number;
  hidden?: boolean;
  approval: CanvasFrameApproval | null;
  /** Optional open-note count when the server provides one cheaply. */
  noteCount?: number;
  /** Components it uses or defines; known only from a read of the whole canvas. */
  componentIds?: string[];
}

export interface CanvasComponentSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Comes from another canvas's library. */
  imported: boolean;
  /** The source file the canvas links it to. */
  codePath?: string;
}

export interface CanvasTokenSummary {
  name: string;
  type: string;
  updatedAt: number;
}

export interface CanvasMetaSummary {
  id: string;
  name: string;
  updatedAt: number;
  frameCount: number;
}

export interface CanvasOverviewSummary {
  id: string;
  name: string;
  role: string;
  frames: CanvasFrameSummary[];
  frameStatuses: CanvasFrameStatusDef[];
  components?: CanvasComponentSummary[];
  tokens?: CanvasTokenSummary[];
}

export interface CanvasUserSummary {
  id: string;
  name: string;
}

function normalizeCategory(value: string | undefined, legacyStatus?: string): CanvasFrameStatusCategory {
  if (value === "draft" || value === "review" || value === "approved" || value === "done") {
    return value;
  }
  if (legacyStatus === "ready_for_dev") return "approved";
  if (legacyStatus === "needs_review") return "review";
  return "draft";
}

const RawMeSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
});

const RawCanvasMetaSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  updatedAt: z.number().optional(),
  frameCount: z.number().optional(),
});

const RawFrameStatusSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  category: z.string().optional(),
});

const RawApprovalSchema = z.object({
  status: z.string().optional(),
  statusId: z.string().optional(),
  category: z.string().optional(),
  reopened: z.boolean().optional(),
  approvedBy: z.string().optional(),
  approvedAt: z.number().optional(),
  approvedFrameUpdatedAt: z.number().optional(),
});

const RawFrameSchema = z.object({
  id: z.string(),
  canvasId: z.string().optional(),
  pageId: z.string().optional(),
  name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  updatedAt: z.number().optional(),
  hidden: z.boolean().optional(),
  html: z.string().optional(),
  approval: RawApprovalSchema.nullable().optional(),
  noteCount: z.number().int().nonnegative().optional(),
  openCommentCount: z.number().int().nonnegative().optional(),
});

const RawCanvasOverviewSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  role: z.string().optional(),
  frames: z.array(z.unknown()).optional(),
  frameStatuses: z.array(z.unknown()).optional(),
  components: z.array(z.unknown()).optional().catch(undefined),
  tokens: z.array(z.unknown()).optional().catch(undefined),
});

const RawComponentSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  createdAt: z.number().catch(0),
  updatedAt: z.number().catch(0),
  source: z.unknown().optional(),
  code: z.object({ path: z.string().optional() }).optional().catch(undefined),
});

const RawTokenSchema = z.object({
  name: z.string(),
  type: z.string().catch(""),
  updatedAt: z.number().catch(0),
});

const COMPONENT_MARK = /\bdata-doop-(?:component|instance)\s*=\s*["']([A-Za-z0-9_-]{1,120})["']/g;

/** The components marked in a frame's markup. */
function componentsIn(html: string | undefined): string[] {
  return [...new Set([...(html ?? "").matchAll(COMPONENT_MARK)].map((match) => match[1]!))];
}

const RawConflictSchema = z.object({
  error: z.string().optional(),
  frame: z.unknown().optional(),
});

export function parseCanvasMe(data: unknown): CanvasUserSummary | null {
  const parsed = parseWithFallback<z.infer<typeof RawMeSchema> | null>(data, RawMeSchema, null, {
    endpoint: "design-canvas:me",
  });
  if (!parsed) return null;
  return {
    id: parsed.id,
    name: sanitizeCanvasText(parsed.name, 120),
  };
}

export function parseCanvasMetaList(data: unknown): CanvasMetaSummary[] {
  const list = parseWithFallback<unknown[]>(data, z.array(z.unknown()), [], {
    endpoint: "design-canvas:list",
  });
  const out: CanvasMetaSummary[] = [];
  for (const item of list) {
    const parsed = RawCanvasMetaSchema.safeParse(item);
    if (!parsed.success) continue;
    out.push({
      id: parsed.data.id,
      name: sanitizeCanvasText(parsed.data.name, 160),
      updatedAt: parsed.data.updatedAt ?? 0,
      frameCount: parsed.data.frameCount ?? 0,
    });
  }
  return out;
}

function toApproval(raw: z.infer<typeof RawApprovalSchema> | null | undefined): CanvasFrameApproval | null {
  if (!raw) return null;
  return {
    status: raw.status ?? "draft",
    ...(raw.statusId ? { statusId: raw.statusId } : {}),
    category: normalizeCategory(raw.category, raw.status),
    ...(raw.reopened ? { reopened: true } : {}),
    ...(raw.approvedBy ? { approvedBy: sanitizeCanvasText(raw.approvedBy, 120) } : {}),
    ...(typeof raw.approvedAt === "number" ? { approvedAt: raw.approvedAt } : {}),
    ...(typeof raw.approvedFrameUpdatedAt === "number"
      ? { approvedFrameUpdatedAt: raw.approvedFrameUpdatedAt }
      : {}),
  };
}

export function parseCanvasFrame(
  data: unknown,
  fallbackCanvasId = "",
): { summary: CanvasFrameSummary; html: string } | null {
  const parsed = parseWithFallback<z.infer<typeof RawFrameSchema> | null>(data, RawFrameSchema, null, {
    endpoint: "design-canvas:frame",
  });
  if (!parsed) return null;
  const noteCount = parsed.noteCount ?? parsed.openCommentCount;
  return {
    summary: {
      id: parsed.id,
      canvasId: parsed.canvasId ?? fallbackCanvasId,
      ...(parsed.pageId ? { pageId: parsed.pageId } : {}),
      name: sanitizeCanvasText(parsed.name, 160),
      width: parsed.width ?? 0,
      height: parsed.height ?? 0,
      updatedAt: parsed.updatedAt ?? 0,
      ...(parsed.hidden ? { hidden: true } : {}),
      approval: toApproval(parsed.approval),
      ...(typeof noteCount === "number" ? { noteCount } : {}),
    },
    html: parsed.html ?? "",
  };
}

export function parseCanvasOverview(data: unknown): CanvasOverviewSummary | null {
  const parsed = parseWithFallback<z.infer<typeof RawCanvasOverviewSchema> | null>(
    data,
    RawCanvasOverviewSchema,
    null,
    { endpoint: "design-canvas:overview" },
  );
  if (!parsed) return null;

  const frames: CanvasFrameSummary[] = [];
  for (const item of parsed.frames ?? []) {
    const frame = RawFrameSchema.safeParse(item);
    if (!frame.success) continue;
    const noteCount = frame.data.noteCount ?? frame.data.openCommentCount;
    // Deliberately drop `html` immediately so megabytes of markup are never cached.
    frames.push({
      id: frame.data.id,
      canvasId: frame.data.canvasId ?? parsed.id,
      ...(frame.data.pageId ? { pageId: frame.data.pageId } : {}),
      name: sanitizeCanvasText(frame.data.name, 160),
      componentIds: componentsIn(frame.data.html),
      width: frame.data.width ?? 0,
      height: frame.data.height ?? 0,
      updatedAt: frame.data.updatedAt ?? 0,
      ...(frame.data.hidden ? { hidden: true } : {}),
      approval: toApproval(frame.data.approval),
      ...(typeof noteCount === "number" ? { noteCount } : {}),
    });
  }

  const frameStatuses: CanvasFrameStatusDef[] = [];
  for (const item of parsed.frameStatuses ?? []) {
    const status = RawFrameStatusSchema.safeParse(item);
    if (!status.success) continue;
    const name = sanitizeCanvasText(status.data.name, 64);
    if (!name) continue;
    frameStatuses.push({
      id: status.data.id,
      name,
      category: normalizeCategory(status.data.category),
    });
  }

  return {
    id: parsed.id,
    name: sanitizeCanvasText(parsed.name, 160),
    role: parsed.role ?? "view",
    frames,
    frameStatuses,
    components: (parsed.components ?? []).flatMap((item) => {
      const component = RawComponentSchema.safeParse(item);
      if (!component.success) return [];
      const { id, name, createdAt, updatedAt, source, code } = component.data;
      const codePath = sanitizeCanvasText(code?.path, 255);
      return [
        { id, name: sanitizeCanvasText(name, 120), createdAt, updatedAt, imported: !!source, ...(codePath ? { codePath } : {}) },
      ];
    }),
    tokens: (parsed.tokens ?? []).flatMap((item) => {
      const token = RawTokenSchema.safeParse(item);
      if (!token.success) return [];
      const name = sanitizeCanvasText(token.data.name, 120);
      return name ? [{ name, type: sanitizeCanvasText(token.data.type, 40), updatedAt: token.data.updatedAt }] : [];
    }),
  };
}

export function parseCanvasConflict(data: unknown): { error: string; frame: CanvasFrameSummary | null } {
  const parsed = parseWithFallback<z.infer<typeof RawConflictSchema>>(data, RawConflictSchema, {}, {
    endpoint: "design-canvas:conflict",
  });
  const frame = parsed.frame ? parseCanvasFrame(parsed.frame)?.summary ?? null : null;
  return {
    error: sanitizeCanvasText(parsed.error, 240),
    frame,
  };
}

/** Resolve the status definition and category of a frame from the canvas's list. */
export function resolveFrameStatus(
  approval: CanvasFrameApproval | null | undefined,
  statuses: readonly CanvasFrameStatusDef[],
): { id: string; name: string | null; category: CanvasFrameStatusCategory } {
  const category = normalizeCategory(approval?.category, approval?.status);
  if (approval?.statusId) {
    const exact = statuses.find((s) => s.id === approval.statusId);
    if (exact) return { id: exact.id, name: exact.name, category: exact.category };
  }
  const byCategory = statuses.find((s) => s.category === category);
  if (byCategory) return { id: byCategory.id, name: byCategory.name, category: byCategory.category };
  return { id: approval?.statusId ?? category, name: null, category };
}
