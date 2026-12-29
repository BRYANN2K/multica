"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { docKeys } from "@multica/core/docs";
import { usePlanStore } from "@multica/core/projects/plan-store";
import {
  addRule,
  dropRule,
  isDecisionsOf,
  newDecisions,
  oneLine,
  readDecisions,
  rulesIn,
  writeCause,
  writeRule,
  type Cause,
  type Decision,
  type Decisions,
  type Proposal,
  type ReturnLine,
} from "@multica/core/projects/returns";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { useT } from "../../../i18n";
import { changeKeptDoc, findKeptDoc, type KeptDoc } from "../promises/register";

const FRESH_MS = 60_000;
const decisionsOf = (wsId: string): KeptDoc => ({ about: wsId, isIt: (content) => isDecisionsOf(content, wsId) });

export interface KeptDecisions extends Decisions {
  docId: string;
}

/** What people decided about the returns. Null while nobody decided anything. */
export function useDecisions(wsId: string) {
  return useQuery({
    // Under the documents, so a change of one refreshes it.
    queryKey: [...docKeys.all(wsId), "returns"],
    queryFn: async (): Promise<KeptDecisions | null> => {
      const doc = await findKeptDoc(decisionsOf(wsId));
      return doc && { docId: doc.id, ...readDecisions(doc.content)! };
    },
    enabled: wsId !== "",
    staleTime: FRESH_MS,
  });
}

/** The skill took other rules since it was shown, and is full. */
export class SkillFull extends Error {}

/**
 * Writes a skill, then what goes with it. When the second part fails the skill
 * takes its text back: a rule nobody can undo from here must not stay.
 */
async function changeSkill(qc: QueryClient, wsId: string, skillId: string, change: (content: string) => string, then: () => Promise<void>) {
  const before = await api.getSkill(skillId);
  const content = change(before.content);
  const after = content === before.content ? null : await api.updateSkill(skillId, { content, base_revision: before.revision });
  try {
    await then();
  } catch (error) {
    if (after) await api.updateSkill(skillId, { content: before.content, base_revision: after.revision });
    throw error;
  } finally {
    void qc.invalidateQueries({ queryKey: workspaceKeys.skills(wsId) });
  }
}

export function useDecide(wsId: string) {
  const { t } = useT("plan");
  const qc = useQueryClient();
  const { ruleSection, maxRules } = usePlanStore((s) => s.settings);
  const write = (change: (content: string) => string) =>
    changeKeptDoc(qc, wsId, decisionsOf(wsId), change, {
      title: t(($) => $.returns.doc_title),
      content: () =>
        newDecisions(wsId, {
          intro: t(($) => $.returns.doc_intro),
          rules: [
            t(($) => $.returns.col_state),
            t(($) => $.returns.col_cause),
            t(($) => $.returns.col_cards),
            t(($) => $.returns.col_rule),
            t(($) => $.returns.col_skill),
            t(($) => $.returns.col_at),
          ],
          causes: [t(($) => $.returns.col_return), t(($) => $.returns.col_cards), t(($) => $.returns.col_cause)],
        }),
    });
  const answer = ({ cause, cases }: Proposal, state: Decision["state"]): Decision => ({
    id: crypto.randomUUID(),
    state,
    cause,
    at: Date.now(),
    cards: [...new Map(cases.map(({ card }) => [card.id, card])).values()],
    rule: "",
    skill: null,
  });

  const accept = useMutation({
    mutationFn: ({ proposal, rule, skill, leaves }: { proposal: Proposal; rule: string; skill: { id: string; name: string }; leaves: { rule: string; decision?: Decision } | null }) =>
      changeSkill(
        qc,
        wsId,
        skill.id,
        (content) => {
          const rest = leaves ? dropRule(content, ruleSection, leaves.rule) : content;
          if (rulesIn(rest, ruleSection).length >= maxRules) throw new SkillFull();
          return addRule(rest, ruleSection, rule);
        },
        () =>
          write((doc) => {
            const kept = leaves?.decision ? writeRule(doc, { ...leaves.decision, state: "removed" }) : doc;
            return writeRule(kept, { ...answer(proposal, "accepted"), rule: oneLine(rule), skill });
          }),
      ),
  });
  const refuse = useMutation({ mutationFn: (proposal: Proposal) => write((doc) => writeRule(doc, answer(proposal, "refused"))) });
  const remove = useMutation({
    mutationFn: (rule: Decision) =>
      changeSkill(qc, wsId, rule.skill!.id, (content) => dropRule(content, ruleSection, rule.rule), () =>
        write((doc) => writeRule(doc, { ...rule, state: "removed" })),
      ),
  });
  const name = useMutation({ mutationFn: ({ line, cause }: { line: ReturnLine; cause: Cause }) => write((doc) => writeCause(doc, line, cause)) });
  return { accept, refuse, remove, name };
}
