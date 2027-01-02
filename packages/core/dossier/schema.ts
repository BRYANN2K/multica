import { z } from "zod";
import { kindOf, type DossierSection } from "./format";

/** One section as the server reads it, with who wrote it last. */
export interface IssueDossierSection extends DossierSection {
  /** Sent back as the base of a write. */
  version: string;
  updated_at: string | null;
  updated_by_type: string | null;
  updated_by_id: string | null;
}

export interface IssueDossier {
  revision: number;
  /** The starting point it was laid out from. */
  start_key: string | null;
  /** What an audit was asked to look at. */
  areas: string[];
  preamble: string;
  sections: IssueDossierSection[];
}

export interface DossierSectionVersion {
  revision: number;
  content: string;
  updated_at: string;
  updated_by_type: string | null;
  updated_by_id: string | null;
}

const text = z.string().nullish().catch(null).transform((v) => v || null);
const written = { updated_at: text, updated_by_type: text, updated_by_id: text };

export const IssueDossierSectionSchema = z
  .object({
    key: z.string(),
    title: z.string().catch(""),
    kind: z.string().optional().catch(undefined),
    content: z.string().catch(""),
    version: z.string().catch(""),
    ...written,
  })
  .transform(({ content, kind, ...section }): IssueDossierSection => ({ ...section, kind: kindOf(kind), body: content }));

export const IssueDossierSchema = z.object({
  revision: z.number().catch(0),
  start_key: text,
  areas: z.array(z.string()).nullish().catch([]).transform((v) => v ?? []),
  preamble: z.string().catch(""),
  sections: z.array(IssueDossierSectionSchema).catch([]),
});

export const EMPTY_ISSUE_DOSSIER: IssueDossier = { revision: 0, start_key: null, areas: [], preamble: "", sections: [] };

export const DossierVersionsSchema = z.object({
  versions: z
    .array(z.object({ revision: z.number().catch(0), content: z.string().catch(""), ...written, updated_at: z.string().catch("") }))
    .catch([]),
});

/** What a refused write says: the section as it is now. */
export const SectionConflictSchema = z.object({ code: z.literal("section_changed"), content: z.string(), version: z.string() });

/** The answer of a write. Without the new version the next write would be refused, so it must be readable. */
export const WrittenSectionSchema = z.object({ section: IssueDossierSectionSchema });
