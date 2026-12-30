"use client";

import { useMemo, useState } from "react";
import { Button } from "@multica/ui/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { usePlanStore } from "@multica/core/projects/plan-store";
import {
  CAUSES,
  effectOf,
  proposals,
  readReturns,
  withCauses,
  type Cause,
  type CheckedCard,
  type Decision,
  type Proposal,
  type ReturnLine,
} from "@multica/core/projects/returns";
import { useActorName } from "@multica/core/workspace/hooks";
import { useT, useTimeAgo } from "../../../i18n";
import { AppLink } from "../../../navigation";
import { CardLink } from "../plan/card-link";
import { useFirstRows } from "../plan/show-more";
import { Section } from "../scoreboard/section";
import type { Scoreboard } from "../scoreboard/use-scoreboard";
import { AcceptRule } from "./accept-rule";
import { useDecide, useDecisions, type KeptDecisions } from "./decide";

const NOTHING: Pick<KeptDecisions, "rules" | "causes"> = { rules: [], causes: new Map() };
const LINK = "rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring";

/** What was refused in the period on screen, why, and the rules drawn from it. */
export function ReturnsSection({ board: { histories, scores } }: { board: Scoreboard }) {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const settings = usePlanStore((s) => s.settings);
  const { data, isPending, isError } = useDecisions(wsId);
  const decisions = data ?? NOTHING;

  const read = useMemo(
    () => histories.flatMap(({ issue, timeline, workflow }) => readReturns(issue, timeline, workflow, settings.verdictTable, settings.returnWords)),
    [histories, settings.verdictTable, settings.returnWords],
  );
  const returns = useMemo(() => withCauses(read, decisions).toSorted((a, b) => b.at - a.at), [read, decisions]);
  const checked = useMemo((): CheckedCard[] => scores.flatMap(({ issueId, firstCheck }) => (firstCheck ? [{ id: issueId, at: firstCheck.at }] : [])), [scores]);
  // What was refused must be known before a rule is proposed again.
  const open = isPending || isError ? [] : proposals(returns, decisions.rules, settings.returnsBeforeRule);
  const accepted = decisions.rules.filter(({ state }) => state === "accepted").toSorted((a, b) => b.at - a.at);
  const { shown, button } = useFirstRows(returns);
  if (returns.length === 0 && accepted.length === 0) return null;

  return (
    <Section title={t(($) => $.returns.title)} hint={t(($) => $.returns.hint)}>
      {isError && <p role="alert" className="text-label text-warning">{t(($) => $.returns.failed)}</p>}
      {open.map((proposal) => (
        <ProposalBox key={proposal.cause} wsId={wsId} proposal={proposal} rules={decisions.rules} readOnly={guest} />
      ))}
      {returns.length > 0 && (
        <ul className="overflow-hidden rounded-card border bg-card shadow-surface">
          {shown.map((line) => (
            <ReturnRow key={line.key} wsId={wsId} line={line} readOnly={guest || isPending || isError} />
          ))}
          {button && <li>{button}</li>}
        </ul>
      )}
      {accepted.length > 0 && (
        <ul aria-label={t(($) => $.returns.rules)} className="overflow-hidden rounded-card border bg-card shadow-surface">
          {accepted.map((rule) => (
            <RuleRow key={rule.id} wsId={wsId} rule={rule} returns={returns} checked={checked} readOnly={guest} />
          ))}
        </ul>
      )}
      {data && (
        <AppLink href={paths.docDetail(data.docId)} className={cn(LINK, "w-fit text-label text-muted-foreground")}>
          {t(($) => $.returns.all_decisions)}
        </AppLink>
      )}
    </Section>
  );
}

function ProposalBox({ wsId, proposal, rules, readOnly }: { wsId: string; proposal: Proposal; rules: readonly Decision[]; readOnly: boolean }) {
  const { t } = useT("plan");
  const [accepting, setAccepting] = useState(false);
  const { refuse } = useDecide(wsId);
  const { cause, cases, suggestion } = proposal;
  // The usual line did not help when it is already in use.
  const text = [suggestion, t(($) => $.returns.usual[cause])].find((one) => one && !rules.some((r) => r.state === "accepted" && r.rule === one)) ?? "";
  return (
    <div data-testid="rule-proposal" className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4">
      <div className="flex flex-col gap-1">
        <p className="text-body font-medium">{t(($) => $.returns.again, { cause: t(($) => $.returns.cause[cause]), count: cases.length })}</p>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-label text-muted-foreground">
          {cases.map(({ key, card, criterion }) => (
            <CardLink key={key} card={card} className="whitespace-nowrap tabular-nums underline decoration-border underline-offset-4">
              {criterion ? `${card.identifier} ${criterion}` : card.identifier}
            </CardLink>
          ))}
        </p>
      </div>
      {text ? (
        <blockquote className="border-l-2 pl-3 text-body text-pretty">{text}</blockquote>
      ) : (
        <p className="text-body text-pretty">{t(($) => $.returns.despite)}</p>
      )}
      {!readOnly && (
        <div className="flex gap-2">
          <Button size="xs" onClick={() => setAccepting(true)}>{t(($) => $.returns.accept)}</Button>
          <Button size="xs" variant="ghost" disabled={refuse.isPending} onClick={() => refuse.mutate(proposal)}>{t(($) => $.returns.refuse)}</Button>
        </div>
      )}
      {refuse.isError && <p role="alert" className="text-label text-destructive">{t(($) => $.returns.not_kept, { message: refuse.error.message })}</p>}
      {accepting && <AcceptRule wsId={wsId} proposal={proposal} rules={rules} firstText={text} onClose={() => setAccepting(false)} />}
    </div>
  );
}

function ReturnRow({ wsId, line, readOnly }: { wsId: string; line: ReturnLine; readOnly: boolean }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const timeAgo = useTimeAgo();
  const { getActorName } = useActorName();
  const { name } = useDecide(wsId);
  const { card, criterion, what, cause, by, at, commentId } = line;
  const cause_ = (one: Cause) => t(($) => $.returns.cause[one]);
  return (
    <li data-testid="return-row" className="flex flex-col gap-1 border-b px-4 py-3 text-label last:border-b-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-64 flex-1">
          <p className="line-clamp-2 text-body text-pretty">{what || (criterion ? card.title : t(($) => $.returns.sent_back))}</p>
          <p className="text-muted-foreground">
            <CardLink card={card} className="whitespace-nowrap tabular-nums underline decoration-border underline-offset-4">{card.identifier}</CardLink>{" "}
            {criterion && <span className="whitespace-nowrap tabular-nums">{criterion} </span>}
            {commentId ? (
              <AppLink href={`${paths.issueDetail(issueRouteRef(card))}#comment-${commentId}`} className={LINK}>
                {getActorName(by.type, by.id)}
              </AppLink>
            ) : (
              getActorName(by.type, by.id)
            )}{" "}
            {timeAgo(new Date(at).toISOString())}
          </p>
        </div>
        {cause || readOnly ? (
          <span className={cn("shrink-0", !cause && "text-muted-foreground")}>{cause ? cause_(cause) : t(($) => $.returns.no_cause)}</span>
        ) : (
          <Select
            items={CAUSES.map((one) => ({ value: one, label: cause_(one) }))}
            value={name.isPending ? name.variables.cause : null}
            disabled={name.isPending}
            onValueChange={(next: Cause | null) => next && name.mutate({ line, cause: next })}
          >
            <SelectTrigger size="sm" aria-label={t(($) => $.returns.why)} className="w-44 shrink-0">
              <SelectValue placeholder={t(($) => $.returns.why)} />
            </SelectTrigger>
            <SelectContent>
              {CAUSES.map((one) => (
                <SelectItem key={one} value={one}>
                  {cause_(one)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {name.isError && <p role="alert" className="text-destructive">{t(($) => $.returns.not_kept, { message: name.error.message })}</p>}
    </li>
  );
}

function RuleRow({ wsId, rule, returns, checked, readOnly }: { wsId: string; rule: Decision; returns: readonly ReturnLine[]; checked: readonly CheckedCard[]; readOnly: boolean }) {
  const { t } = useT("plan");
  const paths = useWorkspacePaths();
  const span = usePlanStore((s) => s.settings.effectCards);
  const { remove } = useDecide(wsId);
  const { before, after, works } = useMemo(() => effectOf(rule, returns, checked, span), [rule, returns, checked, span]);
  const side = ({ cards, returns: count }: typeof before) => `${count}/${cards}`;
  return (
    <li data-testid="rule-row" className="flex flex-col gap-1 border-b px-4 py-3 text-label last:border-b-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-64 flex-1">
          <p className="text-body text-pretty">{rule.rule}</p>
          <p className="text-muted-foreground">
            {t(($) => $.returns.in_skill, { cause: t(($) => $.returns.cause[rule.cause]) })}{" "}
            {rule.skill && <AppLink href={paths.skillDetail(rule.skill.id)} className={LINK}>{rule.skill.name}</AppLink>}
          </p>
          <p className="text-muted-foreground tabular-nums">
            {t(($) => $.returns.effect, { before: side(before), after: side(after) })}
          </p>
          {works === false && <p className="text-warning">{t(($) => $.returns.no_effect)}</p>}
          {works === null && after.cards < span && <p className="text-muted-foreground">{t(($) => $.returns.too_soon, { count: span - after.cards })}</p>}
        </div>
        {!readOnly && (
          <Button size="xs" variant={works === false ? "outline" : "ghost"} disabled={remove.isPending || !rule.skill} onClick={() => remove.mutate(rule)}>
            {t(($) => $.returns.undo)}
          </Button>
        )}
      </div>
      {remove.isError && <p role="alert" className="text-destructive">{t(($) => $.returns.not_kept, { message: remove.error.message })}</p>}
    </li>
  );
}
