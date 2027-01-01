"use client";

import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { AlarmClock, AlertCircle, ChevronRight, Terminal } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useAuthStore } from "@multica/core/auth";
import { useActorName } from "@multica/core/workspace/hooks";
import type { TraceCallStep } from "../../../common/task-transcript/build-steps";
import { useT } from "../../../i18n";
import { RichContent } from "../../../rich-content";
import { RichContentScrollRootProvider } from "../../../rich-content/scroll-root";
import { commandOf, picturesOf, type RunActivity, type RunConversation, type RunEntry, type RunOlder, type RunSteps } from "../../lib/run-conversation";
import { CHAT_COLUMN, CHAT_GUTTER } from "../chat-column";
import { ChatVirtualList, type ChatListHandle } from "../chat-virtual-list";
import { useScrollToEnd } from "../../../layout/page-scroll-keys";
import { JumpToLiveEndButton, useJumpToLiveEnd } from "../jump-to-live-end";
import { LIVE_END_ROW_ATTR, useStickToBottom } from "../stick-to-bottom";
import { useNow } from "../chat-wakeups";
import { RunPictures } from "./run-pictures";
import { StepIcon, useStepText } from "./run-step";
import { useClock, useDurationText, useSince } from "./run-text";

type RowContent =
  | RunEntry
  | { kind: "activity"; key: string; activity: RunActivity }
  | { kind: "older"; key: string; older: RunOlder; open: boolean }
  | { kind: "pictures"; key: string; paths: string[] }
  | { kind: "step"; key: string; step: TraceCallStep; last: boolean };

/** The shape the chat's virtual list reads. */
interface Row {
  key: string;
  kind: "message";
  content: RowContent;
}

function rowsOf({ older, recent, activity }: RunConversation, openOlder: boolean, openSteps: ReadonlySet<string>): Row[] {
  const rows: RowContent[] = [];
  const add = (entries: readonly RunEntry[]) => {
    for (const entry of entries) {
      rows.push(entry);
      if (entry.kind !== "steps" && entry.kind !== "wait") continue;
      if (openSteps.has(entry.key)) {
        entry.steps.forEach((step, index) =>
          rows.push({ kind: "step", key: `step:${step.seq}`, step, last: index === entry.steps.length - 1 }));
      }
      const paths = picturesOf(entry.steps);
      if (paths.length > 0) rows.push({ kind: "pictures", key: `pictures:${entry.key}`, paths });
    }
  };
  if (older) {
    rows.push({ kind: "older", key: "older", older, open: openOlder });
    if (openOlder) add(older.entries);
    else {
      if (older.pictures.length > 0) rows.push({ kind: "pictures", key: "pictures:older", paths: older.pictures });
      // An error is never folded away.
      rows.push(...older.entries.filter((entry) => entry.kind === "error"));
    }
  }
  add(recent);
  if (activity) rows.push({ kind: "activity", key: activity.key, activity });
  return rows.map((content) => ({ key: content.key, kind: "message", content }));
}

const ROW = "flex min-h-7 w-full items-center gap-2 text-left text-body text-muted-foreground";

/** The log of the run, oldest first. It follows the agent until the reader scrolls up. */
export const RunRows = memo(function RunRows({ conversation, isLive, footer, startedAt, filesAction }: {
  conversation: RunConversation;
  isLive: boolean;
  footer: ReactNode;
  startedAt: string | null;
  filesAction: ReactNode;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const listRef = useRef<ChatListHandle>(null);
  const [openOlder, setOpenOlder] = useState(false);
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => rowsOf(conversation, openOlder, openSteps), [conversation, openOlder, openSteps]);
  const pinToLiveEnd = useCallback(() => listRef.current?.scrollToEnd(), []);
  const { canJump, following, onContentHeightChanged, disengage, engage, runExplicitScroll, hasReachedLiveEnd } =
    useStickToBottom(scroller, pinToLiveEnd);
  const tail = rows[rows.length - 1];
  const jumpToEnd = useJumpToLiveEnd(scroller, pinToLiveEnd, {
    enabled: hasReachedLiveEnd,
    tailKey: tail?.key ?? null,
    tailIsReply: tail?.content.kind === "message",
  });

  const goToEnd = () => {
    engage();
    jumpToEnd.jump();
  };
  useScrollToEnd(scroller, goToEnd);

  const toggleOlder = () => {
    disengage();
    setOpenOlder((open) => !open);
    // The reader asked for the start of the run: take them there.
    runExplicitScroll(() => listRef.current?.scrollToIndex({ index: 0, align: "start" }));
  };
  const toggleSteps = (key: string) => {
    disengage();
    setOpenSteps((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={setScroller}
        data-tab-scroll-root
        className={cn("flex-1 overflow-y-auto [overflow-anchor:none]", CHAT_GUTTER, !hasReachedLiveEnd && "invisible")}
      >
        {scroller && (
          <RichContentScrollRootProvider scrollRoot={scroller}>
            <ChatVirtualList
              ref={listRef}
              scroller={scroller}
              data={rows}
              following={following}
              canJump={canJump}
              onHeightChange={onContentHeightChanged}
              footer={<div className={cn(CHAT_COLUMN, "pt-2 pb-4")} {...{ [LIVE_END_ROW_ATTR]: "" }}>{footer}</div>}
              itemContent={(_, { content }) => (
                <div className={CHAT_COLUMN} data-run-row={content.kind}>
                  {content.kind === "activity" ? (
                    <ActivityCard activity={content.activity} startedAt={startedAt} message={conversation.lastMessage} filesAction={filesAction} />
                  ) : (
                    <RowBody content={content} openSteps={openSteps} onToggleOlder={toggleOlder} onToggleSteps={toggleSteps} />
                  )}
                </div>
              )}
            />
          </RichContentScrollRootProvider>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
        <AnimatePresence initial={false}>
          {jumpToEnd.visible && (
            <JumpToLiveEndButton
              key="jump-to-live-end"
              hasNewReply={jumpToEnd.hasNewReply}
              isStreaming={isLive}
              onClick={goToEnd}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
});

function ActivityCard({ activity, startedAt, message, filesAction }: {
  activity: RunActivity;
  startedAt: string | null;
  message: string | null;
  filesAction: ReactNode;
}) {
  const { step, command, output } = activity;
  const { t } = useT("chat");
  const duration = useDurationText();
  const now = useNow(1000);
  const label = useStepText()(step);
  const since = Date.parse(step.startedAt ?? "");
  const total = Date.parse(startedAt ?? "");
  const elapsed = step.result ? step.durationMs : Number.isFinite(since) ? now - since : undefined;
  return (
    <section data-slot="run-activity" className="my-2 flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 text-body">
      <div className="flex items-center gap-2">
        <StepIcon step={step} />
        <strong className="min-w-0 flex-1 truncate font-medium" title={label}>{label}</strong>
        {filesAction}
      </div>
      {message && <p className="line-clamp-2 break-words text-muted-foreground">{message}</p>}
      {(command || output) && (
        <div className="rounded-md bg-muted px-3 py-2 font-mono text-caption">
          {command && <code className="line-clamp-3 break-all whitespace-pre-wrap">{command}</code>}
          {output && <pre className="mt-1 break-all whitespace-pre-wrap text-muted-foreground">{output.split("\n").slice(-5).join("\n")}</pre>}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 text-caption text-muted-foreground tabular-nums">
        {elapsed !== undefined && <span>{step.result ? duration(elapsed) : t(($) => $.run.working_for, { time: duration(elapsed) })}</span>}
        {Number.isFinite(total) && <span>{t(($) => $.run.total, { total: duration(now - total) })}</span>}
      </div>
      <RunPictures paths={picturesOf([step])} />
    </section>
  );
}

function RowBody({ content, openSteps, onToggleOlder, onToggleSteps }: { content: Exclude<RowContent, { kind: "activity" }>; openSteps: ReadonlySet<string>; onToggleOlder: () => void; onToggleSteps: (key: string) => void }) {
  switch (content.kind) {
    case "older":
      return <OlderRow older={content.older} open={content.open} onToggle={onToggleOlder} />;
    case "pictures":
      return <RunPictures paths={content.paths} />;
    case "message":
      return <Sentence at={content.at}><RichContent content={content.text} density="compact" phase="settled" /></Sentence>;
    case "error":
      return (
        <Sentence at={content.at}>
          <div role="alert" className="flex gap-2 text-body text-destructive">
            <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words whitespace-pre-wrap">{content.text}</span>
          </div>
        </Sentence>
      );
    case "steer":
      return <SteerMessage author={content.steer} at={content.at} />;
    case "steps":
      return <StepsRow entry={content} open={openSteps.has(content.key)} onToggle={() => onToggleSteps(content.key)} />;
    case "wait":
      return <WaitRow entry={content} />;
    case "step":
      return <StepRow step={content.step} last={content.last} />;
  }
}

function Sentence({ at, children }: { at?: string; children: ReactNode }) {
  const clock = useClock();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 pt-4 pb-1">
      <div className="min-w-0 text-body">{children}</div>
      {at && <time dateTime={at} className="text-caption leading-5 text-faint-foreground tabular-nums">{clock(at)}</time>}
    </div>
  );
}

/** What a person wrote to the agent. Their name shows when it was someone else. */
export function SteerMessage({ author, at, children }: { author: { actorType: string; actorId: string; content: string }; at?: string; children?: ReactNode }) {
  const clock = useClock();
  const { getActorName } = useActorName();
  const me = useAuthStore((s) => s.user?.id);
  const caption = [
    author.actorId === me ? null : getActorName(author.actorType, author.actorId),
    at ? clock(at) : null,
  ].filter(Boolean).join(" · ");
  return (
    <div data-slot="run-steer" className="flex flex-col items-end gap-1 pt-4 pb-1">
      <div className="max-w-[82%] rounded-2xl bg-muted/85 px-4 py-2 text-body break-words">
        <RichContent content={author.content} density="compact" phase="settled" />
      </div>
      {children ?? (caption && <span className="pr-1 text-caption text-faint-foreground tabular-nums">{caption}</span>)}
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-faint-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")} />;
}

function OlderRow({ older, open, onToggle }: { older: RunOlder; open: boolean; onToggle: () => void }) {
  const { t } = useT("chat");
  const clock = useClock();
  const counts = [t(($) => $.run.messages, { count: older.messages }), t(($) => $.run.steps, { count: older.steps })].join(" · ");
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn(ROW, "rounded-md outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring")}>
      <Chevron open={open} />
      <span className="min-w-0 truncate">
        {t(($) => $.run.older, { from: older.from ? clock(older.from) : "", to: older.to ? clock(older.to) : "" })}
      </span>
      <span className="ml-auto shrink-0 text-caption text-faint-foreground tabular-nums">{counts}</span>
    </button>
  );
}

function StepsRow({ entry, open, onToggle }: { entry: RunSteps; open: boolean; onToggle: () => void }) {
  const { t } = useT("chat");
  const duration = useDurationText();
  const count = t(($) => $.run.steps, { count: entry.steps.length });
  const time = entry.open
    ? <Since at={entry.from} />
    : entry.from !== undefined && entry.to !== undefined ? duration(Math.max(1000, entry.to - entry.from)) : null;
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={cn(ROW, "w-fit max-w-full rounded-md outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring")}>
      <Terminal aria-hidden className="size-3.5 shrink-0 text-faint-foreground" />
      <span className="tabular-nums">{count}{time && <> · {time}</>}</span>
      <Chevron open={open} />
    </button>
  );
}

function Since({ at }: { at: number | undefined }) {
  return <>{useSince(at)}</>;
}

function WaitRow({ entry }: { entry: RunSteps }) {
  const { t } = useT("chat");
  const duration = useDurationText();
  const stepText = useStepText();
  // What it waited with, for whoever wonders.
  const command = entry.steps.map(stepText).join("\n");
  return (
    <div className={ROW} title={command}>
      <AlarmClock aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="tabular-nums">
        {entry.open
          ? <OpenWait from={entry.from} />
          : t(($) => $.run.waited, { time: duration(Math.max(1000, (entry.to ?? 0) - (entry.from ?? 0))) })}
      </span>
    </div>
  );
}

function OpenWait({ from }: { from: number | undefined }) {
  const { t } = useT("chat");
  return <>{t(($) => $.run.waiting_for, { time: useSince(from) ?? "" })}</>;
}

function StepRow({ step, last }: { step: TraceCallStep; last: boolean }) {
  const text = useStepText()(step);
  return (
    <div className={cn("ml-1.5 flex min-h-6 items-center gap-2 border-l pl-4 text-label text-muted-foreground", last && "mb-1.5")}>
      <StepIcon step={step} />
      <span className={cn("min-w-0 truncate", commandOf(step) !== null && "font-mono text-caption")} title={text}>{text}</span>
    </div>
  );
}
