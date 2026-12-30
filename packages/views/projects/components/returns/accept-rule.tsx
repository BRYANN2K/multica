"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Label } from "@multica/ui/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { oneLine, rulesIn, type Decision, type Proposal } from "@multica/core/projects/returns";
import { agentListOptions, skillDetailOptions, skillListOptions } from "@multica/core/workspace/queries";
import { useT } from "../../../i18n";
import { SkillFull, useDecide } from "./decide";

/** The skill of the last rule, else the one most agents have. */
function useUsualSkill(wsId: string, rules: readonly Decision[]) {
  const { data: skills = [] } = useQuery(skillListOptions(wsId));
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const last = rules.filter((r) => r.skill).toSorted((a, b) => b.at - a.at)[0]?.skill?.id;
  const heldBy = (id: string) => agents.filter((a) => !a.archived_at && a.skills.some((s) => s.id === id)).length;
  const usual = skills.find(({ id }) => id === last) ?? skills.toSorted((a, b) => heldBy(b.id) - heldBy(a.id) || a.name.localeCompare(b.name))[0];
  return { skills, usual: usual?.id ?? null };
}

/** Shows the exact line and where it goes. The skill changes on the second click only. */
export function AcceptRule({ wsId, proposal, rules, firstText, onClose }: { wsId: string; proposal: Proposal; rules: readonly Decision[]; firstText: string; onClose: () => void }) {
  const { t } = useT("plan");
  const { maxRules, ruleSection } = usePlanStore((s) => s.settings);
  const { skills, usual } = useUsualSkill(wsId, rules);
  const [text, setText] = useState(firstText);
  const [chosen, setChosen] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const skillId = chosen ?? usual ?? "";
  const skill = skills.find(({ id }) => id === skillId);
  const { data: full, isError } = useQuery(skillDetailOptions(wsId, skillId));
  const { accept } = useDecide(wsId);
  // A second click comes before the button is drawn disabled.
  const sending = useRef(false);

  const held = full ? rulesIn(full.content, ruleSection) : [];
  const isFull = held.length >= maxRules;
  const leaves = isFull && leaving !== null && held.includes(leaving) ? leaving : null;
  const twice = held.includes(oneLine(text));
  const ready = !!skill && !!full && oneLine(text) !== "" && !twice && (!isFull || leaves !== null);

  const add = () => {
    if (sending.current || !skill) return;
    sending.current = true;
    accept.mutate(
      {
        proposal,
        rule: text,
        skill: { id: skill.id, name: skill.name },
        leaves: leaves === null ? null : { rule: leaves, decision: rules.find((r) => r.state === "accepted" && r.rule === leaves && r.skill?.id === skill.id) },
      },
      { onSuccess: onClose, onSettled: () => (sending.current = false) },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !accept.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(($) => $.returns.accept_title)}</DialogTitle>
          <DialogDescription>{t(($) => $.returns.accept_lead)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="rule-text">{t(($) => $.returns.col_rule)}</Label>
            <Textarea id="rule-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} />
            {twice && <p className="text-label text-warning">{t(($) => $.returns.twice)}</p>}
          </div>
          <div className="flex flex-col gap-2">
            <Label id="rule-skill">{t(($) => $.returns.col_skill)}</Label>
            <Select items={skills.map(({ id, name }) => ({ value: id, label: name }))} value={skillId} onValueChange={(next) => next && setChosen(next)}>
              <SelectTrigger aria-labelledby="rule-skill" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {skills.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {full && <p className="text-label text-muted-foreground">{t(($) => $.returns.room, { held: held.length, max: maxRules, section: ruleSection })}</p>}
            {isError && <p role="alert" className="text-label text-destructive">{t(($) => $.returns.skill_unread)}</p>}
          </div>
          {isFull && (
            <div className="flex flex-col gap-2">
              <Label id="rule-leaves">{t(($) => $.returns.leaves)}</Label>
              <Select items={held.map((rule) => ({ value: rule, label: rule }))} value={leaves} onValueChange={(next) => next && setLeaving(next)}>
                <SelectTrigger aria-labelledby="rule-leaves" className="w-full">
                  <SelectValue placeholder={t(($) => $.returns.choose)} />
                </SelectTrigger>
                <SelectContent>
                  {held.map((rule) => (
                    <SelectItem key={rule} value={rule}>
                      {rule}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {accept.isError && (
            <p role="alert" className="text-label text-destructive">
              {accept.error instanceof SkillFull ? t(($) => $.returns.now_full) : t(($) => $.returns.not_added, { message: accept.error.message })}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={accept.isPending} onClick={onClose}>
            {t(($) => $.approve.cancel)}
          </Button>
          <Button disabled={!ready || accept.isPending} onClick={add}>
            {t(($) => $.returns.add)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
