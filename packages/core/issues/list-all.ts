import { api } from "../api";
import type { Issue, ListIssuesParams } from "../types";

const PAGE = 100;
/** Stops a loop on a wrong `total`; no workspace is near it. */
const MAX = 5000;

/** Every issue the parameters match, page after page. */
export async function listAllIssues(params: Omit<ListIssuesParams, "limit" | "offset"> = {}): Promise<Issue[]> {
  const issues: Issue[] = [];
  while (issues.length < MAX) {
    const page = await api.listIssues({ ...params, limit: PAGE, offset: issues.length });
    issues.push(...page.issues);
    if (page.issues.length < PAGE || issues.length >= page.total) break;
  }
  return issues;
}
