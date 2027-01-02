/**
 * How a task of a workflow can begin: what a person picks, what is asked of
 * them and the sections of the dossier the task opens with. All of it is data
 * of the workflow; an older server sends none.
 */

/** The kinds of a dossier section (`server/internal/issueworkflow`). */
export const SECTION_KINDS = ["text", "list", "options", "criteria", "sources", "findings", "unchecked", "code", "diagram"] as const;

export type SectionKind = (typeof SECTION_KINDS)[number];

export interface StartField {
  /** Its answer goes into the dossier section of the same key. */
  key: string;
  label: string;
  help?: string;
  /** Asks for a few lines rather than one. */
  long?: boolean;
  required?: boolean;
}

export interface DossierSectionTemplate {
  key: string;
  title: string;
  help?: string;
  /** A kind this app does not know reads as text. */
  kind?: string;
}

export interface AuditArea {
  key: string;
  name: string;
  help?: string;
  icon?: string;
  color?: string;
}

export interface StartingPoint {
  /** Stable, unique in the workflow, never shown. */
  key: string;
  name: string;
  help?: string;
  example?: string;
  /** One of the step icons; an unknown name shows the default. */
  icon?: string;
  /** One of the status colors. */
  color?: string;
  /** Lane the new task takes. Absent: the workflow's default. */
  lane_key?: string;
  /** Labels of a tracker whose issues begin this way. None: a label that has its name. */
  labels?: string[];
  fields?: StartField[];
  sections?: DossierSectionTemplate[];
  /** Writing it is the whole first step: once its fields are answered, the task begins on the next one. */
  first_step_done?: boolean;
  /** Set on a start that looks at what exists and changes nothing. */
  audit?: { areas?: AuditArea[] } | null;
}
