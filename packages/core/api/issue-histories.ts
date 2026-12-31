import { z } from "zod";
import type { AgentTask, TimelineEntry } from "../types";
import { AgentTaskListSchema, TimelineEntriesSchema } from "./schemas";

export interface IssueHistories {
  /** Null when the answer could not be read. */
  issues: { issue_id: string; timeline: TimelineEntry[]; runs: AgentTask[] }[] | null;
  /** The model that wrote the most in each run that reported one. */
  models: Record<string, string>;
}

export const IssueHistoriesSchema = z.object({
  issues: z.array(z.object({ issue_id: z.string(), timeline: TimelineEntriesSchema, runs: AgentTaskListSchema })),
  models: z.record(z.string(), z.string()).catch({}),
});

export const UNREAD_ISSUE_HISTORIES: IssueHistories = { issues: null, models: {} };
