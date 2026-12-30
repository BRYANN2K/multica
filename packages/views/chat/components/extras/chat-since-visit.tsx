"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { chatPullRequestsOptions, pullRequestKey, pullRequestsNamedIn } from "@multica/core/chat/pull-requests";
import { useWorkspaceId } from "@multica/core/hooks";
import type { ChatMessage } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { X } from "@multica/ui/icons";
import { useT } from "../../../i18n";
import { useAppForeground } from "../../../common/use-app-foreground";
import { useStatusLabel } from "../../../issues/utils/status-label";
import { changesSince, type ChatChanges } from "../../lib/visit-changes";
import { CHAT_COLUMN, CHAT_GUTTER } from "../chat-column";
import { useNamedIssueData, useNamedIssues } from "./chat-task-cards";

/** A chat can name hundreds of tasks; the latest ones are the ones still moving. */
const WATCHED_TASKS = 20;

/** One line on return: what moved in this chat since the person last looked at it. */
export function ChatSinceVisit({
  sessionId,
  messages,
  settled,
  active,
}: {
  sessionId: string;
  messages: readonly ChatMessage[];
  /** The messages on screen are the server's, not a cache being refreshed. */
  settled: boolean;
  /** This chat is the one in front, not a tab or surface kept behind another. */
  active: boolean;
}) {
  const { t } = useT("chat");
  const wsId = useWorkspaceId();
  const statusLabel = useStatusLabel(wsId);
  const shown = useDiscussionStore((s) => s.settings.showChanges);
  const see = useDiscussionStore((s) => s.see);
  const [changes, setChanges] = useState<ChatChanges | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const named = useMemo(() => pullRequestsNamedIn(messages), [messages]);
  const pulls = useQuery(chatPullRequestsOptions(sessionId, named));
  const placed = useNamedIssues(messages);
  const refs = useMemo(() => [...placed.values()].flat().slice(-WATCHED_TASKS), [placed]);
  const tasks = useNamedIssueData(wsId, refs);

  const looked = useAppForeground() && active;
  const ready = settled && !pulls.isFetching && !tasks.fetching;
  const now = {
    pulls: Object.fromEntries(
      (pulls.data ?? []).flatMap((pull) =>
        pull.pull_request ? [[pullRequestKey(pull), pull.pull_request.state]] : [],
      ),
    ),
    tasks: Object.fromEntries(
      tasks.issues.flatMap((issue, index) => (issue ? [[refs[index]!, issue.status]] : [])),
    ),
  };
  const seen = JSON.stringify([now, messages.at(-1)?.id]);
  // Each time the person comes back, one comparison is owed, before anything is saved.
  const owed = useRef(false);
  useEffect(() => {
    if (looked) owed.current = true;
  }, [looked]);
  useEffect(() => {
    if (!looked || !ready) return;
    if (owed.current) {
      owed.current = false;
      setChanges(changesSince(useDiscussionStore.getState().visits[sessionId], now, messages));
      setDismissed(false);
    }
    // The last message's own time: the server's clock and this one may differ.
    see(sessionId, { at: messages.at(-1)?.created_at ?? new Date().toISOString(), ...now });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seen` stands for `now` and `messages`
  }, [looked, ready, seen, sessionId]);

  if (!shown || dismissed || !changes) return null;
  const identifierOf = (ref: string) => tasks.issues[refs.indexOf(ref)]?.identifier ?? ref;
  const parts = [
    ...(changes.turns > 0 ? [t(($) => $.since.turns, { count: changes.turns })] : []),
    ...changes.pulls.map(({ key, state }) => {
      const what =
        state === "merged"
          ? t(($) => $.pull.merged)
          : state === "closed"
            ? t(($) => $.pull.closed)
            : state === "draft"
              ? t(($) => $.pull.draft)
              : t(($) => $.since.open);
      return `${key} · ${what}`;
    }),
    ...changes.tasks.map(({ ref, status }) => `${identifierOf(ref)} · ${statusLabel(status)}`),
  ];
  return (
    <div data-slot="chat-since-visit" className={`${CHAT_GUTTER} mb-1`}>
      <div role="status" className={`${CHAT_COLUMN} flex min-w-0 items-center gap-2 text-caption text-muted-foreground`}>
        <span className="shrink-0 font-medium text-foreground">{t(($) => $.since.title)}</span>
        <span className="min-w-0 truncate" title={parts.join(", ")}>{parts.join(", ")}</span>
        <IconButton label={t(($) => $.since.dismiss)} size="icon-xs" className="shrink-0 text-muted-foreground" onClick={() => setDismissed(true)}>
          <X />
        </IconButton>
      </div>
    </div>
  );
}
