/**
 * Starting points a person can add and then rewrite. Their words come from the
 * reader's language when chosen, and belong to the workflow from then on:
 * nothing is ever recognized by them.
 */

import { PALETTE_PRESETS } from "@multica/core/appearance";
import type { DossierSectionTemplate, SectionKind, StartingPoint } from "@multica/core/types";

export type StartingTemplateId = "feature" | "bug" | "decision" | "audit";

interface Shape {
  id: StartingTemplateId;
  icon: string;
  color: string;
  fields: { key: string; long?: boolean }[];
  sections: { key: string; kind: SectionKind }[];
  areas?: { key: string; icon: string; color: string }[];
}

export const STARTING_TEMPLATES: readonly Shape[] = [
  {
    id: "feature",
    icon: "lightbulb",
    color: PALETTE_PRESETS.purple,
    fields: [{ key: "appetite" }],
    sections: [
      { key: "pitch", kind: "text" },
      { key: "sources", kind: "sources" },
      { key: "code", kind: "code" },
      { key: "diagram", kind: "diagram" },
      { key: "options", kind: "options" },
      { key: "criteria", kind: "criteria" },
      { key: "appetite", kind: "text" },
      { key: "out_of_scope", kind: "list" },
    ],
  },
  {
    id: "bug",
    icon: "bug",
    color: PALETTE_PRESETS.red,
    fields: [{ key: "repro", long: true }],
    sections: [
      { key: "repro", kind: "text" },
      { key: "cause", kind: "text" },
      { key: "criteria", kind: "criteria" },
    ],
  },
  {
    id: "decision",
    icon: "scale",
    color: PALETTE_PRESETS.orange,
    fields: [],
    sections: [
      { key: "question", kind: "text" },
      { key: "options", kind: "options" },
      { key: "sources", kind: "sources" },
    ],
  },
  {
    id: "audit",
    icon: "scan-line",
    color: PALETTE_PRESETS.blue,
    fields: [{ key: "scope" }],
    sections: [
      { key: "findings", kind: "findings" },
      { key: "holds", kind: "list" },
      { key: "unchecked", kind: "unchecked" },
    ],
    areas: [
      { key: "product", icon: "target", color: PALETTE_PRESETS.purple },
      { key: "use", icon: "palette", color: PALETTE_PRESETS.pink },
      { key: "code", icon: "code", color: PALETTE_PRESETS.blue },
      { key: "running", icon: "gauge", color: PALETTE_PRESETS.green },
    ],
  },
];

/** The words of a template in one language, by its keys. */
export type TemplateWords = (path: string) => string;

export function templatePoint(id: StartingTemplateId, words: TemplateWords): StartingPoint {
  const shape = STARTING_TEMPLATES.find((t) => t.id === id)!;
  const word = (path: string) => words(`${id}.${path}`);
  const sections: DossierSectionTemplate[] = shape.sections.map((s) => ({
    key: s.key,
    kind: s.kind,
    title: word(`sections.${s.key}.title`),
    help: word(`sections.${s.key}.help`),
  }));
  return {
    key: id,
    name: word("name"),
    help: word("help"),
    icon: shape.icon,
    color: shape.color,
    fields: shape.fields.map((f) => ({ key: f.key, ...(f.long ? { long: true } : {}), label: word(`fields.${f.key}`) })),
    sections,
    ...(shape.areas
      ? { audit: { areas: shape.areas.map((a) => ({ ...a, name: word(`areas.${a.key}.name`), help: word(`areas.${a.key}.help`) })) } }
      : {}),
  };
}
