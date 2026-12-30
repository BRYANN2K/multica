"use client";

import { use, useImperativeHandle, useState, type Ref } from "react";
import { toast } from "sonner";
import { repoOf, useWatchChatPullRequest, type PullRequestRef } from "@multica/core/chat/pull-requests";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { GitPullRequest, ListTodo } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { watchCandidates } from "../../lib/watch-command";
import { useDiscussionPulls } from "../discussion/discussion-pulls";
import { ChatMessagesContext, ChatStageContext } from "./chat-stage-context";
import { useNamedIssueData, useNamedIssues } from "./chat-task-cards";

/** Recent tasks of the chat offered beside its pull requests. */
const OFFERED_TASKS = 5;

export interface ChatWatchHandle {
  move: (delta: number) => void;
  /** Starts the watch `argument` means, the highlighted one when several do. */
  run: (argument: string) => void;
}

/** What `/watch` can watch, above the message box. */
export function ChatWatchPicker({ ref, argument, onDone }: { ref: Ref<ChatWatchHandle>; argument: string; onDone: () => void }) {
  const { t } = useT("chat");
  const wsId = useWorkspaceId();
  const stage = use(ChatStageContext);
  const messages = use(ChatMessagesContext);
  const sessionId = stage?.sessionId ?? null;
  const pulls = useDiscussionPulls(sessionId, messages);
  const repos = useCurrentWorkspace()?.repos;
  const prefix = useCurrentWorkspace()?.issue_prefix;
  const watch = useWatchChatPullRequest(sessionId ?? "");
  const [highlighted, setHighlighted] = useState(0);

  const identifierIn = (text: string) =>
    prefix && text.toUpperCase().startsWith(`${prefix.toUpperCase()}-`) && /-\d+$/.test(text) ? text.toUpperCase() : null;
  const typed = identifierIn(argument);
  const placed = useNamedIssues(messages);
  const refs = typed ? [typed] : [...placed.values()].flat().slice(-OFFERED_TASKS).reverse();
  const issues = useNamedIssueData(wsId, refs).issues.flatMap((issue) => issue ?? []);

  const watchPull = (pull: PullRequestRef) => {
    if (watch.isPending) return;
    watch.mutateAsync({ repo: repoOf(pull), number: pull.number }).then(
      () => {
        toast.success(t(($) => $.watch.started, { name: `${repoOf(pull)}#${pull.number}` }));
        onDone();
      },
      () => toast.error(t(($) => $.pull.watch_failed)),
    );
  };
  const watchTask = (issue: Issue) => {
    if (!stage?.say) return;
    stage.say(t(($) => $.watch.task_message, { task: `[${issue.identifier}](mention://issue/${issue.id})` }));
    onDone();
  };

  const optionsFor = (text: string) => {
    const wanted = text.toLowerCase();
    const known = new Map(pulls.map((pull) => [`${repoOf(pull)}#${pull.number}`.toLowerCase(), pull.pull_request?.title]));
    const pullOptions = identifierIn(text)
      ? []
      : watchCandidates(text, pulls, repos?.map((repo) => repo.url) ?? []).map((pull) => {
          const name = `${repoOf(pull)}#${pull.number}`;
          return { key: name, name, title: known.get(name.toLowerCase()), Icon: GitPullRequest, pick: () => watchPull(pull) };
        });
    const taskOptions = issues
      .filter((issue) => !wanted || issue.identifier.toLowerCase().includes(wanted))
      .map((issue) => ({ key: issue.id, name: issue.identifier, title: issue.title, Icon: ListTodo, pick: () => watchTask(issue) }));
    return sessionId ? [...pullOptions, ...taskOptions] : [];
  };
  const options = optionsFor(argument);
  const active = Math.min(highlighted, options.length - 1);
  const hint = !sessionId ? t(($) => $.watch.needs_chat) : t(($) => $.watch.hint);

  useImperativeHandle(ref, () => ({
    move: (delta) => {
      if (options.length > 0) setHighlighted((active + delta + options.length) % options.length);
    },
    run: (text) => {
      const now = optionsFor(text);
      const chosen = now[Math.min(active < 0 ? 0 : active, now.length - 1)];
      if (chosen) chosen.pick();
      else toast.info(hint);
    },
  }));

  return (
    <div data-slot="chat-watch-picker" className="flex flex-col gap-1 px-3 pt-3">
      {options.length > 0 && (
        <div role="listbox" aria-label={t(($) => $.watch.title)} className="flex max-h-48 flex-col gap-px overflow-y-auto">
          {options.map(({ key, name, title, Icon, pick }, index) => (
            <button
              key={key}
              type="button"
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={pick}
              className={cn(
                "flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-label outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                index === active ? "bg-accent" : "hover:bg-surface-hover",
              )}
            >
              <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-medium text-foreground">{name}</span>
              {title && <span className="min-w-0 truncate text-muted-foreground">{title}</span>}
            </button>
          ))}
        </div>
      )}
      <p className="text-caption text-muted-foreground">{hint}</p>
    </div>
  );
}
