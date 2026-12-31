"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ExternalLink, FileCode, RotateCw, Wrench } from "@multica/ui/icons";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { pullRequestKey, repoOf, type ChatPullRequest } from "@multica/core/chat/pull-requests";
import { chatKeys } from "@multica/core/chat/queries";
import type { ChatWakeup, GitHubPullRequest } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { ProgressRing } from "@multica/ui/components/ui/progress-ring";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useLocale, useT } from "../../../i18n";
import { PULL_REQUEST_STATE_ICON } from "../../../issues/components/pull-request-chips";
import { relativeTime, useNow } from "../chat-wakeups";
import { usePullHost } from "./pull-host";
import { readPull, TONE_TEXT, verdictText } from "./pull-text";
import { PullWatch } from "./pull-watch";

/** A reading older than this says how old it is: the machine that reads may sleep. */
const OLD_MS = 5 * 60_000;
const SHORT_SHA = 7;

export interface PullCardProps {
  pull: ChatPullRequest;
  sessionId: string;
  agentId: string | undefined;
  wakeups: readonly ChatWakeup[];
  say: ((text: string) => void) | null;
  /** Open while it waits for a merge. One that is over folds by itself. */
  startOpen?: boolean;
}

/** One pull request, live: where it stands, what blocks it, and what to do about it. */
export function PullCard({ startOpen = false, ...props }: PullCardProps) {
  const pull = props.pull.pull_request;
  const [chosen, setChosen] = useState<boolean | null>(null);
  if (!pull) return null;
  const { tone, isOpen } = readPull(pull);
  const open = chosen ?? (startOpen && isOpen);
  const total = pull.checks_total ?? 0;
  const done = (pull.checks_passed ?? 0) + (pull.checks_failed ?? 0);
  return (
    <Collapsible
      open={open}
      onOpenChange={setChosen}
      data-slot="pull-card"
      data-pull={pullRequestKey(props.pull)}
      className={cn(
        "relative min-w-0 max-w-xl overflow-hidden rounded-xl border border-surface-border bg-card text-card-foreground transition-shadow duration-200 ease-ui-out motion-reduce:transition-none",
        (open || isOpen) && "shadow-surface",
      )}
    >
      <div className="flex min-w-0 items-center">
        <PullHeader pull={pull} open={open} />
        {!open && isOpen ? <ReviewButton pull={pull} /> : null}
      </div>
      <CollapsibleContent>
        <PullBody {...props} live={pull} />
      </CollapsibleContent>
      {/* How far its checks are, along the foot of the card. */}
      {isOpen && total > 0 ? (
        <span aria-hidden className={cn("absolute inset-x-0 bottom-0 h-0.5", TONE_TEXT[tone])}>
          <span className="block h-full origin-left bg-current" style={{ transform: `scaleX(${Math.min(1, done / total)})` }} />
        </span>
      ) : null}
    </Collapsible>
  );
}

function PullHeader({ pull, open }: { pull: GitHubPullRequest; open: boolean }) {
  const { t } = useT("chat");
  const locale = useLocale();
  const now = useNow();
  const { verdict, tone, isOpen } = readPull(pull);
  const total = pull.checks_total ?? 0;
  const icon = PULL_REQUEST_STATE_ICON[pull.state] ?? PULL_REQUEST_STATE_ICON.open;
  const readAt = Date.parse(pull.snapshot_fetched_at ?? "");
  const old = isOpen && now - readAt > OLD_MS;
  const ended = pull.merged_at ?? pull.closed_at;
  return (
    <CollapsibleTrigger
      className={cn(
        "group/pull flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        open ? "px-4 pt-3 pb-2" : "px-3 py-2 hover:bg-surface-hover",
      )}
    >
      <span className={cn("relative grid size-8 shrink-0 place-items-center", TONE_TEXT[tone])}>
        <ProgressRing
          size={32}
          strokeWidth={2.5}
          done={!isOpen || total === 0 ? 1 : (pull.checks_passed ?? 0) + (pull.checks_failed ?? 0)}
          total={!isOpen || total === 0 ? 1 : total}
          activeClassName="text-inherit"
          completeClassName="text-inherit"
          className="absolute inset-0"
        />
        <icon.icon aria-hidden className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5 text-body font-medium">
          <span className="shrink-0 tabular-nums text-muted-foreground">#{pull.number}</span>
          <span className={cn("min-w-0", open ? "line-clamp-2 text-pretty" : "truncate")}>{pull.title}</span>
        </span>
        <span className="block truncate text-caption text-muted-foreground tabular-nums">
          <span className={cn(tone !== "quiet" && TONE_TEXT[tone])}>{verdictText(pull, verdict, t)}</span>
          {!isOpen && ended ? ` · ${relativeTime(locale, ended, now)}` : null}
          {old ? ` · ${t(($) => $.pull.read_at, { when: relativeTime(locale, pull.snapshot_fetched_at, now) })}` : null}
        </span>
      </span>
      <ChevronDown
        aria-hidden
        className="size-4 shrink-0 text-faint-foreground transition-transform duration-150 ease-ui-out group-data-[panel-open]/pull:rotate-180 motion-reduce:transition-none"
      />
    </CollapsibleTrigger>
  );
}

function useOpenDiff(pull: GitHubPullRequest) {
  const host = usePullHost();
  const [opening, setOpening] = useState(false);
  const openDiff = async () => {
    if (!host.openDiff) return void window.open(`${pull.html_url}/files`, "_blank", "noopener");
    setOpening(true);
    try {
      await host.openDiff(pull);
    } catch {
      window.open(`${pull.html_url}/files`, "_blank", "noopener");
    } finally {
      setOpening(false);
    }
  };
  return { opening, openDiff };
}

function ReviewButton({ pull }: { pull: GitHubPullRequest }) {
  const { t } = useT("chat");
  const { opening, openDiff } = useOpenDiff(pull);
  return (
    <Button size="sm" variant="outline" className="mr-3 shrink-0" disabled={opening} onClick={() => void openDiff()}>
      {opening ? <Spinner className="size-3.5" /> : null}
      {t(($) => $.pull.review)}
    </Button>
  );
}

function PullBody({ pull, live, sessionId, agentId, wakeups, say }: PullCardProps & { live: GitHubPullRequest }) {
  const { t } = useT("chat");
  const host = usePullHost();
  const { getActorName } = useActorName();
  const hold = useDiscussionStore((s) => s.settings.holdToMerge);
  const { opening, openDiff } = useOpenDiff(live);
  /** The commit the agent was asked to merge: a new one can be asked again. */
  const [asked, setAsked] = useState("");
  const { verdict, isOpen } = readPull(live);
  const agent = agentId ? getActorName("agent", agentId) : t(($) => $.pull.the_agent);
  const what = { repo: repoOf(live), number: live.number, sha: pull.head_sha.slice(0, SHORT_SHA) };
  const failed = verdict.kind === "failed";
  const canMerge = verdict.kind === "ready" || verdict.kind === "passed";

  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pl-11 text-caption text-muted-foreground">
        <span className="min-w-0 truncate">{what.repo}</span>
        {live.branch ? <code className="min-w-0 truncate rounded-sm bg-muted px-1 font-mono">{live.branch}</code> : null}
        {(live.changed_files ?? 0) > 0 ? (
          <span className="tabular-nums">
            {t(($) => $.pull.files, { count: live.changed_files ?? 0 })} <span className="text-success">+{live.additions}</span>{" "}
            <span className="text-destructive">−{live.deletions}</span>
          </span>
        ) : null}
      </p>
      {failed ? <Failures repo={what.repo} sha={pull.head_sha} names={verdict.names} conflicting={verdict.conflicting} /> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {canMerge && say ? (
          <HoldButton
            size="sm"
            hold={hold}
            disabled={asked === pull.head_sha}
            onConfirm={() => {
              setAsked(pull.head_sha);
              say(t(($) => $.pull.say.merge, what));
            }}
          >
            {asked === pull.head_sha
              ? t(($) => $.pull.asked, { agent })
              : hold
                ? t(($) => $.pull.hold_to_merge)
                : t(($) => $.pull.merge)}
          </HoldButton>
        ) : null}
        {failed && host.rerunFailed ? <Rerun repo={what.repo} sha={pull.head_sha} sessionId={sessionId} /> : null}
        {(failed || verdict.kind === "conflicting") && say ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => say(failed ? t(($) => $.pull.say.repair, { ...what, checks: verdict.names.join(", ") }) : t(($) => $.pull.say.conflict, what))}
          >
            <Wrench aria-hidden className="size-3.5" />
            {t(($) => $.pull.repair, { agent })}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" disabled={opening} onClick={() => void openDiff()}>
          {opening ? <Spinner className="size-3.5" /> : <FileCode aria-hidden className="size-3.5" />}
          {t(($) => $.pull.diff)}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.open(live.html_url, "_blank", "noopener")}>
          <ExternalLink aria-hidden className="size-3.5" />
          {t(($) => $.pull.open)}
        </Button>
      </div>
      {isOpen ? <PullWatch pull={pull} sessionId={sessionId} agent={agent} wakeups={wakeups} say={say} what={what} canMerge={canMerge} /> : null}
    </div>
  );
}

function Rerun({ repo, sha, sessionId }: { repo: string; sha: string; sessionId: string }) {
  const { t } = useT("chat");
  const host = usePullHost();
  const qc = useQueryClient();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const run = async () => {
    setState("busy");
    try {
      await host.rerunFailed!(repo, sha);
      setState("done");
      void qc.invalidateQueries({ queryKey: chatKeys.pullRequests(sessionId) });
    } catch (error) {
      setState("idle");
      toast.error(t(($) => $.pull.rerun_failed), { description: error instanceof Error ? error.message : undefined });
    }
  };
  return (
    <Button size="sm" variant="outline" disabled={state !== "idle"} onClick={() => void run()}>
      {state === "busy" ? <Spinner className="size-3.5" /> : <RotateCw aria-hidden className="size-3.5" />}
      {state === "done" ? t(($) => $.pull.rerun_done) : t(($) => $.pull.rerun)}
    </Button>
  );
}

/** What failed, by name. Where the machine can read them, each opens on the end of its log. */
function Failures({ repo, sha, names, conflicting }: { repo: string; sha: string; names: string[]; conflicting: boolean }) {
  const { t } = useT("chat");
  const host = usePullHost();
  const lines = useDiscussionStore((s) => s.settings.logLines);
  const [open, setOpen] = useState<string | null>(null);
  const failures = useQuery({
    queryKey: ["chat", "failed-checks", repo, sha, lines, names.join(" ")],
    queryFn: () => host.readFailures!(repo, sha, lines),
    enabled: open !== null && Boolean(host.readFailures) && Boolean(sha),
    staleTime: Infinity,
    retry: false,
  });
  return (
    <ul className="flex flex-col gap-1">
      {[...new Set(names)].map((name) => {
        const shown = open === name;
        const failure = failures.data?.find((check) => check.name === name);
        return (
          <li key={name} className="min-w-0 overflow-hidden rounded-lg bg-destructive/8">
            <button
              type="button"
              disabled={!host.readFailures}
              aria-expanded={host.readFailures ? shown : undefined}
              onClick={() => setOpen(shown ? null : name)}
              className="flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left text-label outline-none enabled:hover:bg-destructive/8 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
              <span className="min-w-0 flex-1 truncate">{t(($) => $.pull.check_failed, { name })}</span>
              {host.readFailures ? (
                <span className="shrink-0 text-caption text-muted-foreground">{shown ? t(($) => $.pull.hide_log) : t(($) => $.pull.show_log)}</span>
              ) : null}
            </button>
            {shown ? (
              failures.isPending ? (
                <p className="flex items-center gap-2 px-2.5 pb-2 text-caption text-muted-foreground">
                  <Spinner className="size-3" />
                  {t(($) => $.pull.reading_log)}
                </p>
              ) : failure?.log ? (
                <>
                  <pre className="max-h-72 overflow-auto px-2.5 pb-2 font-mono text-caption whitespace-pre-wrap wrap-anywhere">{failure.log}</pre>
                  <a href={failure.url} target="_blank" rel="noopener noreferrer" className="block px-2.5 pb-2 text-caption text-muted-foreground hover:text-foreground hover:underline">
                    {t(($) => $.pull.whole_log)}
                  </a>
                </>
              ) : (
                <p className="px-2.5 pb-2 text-caption text-muted-foreground">{t(($) => $.pull.no_log)}</p>
              )
            ) : null}
          </li>
        );
      })}
      {conflicting ? <li className="rounded-lg bg-destructive/8 px-2.5 py-1.5 text-label">{t(($) => $.pull.conflicting)}</li> : null}
    </ul>
  );
}
