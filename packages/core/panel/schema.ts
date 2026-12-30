import { z } from "zod";
import { PANEL_PLACE_KINDS, type PanelView } from "./types";

const place = z.enum(PANEL_PLACE_KINDS);

const block = z.object({
  id: z.string(),
  type: z.string(),
  size: z.enum(["half", "full"]).catch("full"),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const PanelViewSchema: z.ZodType<PanelView> = z.object({
  id: z.string(),
  workspace_id: z.string(),
  owner_id: z.string(),
  title: z.string(),
  slot: place.nullable().catch(null),
  place_kind: place,
  place_id: z.string().nullable(),
  kind: z.enum(["blocks", "page"]),
  blocks: z.array(block).catch([]),
  html: z.string().nullable(),
  created_by_type: z.enum(["member", "agent"]),
  created_by_id: z.string(),
  changed_by_type: z.enum(["member", "agent"]),
  changed_by_id: z.string(),
  revision: z.number(),
  can_undo: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
}) as z.ZodType<PanelView>;

export const PanelViewListSchema = z.array(PanelViewSchema);
