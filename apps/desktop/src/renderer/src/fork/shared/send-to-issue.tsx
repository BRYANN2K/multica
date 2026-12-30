// Posts notes as a comment on the issue being worked on. The issue is guessed
// from the worktree or the last issue opened, shown, and easy to change.

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCreateComment } from "@multica/core/issues/mutations";
import { issueDetailOptions, issueIdentifierOptions } from "@multica/core/issues/queries";
import { isImeComposing } from "@multica/core/utils";
import type { Issue } from "@multica/core/types";
import { ChevronDown, Search, Send } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useT } from "@multica/views/i18n";
import { useWorkbenchStore } from "./workbench-store";

export function SendToIssue({
  worktreeTask,
  content,
  onSent,
}: {
  worktreeTask: string | undefined;
  content: () => string;
  onSent: () => void;
}) {
  const { t } = useT("workbench");
  const wsId = useWorkspaceId();
  const lastIssueId = useWorkbenchStore((state) => state.lastIssueId);
  const [chosen, setChosen] = useState<Issue | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");

  const byTask = useQuery({ ...issueIdentifierOptions(wsId, worktreeTask ?? ""), enabled: Boolean(worktreeTask) });
  const byTab = useQuery({
    ...issueDetailOptions(wsId, lastIssueId ?? ""),
    enabled: Boolean(lastIssueId) && !worktreeTask,
  });
  const results = useQuery({
    queryKey: ["fork", "issue-search", wsId, query],
    queryFn: ({ signal }) => api.searchIssues({ q: query, limit: 8, signal }),
    enabled: searching && query.trim().length > 1,
    placeholderData: keepPreviousData,
  });
  const issue = chosen ?? byTask.data ?? byTab.data ?? null;
  const send = useCreateComment(issue?.id ?? "");

  if (searching || !issue) {
    return (
      <div className="rounded-md border">
        <label className="flex h-8 items-center gap-2 px-2">
          <Search className="size-3.5 text-faint-foreground" />
          <input
            autoFocus={searching}
            value={query}
            onFocus={() => setSearching(true)}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !issue || isImeComposing(event)) return;
              event.stopPropagation();
              setSearching(false);
            }}
            aria-label={t(($) => $.notes.find_issue)}
            placeholder={t(($) => $.notes.find_issue)}
            className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-muted-foreground"
          />
        </label>
        {results.data?.issues.length ? (
          <ul className="border-t p-1">
            {results.data.issues.map((found) => (
              <li key={found.id}>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(found);
                    setSearching(false);
                  }}
                  className="flex w-full gap-2 rounded-md px-2 py-1 text-left text-label outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
                >
                  <span className="shrink-0 text-muted-foreground">{found.identifier}</span>
                  <span className="truncate">{found.title}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <Button
        size="xs"
        className="min-w-0 flex-1"
        disabled={send.isPending}
        onClick={() =>
          send.mutate(
            { content: content() },
            {
              onSuccess: () => {
                toast.success(t(($) => $.notes.sent_to, { issue: issue.identifier }));
                onSent();
              },
              onError: (error) => toast.error(t(($) => $.notes.not_sent), { description: error.message }),
            },
          )
        }
      >
        <Send />
        <span className="truncate">
          {send.isPending ? t(($) => $.common.sending) : t(($) => $.notes.comment_on, { issue: issue.identifier, title: issue.title })}
        </span>
      </Button>
      <IconButton
        size="icon-xs"
        variant="outline"
        label={t(($) => $.notes.other_issue)}
        onClick={() => setSearching(true)}
      >
        <ChevronDown />
      </IconButton>
    </div>
  );
}
