// Reads the code of an issue in its side panel: how far the review of each
// pull request got, what stops a merge, and what agents have not sent yet.

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitBranch, SquarePen } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import type { GitHubPullRequest } from "@multica/core/types";
import { IssueCodeProvider, type IssueCode } from "@multica/views/platform";
import { DesignCanvasProvider } from "../design-canvas";
import { useT } from "@multica/views/i18n";
import type { ForkIssueWork } from "@shared/fork-workbench";
import { ChangeMark, LineCounts } from "../shared/change-mark";
import { isOpen, pullKey, pullReview, readCode, useIssuePulls, type IssuePull } from "../shared/issue-pulls";
import { openReview } from "../shared/open-tab";
import { issueWorkOptions } from "../shared/queries";
import { useForkSettings } from "../shared/settings-store";
import type { WorkbenchT } from "../shared/workbench-t";
import { useIssueRuns, useProofCode } from "../runs/issue-runs";
import { isPassing } from "../runs/run-model";
import { TicketChips } from "../tickets/ticket-chips";
import { TicketsSection } from "../tickets/tickets-section";
import { PreviewPage } from "../studio/kept-pages";
import { countRead, isRead, leadFiles, splitPath } from "./review-model";
import { useReviewStore, viewedOf } from "./review-store";

const LEAD_FILES = 2;

export interface PendingWork {
  key: string;
  root: string;
  /** Null for what is not committed. */
  branch: string | null;
  label: string;
  title: string;
}

/** What no pull request shows: files being changed, and branches nobody sent. */
export function pendingWork(t: WorkbenchT, work: ForkIssueWork[], pulls: Pick<IssuePull, "pr">[]): PendingWork[] {
  const sent = new Set(pulls.map(({ pr }) => pr.branch));
  return work.flatMap(({ root, uncommitted, branches }) => [
    ...(uncommitted > 0
      ? [{ key: root, root, branch: null, label: t(($) => $.review.uncommitted_files, { count: uncommitted }), title: root }]
      : []),
    ...branches
      .filter(({ name }) => !sent.has(name))
      .map(({ name, commits }) => ({
        key: `${root}:${name}`,
        root,
        branch: name,
        label: t(($) => $.review.unsent_commits, { branch: name, count: commits }),
        title: t(($) => $.review.branch_in, { branch: name, folder: root }),
      })),
  ]);
}

export function ReadProgress({ read, total }: { read: number; total: number }) {
  const { t } = useT("workbench");
  if (total === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" title={t(($) => $.review.files_read, { read, total })}>
      <span aria-hidden="true" className="h-1 w-8 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-success" style={{ width: `${(read / total) * 100}%` }} />
      </span>
      <span className="tabular-nums">
        {read}/{total}
      </span>
    </span>
  );
}

function PanelRow({ onClick, title, children }: { onClick: () => void; title: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-caption text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {children}
    </button>
  );
}

function useSection(issueId: string, identifier: string) {
  const { t } = useT("workbench");
  const { pulls } = useIssuePulls(issueId);
  const { data: work = [] } = useQuery(issueWorkOptions(identifier));
  const pending = pendingWork(t, work, pulls);
  const merged = pulls.filter(({ pr }) => pr.state === "merged").length;
  return {
    status:
      pulls.length > 1 ? (
        <span
          title={t(($) => $.review.merged_of_long, { merged, total: pulls.length })}
          className="shrink-0 rounded-full bg-muted px-2 text-micro text-muted-foreground tabular-nums"
        >
          {t(($) => $.review.merged_of, { merged, total: pulls.length })}
        </span>
      ) : null,
    actions:
      pulls.length > 0 || pending.length > 0 ? (
        <Button variant="secondary" size="xs" onClick={() => openReview(issueId)}>
          {t(($) => $.review.open)}
        </Button>
      ) : null,
    work:
      pending.length > 0 ? (
        <div className="mt-1 border-t pt-1">
          {pending.map(({ key, root, branch, label, title }) => (
            <PanelRow
              key={key}
              title={title}
              onClick={() => openReview(issueId, { work: root, ...(branch ? { branch } : {}) })}
            >
              {branch ? (
                <GitBranch className="size-3.5 shrink-0" />
              ) : (
                <SquarePen className="size-3.5 shrink-0 text-success" />
              )}
              <span className="truncate">{label}</span>
            </PanelRow>
          ))}
        </div>
      ) : null,
  };
}

function usePullRequest(issueId: string, pr: GitHubPullRequest, lead: boolean) {
  const { t } = useT("workbench");
  const { pulls } = useIssuePulls(issueId);
  const key = pullKey(pr);
  const code = readCode(pulls.find((pull) => pull.key === key));
  const viewed = useReviewStore(viewedOf(pullReview(key)));
  if (!code || !isOpen(pr)) return null;
  const shown = lead ? leadFiles(code.files, LEAD_FILES) : [];
  const more = code.files.length - shown.length;
  const start = (file?: string) => openReview(issueId, { pull: key, ...(file ? { file } : {}) });
  return {
    conflicts: code.conflicts ?? [],
    progress: <ReadProgress read={countRead(code.files, viewed)} total={code.files.length} />,
    files:
      shown.length > 0 ? (
        <div className="pb-1 pl-5.5">
          {shown.map((file) => (
            <PanelRow key={file.path} title={file.path} onClick={() => start(file.path)}>
              <ChangeMark status={file.status} />
              <span className={isRead(file, viewed) ? "min-w-0 truncate line-through" : "min-w-0 truncate"}>
                {splitPath(file.path).name}
              </span>
              <LineCounts added={file.additions} removed={file.deletions} className="ml-auto" />
            </PanelRow>
          ))}
          {more > 0 ? (
            <PanelRow title={t(($) => $.review.open_review)} onClick={() => start()}>
              <span className="pl-5">{t(($) => $.review.more_files, { count: more })}</span>
            </PanelRow>
          ) : null}
        </div>
      ) : null,
  };
}

const ISSUE_CODE: IssueCode = {
  useSection,
  usePullRequest,
  open: (issueId, pr) => openReview(issueId, { pull: pullKey(pr) }),
  Tickets: TicketsSection,
  TicketChips,
  Page: PreviewPage,
  useRuns: useIssueRuns,
  useProofCode,
  passing: {
    matches: (env, now) => useForkSettings.getState().hideTestServers && isPassing(env, now),
  },
};

export function IssueCodeHost({ children }: { children: ReactNode }) {
  return (
    <IssueCodeProvider value={ISSUE_CODE}>
      <DesignCanvasProvider>{children}</DesignCanvasProvider>
    </IssueCodeProvider>
  );
}
