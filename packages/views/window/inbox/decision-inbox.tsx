"use client";

/**
 * One decision at a time: the list of what waits, the oldest first, and the one
 * being read with its steps, its view and what settles it. The list is the one
 * the dock and the home count.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { inboxListOptions, deduplicateInboxItems } from "@multica/core/inbox/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePilotPlaceStore } from "@multica/core/projects/plan-place-store";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Bell, CircleAlert, CircleCheck } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { inboxTabHref } from "../../inbox/components/inbox-view";
import { AppLink, useNavigation } from "../../navigation";
import { useOpenCard } from "../../projects/components/plan/for-you";
import { useOpenDiscussion } from "../../projects/components/plan/pilot-chat";
import type { Decision } from "../../projects/components/plan/pilot-model";
import { useListText } from "../../projects/components/plan/plan-text";
import { useDecisions } from "../../projects/components/plan/use-decisions";
import { useListKeys } from "../list-keys";
import { DecisionList } from "./decision-list";
import { DecisionView } from "./decision-view";
import { useDecisionPlaces } from "./use-decision-places";

/** What has waited the longest first; what has no known start comes last. */
export const oldestFirst = (decisions: readonly Decision[]): Decision[] =>
  [...decisions].sort((a, b) => (a.since || Infinity) - (b.since || Infinity) || a.key.localeCompare(b.key));

export function DecisionInbox() {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { list, plan, loading, markDone, notes } = useDecisions(wsId);
  const sorted = useMemo(() => oldestFirst(list), [list]);
  const places = useDecisionPlaces(wsId, sorted, plan);
  const listText = useListText();

  const selected = usePilotPlaceStore((s) => s.places[wsId]?.selected);
  const keep = usePilotPlaceStore((s) => s.keep);
  // What was read stays read; once it is gone, what took its place is.
  const at = useRef(0);
  const found = sorted.findIndex((decision) => decision.key === selected);
  const index = found >= 0 ? found : Math.max(0, Math.min(at.current, sorted.length - 1));
  const current = loading ? undefined : sorted[index];
  useEffect(() => {
    if (!current) return;
    at.current = index;
    if (current.key !== selected) keep(wsId, { selected: current.key });
  }, [current, index, selected, keep, wsId]);

  const openCard = useOpenCard();
  const openDiscussion = useOpenDiscussion();
  const open = (decision: Decision) => {
    if (decision.session) openDiscussion(decision.session.id);
    else if (decision.card) openCard(decision.card.issue);
    else if (decision.issueId) push(paths.issueDetail(issueRouteRef({ id: decision.issueId, identifier: decision.notice?.issue_identifier ?? null })));
    else push(inboxTabHref(paths, "inbox"));
  };
  const focus = useRef(false);
  useListKeys({
    move: (by) => {
      const next = sorted[index + by];
      if (!next) return;
      focus.current = true;
      keep(wsId, { selected: next.key });
    },
    open: () => current && open(current),
  });

  // A step looked at is forgotten with the decision it was looked at in.
  const [look, setLook] = useState<{ key: string; step: string | null }>({ key: "", step: null });
  const lookedAt = look.key === current?.key ? look.step : null;
  const onLook = (step: string | null) => current && setLook({ key: current.key, step });

  // The action slot of the header lives above the list and the view alike.
  const [actions, setActions] = useState<HTMLDivElement | null>(null);

  if (plan.failed) {
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <CircleAlert aria-hidden className="size-6 text-destructive" />
        <p className="text-body text-muted-foreground">{tPlan(($) => $.load_failed)}</p>
        <Button size="sm" variant="outline" onClick={plan.retry}>
          {tPlan(($) => $.retry)}
        </Button>
      </div>
    );
  }
  if (loading) return <InboxSkeleton />;

  return (
    <div data-slot="decision-inbox" className="@container/inbox flex h-full min-h-0 flex-1 flex-col">
      {current && <DecisionView.Header key={current.key} decision={current} actionsRef={setActions} />}
      {current && <DecisionView.Steps decision={current} lookedAt={lookedAt} onLook={onLook} />}
      <div className="flex min-h-0 flex-1 flex-col @2xl/inbox:flex-row">
        <aside
          aria-label={t(($) => $.desk.label)}
          className="flex max-h-[40%] min-h-0 shrink-0 flex-col border-b border-border @2xl/inbox:max-h-none @2xl/inbox:w-72 @2xl/inbox:border-r @2xl/inbox:border-b-0 @5xl/inbox:w-82"
        >
          <p aria-live="polite" className="shrink-0 px-4 pt-3 pb-1.5 text-caption text-muted-foreground">
            {t(($) => $.desk.count, { count: sorted.length })}
          </p>
          {plan.missing.length > 0 && (
            <p role="alert" className="px-4 pb-2 text-caption text-warning">
              {tPlan(($) => $.missing, { parts: listText(plan.missing.map((part) => tPlan(($) => $.part[part]))) })}
            </p>
          )}
          <DecisionList
            decisions={sorted}
            places={places}
            plan={plan}
            selected={current?.key ?? null}
            focus={focus}
            onSelect={(key) => keep(wsId, { selected: key })}
          />
          <Foot wsId={wsId} keys={sorted.length > 1} />
        </aside>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {current ? (
            <DecisionView.Body
              key={current.key}
              decision={current}
              plan={plan}
              places={places}
              note={current.card ? notes.get(current.card) : undefined}
              actions={actions}
              lookedAt={lookedAt}
              onLook={onLook}
              onDone={() => markDone(current)}
            />
          ) : (
            <Settled running={plan.cards.filter((card) => card.group === "running").length} />
          )}
        </main>
      </div>
    </div>
  );
}

/** Notifications only inform: they stay on their own page, one press away. */
function Foot({ wsId, keys }: { wsId: string; keys: boolean }) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const inbox = useQuery(inboxListOptions(wsId));
  const unread = useMemo(() => deduplicateInboxItems(inbox.data ?? []).filter((item) => !item.read).length, [inbox.data]);
  return (
    <div className="mt-auto flex shrink-0 flex-col gap-1 border-t border-border p-2">
      {inbox.isError && !inbox.data && (
        <p role="alert" className="px-2 text-caption text-warning">
          {t(($) => $.news.failed)}
        </p>
      )}
      <AppLink
        href={inboxTabHref(paths, "inbox")}
        className="flex h-8 items-center gap-2 rounded-md px-2 text-label text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Bell aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{t(($) => $.desk.notifications)}</span>
        {unread > 0 && (
          <span className="ml-auto shrink-0 text-caption tabular-nums">{t(($) => $.desk.unread, { count: unread })}</span>
        )}
      </AppLink>
      {keys && <p className="px-2 pb-0.5 text-micro text-faint-foreground">{t(($) => $.keys)}</p>}
    </div>
  );
}

function Settled({ running }: { running: number }) {
  const { t } = useT("pilot");
  return (
    <div data-testid="inbox-settled" className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <CircleCheck aria-hidden className="size-6 text-faint-foreground" />
      <h2 className="text-title font-semibold">{t(($) => $.empty.title)}</h2>
      <p className="text-body text-muted-foreground">
        {running > 0 ? t(($) => $.empty.running, { count: running }) : t(($) => $.empty.idle)}
      </p>
    </div>
  );
}

function InboxSkeleton() {
  return (
    <div aria-busy="true" data-testid="inbox-loading" className="flex h-full min-h-0 flex-1">
      <div className="flex w-72 shrink-0 flex-col gap-2 border-r border-border p-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-lg" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-6">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-32 w-full rounded-card" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    </div>
  );
}
