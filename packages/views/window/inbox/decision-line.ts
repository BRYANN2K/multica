"use client";

/** A decision said in one line elsewhere than in its list: where it leads, its title and what is asked. */

import { withoutStart } from "@multica/core/projects/plan";
import { issueRouteRef, type WorkspacePaths } from "@multica/core/paths";
import { PERSON_STEPS, type Decision } from "../../projects/components/plan/pilot-model";

export function decisionHref(paths: WorkspacePaths, decision: Decision): string {
  const issue = decision.card?.issue;
  if (issue) return paths.issueDetail(issueRouteRef(issue));
  if (decision.session) return paths.chatSession(decision.session.id);
  return decision.issueId ? paths.issueDetail(issueRouteRef({ id: decision.issueId, identifier: null })) : paths.inbox();
}

/** Empty for a decision that only has its kind to be named by. */
export const decisionTitle = (decision: Decision, projectTitle: string | undefined): string =>
  decision.card ? withoutStart(decision.card.issue.title, projectTitle) : (decision.session?.title.trim() || decision.notice?.title || "");

/** Whether the step says what is asked better than the kind of the decision. */
export const saidByStep = (decision: Decision): boolean => !!decision.card && PERSON_STEPS.has(decision.kind);
