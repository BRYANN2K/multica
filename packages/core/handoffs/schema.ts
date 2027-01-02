import { z } from "zod";

/** What a task carries to the studio it is passed to. */
export interface ContractInput {
  /** Left out: the ones the task itself received. */
  criteria?: { number: string; text: string; result?: "pass" | "fail" | "unknown" }[];
  decided?: string[];
  links?: { label: string; url: string }[];
  /** By the keys the workflow names. */
  fields?: Record<string, string>;
  not_checked?: string[];
}

export interface PassIssueInput {
  workflow_id: string;
  title?: string;
  description?: string;
  priority?: string;
  lane_key?: string;
  contract?: ContractInput;
}

export interface FindingTaskInput {
  /** Stable in the source task: the same key gives the same task. */
  key: string;
  workflow_id: string;
  title: string;
  description?: string;
  priority?: string;
  lane_key?: string;
  contract?: ContractInput;
}

/** The most findings one call takes. */
export const FINDINGS_PER_CALL = 50;

const text = z.string().nullish().catch(null).transform((v) => v || null);

const IssueRefSchema = z.object({
  id: z.string(),
  identifier: z.string().catch(""),
  title: z.string().catch(""),
  status: z.string().catch(""),
  project_id: text,
  workflow_id: text,
});

const StudioRefSchema = z
  .object({ workflow_id: z.string(), step_key: text, name: text, workflow_name: text })
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

export const HandoffLinkSchema = z.object({
  id: z.string(),
  /** passed, finding, question or version; a newer server may send others. */
  kind: z.string().catch(""),
  source: IssueRefSchema.nullish().catch(null).transform((v) => v ?? null),
  target: IssueRefSchema,
  from_studio: StudioRefSchema,
  to_studio: StudioRefSchema,
  created_at: z.string().catch(""),
});

export type HandoffIssueRef = z.output<typeof IssueRefSchema>;
export type HandoffLink = z.output<typeof HandoffLinkSchema>;

/** A link this app cannot read is left out; the others stay. */
const links = z
  .array(z.unknown())
  .nullish()
  .catch([])
  .transform((list) =>
    (list ?? []).flatMap((item) => {
      const read = HandoffLinkSchema.safeParse(item);
      return read.success ? [read.data] : [];
    }),
  );

export const IssueHandoffsSchema = z.object({ came_from: links, came_out: links });
export interface IssueHandoffs {
  came_from: HandoffLink[];
  came_out: HandoffLink[];
}
export const EMPTY_ISSUE_HANDOFFS: IssueHandoffs = { came_from: [], came_out: [] };

export const HandoffResultSchema = z.object({ created: z.boolean().catch(true), link: HandoffLinkSchema });
export type HandoffResult = z.output<typeof HandoffResultSchema>;

export const FindingResultsSchema = z.object({
  results: z.array(HandoffResultSchema.extend({ key: z.string() })),
});
export type FindingResult = z.output<typeof FindingResultsSchema>["results"][number];
