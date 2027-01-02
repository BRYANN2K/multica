"use client";

// The left column of Pilot: what is stopped, what waits step by step, then what
// is new. Only the rows in view are drawn, so hundreds stay fluid.

import { useEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery } from "@tanstack/react-query";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { withoutStart } from "@multica/core/projects/plan";
import { Button } from "@multica/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { AtSign, ChevronRight, CircleUser, MoreHorizontal } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../../common/actor-avatar";
import { useT, useTimeAgo } from "../../../i18n";
import { InboxActorAvatar } from "../../../inbox/components/inbox-actor";
import { InboxDetailLabel } from "../../../inbox/components/inbox-detail-label";
import { getInboxDisplayTitle } from "../../../inbox/components/inbox-display";
import { commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { useStepLabels } from "../../../issues/utils/step-label";
import type { NewsRow, PilotRow } from "./pilot-groups";
import { PERSON_STEPS, type Decision } from "./pilot-model";

const HEIGHT: Record<PilotRow["kind"], number> = { head: 34, group: 40, news: 40, decision: 60, item: 60 };

/** What the menu of the news row does to all of them. */
export interface NewsActions {
  readAll: () => void;
  archiveRead: () => void;
  openAll: () => void;
}

export function PilotList({
  wsId,
  rows,
  selected,
  onSelect,
  projectTitleOf,
  news,
  initialScroll,
  onLeave,
  focus,
}: {
  wsId: string;
  rows: readonly PilotRow[];
  selected: string | null;
  onSelect: (key: string) => void;
  projectTitleOf: (decision: Decision) => string | undefined;
  news: NewsActions;
  /** Where the person had scrolled to; null on a first visit. */
  initialScroll: number | null;
  onLeave: (scroll: number) => void;
  /** Set by the keys: the focus follows the row they moved to. */
  focus: MutableRefObject<boolean>;
}) {
  const { t } = useT("pilot");
  const statusLabel = useStatusLabel(wsId);
  const scroller = useRef<HTMLElement>(null);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => HEIGHT[rows[i]!.kind],
    getItemKey: (i) => rows[i]!.key,
    overscan: 6,
    initialOffset: initialScroll ?? 0,
    initialRect: { width: 360, height: 800 },
  });
  const at = useMemo(() => rows.findIndex((row) => row.key === selected), [rows, selected]);
  // The row being read comes into view when it changes, not when the list does,
  // and not over the place the person came back to.
  const shown = useRef(initialScroll === null ? null : selected);
  useEffect(() => {
    if (at < 0 || shown.current === selected) return;
    shown.current = selected;
    list.scrollToIndex(at, { align: "auto" });
  }, [at, selected, list]);
  useEffect(() => {
    if (!focus.current || !selected) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(selected)}"]`);
    if (!row) return;
    focus.current = false;
    row.focus({ preventScroll: true });
  });

  const scroll = useRef(initialScroll ?? 0);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => () => leave.current(scroll.current), []);

  return (
    <nav
      aria-label={t(($) => $.list.label)}
      ref={scroller}
      onScroll={(event) => (scroll.current = event.currentTarget.scrollTop)}
      className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-1 pb-3"
    >
      <div className="relative w-full" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((item) => {
          const row = rows[item.index]!;
          const active = row.key === selected;
          let content: ReactNode;
          if (row.kind === "head") {
            content = (
              <h2 className={cn("flex h-full items-end gap-1.5 px-2 pb-1.5 text-caption text-muted-foreground", item.index === 0 && "items-center pb-0")}>
                {t(($) => $.group[row.key])}
                <span className="text-faint-foreground tabular-nums">{row.count}</span>
              </h2>
            );
          } else if (row.kind === "group") {
            content = (
              <Fold
                rowKey={row.key}
                label={statusLabel(row.status)}
                count={row.count}
                open={row.open}
                active={active}
                onSelect={() => onSelect(row.key)}
              />
            );
          } else if (row.kind === "news") {
            content = (
              <div className="flex h-full items-center gap-1 border-t">
                <Fold
                  rowKey={row.key}
                  label={t(($) => $.group.news)}
                  count={row.count}
                  // Folded, the group still says that someone named the person.
                  note={row.named > 0 ? <Named label={t(($) => $.group.news_named, { count: row.named })} count={row.named} /> : null}
                  open={row.open}
                  active={active}
                  onSelect={() => onSelect(row.key)}
                />
                <NewsMenu {...news} />
              </div>
            );
          } else if (row.kind === "decision") {
            content = (
              <DecisionEntry
                wsId={wsId}
                rowKey={row.key}
                decision={row.decision}
                grouped={row.grouped}
                projectTitle={projectTitleOf(row.decision)}
                active={active}
                onSelect={() => onSelect(row.key)}
              />
            );
          } else {
            content = <NewsEntry rowKey={row.key} news={row.news} active={active} onSelect={() => onSelect(row.key)} />;
          }
          return (
            <div
              key={item.key}
              data-index={item.index}
              className="absolute inset-x-0 top-0"
              style={{ height: item.size, transform: `translateY(${item.start}px)` }}
            >
              {content}
            </div>
          );
        })}
      </div>
    </nav>
  );
}

const PICK =
  "rounded-lg text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function Fold({
  rowKey,
  label,
  count,
  note,
  open,
  active,
  onSelect,
}: {
  rowKey: string;
  label: string;
  count: number;
  note?: ReactNode;
  open: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-pilot-row
      data-row-key={rowKey}
      aria-current={active}
      aria-expanded={open}
      title={label}
      onClick={onSelect}
      className={cn(PICK, "flex h-9 w-full min-w-0 items-center gap-2 px-2 text-body", active && "bg-muted hover:bg-muted")}
    >
      <ChevronRight
        aria-hidden
        className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none", open && "rotate-90")}
      />
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {note}
      <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{count}</span>
    </button>
  );
}

function NewsMenu({ readAll, archiveRead, openAll }: NewsActions) {
  const { t } = useT("pilot");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="icon-sm" variant="ghost" aria-label={t(($) => $.news.menu)} title={t(($) => $.news.menu)}>
            <MoreHorizontal />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={readAll}>{t(($) => $.news.read_all)}</DropdownMenuItem>
        <DropdownMenuItem onClick={archiveRead}>{t(($) => $.news.archive_read)}</DropdownMenuItem>
        <DropdownMenuItem onClick={openAll}>{t(($) => $.news.open_all)}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Entry({
  rowKey,
  active,
  onSelect,
  avatar,
  title,
  mark,
  detail,
  label,
  age,
}: {
  rowKey: string;
  active: boolean;
  onSelect: () => void;
  avatar: ReactNode;
  title: string;
  mark?: ReactNode;
  detail: ReactNode;
  /** The row said in full on hover, when both lines are plain text. */
  label?: string;
  age?: number;
}) {
  const timeAgo = useTimeAgo();
  return (
    <button
      type="button"
      data-pilot-row
      data-row-key={rowKey}
      aria-current={active}
      title={label ?? title}
      onClick={onSelect}
      className={cn(PICK, "flex h-[58px] w-full items-center gap-3 px-2.5", active && "bg-muted hover:bg-muted")}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          {mark}
          <span className="min-w-0 flex-1 truncate text-body font-medium">{title}</span>
          {age ? <span className="shrink-0 text-micro text-faint-foreground tabular-nums">{timeAgo(new Date(age).toISOString())}</span> : null}
        </span>
        <span className="block truncate text-caption text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/** Someone named the person here. */
const Named = ({ label, count }: { label: string; count?: number }) => (
  <span role="img" aria-label={label} title={label} className="flex shrink-0 items-center gap-0.5 self-center text-caption font-medium text-brand">
    <AtSign aria-hidden className="size-3.5" />
    {count}
  </span>
);

const Face = ({ agentId, stopped }: { agentId: string | null; stopped?: boolean }) => (
  <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", stopped && "ring-2 ring-warning")}>
    {agentId ? (
      <ActorAvatar actorType="agent" actorId={agentId} size="lg" profileLink={false} />
    ) : (
      <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <CircleUser className="size-4" />
      </span>
    )}
  </span>
);

/** The question as the agent titled it, read from the task it waits on. */
export function useQuestionTitle(decision: Decision): string | null {
  const { data } = useQuery({
    ...issueTimelineOptions(decision.issueId ?? ""),
    enabled: decision.kind === "answer" && !!decision.issueId,
  });
  if (decision.kind !== "answer") return null;
  const entry = data?.findLast(isOpenQuestion);
  const question = entry ? commentQuestion(entry) : null;
  return question?.questions[0]?.title ?? null;
}

/**
 * Under a heading for its step, a row only needs to say where it is from; a
 * stopped one also says why it stopped.
 */
function DecisionEntry({
  wsId,
  rowKey,
  decision,
  grouped,
  projectTitle,
  active,
  onSelect,
}: {
  wsId: string;
  rowKey: string;
  decision: Decision;
  grouped: boolean;
  projectTitle: string | undefined;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useT("pilot");
  const stepLabel = useStepLabels(wsId);
  const question = useQuestionTitle(decision);
  const issue = decision.card?.issue;
  const name = issue ? withoutStart(issue.title, projectTitle) : (decision.session?.title ?? decision.notice?.title ?? "");
  const what =
    issue && PERSON_STEPS.has(decision.kind) ? stepLabel(issue, issue.status) : t(($) => $.kind[decision.kind]);
  const from = projectTitle ?? issue?.identifier;
  const context = grouped ? [decision.kind === "decide" ? what : null, from] : [what, projectTitle];
  const detail = [question ? name : null, ...(question && !grouped ? [projectTitle] : context)].filter(Boolean).join(", ");
  const title = question ?? name;
  return (
    <Entry
      rowKey={rowKey}
      active={active}
      onSelect={onSelect}
      avatar={<Face agentId={decision.agentId} stopped={decision.stopped} />}
      title={title}
      detail={detail}
      label={[title, detail].join("\n")}
      age={decision.since}
    />
  );
}

/** One task with something new: who did what, and how many more there are. */
function NewsEntry({ rowKey, news, active, onSelect }: { rowKey: string; news: NewsRow; active: boolean; onSelect: () => void }) {
  const { t } = useT("pilot");
  const { item, count, named } = news;
  return (
    <Entry
      rowKey={rowKey}
      active={active}
      onSelect={onSelect}
      avatar={
        <span className="flex size-9 shrink-0 items-center justify-center">
          <InboxActorAvatar item={item} size="sm" />
        </span>
      }
      title={getInboxDisplayTitle(item)}
      mark={named ? <Named label={t(($) => $.news.names_you)} /> : null}
      detail={
        <>
          <InboxDetailLabel item={item} />
          {count > 1 ? <span className="ml-1.5 tabular-nums">+{count - 1}</span> : null}
        </>
      }
      age={Date.parse(item.created_at)}
    />
  );
}
