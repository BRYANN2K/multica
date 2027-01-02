"use client";

/**
 * The files of a task, their diff and the output of its run: the files the run
 * changed while it works, otherwise those of the pull request when there is one.
 */

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { canReadFileChange, fileChangesOptions, fileChangesStatus } from "@multica/core/agents/file-changes";
import { issuePullRequestsOptions, pullRequestDiffOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import type { AgentTask, GitHubPullRequest, Issue } from "@multica/core/types";
import { ExternalLink, FileCode } from "@multica/ui/icons";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { hasEnded, useCardRun } from "../../chat/components/run-view/use-card-run";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { FileCard } from "../../common/task-transcript/run-file-diff-view";
import { useT } from "../../i18n";
import { PatchView } from "../../issues/components/pull-request-diff";
import { ChangedFiles } from "./changed-files";
import { RunOutput } from "./run-output";
import { ViewEmpty, ViewFailed, ViewLoading } from "./shell";
import type { TaskViewProps } from "./types";

type Source = "run" | "pull";

/** The pull request whose files are shown: the open one, else the latest. */
export function shownPull(pulls: readonly GitHubPullRequest[]): GitHubPullRequest | null {
  return (
    pulls.find((pr) => pr.state === "open") ??
    pulls.find((pr) => pr.state === "draft") ??
    [...pulls].sort((a, b) => b.pr_updated_at.localeCompare(a.pr_updated_at))[0] ??
    null
  );
}

export function ChangesView({ issue }: TaskViewProps) {
  const { t } = useT("factory");
  const run = useCardRun(issue.id, null);
  const pulls = useQuery(issuePullRequestsOptions(issue.id));
  const pull = shownPull(pulls.data?.pull_requests ?? []);

  if (run.loading || pulls.isPending) return <ViewLoading />;
  if (run.failed || (pulls.isError && !run.task)) {
    return (
      <ViewFailed
        onRetry={() => {
          run.retry();
          void pulls.refetch();
        }}
      />
    );
  }
  if (!run.task && !pull) {
    return <ViewEmpty icon={FileCode} title={t(($) => $.view.changes.none)} hint={t(($) => $.view.changes.none_hint)} />;
  }
  return <Changes key={issue.id} issue={issue} task={run.task} pull={pull} />;
}

function useRunFiles(taskId: string) {
  return useInfiniteQuery(fileChangesOptions(useWorkspaceId(), taskId, !!taskId));
}

function Changes({ issue, task, pull }: { issue: Issue; task: AgentTask | null; pull: GitHubPullRequest | null }) {
  const { t } = useT("factory");
  const [chosen, setChosen] = useState<Source | null>(null);
  const live = !!task && !hasEnded(task);
  const runFiles = useRunFiles(task?.id ?? "");
  const runTotal = runFiles.data?.pages[0]?.filesTotal ?? 0;
  const source: Source = !pull ? "run" : !task ? "pull" : (chosen ?? (live && runTotal > 0 ? "run" : "pull"));
  const toggle =
    task && pull ? (
      <SegmentedToggle<Source>
        value={source}
        onChange={setChosen}
        options={[
          ["run", live ? t(($) => $.view.changes.this_run) : t(($) => $.view.changes.last_run)],
          ["pull", t(($) => $.view.changes.pull)],
        ]}
      />
    ) : null;

  return (
    <div className="@container/changes flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        {source === "pull" && pull ? (
          <PullChanges key={pull.diff_head_sha} issueId={issue.id} pull={pull} toggle={toggle} />
        ) : (
          <RunChanges key={task!.id} task={task!} files={runFiles} toggle={toggle} />
        )}
      </div>
      {task && (
        <div className="flex h-42 shrink-0 flex-col [&>section]:flex-1">
          <RunOutput key={task.id} task={task} />
        </div>
      )}
    </div>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-label text-muted-foreground">{children}</div>;
}

function RunChanges({
  task,
  files: query,
  toggle,
}: {
  task: AgentTask;
  files: ReturnType<typeof useRunFiles>;
  toggle: React.ReactNode;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const [chosen, setChosen] = useState<string | null>(null);
  const first = query.data?.pages[0];
  const files = query.data?.pages.flatMap((page) => page.files.map((file) => ({ file, page }))) ?? [];
  const selected = files.find(({ file }) => file.id === chosen) ?? files[0];
  const status = first ? fileChangesStatus(first) : null;
  const note = !first
    ? null
    : first.detailsHidden
      ? t(($) => $.view.changes.hidden)
      : status === "unavailable"
        ? t(($) => $.view.changes.unavailable)
        : status === "partial"
          ? t(($) => $.view.changes.partial)
          : null;

  return (
    <>
      <ChangedFiles
        label={t(($) => $.view.changes.list)}
        selected={selected?.file.id ?? null}
        onSelect={setChosen}
        files={files.map(({ file }) => ({ key: file.id, path: file.path, additions: file.insertions, deletions: file.deletions }))}
        header={
          <>
            {toggle}
            {first && <span>{t(($) => $.view.changes.files, { count: first.filesTotal })}</span>}
          </>
        }
        footer={
          query.hasNextPage ? (
            <Button variant="ghost" size="xs" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {t(($) => $.view.changes.more)}
            </Button>
          ) : null
        }
      />
      {query.isPending || status === "collecting" ? (
        <Message>
          <p role="status">{t(($) => $.view.loading)}</p>
        </Message>
      ) : query.isError && !first ? (
        <Message>
          <p role="alert">{t(($) => $.view.failed)}</p>
          <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
            {t(($) => $.view.retry)}
          </Button>
        </Message>
      ) : selected ? (
        // The card's header is sticky under a folder header this pane does not have.
        <div className="@container/file-diff min-w-0 flex-1 overflow-auto [&_article>div:first-child]:top-0">
          {note && <p role="status" className="px-3 py-2 text-caption text-warning">{note}</p>}
          <FileCard
            key={selected.file.id}
            file={selected.file}
            bodyAllowed={canReadFileChange(selected.page, selected.file)}
            rootLabel={selected.page.roots.find((root) => root.id === selected.file.rootId)?.label ?? ""}
            copyPath={selected.file.path}
            openTarget={null}
            openerLabel=""
            onOpen={async () => ({ ok: true })}
            wsId={wsId}
            taskId={task.id}
            collectionId={first?.collectionId ?? null}
            mode="unified"
            groupCollapsed={false}
            expanded
            autoReloading={false}
            onToggle={() => {}}
          />
        </div>
      ) : (
        <Message>
          <p>{note ?? t(($) => $.view.changes.none)}</p>
        </Message>
      )}
    </>
  );
}

function PullChanges({ issueId, pull, toggle }: { issueId: string; pull: GitHubPullRequest; toggle: React.ReactNode }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const [chosen, setChosen] = useState<string | null>(null);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const headSha = pull.diff_head_sha ?? "";
  // Only GitHub's files can be read by the server.
  const readable = !!headSha && (pull.provider ?? "github") === "github";
  const query = useInfiniteQuery(pullRequestDiffOptions(wsId, issueId, readable ? pull.id : "", headSha));
  const files = query.data?.pages.flatMap((page) => page.files) ?? [];
  const selected = files.find((file) => file.filename === chosen) ?? files[0];
  const outside = (
    <a className={buttonVariants({ variant: "outline", size: "xs" })} href={pull.html_url} target="_blank" rel="noreferrer noopener">
      {issues(($) => $.pr_diff.github)}
      <ExternalLink />
    </a>
  );

  return (
    <>
      <ChangedFiles
        label={t(($) => $.view.changes.list)}
        selected={selected?.filename ?? null}
        onSelect={setChosen}
        files={files.map((file) => ({ key: file.filename, path: file.filename, additions: file.additions, deletions: file.deletions }))}
        header={
          <>
            {toggle}
            <span>{t(($) => $.view.changes.files, { count: query.data ? (pull.changed_files ?? files.length) : 0 })}</span>
          </>
        }
        footer={
          query.hasNextPage ? (
            <Button variant="ghost" size="xs" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {issues(($) => $.pr_diff.load_more)}
            </Button>
          ) : null
        }
      />
      {!readable ? (
        <Message>
          <p>{t(($) => $.view.changes.no_diff)}</p>
          {outside}
        </Message>
      ) : query.isPending ? (
        <Message>
          <p role="status">{issues(($) => $.pr_diff.loading)}</p>
        </Message>
      ) : query.isError ? (
        <Message>
          <p role="alert">{issues(($) => $.pr_diff.failed)}</p>
          <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
            {t(($) => $.view.retry)}
          </Button>
          {outside}
        </Message>
      ) : selected ? (
        <PatchView key={selected.filename} file={selected} mode={mode} setMode={setMode} />
      ) : (
        <Message>
          <p>{issues(($) => $.pr_diff.empty)}</p>
        </Message>
      )}
    </>
  );
}
