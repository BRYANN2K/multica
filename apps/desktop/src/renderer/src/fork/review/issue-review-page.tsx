// The code of one issue on one page: every pull request with how far it was
// read, what agents have not sent yet, and the answer that goes back to them.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { ChevronDown, ExternalLink, GitBranch, GitMerge, History, SquarePen, TriangleAlert } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useTimeAgo, useT } from "@multica/views/i18n";
import { usePlan, usePlanHost } from "@multica/views/projects/plan";
import { checkState, MergeButton, useMergeWords, useTrainMerge, type TrainMerge } from "@multica/views/review-queue";
import { AppLink } from "@multica/views/navigation";
import { FORK_WORKTREE_HEAD, type ForkChangedFile, type ForkReviewScope } from "@shared/fork-workbench";
import { pullReview, readCode, useIssuePulls, type IssuePull } from "../shared/issue-pulls";
import { Message } from "../shared/message";
import type { ReviewTarget } from "../shared/open-tab";
import { changesOptions, forkKeys, issueWorkOptions, refsOptions } from "../shared/queries";
import { usePageParams } from "../shared/use-page-params";
import { AskAgent } from "./ask-agent";
import { ChangesView, type FilePart } from "./changes-view";
import { pendingWork, type PendingWork } from "./issue-code";
import { HeldCount, ReviewGuide, useGuide } from "./guide";
import { NotesPopover } from "./notes-popover";
import { countRead, isRead, notesToMarkdown } from "./review-model";
import { notesOf, useReviewStore, viewedAtOf, viewedOf } from "./review-store";

const short = (sha: string) => sha.slice(0, 8);
const NO_FILES: ForkChangedFile[] = [];
const size = (file: ForkChangedFile) => file.additions + file.deletions;

/** What the review queue lends to the review of one task. */
export interface InQueue {
  /** The queue, drawn above this task's own list. */
  list: ReactNode;
  /** The params of the address that say which task is read. */
  keep: Record<string, string>;
  /** A change was asked for, or the pull request merged. */
  onVerdict: () => void;
}

export function IssueReviewPage({ issueId: asked, queue }: { issueId?: string; queue?: InQueue } = {}) {
  const { t } = useT("workbench");
  const { issueId: routed = "" } = useParams();
  const issueId = asked ?? routed;
  const wsId = useWorkspaceId();
  const { data: issue, error, refetch } = useQuery(issueDetailOptions(wsId, issueId));
  if (error) {
    const deleted = error instanceof ApiError && error.status === 404;
    return (
      <Beside list={queue?.list}>
        <Message
          icon={GitBranch}
          title={deleted ? t(($) => $.review.issue_deleted) : t(($) => $.review.issue_error)}
          action={
            deleted ? undefined : (
              <Button variant="outline" size="xs" onClick={() => void refetch()}>
                {t(($) => $.common.try_again)}
              </Button>
            )
          }
        />
      </Beside>
    );
  }
  return issue ? (
    <IssueReview key={issue.id} issue={issue} queue={queue} />
  ) : (
    <Beside list={queue?.list}>
      <Loading />
    </Beside>
  );
}

/** A state with no changes to draw keeps the queue beside it. */
function Beside({ list, children }: { list: ReactNode; children: ReactNode }) {
  if (!list) return children;
  return (
    <div className="@container/beside h-full min-h-0">
      <div className="flex h-full min-h-0 @max-2xl/beside:flex-col">
        <aside className="flex w-[280px] shrink-0 flex-col border-r max-[1100px]:hidden @max-2xl/review:hidden [&>nav]:max-h-none [&>nav]:flex-1 [&>nav]:border-b-0 @max-2xl/beside:max-h-[45%] @max-2xl/beside:w-full @max-2xl/beside:border-r-0 @max-2xl/beside:border-b">{list}</aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

const Loading = () => (
  <div className="flex h-full items-center justify-center">
    <Spinner className="size-4 text-muted-foreground" />
  </div>
);

function IssueReview({ issue, queue }: { issue: Issue; queue?: InQueue }) {
  const { t } = useT("workbench");
  const [params, setParams] = usePageParams();
  const { pulls, loading, fetching, error } = useIssuePulls(issue.id);
  const paths = useWorkspacePaths();
  const { data: work, isPending: workPending } = useQuery(issueWorkOptions(issue.identifier));
  const viewed = useReviewStore((state) => state.viewed);
  const pending = pendingWork(t, work ?? [], pulls);

  const read = (pull: IssuePull) => countRead(readCode(pull)?.files ?? [], viewed[pullReview(pull.key)] ?? {});
  const total = (pull: IssuePull) => readCode(pull)?.files.length ?? 0;
  const left = pulls.reduce((sum, pull) => sum + (pull.open ? total(pull) - read(pull) : 0), 0);

  const wanted = params.get("pull");
  const wantedWork = params.get("work") ? [params.get("work"), params.get("branch")].filter(Boolean).join(":") : null;
  const selectedWork = pending.find(({ key }) => key === wantedWork);
  const selected = selectedWork
    ? undefined
    : (pulls.find(({ key }) => key === wanted) ?? pulls.find((pull) => pull.open && read(pull) < total(pull)) ?? pulls[0]);

  // Reading the last file of a pull request must not swap the page for the next one.
  const go = (target: ReviewTarget) => setParams({ ...queue?.keep, ...target });
  const settled = !loading && pulls.every(({ code }) => code !== null);
  const chosen = selected?.key;
  useEffect(() => {
    if (settled && chosen && !wanted && !wantedWork) go({ pull: chosen });
  });

  const header = <Header issue={issue} left={queue ? 0 : left} />;
  const openPulls = pulls.filter((pull) => pull.open);
  const donePulls = pulls.filter((pull) => !pull.open);
  const row = (pull: IssuePull) => (
    <PullRow
      key={pull.key}
      pull={pull}
      read={read(pull)}
      total={total(pull)}
      active={pull === selected}
      onClick={() => go({ pull: pull.key })}
    />
  );
  // In the queue, the pull request on screen is already named there.
  const own = !queue || openPulls.length + pending.length > 1 || selectedWork !== undefined;
  const aside = (
    <>
      {queue?.list}
      {own ? (
        <nav aria-label={t(($) => $.review.pulls)} className="max-h-1/4 shrink-0 overflow-y-auto border-b p-1.5">
          {openPulls.map(row)}
          {pending.map((item) => (
            <WorkRow
              key={item.key}
              item={item}
              active={item === selectedWork}
              onClick={() => go({ work: item.root, branch: item.branch ?? undefined })}
            />
          ))}
          {openPulls.length + pending.length === 0 ? (
            <p className="px-2 py-1 text-caption text-muted-foreground">{t(($) => $.review.nothing_to_merge)}</p>
          ) : null}
        </nav>
      ) : null}
    </>
  );
  const asideEnd =
    donePulls.length > 0 ? (
      <DonePulls open={selected !== undefined && !selected.open} count={donePulls.length}>
        {donePulls.map(row)}
      </DonePulls>
    ) : null;

  if (selectedWork) {
    return (
      <WorkReview
        key={selectedWork.key}
        issue={issue}
        item={selectedWork}
        header={header}
        aside={aside}
        asideEnd={asideEnd}
        onVerdict={queue?.onVerdict}
      />
    );
  }
  if (selected) {
    return (
      <PullReview
        key={selected.key}
        issue={issue}
        pull={selected}
        file={params.get("file")}
        fetching={fetching}
        header={header}
        aside={aside}
        asideEnd={asideEnd}
        onVerdict={queue?.onVerdict}
        queued={queue !== undefined}
      />
    );
  }
  return (
    <Beside list={queue?.list}>
      {loading || workPending ? (
        <Loading />
      ) : (
        <Message
          icon={GitBranch}
          title={error ? t(($) => $.review.pulls_error) : t(($) => $.review.no_code)}
          action={
            queue ? undefined : (
              <Button variant="outline" size="xs" render={<AppLink href={paths.issueDetail(issueRouteRef(issue))} />} nativeButton={false}>
                {t(($) => $.review.open_task, { issue: issue.identifier })}
              </Button>
            )
          }
        >
          {error ? undefined : t(($) => $.review.no_code_hint)}
        </Message>
      )}
    </Beside>
  );
}

function Header({ issue, left }: { issue: Issue; left: number }) {
  const { t } = useT("workbench");
  const paths = useWorkspacePaths();
  return (
    <>
      <AppLink
        href={paths.issueDetail(issueRouteRef(issue))}
        title={issue.title}
        className="flex min-w-0 items-center gap-2 rounded-md text-label outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="shrink-0 font-medium">{issue.identifier}</span>
        <span className="truncate text-muted-foreground">{issue.title}</span>
      </AppLink>
      <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
        {left > 0 ? t(($) => $.review.left, { count: left }) : null}
      </span>
    </>
  );
}

const ROW =
  "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function PullRow({
  pull,
  read,
  total,
  active,
  onClick,
}: {
  pull: IssuePull;
  read: number;
  total: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active}
      title={pull.pr.title}
      onClick={onClick}
      className={cn(ROW, active && "bg-muted font-medium hover:bg-muted")}
    >
      <span className={cn("shrink-0 tabular-nums", !active && "text-muted-foreground")}>#{pull.pr.number}</span>
      <span className={cn("min-w-0 flex-1 truncate", !pull.open && "text-muted-foreground")}>{pull.pr.title}</span>
      {readCode(pull)?.conflicts?.length ? <TriangleAlert className="size-3 shrink-0 text-warning" /> : null}
      <span className="shrink-0 text-micro font-normal text-muted-foreground tabular-nums">
        {pull.code === null ? <Spinner className="size-3" /> : total > 0 ? `${read}/${total}` : null}
      </span>
    </button>
  );
}

function WorkRow({ item, active, onClick }: { item: PendingWork; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={active}
      title={item.title}
      onClick={onClick}
      className={cn(ROW, active && "bg-muted font-medium hover:bg-muted")}
    >
      {item.branch ? (
        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <SquarePen className="size-3.5 shrink-0 text-success" />
      )}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
    </button>
  );
}

function DonePulls({ open: forced, count, children }: { open: boolean; count: number; children: ReactNode }) {
  const { t } = useT("workbench");
  const [opened, setOpened] = useState(false);
  const open = opened || forced;
  return (
    <div className="max-h-1/2 shrink-0 overflow-y-auto border-t p-1.5">
      <button type="button" aria-expanded={open} onClick={() => setOpened(!open)} className={cn(ROW, "text-muted-foreground")}>
        <GitMerge className="size-3.5 shrink-0 text-pr-merged dark:text-pr-merged-dark" />
        {t(($) => $.review.done)}
        <span className="ml-auto text-micro tabular-nums">{count}</span>
        <ChevronDown className={cn("size-3 shrink-0", !open && "-rotate-90")} />
      </button>
      {open ? children : null}
    </div>
  );
}

interface Frame {
  issue: Issue;
  header: ReactNode;
  aside: ReactNode;
  asideEnd: ReactNode;
  onVerdict?: () => void;
}

function PullReview({
  issue,
  pull,
  file,
  fetching,
  header,
  aside,
  asideEnd,
  onVerdict,
  queued,
}: Frame & {
  pull: IssuePull;
  file: string | null;
  fetching: boolean;
  /** Read from the queue, where the header counts nothing across pull requests. */
  queued: boolean;
}) {
  const { t } = useT("workbench");
  const client = useQueryClient();
  const review = pullReview(pull.key);
  const code = readCode(pull);
  const notes = useReviewStore(notesOf(review));
  const viewed = useReviewStore(viewedOf(review));
  const viewedAt = useReviewStore(viewedAtOf(review));
  const ignoreWhitespace = useReviewStore((state) => state.ignoreWhitespace);
  const { clearNotes, requestJump, set } = useReviewStore.getState();
  const files = code?.files ?? NO_FILES;
  const { number, title, html_url: url } = pull.pr;
  const guide = useGuide(issue, `${pull.pr.repo_owner}/${pull.pr.repo_name}`, number, files, viewed);
  const order = useMemo(() => guide.lines.map(({ file: { path } }) => path), [guide.lines]);

  useEffect(() => {
    if (file) requestJump(review, file);
  }, [file, review, requestJump]);

  // Files ticked while this is on stay in view until it is turned off.
  const [since, setSince] = useState<ReadonlySet<string> | null>(null);
  const read = countRead(files, viewed);
  const shown = since ? files.filter((item) => since.has(item.path) || !isRead(item, viewed)) : files;
  const parts = useNewParts(since ? pull : undefined, shown.map(({ path }) => path), viewed, viewedAt, ignoreWhitespace);

  const unread = files.length - read;
  const conflicts = code?.conflicts ?? [];
  const link = `[#${number}](${url})`;
  const target = { number, branch: code?.baseBranch ?? "" };
  const mergeRequest = code
    ? [
        conflicts.length > 0
          ? t(($) => $.review.merge_conflict_text, { ...target, files: conflicts.map((path) => `\`${path}\``).join(", ") })
          : t(($) => $.review.merge_text, target),
        t(($) => $.review.read_at_text, { sha: short(code.headSha) }),
      ].join(" ")
    : "";
  const reviewTitle = t(($) => $.review.title_of, { what: `${link} ${title}` });
  const { train } = usePlanHost();
  const mergeable = pull.open && (pull.pr.provider ?? "github") === "github" ? train : undefined;

  return (
    <ChangesView
      review={review}
      root={pull.root}
      bare={pull.bare}
      scope={code ? { kind: "range", base: code.baseSha, head: code.headSha } : null}
      changes={code ? { baseSha: code.baseSha, headSha: code.headSha, files: shown } : undefined}
      error={pull.code?.ok === false ? pull.code.error : undefined}
      refreshing={fetching}
      onRefresh={() => {
        void client.invalidateQueries({ queryKey: ["fork", "pulls"] });
        void client.invalidateQueries({ queryKey: forkKeys.repo(pull.root) });
      }}
      parts={parts}
      toolbar={() => header}
      tools={() => (
        <>
          <ChecksBadge pull={pull} />
          <Button
          size="xs"
          variant={since ? "brandSubtle" : "outline"}
          aria-pressed={since !== null}
          disabled={!since && (read === 0 || unread === 0)}
          title={t(($) => $.review.since_hint)}
          onClick={() => setSince(since ? null : new Set(files.filter((item) => !isRead(item, viewed)).map(({ path }) => path)))}
        >
          <History />
          {t(($) => $.review.since)}
        </Button>
        </>
      )}
      aside={aside}
      asideEnd={asideEnd}
      order={order}
      intro={(reveal) => (
        <>
          <PullIntro pull={pull} />
          {code ? (
            <ReviewGuide
              issue={issue}
              guide={guide}
              onFile={reveal}
              onReadInOrder={() => {
                set({ fileList: "flat" });
                const next = guide.lines.find((line) => !line.read);
                if (next) requestJump(review, next.file.path);
              }}
            />
          ) : null}
        </>
      )}
      empty={
        since ? (
          <Message title={t(($) => $.review.all_read)} action={<ShowAll onClick={() => setSince(null)} />}>
            {t(($) => $.review.unchanged_since, { number })}
          </Message>
        ) : (
          <Message icon={GitBranch} title={t(($) => $.review.nothing_changed)} />
        )
      }
      footer={(reveal) => {
        const footer = (merge: TrainMerge | null) => (
        <Footer>
          <NotesPopover
            root={review}
            title={reviewTitle}
            worktreeTask={undefined}
            onJump={(note) => reveal(note.path)}
            sendable={false}
          />
          <Standing unread={queued ? unread : 0} merge={merge} number={number} />
          <span className="text-caption text-muted-foreground tabular-nums">
            <HeldCount criteria={guide.criteria} />
          </span>
          <span className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
            {pull.open && code ? (
              <AskAgent
                issue={issue}
                kind="merge"
                label={(agent) => (agent ? t(($) => $.review.ask_merge_of, { agent, number }) : t(($) => $.review.ask_merge, { number }))}
                suggestion={mergeRequest}
                placeholder={t(($) => $.review.merge_placeholder, { number })}
                content={() => `[${pull.key}](${url})`}
                onSent={onVerdict}
                hint={
                  notes.length > 0
                    ? t(($) => $.review.notes_unsent, { count: notes.length })
                    : unread > 0
                      ? t(($) => $.review.files_unread, { count: unread })
                      : undefined
                }
              />
            ) : null}
            {notes.length > 0 ? (
              <AskAgent
                issue={issue}
                kind="notes"
                primary
                label={(agent) => (agent ? t(($) => $.review.send_back_to, { agent }) : t(($) => $.review.send_back))}
                placeholder={t(($) => $.review.add_to_notes)}
                content={() => notesToMarkdown(notes, reviewTitle, t)}
                onSent={() => {
                  clearNotes(review);
                  onVerdict?.();
                }}
              />
            ) : pull.open ? (
              <AskAgent
                issue={issue}
                kind="notes"
                needsText
                label={() => t(($) => $.review.ask_change)}
                placeholder={t(($) => $.review.ask_change_placeholder)}
                content={() => `[${pull.key}](${url})`}
                onSent={onVerdict}
              />
            ) : null}
            {merge ? <NamedMerge merge={merge} issue={issue} /> : null}
          </span>
        </Footer>
        );
        return mergeable ? (
          <Merging issue={issue} pr={pull.pr} train={mergeable} onMerged={onVerdict}>
            {footer}
          </Merging>
        ) : (
          footer(null)
        );
      }}
    />
  );
}

/** Reads what the train needs, only where the app has one. */
function Merging({
  issue,
  pr,
  train,
  onMerged,
  children,
}: {
  issue: Issue;
  pr: IssuePull["pr"];
  train: NonNullable<ReturnType<typeof usePlanHost>["train"]>;
  onMerged?: () => void;
  children: (merge: TrainMerge) => ReactNode;
}) {
  const plan = usePlan(useWorkspaceId());
  const merge = useTrainMerge({
    plan,
    train,
    repo: `${pr.repo_owner}/${pr.repo_name}`,
    number: pr.number,
    projectId: issue.project_id,
    onMerged: () => onMerged?.(),
  });
  return children(merge);
}

const NamedMerge = ({ merge, issue }: { merge: TrainMerge; issue: Issue }) => <MergeButton merge={merge} label={useMergeWords(issue, merge.target).label} />;

/** What is left to do before a verdict, else what merging does. */
function Standing({ unread, merge, number }: { unread: number; merge: TrainMerge | null; number: number }) {
  const { t } = useT("workbench");
  return (
    <span className="mr-auto min-w-0 text-label text-muted-foreground">
      <span className="tabular-nums">
        {unread > 0 ? t(($) => $.review.to_read, { count: unread }) : t(($) => $.review.on_pull, { number })}
      </span>
      {merge?.note ? <span className="block text-caption">{merge.note}</span> : null}
    </span>
  );
}

function ShowAll({ onClick }: { onClick: () => void }) {
  const { t } = useT("workbench");
  return (
    <Button variant="outline" size="xs" onClick={onClick}>
      {t(($) => $.review.show_all)}
    </Button>
  );
}

const Footer = ({ children }: { children: ReactNode }) => (
  <footer className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-t px-4 py-2">{children}</footer>
);

function ChecksBadge({ pull }: { pull: IssuePull }) {
  const { t } = useT("review");
  const { state, passed, failed, total } = checkState(pull.pr);
  if (state === "none") return null;
  return (
    <span
      className={cn(
        "mr-1 shrink-0 rounded-md px-2 py-0.5 text-caption tabular-nums",
        state === "passed" && "bg-success/15 text-success",
        state === "failed" && "bg-destructive/10 text-destructive",
        state === "running" && "bg-muted text-muted-foreground",
      )}
    >
      {state === "passed"
        ? t(($) => $.queue.checks_passed, { count: total })
        : state === "failed"
          ? t(($) => $.queue.checks_failed, { count: failed })
          : t(($) => $.queue.checks_running, { passed, total })}
    </span>
  );
}

/**
 * For files read at an earlier commit, what moved since. A file is left out, and
 * shows in full, when that commit is gone, after a forced push for example.
 */
function useNewParts(
  pull: IssuePull | undefined,
  paths: string[],
  viewed: Record<string, string>,
  viewedAt: Record<string, string>,
  ignoreWhitespace: boolean,
): ReadonlyMap<string, FilePart> {
  const { t } = useT("workbench");
  const code = readCode(pull);
  const head = code?.headSha ?? "";
  const files = new Map((code?.files ?? []).map((file) => [file.path, file]));
  const behind = paths.filter((path) => {
    const file = files.get(path);
    return file && viewedAt[path] && viewedAt[path] !== head && !isRead(file, viewed);
  });
  const commits = [...new Set(behind.map((path) => viewedAt[path]!))];
  const results = useQueries({
    queries: commits.map((base) => changesOptions(pull?.root ?? "", { kind: "range", base, head }, ignoreWhitespace)),
  });
  return new Map(
    behind.flatMap((path): [string, FilePart][] => {
      const base = viewedAt[path]!;
      const changes = results[commits.indexOf(base)]?.data;
      const moved = changes?.ok ? changes.files.find((file) => file.path === path) : undefined;
      const whole = files.get(path)!;
      // Taking the base in brings other people's lines: past a point the whole is shorter.
      if (!moved || size(moved) >= size(whole)) return [];
      return [
        [
          path,
          {
            scope: { kind: "range", base, head },
            ends: { baseSha: base, headSha: head },
            // Ticking it means the whole file was read, not this part of it.
            file: { ...moved, signature: whole.signature },
            label: t(($) => $.review.since_commit, { sha: short(base) }),
          },
        ],
      ];
    }),
  );
}

function PullIntro({ pull }: { pull: IssuePull }) {
  const { t } = useT("workbench");
  const timeAgo = useTimeAgo();
  const { pr, offline } = pull;
  const code = readCode(pull);
  const conflicts = pull.open ? (code?.conflicts ?? []) : [];
  return (
    <div className="border-b px-4 py-3">
      <h1 className="text-title-sm font-medium">{pr.title}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
        <span className="tabular-nums">#{pr.number}</span>
        <span>{t(($) => $.review.state[pr.state])}</span>
        {code ? (
          <span>{t(($) => $.review.into, { branch: code.baseBranch, sha: short(code.headSha) })}</span>
        ) : null}
        <span>{t(($) => $.review.updated, { when: timeAgo(pr.pr_updated_at) })}</span>
        <a
          href={pr.html_url}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 rounded-sm hover:text-foreground hover:underline"
        >
          {t(($) => $.review.on_github)}
          <ExternalLink className="size-3" />
        </a>
      </p>
      {conflicts.length > 0 ? (
        <p className="mt-2 flex items-start gap-1.5 text-caption text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" />
          <span className="min-w-0 break-words">{t(($) => $.review.conflicts, { files: conflicts.join(", ") })}</span>
        </p>
      ) : null}
      {offline ? (
        <p className="mt-2 text-caption text-warning">{t(($) => $.review.offline)}</p>
      ) : null}
    </div>
  );
}

function WorkReview({ issue, item, header, aside, asideEnd, onVerdict }: Frame & { item: PendingWork }) {
  const { t } = useT("workbench");
  const client = useQueryClient();
  const { root, branch } = item;
  const review = branch ? `${root}:${branch}` : root;
  const { data: work = [] } = useQuery(issueWorkOptions(issue.identifier));
  const { data: refs } = useQuery(refsOptions(root));
  const base = work.find((checkout) => checkout.root === root)?.base;
  const ignoreWhitespace = useReviewStore((state) => state.ignoreWhitespace);
  const notes = useReviewStore(notesOf(review));
  const { clearNotes } = useReviewStore.getState();
  const scope = useMemo<ForkReviewScope | null>(
    () =>
      branch
        ? base
          ? { kind: "branch", base, head: refs?.currentBranch === branch ? FORK_WORKTREE_HEAD : branch }
          : null
        : { kind: "working", area: "all" },
    [branch, base, refs?.currentBranch],
  );
  const changes = useQuery(changesOptions(root, scope, ignoreWhitespace));
  const title = t(($) => $.review.title_of, { what: branch ?? t(($) => $.review.wip) });

  return (
    <ChangesView
      review={review}
      root={root}
      bare={false}
      scope={scope}
      changes={changes.data}
      error={changes.data && !changes.data.ok ? changes.data.error : changes.error?.message}
      refreshing={false}
      onRefresh={() => void client.invalidateQueries({ queryKey: forkKeys.repo(root) })}
      toolbar={() => header}
      aside={aside}
      asideEnd={asideEnd}
      intro={() => (
        <div className="border-b px-4 py-3">
          <h1 className="text-title-sm font-medium">{branch ?? t(($) => $.review.wip)}</h1>
          <p className="mt-1 text-caption text-muted-foreground">
            {branch
              ? t(($) => $.review.compared_with, { base: base ?? t(($) => $.review.its_base) })
              : t(($) => $.review.not_committed)}
          </p>
        </div>
      )}
      empty={<Message icon={GitBranch} title={t(($) => $.review.nothing_changed)} />}
      footer={(reveal) => (
        <Footer>
          <NotesPopover
            root={review}
            title={title}
            worktreeTask={undefined}
            onJump={(note) => reveal(note.path)}
            sendable={false}
          />
          {notes.length > 0 ? (
            <span className="ml-auto">
              <AskAgent
                issue={issue}
                kind="notes"
                primary
                label={(agent) => (agent ? t(($) => $.review.send_back_to, { agent }) : t(($) => $.review.send_back))}
                placeholder={t(($) => $.review.add_to_notes)}
                content={() => notesToMarkdown(notes, title, t)}
                onSent={() => {
                  clearNotes(review);
                  onVerdict?.();
                }}
              />
            </span>
          ) : null}
        </Footer>
      )}
    />
  );
}
